import type { PoolClient } from "pg";
import { ACTIVE_CASE_STATUSES, NEGATIVE_SETTLE_DAYS, slashDate } from "@/lib/cases";
import { nextPayoutDate } from "@/lib/payouts";
import { todayInColombo } from "@/lib/shipping";
import { formatCurrency } from "@/lib/utils";
import type { AdminBankAccount, PaymentOverview, SellerAdjustment, SellerPayout, StoreBalance } from "@/types";
import { query, queryOne, withTransaction } from "./db";
import { badRequest, conflict, notFound } from "./http";
import { notifyAdmins } from "./notifications";
import { TRANSACTION_SELECT, TransactionRow, toTransaction } from "./serializers";
import { sendWonMessage } from "./support";

/**
 * How a store's money works:
 *  - Bank transfer: the buyer pays won.lk; once an admin marks the payment received, the seller is owed amount − fee.
 *  - Cash on delivery: the buyer pays the seller; the seller owes won.lk the fee.
 *  - Available funds = net bank-transfer sales − COD fees + adjustments, for the payments not yet in a payout period.
 *    It can be negative (the seller then settles it with won.lk). Payments with an open case are "On hold" and left out.
 *  - A payment that was already paid out when the case was opened is shown as on hold too, but the available funds only
 *    change if the buyer is refunded (an adjustment then takes back what the seller received).
 *  - A payout (or a settlement of a negative balance) closes the period: the payments and adjustments it covered point at it.
 */

type Db = Pick<PoolClient, "query">;
const exec = async <T>(db: Db | undefined, text: string, params: unknown[]): Promise<T[]> =>
  db ? ((await db.query(text, params)).rows as T[]) : (query(text, params) as Promise<T[]>);

const ACTIVE_SQL = ACTIVE_CASE_STATUSES.map((s) => `'${s}'`).join(", ");
/** True while an open case holds the payment line `t` back. */
export const HELD_SQL = `EXISTS (SELECT 1 FROM order_cases hc WHERE hc.order_item_id = t.order_item_id AND hc.status IN (${ACTIVE_SQL}))`;

const round = (n: number) => Math.round(n * 100) / 100;

/** The store's next payout date (a Monday every other week), as YYYY-MM-DD. It moves on as soon as an admin clicks "Paid". */
async function storeNextPayoutDate(storeId: string, db?: Db): Promise<string> {
  const [row] = await exec<{ paid_at: Date | null }>(
    db,
    "SELECT max(paid_at) AS paid_at FROM seller_payouts WHERE store_id = $1 AND kind = 'payout'",
    [storeId],
  );
  return nextPayoutDate(row?.paid_at ? todayInColombo(row.paid_at) : null);
}

export async function storeBalance(storeId: string, db?: Db): Promise<Omit<StoreBalance, "negativeSince" | "settleBy">> {
  const [row] = await exec<{ bank_net: number; cod_fees: number; on_hold: number; awaiting: number; adjustments: number }>(
    db,
    // Lines that are not held are all from the current period (see the inner WHERE).
    `SELECT COALESCE(sum(t.amount - t.fee_amount) FILTER (WHERE t.payment_method = 'bank_transfer' AND t.confirmed AND NOT t.held), 0) AS bank_net,
            COALESCE(sum(t.fee_amount) FILTER (WHERE t.payment_method = 'cod' AND NOT t.held), 0) AS cod_fees,
            COALESCE(sum(t.amount) FILTER (WHERE t.held), 0) AS on_hold,
            COALESCE(sum(t.amount) FILTER (WHERE t.payment_method = 'bank_transfer' AND NOT t.confirmed AND NOT t.held), 0) AS awaiting,
            (SELECT COALESCE(sum(a.amount), 0) FROM seller_adjustments a WHERE a.store_id = $1 AND a.payout_id IS NULL) AS adjustments
       FROM (SELECT t.*, ${HELD_SQL} AS held FROM seller_transactions t
              WHERE t.store_id = $1 AND t.status = 'active' AND (t.payout_id IS NULL OR ${HELD_SQL})) t`,
    [storeId],
  );
  const bankNet = round(Number(row.bank_net));
  const codFees = round(Number(row.cod_fees));
  const adjustments = round(Number(row.adjustments));
  return {
    bankNet,
    codFees,
    adjustments,
    available: round(bankNet - codFees + adjustments),
    onHold: round(Number(row.on_hold)),
    awaitingPayment: round(Number(row.awaiting)),
  };
}

const settleDeadline = (since: Date) => new Date(since.getTime() + NEGATIVE_SETTLE_DAYS * 24 * 60 * 60 * 1000);

/**
 * Records when the balance went below zero (the 7-day settlement clock), or clears it once it no longer is.
 * The store is locked first, so the balance read is never older than the last one recorded.
 */
function recordNegative(storeId: string) {
  return withTransaction(async (db) => {
    await db.query("SELECT 1 FROM stores WHERE id = $1 FOR UPDATE", [storeId]);
    const balance = await storeBalance(storeId, db);
    const { rows } = await db.query<{ negative_since: Date | null }>(
      `UPDATE stores SET negative_since = CASE WHEN $2::numeric < 0 THEN COALESCE(negative_since, now()) END
        WHERE id = $1 RETURNING negative_since`,
      [storeId, balance.available],
    );
    return { balance, since: rows[0]?.negative_since ?? null };
  });
}

/**
 * Call after committing anything that can change these stores' available funds (a sale, a confirmed payment, a request
 * being opened or decided), so the 7 days run from that moment. The change itself is already saved, so a failure here is
 * only logged: the clock is corrected the next time the balance is read.
 */
export async function balanceChanged(...storeIds: string[]) {
  for (const storeId of new Set(storeIds)) {
    await recordNegative(storeId).catch((err) => console.error(`Couldn't update the settlement clock of store ${storeId}`, err));
  }
}

export async function fullBalance(storeId: string): Promise<StoreBalance> {
  const [current, store] = await Promise.all([
    storeBalance(storeId),
    queryOne<{ negative_since: Date | null }>("SELECT negative_since FROM stores WHERE id = $1", [storeId]),
  ]);
  const recorded = store?.negative_since ?? null;
  const { balance, since } =
    current.available < 0 === (recorded !== null) ? { balance: current, since: recorded } : await recordNegative(storeId);
  if (!since) return balance;
  return { ...balance, negativeSince: since.toISOString(), settleBy: settleDeadline(since).toISOString() };
}

interface AdjustmentRow {
  id: string;
  store_id: string;
  case_id: string | null;
  amount: number;
  note: string;
  payout_id: string | null;
  created_at: Date;
}
const toAdjustment = (r: AdjustmentRow): SellerAdjustment => ({
  id: r.id,
  storeId: r.store_id,
  ...(r.case_id ? { caseId: r.case_id } : {}),
  amount: r.amount,
  note: r.note,
  ...(r.payout_id ? { payoutId: r.payout_id } : {}),
  createdAt: r.created_at.toISOString(),
});

interface PayoutRow {
  id: string;
  store_id: string;
  kind: SellerPayout["kind"];
  amount: number;
  paid_at: Date;
  received_at: Date | null;
}

async function loadPayouts(where: string, params: unknown[]): Promise<SellerPayout[]> {
  const payouts = await query<PayoutRow>(
    `SELECT id, store_id, kind, amount, paid_at, received_at FROM seller_payouts WHERE ${where} ORDER BY paid_at DESC`,
    params,
  );
  if (payouts.length === 0) return [];
  const ids = payouts.map((p) => p.id);
  const [transactions, adjustments] = await Promise.all([
    query<TransactionRow>(`SELECT ${TRANSACTION_SELECT} WHERE t.payout_id = ANY($1::uuid[]) ORDER BY t.created_at DESC`, [ids]),
    query<AdjustmentRow>("SELECT * FROM seller_adjustments WHERE payout_id = ANY($1::uuid[]) ORDER BY created_at DESC", [ids]),
  ]);
  return payouts.map((p) => ({
    id: p.id,
    storeId: p.store_id,
    kind: p.kind,
    amount: p.amount,
    paidAt: p.paid_at.toISOString(),
    ...(p.received_at ? { receivedAt: p.received_at.toISOString() } : {}),
    // What the payout covered: a request opened since then holds the line in the current period, not here.
    transactions: transactions.filter((t) => t.payout_id === p.id).map((t) => ({ ...toTransaction(t), onHold: false })),
    adjustments: adjustments.filter((a) => a.payout_id === p.id).map(toAdjustment),
  }));
}

/** Everything the seller's Payment Overview (and the admin's view of one store) shows. */
export async function paymentOverview(storeId: string): Promise<PaymentOverview> {
  const store = (await query<{ store_name: string; slug: string; selling_limited_at: Date | null }>(
    "SELECT store_name, slug, selling_limited_at FROM stores WHERE id = $1",
    [storeId],
  ))[0];
  if (!store) throw notFound("Store not found.");

  const [balance, nextDate, transactions, adjustments, history, pendingReceipts, banks] = await Promise.all([
    fullBalance(storeId),
    storeNextPayoutDate(storeId),
    query<TransactionRow>(`SELECT ${TRANSACTION_SELECT} WHERE t.store_id = $1 AND (t.payout_id IS NULL OR (t.status = 'active' AND ${HELD_SQL})) ORDER BY t.created_at DESC`, [storeId]),
    query<AdjustmentRow>("SELECT * FROM seller_adjustments WHERE store_id = $1 AND payout_id IS NULL ORDER BY created_at DESC", [storeId]),
    loadPayouts("store_id = $1 AND received_at > now() - interval '3 months'", [storeId]),
    loadPayouts("store_id = $1 AND kind = 'payout' AND received_at IS NULL", [storeId]),
    query<{ value: AdminBankAccount[] }>("SELECT value FROM site_settings WHERE key = 'adminBankAccounts'"),
  ]);

  return {
    storeId,
    storeName: store.store_name,
    storeSlug: store.slug,
    balance,
    nextPayoutDate: nextDate,
    sellingLimited: store.selling_limited_at !== null,
    transactions: transactions.map(toTransaction),
    adjustments: adjustments.map(toAdjustment),
    pendingReceipts,
    history,
    adminBankAccounts: banks[0]?.value ?? [],
  };
}

/** Puts every settled payment and adjustment of the current period into `payoutId` (closed lines go along for the record). */
async function closePeriod(db: Db, storeId: string, payoutId: string) {
  await db.query(
    `UPDATE seller_transactions t SET payout_id = $2
      WHERE t.store_id = $1 AND t.payout_id IS NULL
        AND (t.status <> 'active' OR (NOT ${HELD_SQL} AND (t.payment_method = 'cod' OR t.confirmed)))`,
    [storeId, payoutId],
  );
  await db.query("UPDATE seller_adjustments SET payout_id = $2 WHERE store_id = $1 AND payout_id IS NULL", [storeId, payoutId]);
}

/** Admin "Paid": won.lk has paid the store its available funds; they drop to zero and the seller is asked to confirm receipt. */
export async function payOut(db: Db, storeId: string): Promise<{ payoutId: string; amount: number }> {
  const store = await db.query("SELECT 1 FROM stores WHERE id = $1 FOR UPDATE", [storeId]); // two admins can't pay twice
  if (store.rowCount === 0) throw notFound("Store not found.");
  const { available } = await storeBalance(storeId, db);
  if (available <= 0) throw badRequest("There are no available funds to pay out.");

  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO seller_payouts (store_id, amount, kind) VALUES ($1, $2, 'payout') RETURNING id",
    [storeId, available],
  );
  await closePeriod(db, storeId, rows[0].id);
  await db.query("UPDATE stores SET negative_since = NULL WHERE id = $1", [storeId]);
  await sendWonMessage(
    { storeId },
    {
      text: `Won.lk has paid ${formatCurrency(available)} from your available funds to your bank account. Once it reaches you, please click "Mark as received" in your Payment Overview.`,
      action: { label: "Open Payment Overview", href: "/seller/payments" },
    },
    { type: "payment", title: "Payout sent", body: `${formatCurrency(available)} is on its way to your bank account.`, link: "/seller/payments" },
    db,
  );
  return { payoutId: rows[0].id, amount: available };
}

/** Seller "Mark as received": the payout reached them; the period moves to Payment History and a new one is under way. */
export async function confirmPayoutReceived(db: PoolClient, storeId: string, payoutId: string) {
  const { rows } = await db.query<{ amount: number }>(
    `UPDATE seller_payouts SET received_at = now()
      WHERE id = $1 AND store_id = $2 AND kind = 'payout' AND received_at IS NULL RETURNING amount`,
    [payoutId, storeId],
  );
  if (!rows[0]) throw notFound("There is no payout waiting for your confirmation.");
  const store = (await db.query<{ store_name: string }>("SELECT store_name FROM stores WHERE id = $1", [storeId])).rows[0];
  const next = await storeNextPayoutDate(storeId, db);
  await sendWonMessage(
    { storeId },
    { text: `You have received ${formatCurrency(Number(rows[0].amount))} in your available funds. Your next payout date is ${slashDate(next)}.` },
    { type: "payment", title: "Payout received", body: `Your next payout date is ${slashDate(next)}.`, link: "/seller/payments" },
    db,
  );
  await notifyAdmins(
    {
      type: "payment",
      title: `Payout confirmed: ${store.store_name}`,
      body: `${formatCurrency(Number(rows[0].amount))}: The seller has received the payment and confirmed its receipt.`,
      link: "/admin/sellers/payments",
    },
    db,
  );
  return { amount: Number(rows[0].amount), nextPayoutDate: next };
}

/** Admin "Received Negative Balance": the seller paid what they owed; the balance returns to zero. */
export async function settleNegativeBalance(db: Db, storeId: string): Promise<number> {
  const store = await db.query("SELECT 1 FROM stores WHERE id = $1 FOR UPDATE", [storeId]);
  if (store.rowCount === 0) throw notFound("Store not found.");
  const { available } = await storeBalance(storeId, db);
  if (available >= 0) throw badRequest("This store does not have a negative balance.");

  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO seller_payouts (store_id, amount, kind, received_at) VALUES ($1, $2, 'settlement', now()) RETURNING id",
    [storeId, available],
  );
  await closePeriod(db, storeId, rows[0].id);
  await db.query("UPDATE stores SET negative_since = NULL WHERE id = $1", [storeId]);
  const next = await storeNextPayoutDate(storeId, db);
  await sendWonMessage(
    { storeId },
    {
      text: `We have received your payment of ${formatCurrency(-available)}. Your negative balance is settled and your available funds are now ${formatCurrency(0)}. Your next payout date is ${slashDate(next)}.`,
    },
    { type: "payment", title: "Negative balance settled", link: "/seller/payments" },
    db,
  );
  return -available;
}

/**
 * Admin "Limit Selling" (only once the 7 days to settle are over) and "Reactivate Selling" (only once the balance is settled).
 * Returns false if the store already was in that state.
 */
export async function setSellingLimited(db: Db, storeId: string, limit: boolean): Promise<boolean> {
  const { rows } = await db.query<{ negative_since: Date | null; selling_limited_at: Date | null }>(
    "SELECT negative_since, selling_limited_at FROM stores WHERE id = $1 FOR UPDATE",
    [storeId],
  );
  const store = rows[0];
  if (!store) throw notFound("Store not found.");
  if ((store.selling_limited_at !== null) === limit) return false;

  const { available } = await storeBalance(storeId, db);
  if (limit) {
    if (available >= 0) throw conflict("This store does not have a negative balance.");
    if (!store.negative_since || settleDeadline(store.negative_since) > new Date()) {
      throw conflict(`The seller still has time to settle: selling can be limited ${NEGATIVE_SETTLE_DAYS} days after the balance went negative.`);
    }
  } else if (available < 0) {
    throw conflict("The negative balance is not settled yet. Confirm the seller's payment with Received Negative Balance first.");
  }
  await db.query("UPDATE stores SET selling_limited_at = CASE WHEN $2 THEN now() END WHERE id = $1", [storeId, limit]);
  return true;
}

/** Every store whose available funds are below zero, for the admin's Negative Available Funds list. */
export async function negativeBalances() {
  const stores = await query<{ id: string; store_name: string; slug: string; full_name: string; telephone: string; email: string; selling_limited_at: Date | null }>(
    `SELECT s.id, s.store_name, s.slug, s.full_name, s.telephone, s.email, s.selling_limited_at FROM stores s
      WHERE s.negative_since IS NOT NULL OR s.selling_limited_at IS NOT NULL
         OR EXISTS (SELECT 1 FROM seller_transactions t WHERE t.store_id = s.id AND t.payout_id IS NULL)
         OR EXISTS (SELECT 1 FROM seller_adjustments a WHERE a.store_id = s.id AND a.payout_id IS NULL)`,
  );
  const settled = await query<{ store_id: string; store_name: string; amount: number; paid_at: Date }>(
    `SELECT p.store_id, s.store_name, p.amount, p.paid_at FROM seller_payouts p JOIN stores s ON s.id = p.store_id
      WHERE p.kind = 'settlement' AND p.paid_at > now() - interval '3 months' ORDER BY p.paid_at DESC`,
  );
  const rows = [];
  for (const s of stores) {
    const balance = await fullBalance(s.id);
    if (balance.available >= 0 && !s.selling_limited_at) continue;
    rows.push({
      storeId: s.id,
      storeName: s.store_name,
      storeSlug: s.slug,
      sellerName: s.full_name,
      telephone: s.telephone,
      email: s.email,
      amount: balance.available,
      negativeSince: balance.negativeSince,
      settleBy: balance.settleBy,
      overdue: Boolean(balance.settleBy && new Date(balance.settleBy) < new Date()),
      sellingLimited: s.selling_limited_at !== null,
      status: balance.available < 0 ? ("outstanding" as const) : ("settled" as const),
    });
  }
  return {
    outstanding: rows,
    settled: settled.map((p) => ({ storeId: p.store_id, storeName: p.store_name, amount: -p.amount, settledAt: p.paid_at.toISOString() })),
  };
}
