import type { PoolClient } from "pg";
import {
  BUYER_REPLY_HOURS,
  CASE_PREFIX,
  RETURN_REQUIREMENTS,
  RETURN_WINDOW_DAYS,
  SELLER_RESPONSE_HOURS,
  isActiveCase,
  slashDate,
} from "@/lib/cases";
import { addDays, todayInColombo } from "@/lib/shipping";
import { formatCurrency } from "@/lib/utils";
import type { CaseKind, CaseStatus, Message, OrderCase, PaymentMethod, RefundBankDetails } from "@/types";
import { audit } from "./audit";
import type { Session } from "./auth";
import { decryptBankDetails, encryptBankDetails } from "./crypto";
import { query, queryOne, withTransaction } from "./db";
import { badRequest, conflict, forbidden, notFound } from "./http";
import { notify, notifyAdmins } from "./notifications";
import { balanceChanged } from "./payments";
import { PAYMENT_OVERDUE_SQL, RECEIPT_SENT_SQL } from "./serializers";
import { sendWonMessage } from "./support";
import type { CaseActionInput } from "./validation";
import { openCaseSchema } from "./validation";
import type { z } from "zod";

/**
 * Order cancellation (CNL-), refund for an item not received (REF-) and return (RET-) cases.
 *
 *   cancel  open → seller accepts → (bank transfer, paid) awaiting_bank_details → awaiting_admin_refund → completed
 *                                 → (cash on delivery / not paid yet) completed at once
 *               → seller declines (already shipped, with tracking / by messaging the buyer) → declined
 *               → no answer in 48 h → won.lk approves (same as the seller accepting) or rejects → declined; the seller can no longer decline
 *           A bank transfer that may have been paid (receipt sent, not marked as received yet) takes the refund route; the
 *           admin then either pays the refund or closes the request with "payment not received".
 *   refund  open → seller messages the buyer → awaiting_buyer → buyer continues → open (seller can only refund)
 *                                                            → buyer writes back in the chat → open (seller can answer again)
 *                                                            → buyer received it / no reply in 48 h → closed
 *               → seller issues the refund → awaiting_bank_details → awaiting_admin_refund → completed
 *               → no answer in 3 days → won.lk approves; the seller can then only refund
 *           Before applying, the buyer can ask the seller about the package (an enquiry, kept on the order line).
 *   return  open → seller accepts → awaiting_return_shipment → awaiting_bank_details → awaiting_admin_refund → completed
 *               → seller re-arranges → rearranging → seller uploads the new tracking → completed
 *               → no answer in 3 days → won.lk approves; the seller can then only accept it
 *               → re-arranged package not sent by its dispatch date → won.lk can approve the refund instead
 *           The buyer may cancel it any time before it completes. Admins are notified when one is opened or cancelled.
 *
 * While a case is active its payment line is "On hold" (left out of the seller's available funds).
 */

type Db = PoolClient;
type Viewer = "buyer" | "seller" | "admin";

interface CaseRow {
  id: string;
  kind: CaseKind;
  order_item_id: string;
  order_id: string;
  store_id: string;
  buyer_id: string;
  status: CaseStatus;
  payment_method: PaymentMethod;
  item_amount: number;
  shipping_cost: number;
  fee_amount: number;
  reason: string;
  details: string;
  images: string[];
  buyer_requirement: string | null;
  refund_method: "bank_transfer" | null;
  approved_by: "seller" | "admin" | null;
  resolution: string | null;
  seller_deadline: Date | null;
  buyer_deadline: Date | null;
  buyer_continued: boolean;
  seller_messaged: boolean;
  return_tracking_number: string | null;
  return_courier_name: string | null;
  return_cost: number | null;
  seller_tracking_number: string | null;
  seller_courier_name: string | null;
  dispatch_by_text: string | null;
  bank_details_enc: string | null;
  refund_amount: number | null;
  closed_at: Date | null;
  created_at: Date;
  updated_at: Date;
  store_name: string;
  store_slug: string;
  owner_id: string;
  store_full_name: string;
  business_name: string;
  store_address: string;
  store_city: string;
  store_telephone: string;
  buyer_username: string;
  product_id: string | null;
  product_slug: string | null;
  title: string;
  icon: string;
  quantity: number;
  estimated_delivery: string | null;
  tracking_number: string | null;
  courier_name: string | null;
  payment_received: boolean;
  handling_days_min: number | null;
  handling_days_max: number | null;
}

/** The seller has written to the buyer about case `c` with "Message to buyer". */
const SELLER_MESSAGED_SQL = `EXISTS (SELECT 1 FROM conversations mcv JOIN messages mm ON mm.conversation_id = mcv.id
     WHERE mcv.kind = 'store' AND mcv.buyer_id = c.buyer_id AND mcv.store_id = c.store_id AND mm.case_id = c.id AND mm.sender = 'seller')`;

const CASE_SELECT = `
  c.*, to_char(c.dispatch_by, 'YYYY-MM-DD') AS dispatch_by_text,
  s.store_name, s.slug AS store_slug, s.owner_id, s.full_name AS store_full_name, s.business_name,
  s.address AS store_address, s.city AS store_city, s.telephone AS store_telephone,
  u.username AS buyer_username,
  oi.product_id, p.slug AS product_slug, oi.title, oi.icon, oi.quantity,
  to_char(oi.estimated_delivery, 'YYYY-MM-DD') AS estimated_delivery,
  p.handling_days_min, p.handling_days_max,
  sh.tracking_number, sh.courier_name,
  (c.payment_method = 'cod' OR COALESCE(t.confirmed, false)) AS payment_received,
  ${SELLER_MESSAGED_SQL} AS seller_messaged
  FROM order_cases c
  JOIN stores s ON s.id = c.store_id
  JOIN users u ON u.id = c.buyer_id
  JOIN order_items oi ON oi.id = c.order_item_id
  LEFT JOIN products p ON p.id = oi.product_id
  LEFT JOIN shipments sh ON sh.order_item_id = oi.id
  LEFT JOIN seller_transactions t ON t.order_item_id = oi.id`;

const RETURN_ADDRESS_STATES: CaseStatus[] = ["awaiting_return_shipment", "awaiting_bank_details", "awaiting_admin_refund", "completed"];

/**
 * The buyer's refund account, for admins. Details that can't be decrypted (e.g. saved under another BANK_DETAILS_KEY) are
 * flagged on their own request instead of failing the whole list.
 */
function adminBankDetails(row: CaseRow): Pick<OrderCase, "bankDetails" | "bankDetailsUnreadable"> {
  if (!row.bank_details_enc) return {};
  try {
    return { bankDetails: decryptBankDetails<RefundBankDetails>(row.bank_details_enc) };
  } catch (err) {
    console.error(`[cases] Bank details of ${row.id} can't be decrypted - was BANK_DETAILS_KEY changed?`, err instanceof Error ? err.message : err);
    return { bankDetailsUnreadable: true };
  }
}

/** The seller missed their deadline (no answer in time, or a re-arranged package not sent by its dispatch date): won.lk can step in. */
const isEscalated = (c: CaseRow) =>
  (c.status === "open" && c.seller_deadline !== null && c.seller_deadline < new Date()) ||
  (c.status === "rearranging" && c.dispatch_by_text !== null && c.dispatch_by_text < todayInColombo());

function toCase(row: CaseRow, viewer: Viewer): OrderCase {
  const total = row.item_amount + row.shipping_cost;
  const showReturnAddress = row.kind === "return" && row.approved_by !== null && RETURN_ADDRESS_STATES.includes(row.status) && viewer !== "seller";
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    ...(row.resolution ? { resolution: row.resolution } : {}),
    orderId: row.order_id,
    orderItemId: row.order_item_id,
    storeId: row.store_id,
    storeName: row.store_name,
    storeSlug: row.store_slug,
    buyerId: row.buyer_id,
    buyerUsername: row.buyer_username,
    ...(row.product_id ? { productId: row.product_id } : {}),
    ...(row.product_slug ? { productSlug: row.product_slug } : {}),
    productTitle: row.title,
    icon: row.icon,
    quantity: row.quantity,
    paymentMethod: row.payment_method,
    paymentReceived: row.payment_received,
    itemAmount: row.item_amount,
    shippingCost: row.shipping_cost,
    feeAmount: row.fee_amount,
    sellerEarning: Math.round((total - row.fee_amount) * 100) / 100,
    reason: row.reason,
    details: row.details,
    images: row.images,
    ...(row.buyer_requirement ? { buyerRequirement: row.buyer_requirement } : {}),
    ...(row.refund_method ? { refundMethod: row.refund_method } : {}),
    ...(row.approved_by ? { approvedBy: row.approved_by } : {}),
    escalated: isEscalated(row),
    ...(row.seller_deadline ? { sellerDeadline: row.seller_deadline.toISOString() } : {}),
    ...(row.buyer_deadline ? { buyerDeadline: row.buyer_deadline.toISOString() } : {}),
    buyerContinued: row.buyer_continued,
    sellerMessaged: row.seller_messaged,
    ...(row.tracking_number ? { trackingNumber: row.tracking_number } : {}),
    ...(row.courier_name ? { courierName: row.courier_name } : {}),
    ...(row.estimated_delivery ? { estimatedDelivery: row.estimated_delivery } : {}),
    ...(row.return_tracking_number ? { returnTrackingNumber: row.return_tracking_number } : {}),
    ...(row.return_courier_name ? { returnCourierName: row.return_courier_name } : {}),
    ...(row.return_cost !== null ? { returnCost: row.return_cost } : {}),
    ...(row.seller_tracking_number ? { sellerTrackingNumber: row.seller_tracking_number } : {}),
    ...(row.seller_courier_name ? { sellerCourierName: row.seller_courier_name } : {}),
    ...(row.dispatch_by_text ? { dispatchBy: row.dispatch_by_text } : {}),
    ...(row.handling_days_max ? { handlingDays: { min: row.handling_days_min ?? 0, max: row.handling_days_max } } : {}),
    hasBankDetails: row.bank_details_enc !== null,
    ...(viewer === "admin" ? adminBankDetails(row) : {}),
    ...(row.refund_amount !== null ? { refundAmount: row.refund_amount } : {}),
    ...(showReturnAddress
      ? {
          returnAddress: {
            fullName: row.store_full_name,
            businessName: row.business_name,
            address: row.store_address,
            city: row.store_city,
            telephone: row.store_telephone,
          },
        }
      : {}),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    ...(row.closed_at ? { closedAt: row.closed_at.toISOString() } : {}),
  };
}

function viewerOf(session: Session, row: Pick<CaseRow, "buyer_id" | "store_id">): Viewer | null {
  if (session.role === "admin") return "admin";
  if (session.storeId && session.storeId === row.store_id) return "seller";
  if (session.userId === row.buyer_id) return "buyer";
  return null;
}

/** Cases the caller can see: a buyer's own, a seller's store's, or (admin) every case. */
export async function listCases(session: Session, as: Viewer, kind?: CaseKind): Promise<OrderCase[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (as === "admin") {
    if (session.role !== "admin") throw forbidden();
  } else if (as === "seller") {
    if (!session.storeId) throw forbidden("Only approved sellers can manage requests.");
    params.push(session.storeId);
    where.push(`c.store_id = $${params.length}`);
  } else {
    if (session.role === "admin") throw forbidden("Admin accounts can't use buyer features.");
    params.push(session.userId);
    where.push(`c.buyer_id = $${params.length}`);
  }
  if (kind) {
    params.push(kind);
    where.push(`c.kind = $${params.length}`);
  }
  const rows = await query<CaseRow>(
    `SELECT ${CASE_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY c.created_at DESC`,
    params,
  );
  return rows.map((r) => toCase(r, as));
}

/** An order's requests, oldest first, for the admin's order page (the bank details stay on the request's own page). */
export async function casesOfOrder(orderId: string): Promise<OrderCase[]> {
  const rows = await query<CaseRow>(`SELECT ${CASE_SELECT} WHERE c.order_id = $1 ORDER BY c.created_at`, [orderId]);
  return rows.map((r) => ({ ...toCase({ ...r, bank_details_enc: null }, "admin"), hasBankDetails: r.bank_details_enc !== null }));
}

/** One case, as the caller is allowed to see it. Admins and the seller also get the buyer–seller messages about it. */
export async function getCase(session: Session, id: string): Promise<OrderCase> {
  const row = await queryOne<CaseRow>(`SELECT ${CASE_SELECT} WHERE c.id = $1`, [id.toUpperCase()]);
  if (!row) throw notFound("Request not found.");
  const viewer = viewerOf(session, row);
  if (!viewer) throw notFound("Request not found.");
  const result = toCase(row, viewer);
  if (viewer !== "buyer") {
    const messages = await query<Message & { timestamp: Date }>(
      `SELECT m.id, m.sender, m.text, m.images, m.created_at AS timestamp
         FROM messages m JOIN conversations cv ON cv.id = m.conversation_id AND cv.kind = 'store'
        WHERE cv.buyer_id = $1 AND cv.store_id = $2 AND (m.case_id = $3 OR m.created_at >= $4)
        ORDER BY m.created_at`,
      [row.buyer_id, row.store_id, row.id, row.created_at],
    );
    result.conversation = messages.map((m) => ({ ...m, timestamp: new Date(m.timestamp).toISOString() }));
  }
  return result;
}

async function lockCase(db: Db, id: string): Promise<CaseRow> {
  const { rows } = await db.query<{ id: string }>("SELECT id FROM order_cases WHERE id = $1 FOR UPDATE", [id.toUpperCase()]);
  if (!rows[0]) throw notFound("Request not found.");
  const { rows: full } = await db.query<CaseRow>(`SELECT ${CASE_SELECT} WHERE c.id = $1`, [rows[0].id]);
  return full[0];
}

const caseLink = (viewer: Viewer, c: Pick<CaseRow, "id" | "kind">) =>
  viewer === "buyer" ? `/account/cases/${c.id}` : `/${viewer}/cases?kind=${c.kind}&id=${c.id}`;

/** A message in won.lk's letter style. */
const letter = (to: "Buyer" | "Seller", ...paragraphs: string[]) =>
  [`Dear ${to},`, ...paragraphs, "Best regards,\nWon.lk Customer Support Team"].join("\n\n");

const manageLabel = (kind: CaseKind) => (kind === "cancel" ? "Manage Cancel Requests" : "Manage Return and Refund");

/** The buyer–store chat, created on first use. */
async function storeChat(db: Db, buyerId: string, storeId: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO conversations (buyer_id, store_id, kind) VALUES ($1, $2, 'store')
     ON CONFLICT (buyer_id, store_id) DO UPDATE SET buyer_id = EXCLUDED.buyer_id RETURNING id`,
    [buyerId, storeId],
  );
  return rows[0].id;
}

/** Opens a buyer–store chat (if needed) and posts a line linking it to the case, so both sides see what it is about. */
async function linkChat(db: Db, c: CaseRow, sender: "buyer" | "seller", text: string): Promise<string> {
  const chatId = await storeChat(db, c.buyer_id, c.store_id);
  await db.query("INSERT INTO messages (conversation_id, sender, text, order_id, case_id) VALUES ($1, $2, $3, $4, $5)", [
    chatId,
    sender,
    text,
    c.order_id,
    c.id,
  ]);
  return chatId;
}

// ───────────────────────── Opening a case ─────────────────────────
interface ItemRow {
  id: string;
  order_id: string;
  store_id: string;
  buyer_id: string | null;
  payment_method: PaymentMethod;
  title: string;
  price: number;
  quantity: number;
  shipping_cost: number;
  estimated_delivery: string | null;
  cancelled_at: Date | null;
  received_confirmed_at: Date | null;
  shipped: boolean;
  paid: boolean;
  fee_amount: number | null;
}

type PreviousCase = { kind: CaseKind; status: CaseStatus; resolution: string | null };

/** Locks one of the buyer's own order lines, which must be free for a new request. */
async function lockItem(db: Db, session: Session, orderItemId: string): Promise<{ item: ItemRow; previous: PreviousCase[] }> {
  const { rows } = await db.query<ItemRow>(
    `SELECT oi.id, oi.order_id, oi.store_id, o.buyer_id, o.payment_method, oi.title, oi.price, oi.quantity, oi.shipping_cost,
            to_char(oi.estimated_delivery, 'YYYY-MM-DD') AS estimated_delivery, oi.cancelled_at, oi.received_confirmed_at,
            EXISTS (SELECT 1 FROM shipments sh WHERE sh.order_item_id = oi.id) AS shipped,
            (o.payment_method = 'cod' OR COALESCE(t.confirmed, false)) AS paid, t.fee_amount
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       LEFT JOIN seller_transactions t ON t.order_item_id = oi.id
      WHERE oi.id = $1
        FOR UPDATE OF oi`,
    [orderItemId],
  );
  const item = rows[0];
  if (!item || item.buyer_id !== session.userId) throw notFound("Order item not found.");
  if (item.cancelled_at) throw conflict("This item has already been cancelled.");

  const { rows: previous } = await db.query<PreviousCase>(
    "SELECT kind, status, resolution FROM order_cases WHERE order_item_id = $1",
    [item.id],
  );
  if (previous.some(isActiveCase)) throw conflict("There is already an open request for this item.");
  // One refund per item: a completed refund or return refund rules out any further request.
  if (previous.some((p) => p.resolution === "refunded")) throw conflict("This item has already been refunded.");
  return { item, previous };
}

/** "I haven't received the package yet": a paid bank transfer whose estimated delivery date has passed, asked about once. */
function needNotReceived(item: ItemRow, previous: PreviousCase[]) {
  if (item.payment_method !== "bank_transfer") throw badRequest("Refunds for items not received are for bank-transfer orders. Use Report Purchase instead.");
  if (!item.paid) throw conflict("won.lk has not received your payment for this order yet.");
  if (item.estimated_delivery === null || todayInColombo() <= item.estimated_delivery) {
    throw conflict("You can request a refund once the estimated delivery date has passed.");
  }
  if (item.received_confirmed_at) throw conflict("You confirmed you received this package, so a refund can't be requested for it.");
  if (previous.some((p) => p.kind === "refund")) throw conflict("A refund was already requested for this item.");
}

/**
 * "Message to seller" about a package that hasn't arrived, before applying for a refund. The chat then offers "Apply for a
 * refund" and "I received the package" until the buyer chooses one. Returns the chat.
 */
export async function startEnquiry(session: Session, orderId: string, orderItemId: string): Promise<string> {
  return withTransaction(async (db) => {
    const { item, previous } = await lockItem(db, session, orderItemId);
    if (item.order_id !== orderId) throw notFound("Order item not found.");
    needNotReceived(item, previous);
    await db.query("UPDATE order_items SET not_received_at = COALESCE(not_received_at, now()) WHERE id = $1", [item.id]);
    return storeChat(db, session.userId, item.store_id);
  });
}

/** The buyer has the package (they said so, or never answered the seller): no refund for a missing package any more. */
const markReceived = (db: Db, orderItemId: string) =>
  db.query(
    `UPDATE order_items SET received_confirmed_at = COALESCE(received_confirmed_at, now()), not_received_at = NULL, not_received_reply_by = NULL
      WHERE id = $1`,
    [orderItemId],
  );

/**
 * Called with every chat message between a buyer and a store, because writing counts as answering:
 *  - the buyer wrote: they can no longer be taken as silent, and it is the seller's turn again (3 days, then won.lk steps in);
 *  - the seller answered a discussion that is under way: the buyer has 2 days to write back or choose an option.
 */
export async function chatAnswered(db: Db, chat: { id: string; buyerId: string; storeId: string }, sender: "buyer" | "seller") {
  const who = [chat.buyerId, chat.storeId];
  if (sender === "buyer") {
    await db.query(
      `UPDATE order_cases SET status = 'open', buyer_deadline = NULL, seller_deadline = now() + make_interval(hours => $3)
        WHERE buyer_id = $1 AND store_id = $2 AND kind = 'refund' AND status = 'awaiting_buyer'`,
      [...who, SELLER_RESPONSE_HOURS.refund],
    );
    await db.query(
      `UPDATE order_items oi SET not_received_reply_by = NULL FROM orders o
        WHERE o.id = oi.order_id AND o.buyer_id = $1 AND oi.store_id = $2 AND oi.not_received_reply_by IS NOT NULL`,
      who,
    );
    return;
  }

  // Once the seller's 3 days are over the case is won.lk's: writing to the buyer no longer takes it back.
  const { rows: cases } = await db.query<{ id: string }>(
    `UPDATE order_cases c SET status = 'awaiting_buyer', buyer_deadline = now() + make_interval(hours => $3)
      WHERE c.buyer_id = $1 AND c.store_id = $2 AND c.kind = 'refund' AND c.status = 'open' AND NOT c.buyer_continued
        AND c.seller_deadline >= now() AND ${SELLER_MESSAGED_SQL}
      RETURNING c.id`,
    [...who, BUYER_REPLY_HOURS],
  );
  for (const { id } of cases) {
    await notify(
      {
        userId: chat.buyerId,
        type: "refund",
        title: "Please answer the seller within 2 days",
        body: `${id}: if you don't, we will consider the package received.`,
        link: caseLink("buyer", { id, kind: "refund" }),
      },
      db,
    );
  }

  // Only a package that was sent can be taken as received, and only after the buyer actually asked about it.
  const { rows: enquiries } = await db.query<{ order_id: string; title: string }>(
    `UPDATE order_items oi SET not_received_reply_by = now() + make_interval(hours => $3) FROM orders o
      WHERE o.id = oi.order_id AND o.buyer_id = $1 AND oi.store_id = $2 AND oi.not_received_at IS NOT NULL AND oi.not_received_reply_by IS NULL
        AND oi.cancelled_at IS NULL AND EXISTS (SELECT 1 FROM shipments sh WHERE sh.order_item_id = oi.id)
        AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = $4 AND m.sender = 'buyer' AND m.created_at >= oi.not_received_at)
      RETURNING oi.order_id, oi.title`,
    [...who, BUYER_REPLY_HOURS, chat.id],
  );
  for (const e of enquiries) {
    await sendWonMessage(
      { buyerId: chat.buyerId },
      {
        text: `The seller has answered your message about order ${e.order_id} ("${e.title}"). Please reply to the seller, or choose "Apply for a refund" or "I received the package" in the chat, within 2 days. If you don't answer by then, we will consider the package received.`,
        action: { label: "Open the chat", href: `/account/messages?c=${chat.id}` },
        orderId: e.order_id,
      },
      { type: "refund", title: "Please answer the seller within 2 days", body: `${e.order_id} · ${e.title}`, link: `/account/messages?c=${chat.id}` },
      db,
    );
  }
}

export async function openCase(session: Session, input: z.infer<typeof openCaseSchema>): Promise<string> {
  if (session.role === "admin") throw forbidden("Admin accounts can't use buyer features.");
  let storeId = "";
  const caseId = await withTransaction(async (db) => {
    const { item, previous } = await lockItem(db, session, input.orderItemId);
    storeId = item.store_id;
    const today = todayInColombo();
    if (input.kind === "cancel") {
      if (item.shipped) throw conflict("The seller has already shipped this item, so it can no longer be cancelled.");
      if (previous.some((p) => p.kind === "cancel")) throw conflict("A cancellation was already requested for this item.");
    } else if (input.kind === "refund") {
      needNotReceived(item, previous);
    } else {
      if (!item.shipped) throw conflict("This item hasn't been shipped yet. You can cancel the order instead.");
      if (!item.paid) throw conflict("won.lk has not received your payment for this order yet.");
      const lastDay = item.estimated_delivery ? addDays(item.estimated_delivery, RETURN_WINDOW_DAYS) : null;
      if (lastDay && today > lastDay) throw conflict(`Returns are accepted until ${RETURN_WINDOW_DAYS} days after the estimated delivery date.`);
      if (previous.some((p) => p.kind === "return")) throw conflict("A return was already requested for this item.");
    }

    const { rows: seq } = await db.query<{ n: string }>("SELECT nextval('order_case_seq') AS n");
    const id = `${CASE_PREFIX[input.kind]}-${seq[0].n}`;
    const itemAmount = Math.round(item.price * item.quantity * 100) / 100;
    const fee = item.fee_amount ?? Math.round((itemAmount + item.shipping_cost) * 0.03 * 100) / 100;
    const reason = "reason" in input ? (input.reason === "Other" ? `Other: ${input.reasonOther}` : input.reason) : "Item not received";
    const details = "details" in input ? input.details : "";
    const images = "images" in input ? input.images : [];
    const requirement = input.kind === "return" ? RETURN_REQUIREMENTS[input.buyerRequirement] : null;

    await db.query(
      `INSERT INTO order_cases (id, kind, order_item_id, order_id, store_id, buyer_id, payment_method, item_amount, shipping_cost,
                                fee_amount, reason, details, images, buyer_requirement, refund_method, seller_deadline)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, now() + make_interval(hours => $16))`,
      [
        id,
        input.kind,
        item.id,
        item.order_id,
        item.store_id,
        session.userId,
        item.payment_method,
        itemAmount,
        item.shipping_cost,
        fee,
        reason,
        details,
        JSON.stringify(images),
        requirement,
        input.kind === "cancel" ? input.refundMethod : "bank_transfer",
        SELLER_RESPONSE_HOURS[input.kind],
      ],
    );

    // The request takes over from asking the seller.
    if (input.kind !== "cancel") await db.query("UPDATE order_items SET not_received_at = NULL, not_received_reply_by = NULL WHERE id = $1", [item.id]);

    const what = { cancel: "an order cancellation request", refund: "a refund request (item not received)", return: "a return request" }[input.kind];
    const window = input.kind === "cancel" ? "2 days (48 hours)" : "3 days";
    const c = { id, kind: input.kind };
    await sendWonMessage(
      { storeId: item.store_id },
      {
        text:
          input.kind === "cancel"
            ? letter(
                "Seller",
                `Buyer (${session.username}) has submitted an order cancellation request (${id}) for order ${item.order_id} ("${item.title}"). Please review the request and respond within ${window}.`,
                "If you do not respond within this timeframe, the request will automatically be escalated to our Customer Support Team for review and resolution.",
                "Please note that once the request is escalated to our Customer Support Team, you must agree to and comply with the final decision made by our team.",
                "Therefore, please review and respond to the cancellation request within the given 48-hour period.",
                "To respond to the order cancel request, click Manage Cancel Requests below.",
                "Thank you for your cooperation.",
              )
            : letter(
                "Seller",
                `Buyer (${session.username}) has submitted ${what} ${id} for order ${item.order_id} (${item.title}). Please review and respond to this request within ${window}.`,
                "If you do not respond within this time, the request will be escalated to our Customer Support Team for review. You must agree to and comply with the final decision.",
                `To respond, click ${manageLabel(input.kind)}.`,
              ),
        action: { label: manageLabel(input.kind), href: caseLink("seller", c) },
        orderId: item.order_id,
        caseId: id,
      },
      {
        type: input.kind === "cancel" ? "cancellation" : input.kind,
        title: { cancel: "Cancellation request", refund: "Refund request", return: "Return request" }[input.kind],
        body: `${id} · ${item.title}`,
        // A cancellation opens won.lk's message, which has the button to the request.
        link: input.kind === "cancel" ? "/seller/messages?support=1" : caseLink("seller", c),
      },
      db,
    );
    if (input.kind === "return") {
      await notifyAdmins({ type: "return", title: "New return request", body: `${id} · ${item.title}`, link: caseLink("admin", c) }, db);
    }
    return id;
  });
  await balanceChanged(storeId); // the payment is now on hold
  return caseId;
}

// ───────────────────────── Money ─────────────────────────
/** Marks the order line cancelled, puts its stock back, and cancels the whole order once every line is. */
async function cancelOrderItem(db: Db, orderItemId: string) {
  const { rows } = await db.query<{ product_id: string | null; variation_id: string | null; quantity: number; order_id: string }>(
    "UPDATE order_items SET cancelled_at = now() WHERE id = $1 AND cancelled_at IS NULL RETURNING product_id, variation_id, quantity, order_id",
    [orderItemId],
  );
  const item = rows[0];
  if (!item) return;
  if (item.product_id) {
    const variant = item.variation_id
      ? await db.query("UPDATE product_variants SET quantity = quantity + $3 WHERE product_id = $1 AND id = $2", [item.product_id, item.variation_id, item.quantity])
      : null;
    if (!variant || variant.rowCount === 0) {
      await db.query("UPDATE products SET quantity = quantity + $2 WHERE id = $1", [item.product_id, item.quantity]);
    }
  }
  await db.query(
    `UPDATE orders SET status = 'cancelled'
      WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM order_items x WHERE x.order_id = $1 AND x.cancelled_at IS NULL)`,
    [item.order_id],
  );
}

/** Whether the line was shipped, holding it so that it can't be shipped in the meantime. */
async function lockShipped(db: Db, orderItemId: string): Promise<boolean> {
  await db.query("SELECT 1 FROM order_items WHERE id = $1 FOR UPDATE", [orderItemId]);
  return (await db.query("SELECT 1 FROM shipments WHERE order_item_id = $1", [orderItemId])).rows.length > 0;
}

interface TxRow {
  id: string;
  payment_method: PaymentMethod;
  amount: number;
  fee_amount: number;
  confirmed: boolean;
  payout_id: string | null;
  status: string;
}

async function lockTransaction(db: Db, orderItemId: string): Promise<TxRow | null> {
  const { rows } = await db.query<TxRow>("SELECT * FROM seller_transactions WHERE order_item_id = $1 FOR UPDATE", [orderItemId]);
  return rows[0] ?? null;
}

/**
 * Whether the buyer may have paid won.lk for a bank-transfer line: an admin marked it as received (even if that was undone),
 * or the buyer sent a receipt no admin has checked yet. Only an admin can rule such a payment out.
 */
async function mayHavePaid(db: Db, orderItemId: string): Promise<boolean> {
  const { rows } = await db.query<{ maybe: boolean }>(
    `SELECT (t.confirmed OR t.confirmed_at IS NOT NULL OR ${RECEIPT_SENT_SQL}) AS maybe
       FROM seller_transactions t JOIN order_items oi ON oi.id = t.order_item_id JOIN orders o ON o.id = oi.order_id
      WHERE t.order_item_id = $1`,
    [orderItemId],
  );
  return rows[0]?.maybe ?? false;
}

/** A sale that is called off before any money moved: it leaves the balance (and a COD fee already settled is credited back). */
async function cancelPayment(db: Db, c: Pick<CaseRow, "id" | "store_id" | "order_item_id">) {
  const tx = await lockTransaction(db, c.order_item_id);
  if (!tx || tx.status !== "active") return;
  await db.query("UPDATE seller_transactions SET status = 'cancelled', closed_at = now() WHERE id = $1", [tx.id]);
  if (tx.payout_id && tx.payment_method === "cod" && tx.fee_amount > 0) {
    await db.query("INSERT INTO seller_adjustments (store_id, case_id, amount, note) VALUES ($1, $2, $3, $4)", [
      c.store_id,
      c.id,
      tx.fee_amount,
      `Fee returned for cancelled order (${c.id})`,
    ]);
  }
}

/**
 * won.lk refunded the buyer: the payment line is closed as refunded and the seller bears the refund.
 *  - bank transfer, not paid out yet: won.lk still holds the money, so the line simply drops out of the balance;
 *  - already paid out: what the seller received is taken back (an adjustment in the next period);
 *  - cash on delivery, not paid out: the seller holds the cash, so the full amount is deducted.
 * A return's package-return cost (paid by the buyer) is refunded too, and deducted from the seller.
 */
async function refundPayment(db: Db, c: CaseRow): Promise<number> {
  const returnCost = c.kind === "return" ? (c.return_cost ?? 0) : 0;
  const refund = Math.round((c.item_amount + c.shipping_cost + returnCost) * 100) / 100;
  const tx = await lockTransaction(db, c.order_item_id);
  let deduction = returnCost;
  if (tx && tx.status === "active") {
    // Paying the refund means an admin found the buyer's money, even if the payment was never marked as received.
    await db.query(
      `UPDATE seller_transactions
          SET status = 'refunded', closed_at = now(), confirmed = (confirmed OR payment_method = 'bank_transfer'),
              confirmed_at = CASE WHEN payment_method = 'bank_transfer' THEN COALESCE(confirmed_at, now()) ELSE confirmed_at END
        WHERE id = $1`,
      [tx.id],
    );
    if (tx.payout_id) deduction += tx.amount - tx.fee_amount;
    else if (tx.payment_method === "cod") deduction += tx.amount;
  }
  deduction = Math.round(deduction * 100) / 100;
  if (deduction > 0) {
    await db.query("INSERT INTO seller_adjustments (store_id, case_id, amount, note) VALUES ($1, $2, $3, $4)", [
      c.store_id,
      c.id,
      -deduction,
      `Refund to the buyer (${c.id})`,
    ]);
  }
  await db.query(
    "UPDATE order_cases SET status = 'completed', resolution = 'refunded', refund_amount = $2, closed_at = now() WHERE id = $1",
    [c.id, refund],
  );
  if (c.kind === "cancel") await cancelOrderItem(db, c.order_item_id);
  return refund;
}

// ───────────────────────── Actions ─────────────────────────
function need(condition: boolean, message: string) {
  if (!condition) throw conflict(message);
}

/**
 * Seller "accept" / won.lk "approve": the buyer gets their money back (or, for a return, sends the package first).
 * Returns whether a refund follows (false when an order nobody paid for was simply cancelled).
 */
async function approve(db: Db, c: CaseRow, by: "seller" | "admin"): Promise<boolean> {
  const detailsLink = { label: "", href: caseLink("buyer", c) };
  const byWon = by === "admin";
  await db.query("UPDATE order_cases SET approved_by = $2 WHERE id = $1", [c.id, by]);

  if (c.kind === "return") {
    await db.query("UPDATE order_cases SET status = 'awaiting_return_shipment', dispatch_by = NULL WHERE id = $1", [c.id]);
    await sendWonMessage(
      { buyerId: c.buyer_id },
      {
        text: letter(
          "Buyer",
          `${byWon ? "The Won.lk team has" : "The seller has"} accepted your return request ${c.id} ("${c.title}") and agreed to issue a full refund.`,
          'To proceed with your refund, please click the "Apply for Return Refund" button below to view the return details and complete the refund application.',
          "Thank you for choosing Won.lk!",
        ),
        action: { ...detailsLink, label: "Apply for Return Refund" },
        orderId: c.order_id,
        caseId: c.id,
      },
      { type: "return", title: "Return accepted", body: c.id, link: caseLink("buyer", c) },
      db,
    );
    return true;
  }

  // A cancellation where no money moved (cash on delivery, or a bank transfer won.lk never received) completes at once.
  if (c.kind === "cancel") await lockTransaction(db, c.order_item_id);
  const nothingPaid = c.kind === "cancel" && (c.payment_method === "cod" || !(await mayHavePaid(db, c.order_item_id)));
  if (nothingPaid) {
    await cancelPayment(db, c);
    await cancelOrderItem(db, c.order_item_id);
    await db.query("UPDATE order_cases SET status = 'completed', resolution = 'cancelled', closed_at = now() WHERE id = $1", [c.id]);
    const who = byWon
      ? `The Won.lk team has reviewed and accepted your order cancellation request (${c.id})`
      : `The seller has accepted your order cancellation request (${c.id})`;
    const text =
      c.payment_method === "cod"
        ? letter(
            "Buyer",
            `${who} and approved a full refund.`,
            "Since this order was placed using the Cash on Delivery (COD) payment method, you do not need to submit any bank details or take any further action.",
            "Your order cancellation and refund process have been successfully completed.",
            "Thank you for your cooperation.",
          )
        : letter(
            "Buyer",
            `${who}.`,
            "Won.lk has not received a payment for this order, so there is nothing to refund and your cancellation is completed. If you did pay, please send us your payment receipt here.",
            "Thank you for your cooperation.",
          );
    await sendWonMessage(
      { buyerId: c.buyer_id },
      { text, action: { ...detailsLink, label: "See Order Cancellation Details" }, orderId: c.order_id, caseId: c.id },
      { type: "cancellation", title: "Order cancelled", body: `${c.order_id} · ${c.title}`, link: caseLink("buyer", c) },
      db,
    );
    return false;
  }

  await db.query("UPDATE order_cases SET status = 'awaiting_bank_details' WHERE id = $1", [c.id]);
  // Nothing more ships; the refund follows. A refunded package that was never sent is called off too (one that was sent stays as it is).
  if (c.kind === "cancel" || !(await lockShipped(db, c.order_item_id))) await cancelOrderItem(db, c.order_item_id);
  const text =
    c.kind === "cancel"
      ? byWon
        ? letter(
            "Buyer",
            `The Won.lk team has reviewed your order cancel request (${c.id}) and approved a full refund.`,
            "To proceed with your refund, please click Order cancel details below and submit your bank details.",
            "If you have any questions or need assistance, please feel free to contact us.",
          )
        : letter(
            "Buyer",
            `The seller has accepted your order cancellation request (${c.id}).`,
            "Please click See Order Cancellation Details to see your order cancellation details and submit your bank details for the refund.",
            "Thank you for your cooperation.",
          )
      : byWon
        ? letter(
            "Buyer",
            `The Won.lk team has reviewed your refund request (${c.id}) and approved a full refund.`,
            "To proceed with your refund, please click View Refund Details below or in your Buyer Overview and complete the refund application.",
            "If you have any questions or need assistance, please feel free to contact us.",
          )
        : letter(
            "Buyer",
            `The seller has issued your refund (${c.id}).`,
            "Please click View Refund Details below or in your Buyer Overview and submit your bank details so we can send your refund.",
          );
  const label = c.kind === "cancel" ? (byWon ? "Order cancel details" : "See Order Cancellation Details") : "View Refund Details";
  await sendWonMessage(
    { buyerId: c.buyer_id },
    { text, action: { ...detailsLink, label }, orderId: c.order_id, caseId: c.id },
    {
      type: c.kind === "cancel" ? "cancellation" : "refund",
      title: c.kind === "cancel" ? "Cancellation accepted" : byWon ? "The Won.lk team has approved your refund" : "The seller has issued your refund",
      body: c.kind === "cancel" ? "Submit your bank details to receive the refund." : `${c.id}: submit your bank details to receive it.`,
      link: caseLink("buyer", c),
    },
    db,
  );
  return true;
}

/** Once the seller's 48 hours are over the cancellation is won.lk's to decide: the seller can still accept it, not decline it. */
function needDeclinable(c: CaseRow) {
  need(c.kind === "cancel" && c.status === "open", "Only an open cancellation request can be declined.");
  need(
    c.seller_deadline === null || c.seller_deadline >= new Date(),
    "The 48 hours to respond have passed, so this request is now with the Won.lk Customer Support Team and can't be declined.",
  );
}

async function sellerAction(db: Db, c: CaseRow, input: CaseActionInput): Promise<{ conversationId?: string }> {
  switch (input.action) {
    case "accept":
      need(c.status === "open", "This request is no longer waiting for you.");
      await approve(db, c, "seller");
      return {};

    case "decline_shipped": {
      needDeclinable(c);
      // Same rule as shipping an order the normal way: a bank transfer ships only once won.lk has the money.
      const tx = await lockTransaction(db, c.order_item_id);
      need(
        c.payment_method === "cod" || Boolean(tx?.confirmed),
        "Won.lk has not received the buyer's payment yet, so this order can't be shipped. Accept the cancellation or message the buyer.",
      );
      await db.query(
        `INSERT INTO shipments (order_item_id, tracking_number, courier_name) VALUES ($1, $2, $3)
         ON CONFLICT (order_item_id) DO UPDATE SET tracking_number = EXCLUDED.tracking_number, courier_name = EXCLUDED.courier_name`,
        [c.order_item_id, input.trackingNumber, input.courierName],
      );
      await db.query("UPDATE orders SET status = 'shipped' WHERE id = $1 AND status = 'processing'", [c.order_id]);
      await db.query(
        "INSERT INTO order_events (order_id, type, occurred_on) VALUES ($1, 'handed_to_courier', $2) ON CONFLICT (order_id, type) DO NOTHING",
        [c.order_id, todayInColombo()],
      );
      await db.query(
        `UPDATE order_cases SET status = 'declined', resolution = 'declined_shipped', seller_tracking_number = $2,
                                seller_courier_name = $3, closed_at = now() WHERE id = $1`,
        [c.id, input.trackingNumber, input.courierName],
      );
      await sendWonMessage(
        { buyerId: c.buyer_id },
        {
          text: letter(
            "Buyer",
            `Your cancellation request (${c.id}) has been declined because the seller has already shipped your package.`,
            "Please find your tracking details below:",
            `Tracking Number: ${input.trackingNumber}\nCourier Name: ${input.courierName}`,
            "Thank you for your understanding.",
          ),
          action: { label: "See Order Cancellation Details", href: caseLink("buyer", c) },
          orderId: c.order_id,
          caseId: c.id,
        },
        { type: "cancellation", title: "Cancellation declined", body: "Your package has already been shipped.", link: caseLink("buyer", c) },
        db,
      );
      return {};
    }

    case "decline_message": {
      needDeclinable(c);
      await db.query("UPDATE order_cases SET status = 'declined', resolution = 'declined_message', closed_at = now() WHERE id = $1", [c.id]);
      const conversationId = await linkChat(db, c, "seller", `About your cancellation request ${c.id} for order ${c.order_id} ("${c.title}"):`);
      await notify(
        { userId: c.buyer_id, type: "cancellation", title: "Cancellation declined", body: "The seller sent you a message.", link: `/account/messages?c=${conversationId}` },
        db,
      );
      return { conversationId };
    }

    case "message_buyer": {
      need(c.kind === "refund" && c.status === "open" && !c.buyer_continued, "You can only issue the refund for this request now.");
      need(
        c.seller_deadline === null || c.seller_deadline >= new Date(),
        "The 3 days to respond have passed, so this request is now with the Won.lk Customer Support Team. You can still issue the refund.",
      );
      // A buyer who doesn't answer is taken to have the package, which can't be true of one that was never sent.
      need(c.tracking_number !== null, "Add the tracking details to the order before messaging the buyer about this request, or issue the refund.");
      await db.query(
        "UPDATE order_cases SET status = 'awaiting_buyer', buyer_deadline = now() + make_interval(hours => $2) WHERE id = $1",
        [c.id, BUYER_REPLY_HOURS],
      );
      const conversationId = await linkChat(db, c, "seller", `About your refund request ${c.id} for order ${c.order_id} ("${c.title}"):`);
      await sendWonMessage(
        { buyerId: c.buyer_id },
        {
          text: `The seller has sent you a message about your refund request ${c.id}. Please read it, then choose "Continue the refund process" or "I received the package" within 2 days. If you don't answer by then, we will consider the package received and close the request.`,
          action: { label: "View Refund Request", href: caseLink("buyer", c) },
          orderId: c.order_id,
          caseId: c.id,
        },
        { type: "refund", title: "The seller replied to your refund request", body: c.id, link: caseLink("buyer", c) },
        db,
      );
      return { conversationId };
    }

    case "rearrange": {
      need(c.kind === "return" && c.status === "open", "Only an open return request can be re-arranged.");
      need(
        !isEscalated(c),
        "The 3 days to respond have passed, so this request is now with the Won.lk Customer Support Team. You can still accept the return.",
      );
      // Counted from today (not the order date): the listing's longest handling time.
      const { rows } = await db.query<{ days: number }>(
        "SELECT COALESCE(max(p.handling_days_max), 0) AS days FROM order_items oi LEFT JOIN products p ON p.id = oi.product_id WHERE oi.id = $1",
        [c.order_item_id],
      );
      const dispatchBy = addDays(todayInColombo(), Math.max(1, rows[0]?.days ?? 1));
      await db.query("UPDATE order_cases SET status = 'rearranging', approved_by = 'seller', dispatch_by = $2 WHERE id = $1", [c.id, dispatchBy]);
      await sendWonMessage(
        { buyerId: c.buyer_id },
        {
          text: letter(
            "Buyer",
            `The seller has decided to re-arrange your package for return request ${c.id} ("${c.title}") instead of processing a return refund.`,
            `The seller will re-arrange the package and hand it over to the courier by ${slashDate(dispatchBy)}. This date is calculated from the seller's handling time. Once the package has been handed over, the seller will upload the new tracking details.`,
            "To view the re-arrangement details and the new tracking details, click See Re-arrange Return below.",
            "Thank you for your cooperation.",
          ),
          action: { label: "See Re-arrange Return", href: caseLink("buyer", c) },
          orderId: c.order_id,
          caseId: c.id,
        },
        { type: "return", title: "Your package will be re-arranged", body: `Expected dispatch: ${slashDate(dispatchBy)}`, link: caseLink("buyer", c) },
        db,
      );
      return {};
    }

    case "rearranged": {
      need(c.kind === "return" && c.status === "rearranging", "This return is not being re-arranged.");
      await db.query(
        `UPDATE order_cases SET status = 'completed', resolution = 'rearranged', seller_tracking_number = $2, seller_courier_name = $3,
                                closed_at = now() WHERE id = $1`,
        [c.id, input.trackingNumber, input.courierName],
      );
      await sendWonMessage(
        { buyerId: c.buyer_id },
        {
          text: letter(
            "Buyer",
            `Your re-arranged package for ${c.id} ("${c.title}") has been handed over to the courier.`,
            `Tracking number: ${input.trackingNumber}\nCourier: ${input.courierName}`,
            "Thank you for your patience.",
          ),
          action: { label: "See Re-arrange Return", href: caseLink("buyer", c) },
          orderId: c.order_id,
          caseId: c.id,
        },
        { type: "return", title: "Re-arranged package dispatched", body: c.id, link: caseLink("buyer", c) },
        db,
      );
      return {};
    }
    default:
      throw forbidden("Sellers can't do that.");
  }
}

async function buyerAction(db: Db, c: CaseRow, input: CaseActionInput): Promise<{ conversationId?: string }> {
  const toSeller = (text: string, title: string) =>
    sendWonMessage(
      { storeId: c.store_id },
      { text, action: { label: manageLabel(c.kind), href: caseLink("seller", c) }, orderId: c.order_id, caseId: c.id },
      { type: c.kind === "cancel" ? "cancellation" : c.kind, title, body: c.id, link: caseLink("seller", c) },
      db,
    );

  switch (input.action) {
    case "continue":
      need(
        c.kind === "refund" && (c.status === "awaiting_buyer" || (c.status === "open" && c.seller_messaged && !c.buyer_continued)),
        "This request is not waiting for your reply.",
      );
      // After a reply in the chat the seller's 3 days are already running, and continuing doesn't give them more.
      await db.query(
        `UPDATE order_cases SET status = 'open', buyer_continued = true, buyer_deadline = NULL,
                                seller_deadline = CASE WHEN status = 'open' THEN seller_deadline ELSE now() + make_interval(hours => $2) END
          WHERE id = $1`,
        [c.id, SELLER_RESPONSE_HOURS.refund],
      );
      await toSeller(
        `Buyer (${c.buyer_username}) wants to continue the refund process for ${c.id} ("${c.title}"). Please issue the refund within 3 days.`,
        "Buyer continued the refund request",
      );
      return {};

    case "received":
      need(c.kind === "refund" && (c.status === "open" || c.status === "awaiting_buyer"), "This request can no longer be closed this way.");
      await db.query("UPDATE order_cases SET status = 'closed', resolution = 'buyer_received', closed_at = now() WHERE id = $1", [c.id]);
      await markReceived(db, c.order_item_id);
      await toSeller(`Buyer (${c.buyer_username}) has received the package for ${c.id} ("${c.title}"). The request is closed.`, "Refund request closed");
      return {};

    case "return_shipment":
      need(c.kind === "return" && c.status === "awaiting_return_shipment", "This return is not waiting for the return shipment.");
      await db.query(
        `UPDATE order_cases SET status = 'awaiting_bank_details', return_tracking_number = $2, return_courier_name = $3, return_cost = $4
          WHERE id = $1`,
        [c.id, input.trackingNumber, input.courierName, input.returnCost],
      );
      await toSeller(
        `Buyer (${c.buyer_username}) has sent the return package for ${c.id} ("${c.title}").\nTracking number: ${input.trackingNumber}\nCourier: ${input.courierName}\nPackage return cost: ${formatCurrency(input.returnCost)}`,
        "Return package sent",
      );
      return {};

    case "bank_details":
      need(c.status === "awaiting_bank_details", "This request is not waiting for your bank details.");
      await db.query("UPDATE order_cases SET status = 'awaiting_admin_refund', bank_details_enc = $2 WHERE id = $1", [
        c.id,
        encryptBankDetails(input.bankDetails),
      ]);
      return {};

    case "cancel_request":
      need(c.kind === "return" && isActiveCase(c), "Only an open return request can be cancelled.");
      await db.query("UPDATE order_cases SET status = 'cancelled', resolution = 'buyer_cancelled', closed_at = now() WHERE id = $1", [c.id]);
      await toSeller(`Buyer (${c.buyer_username}) has cancelled return request ${c.id} ("${c.title}"). No further action is needed.`, "Return request cancelled");
      await notifyAdmins({ type: "return", title: "Return request cancelled", body: `${c.id} · ${c.title}`, link: caseLink("admin", c) }, db);
      return {};

    default:
      throw forbidden("Buyers can't do that.");
  }
}

async function adminAction(db: Db, c: CaseRow, input: CaseActionInput, session: Session): Promise<{ conversationId?: string }> {
  switch (input.action) {
    case "approve": {
      need(c.status === "open" || c.status === "rearranging", "This request is not waiting for the seller.");
      need(isEscalated(c), "The seller still has time to respond to this request.");
      const refundFollows = await approve(db, c, "admin");
      await sendWonMessage(
        { storeId: c.store_id },
        {
          text: `You did not ${c.status === "rearranging" ? "send the re-arranged package for" : "respond to"} ${c.id} ("${c.title}") in time, so the Won.lk team has reviewed it and approved the buyer's request. ${
            refundFollows
              ? "The refund will be deducted from your funds."
              : "The order is cancelled, so please do not ship it. Nothing is deducted from your funds."
          }`,
          action: { label: manageLabel(c.kind), href: caseLink("seller", c) },
          orderId: c.order_id,
          caseId: c.id,
        },
        { type: c.kind === "cancel" ? "cancellation" : c.kind, title: "Won.lk approved a request", body: c.id, link: caseLink("seller", c) },
        db,
      );
      break;
    }

    // The seller missed the 48 hours, but won.lk decides the order goes ahead (e.g. the package is already on its way).
    case "reject": {
      need(c.kind === "cancel" && c.status === "open", "Only an open cancellation request can be rejected.");
      need(c.seller_deadline !== null && c.seller_deadline < new Date(), "The seller still has time to respond to this request.");
      await db.query("UPDATE order_cases SET status = 'declined', resolution = 'declined_admin', closed_at = now() WHERE id = $1", [c.id]);
      await sendWonMessage(
        { buyerId: c.buyer_id },
        {
          text: letter(
            "Buyer",
            `The Won.lk team has reviewed your order cancellation request (${c.id}) and declined it, so your order ${c.order_id} continues as normal.`,
            `Reason: ${input.reason}`,
            "If you have any questions or need assistance, please feel free to contact us.",
            "Thank you for your understanding.",
          ),
          action: { label: "See Order Cancellation Details", href: caseLink("buyer", c) },
          orderId: c.order_id,
          caseId: c.id,
        },
        { type: "cancellation", title: "Cancellation declined", body: `${c.order_id} · ${c.title}`, link: caseLink("buyer", c) },
        db,
      );
      await sendWonMessage(
        { storeId: c.store_id },
        {
          text: letter(
            "Seller",
            `The Won.lk team has reviewed cancellation request ${c.id} ("${c.title}") and declined it, so order ${c.order_id} continues as normal and the payment is no longer on hold because of this request.`,
            `Reason: ${input.reason}`,
            "If you have already shipped the package, please upload the tracking details now.",
          ),
          action: { label: "Open order", href: `/seller/orders/${c.order_id}` },
          orderId: c.order_id,
          caseId: c.id,
        },
        { type: "cancellation", title: "Cancellation declined by Won.lk", body: c.id, link: `/seller/orders/${c.order_id}` },
        db,
      );
      await audit(session, "case.rejected", "order_case", c.id, { reason: input.reason }, db);
      break;
    }

    // A cancelled bank transfer whose receipt turned out not to match any money received: closed without a refund.
    case "payment_not_received": {
      need(
        c.kind === "cancel" && (c.status === "awaiting_bank_details" || c.status === "awaiting_admin_refund"),
        "This request is not waiting for a refund.",
      );
      const tx = await lockTransaction(db, c.order_item_id);
      need(tx !== null && !tx.confirmed, "This payment was marked as received, so the buyer must be refunded.");
      await cancelPayment(db, c);
      await db.query("UPDATE order_cases SET status = 'completed', resolution = 'cancelled', closed_at = now() WHERE id = $1", [c.id]);
      await sendWonMessage(
        { buyerId: c.buyer_id },
        {
          text: letter(
            "Buyer",
            `Your order is cancelled (${c.id}). We checked our bank account but could not find your payment for order ${c.order_id}, so there is no refund to send.`,
            "If you did pay, please send us your payment details here.",
          ),
          action: { label: "See Order Cancellation Details", href: caseLink("buyer", c) },
          orderId: c.order_id,
          caseId: c.id,
        },
        { type: "cancellation", title: "Order cancelled - payment not found", body: `${c.order_id} · ${c.title}`, link: caseLink("buyer", c) },
        db,
      );
      await sendWonMessage(
        { storeId: c.store_id },
        {
          text: `Cancellation ${c.id} ("${c.title}") is completed. Won.lk never received the buyer's payment, so nothing is deducted from your funds.`,
          action: { label: manageLabel(c.kind), href: caseLink("seller", c) },
          orderId: c.order_id,
          caseId: c.id,
        },
        { type: "cancellation", title: "Cancellation completed", body: c.id, link: caseLink("seller", c) },
        db,
      );
      await audit(session, "case.payment_not_received", "order_case", c.id, {}, db);
      break;
    }

    case "refund_issued": {
      need(c.status === "awaiting_admin_refund", "This request is not waiting for a refund.");
      const amount = await refundPayment(db, c);
      await sendWonMessage(
        { buyerId: c.buyer_id },
        {
          text:
            c.kind !== "return"
              ? letter(
                  "Buyer",
                  `We have successfully processed a full refund of ${formatCurrency(amount)} for your order ${c.order_id} (${c.id}). Refund Completed.`,
                  "If you experience any issues with the refund or have not received it, please contact us within 48 hours.",
                  "Thank you for your patience and understanding.",
                )
              : letter(
                  "Buyer",
                  `We have successfully processed a full refund for your order ${c.order_id} ("${c.title}"). Refund Completed.`,
                  "Please refer to the refund reference details provided below for your records.",
                  `Refund details\nReturn ID: ${c.id}\nBuyer name: ${adminBankDetails(c).bankDetails?.accountHolder ?? c.buyer_username}\nRefund amount: ${formatCurrency(amount)}`,
                  "If you experience any issues with the refund process or have not received your refund, please contact us within 48 hours. We are always happy to assist you.",
                  "Thank you for your patience and understanding.",
                ),
          action: { label: "View Details", href: caseLink("buyer", c) },
          orderId: c.order_id,
          caseId: c.id,
        },
        { type: c.kind === "cancel" ? "cancellation" : c.kind, title: "Refund completed", body: formatCurrency(amount), link: caseLink("buyer", c) },
        db,
      );
      await sendWonMessage(
        { storeId: c.store_id },
        {
          text: `Won.lk has refunded ${formatCurrency(amount)} to the buyer for ${c.id} ("${c.title}"). The refunded amount has been deducted from your funds.`,
          action: { label: "Open Payment Overview", href: "/seller/payments" },
          orderId: c.order_id,
          caseId: c.id,
        },
        { type: c.kind === "cancel" ? "cancellation" : c.kind, title: "Refund completed", body: c.id, link: caseLink("seller", c) },
        db,
      );
      await audit(session, "case.refunded", "order_case", c.id, { amount }, db);
      break;
    }
    default:
      throw forbidden("Admins can't do that.");
  }
  return {};
}

/** Applies one step to a case, as whoever the caller is in it. */
export async function caseAction(session: Session, id: string, input: CaseActionInput): Promise<{ conversationId?: string }> {
  let storeId = "";
  const result = await withTransaction(async (db) => {
    const c = await lockCase(db, id);
    storeId = c.store_id;
    const viewer = viewerOf(session, c);
    if (!viewer) throw notFound("Request not found.");
    if (viewer === "admin") return adminAction(db, c, input, session);
    if (viewer === "seller") return sellerAction(db, c, input);
    return buyerAction(db, c, input);
  });
  await balanceChanged(storeId);
  return result;
}

// ───────────────────────── Unpaid bank transfers ─────────────────────────
/**
 * Overdue lines that may be cancelled without anyone looking: the buyer never sent a receipt, and no admin ever marked the
 * payment as received. The others wait for an admin to choose "Mark as received" or "Not received".
 */
const AUTO_CANCEL_SQL = `${PAYMENT_OVERDUE_SQL} AND t.confirmed_at IS NULL AND NOT ${RECEIPT_SENT_SQL}`;

/** Cancels an unpaid bank-transfer line if `condition` still holds, and tells the buyer and the seller. False if it didn't. */
async function cancelUnpaidLine(
  db: Db,
  orderItemId: string,
  condition: string,
  text: { buyer: (order: string) => string; seller: (order: string) => string },
): Promise<boolean> {
  const { rows } = await db.query<{ store_id: string; order_id: string; title: string; buyer_id: string | null }>(
    `UPDATE seller_transactions t SET status = 'cancelled', closed_at = now()
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE t.order_item_id = $1 AND oi.id = t.order_item_id AND ${condition}
      RETURNING t.store_id, oi.order_id, oi.title, o.buyer_id`,
    [orderItemId],
  );
  const line = rows[0];
  if (!line) return false;
  await cancelOrderItem(db, orderItemId);
  const order = `order ${line.order_id} ("${line.title}")`;
  if (line.buyer_id) {
    await sendWonMessage(
      { buyerId: line.buyer_id },
      { text: text.buyer(order), orderId: line.order_id },
      { type: "order", title: "Order cancelled", body: `${line.order_id}: payment not received.` },
      db,
    );
  }
  await sendWonMessage(
    { storeId: line.store_id },
    { text: text.seller(order).replace(/^order/, "Order"), orderId: line.order_id },
    { type: "order", title: "Order cancelled", body: `${line.order_id}: payment not received.`, link: `/seller/orders/${line.order_id}` },
    db,
  );
  return true;
}

/** Admin "Not received": the buyer's 2 days are over and won.lk checked that the money never arrived, so the order is cancelled. */
export async function cancelNotReceived(session: Session, transactionId: string) {
  await withTransaction(async (db) => {
    const { rows } = await db.query<{ order_item_id: string }>("SELECT order_item_id FROM seller_transactions WHERE id = $1 FOR UPDATE", [transactionId]);
    if (!rows[0]) throw notFound("Transaction not found.");
    const cancelled = await cancelUnpaidLine(db, rows[0].order_item_id, PAYMENT_OVERDUE_SQL, {
      buyer: (order) =>
        `We checked our bank account but could not find your payment for ${order}, so it has been cancelled. If you did pay, please send us the details here.`,
      seller: (order) => `${order} was cancelled because the buyer's payment was not received. Please do not ship it.`,
    });
    if (!cancelled) throw conflict("Only an unpaid bank-transfer order that is more than 2 days old and not shipped can be cancelled as not received.");
    await audit(session, "payment.not_received", "seller_transaction", transactionId, {}, db);
  });
}

// ───────────────────────── Deadlines ─────────────────────────
let lastSweep = 0;
const SWEEP_EVERY_MS = 30_000;

/**
 * Applies the deadlines that change state (there is no job runner, so this runs at the start of busy requests, at most
 * every 30 seconds per server process):
 *  - a buyer who didn't answer the seller's message about a missing package within 2 days is taken to have received it,
 *    whether or not they had already applied for a refund;
 *  - bank-transfer order lines not paid within 2 days are cancelled, unless the buyer sent a receipt (an admin decides then).
 * Deadlines that only open an option (won.lk stepping in after the seller's deadline) are worked out when read.
 */
export async function runCaseSweeps({ force = false } = {}) {
  if (!force && Date.now() - lastSweep < SWEEP_EVERY_MS) return;
  lastSweep = Date.now();

  const silent = await query<{ id: string }>(
    "SELECT id FROM order_cases WHERE kind = 'refund' AND status = 'awaiting_buyer' AND buyer_deadline < now()",
  );
  for (const { id } of silent) {
    const storeId = await withTransaction(async (db) => {
      const c = await lockCase(db, id);
      if (c.status !== "awaiting_buyer" || !c.buyer_deadline || c.buyer_deadline >= new Date()) return null; // answered just now
      await db.query("UPDATE order_cases SET status = 'closed', resolution = 'auto_closed', closed_at = now() WHERE id = $1", [c.id]);
      await markReceived(db, c.order_item_id);
      await sendWonMessage(
        { buyerId: c.buyer_id },
        {
          text: `You did not reply about your refund request ${c.id} ("${c.title}") within 2 days, so we consider the package received and the request is closed.`,
          caseId: c.id,
          orderId: c.order_id,
        },
        { type: "refund", title: "Refund request closed", body: c.id, link: caseLink("buyer", c) },
        db,
      );
      await notify({ userId: c.owner_id, type: "refund", title: "Refund request closed", body: `${c.id}: the buyer did not reply.`, link: caseLink("seller", c) }, db);
      return c.store_id;
    });
    if (storeId) await balanceChanged(storeId);
  }

  const unanswered = await query<{ id: string }>("SELECT id FROM order_items WHERE not_received_reply_by < now()");
  for (const { id } of unanswered) {
    await withTransaction(async (db) => {
      const { rows } = await db.query<{ order_id: string; title: string; buyer_id: string; owner_id: string }>(
        `SELECT oi.order_id, oi.title, o.buyer_id, s.owner_id
           FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN stores s ON s.id = oi.store_id
          WHERE oi.id = $1 AND oi.not_received_reply_by < now() AND oi.cancelled_at IS NULL
            FOR UPDATE OF oi`,
        [id],
      );
      const line = rows[0];
      if (!line) return; // answered just now
      await markReceived(db, id);
      await sendWonMessage(
        { buyerId: line.buyer_id },
        {
          text: `You did not reply to the seller about order ${line.order_id} ("${line.title}") within 2 days, so we consider the package received.`,
          orderId: line.order_id,
        },
        { type: "refund", title: "Package considered received", body: `${line.order_id} · ${line.title}` },
        db,
      );
      await notify(
        { userId: line.owner_id, type: "refund", title: "Package considered received", body: `${line.order_id}: the buyer did not reply.`, link: `/seller/orders/${line.order_id}` },
        db,
      );
    });
  }

  const unpaid = await query<{ order_item_id: string }>(
    `SELECT t.order_item_id FROM seller_transactions t
       JOIN order_items oi ON oi.id = t.order_item_id
       JOIN orders o ON o.id = oi.order_id
      WHERE ${AUTO_CANCEL_SQL}`,
  );
  for (const { order_item_id } of unpaid) {
    await withTransaction((db) =>
      cancelUnpaidLine(db, order_item_id, AUTO_CANCEL_SQL, {
        buyer: (order) => `We did not receive your bank transfer for ${order} within 2 days, so it has been cancelled.`,
        seller: (order) => `${order} was cancelled because the buyer did not pay within 2 days. Please do not ship it.`,
      }),
    );
  }
}
