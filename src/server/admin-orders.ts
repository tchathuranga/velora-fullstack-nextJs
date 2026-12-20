import type { z } from "zod";
import type {
  AdminOrderDetail,
  AdminOrderHistoryEntry,
  AdminOrderLine,
  AdminOrderStore,
  AdminOrdersPage,
  AdminOrderSummary,
  AdminOrderThread,
  OrderCase,
  SellerAdjustment,
} from "@/types";
import { casesOfOrder } from "./cases";
import { query, queryOne } from "./db";
import { loadOrders } from "./orders";
import { TRANSACTION_SELECT, TransactionRow, toTransaction } from "./serializers";
import type { adminOrdersQuerySchema } from "./validation";

/** Everything the admin's Orders pages show: the searchable list, and all the records connected to one order. */

const iso = (d: Date) => d.toISOString();
/** Makes % and _ in what the admin typed match literally. */
const likePattern = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;

// ───────────────────────── List ─────────────────────────
interface SummaryRow {
  id: string;
  created_at: Date;
  status: AdminOrderSummary["status"];
  buyer_id: string | null;
  buyer_username: string | null;
  buyer_name: string;
  total: number;
  payment_method: AdminOrderSummary["paymentMethod"];
  items: AdminOrderSummary["items"];
  stores: AdminOrderSummary["stores"];
  awaiting_payment: boolean;
  open_cases: number;
  reported: boolean;
}

export async function listAdminOrders(f: z.infer<typeof adminOrdersQuerySchema>): Promise<AdminOrdersPage> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (value: unknown) => `$${params.push(value)}`;

  // The dates are whole days in Sri Lanka, wherever the admin or the server is.
  if (f.from) where.push(`o.created_at >= (${add(f.from)}::date::timestamp AT TIME ZONE 'Asia/Colombo')`);
  if (f.to) where.push(`o.created_at < ((${add(f.to)}::date + 1)::timestamp AT TIME ZONE 'Asia/Colombo')`);
  if (f.buyerId) where.push(`o.buyer_id = ${add(f.buyerId)}`);
  if (f.storeId) where.push(`EXISTS (SELECT 1 FROM order_items x WHERE x.order_id = o.id AND x.store_id = ${add(f.storeId)})`);
  if (f.status) where.push(`o.status = ${add(f.status)}`);
  if (f.q) {
    const p = add(likePattern(f.q));
    const any = (...columns: string[]) => columns.map((c) => `${c} ILIKE ${p}`).join(" OR ");
    const matches = [
      any("o.id", "o.billing_full_name", "o.billing_street", "o.billing_city", "o.billing_phone1", "o.billing_phone2", "o.billing_email"),
      any("u.username", "u.name", "u.email"),
      `EXISTS (SELECT 1 FROM order_items x JOIN stores s ON s.id = x.store_id
                 LEFT JOIN shipments sh ON sh.order_item_id = x.id LEFT JOIN seller_transactions t ON t.order_item_id = x.id
                WHERE x.order_id = o.id AND (${any("x.title", "s.store_name", "sh.tracking_number", "t.id")}))`,
      // A cancellation's refund is also known by its own number (CNL-123 is refunded as REF-123).
      `EXISTS (SELECT 1 FROM order_cases c WHERE c.order_id = o.id AND (${any("c.id", "replace(c.id, 'CNL-', 'REF-')")}))`,
    ];
    // A phone number is found however its digits are grouped.
    const digits = f.q.replace(/\D/g, "");
    if (digits.length >= 7 && /^[\d\s+().-]+$/.test(f.q)) {
      const d = add(`%${digits}%`);
      matches.push(`regexp_replace(o.billing_phone1, '\\D', '', 'g') LIKE ${d} OR regexp_replace(o.billing_phone2, '\\D', '', 'g') LIKE ${d}`);
    }
    where.push(`(${matches.join(" OR ")})`);
  }

  const from = `FROM orders o LEFT JOIN users u ON u.id = o.buyer_id ${where.length ? `WHERE ${where.join(" AND ")}` : ""}`;
  const [rows, count] = await Promise.all([
    query<SummaryRow>(
      `SELECT o.id, o.created_at, o.status, o.buyer_id, u.username AS buyer_username, o.buyer_name, o.total, o.payment_method,
              COALESCE((SELECT jsonb_agg(jsonb_build_object('title', x.title, 'quantity', x.quantity) ORDER BY x.title, x.variation_id)
                          FROM order_items x WHERE x.order_id = o.id), '[]'::jsonb) AS items,
              COALESCE((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.store_name) ORDER BY s.store_name)
                          FROM stores s WHERE s.id IN (SELECT x.store_id FROM order_items x WHERE x.order_id = o.id)), '[]'::jsonb) AS stores,
              EXISTS (SELECT 1 FROM order_items x JOIN seller_transactions t ON t.order_item_id = x.id
                       WHERE x.order_id = o.id AND x.cancelled_at IS NULL AND t.payment_method = 'bank_transfer'
                         AND t.status = 'active' AND NOT t.confirmed) AS awaiting_payment,
              (SELECT count(*) FROM order_cases c
                WHERE c.order_id = o.id AND c.status NOT IN ('completed', 'declined', 'closed', 'cancelled')) AS open_cases,
              EXISTS (SELECT 1 FROM purchase_reports r JOIN order_items x ON x.id = r.order_item_id WHERE x.order_id = o.id) AS reported
         ${from}
        ORDER BY o.created_at DESC, o.id DESC
        LIMIT ${Number(f.limit)} OFFSET ${Number(f.offset)}`,
      params,
    ),
    queryOne<{ total: number }>(`SELECT count(*) AS total ${from}`, params),
  ]);

  return {
    total: count?.total ?? 0,
    items: rows.map((r) => ({
      id: r.id,
      createdAt: iso(r.created_at),
      status: r.status,
      ...(r.buyer_id ? { buyerId: r.buyer_id } : {}),
      buyerUsername: r.buyer_username ?? "guest",
      buyerName: r.buyer_name,
      total: r.total,
      paymentMethod: r.payment_method,
      items: r.items,
      stores: r.stores,
      awaitingPayment: r.awaiting_payment,
      openCases: r.open_cases,
      reported: r.reported,
    })),
  };
}

// ───────────────────────── One order ─────────────────────────
interface LineRow {
  id: string;
  product_slug: string | null;
  product_image: string | null;
  shipped_at: Date | null;
  tracking_updated_at: Date | null;
  not_received_at: Date | null;
  report_id: string | null;
  report_issue: string;
  report_at: Date;
  reviewed_at: Date | null;
  review_note: string;
  rating: number | null;
  comment: string;
  feedback_at: Date;
}

type PaymentRow = TransactionRow & {
  order_item_id: string;
  confirmed_at: Date | null;
  closed_at: Date | null;
  payout_kind: "payout" | "settlement" | null;
  paid_at: Date | null;
  received_at: Date | null;
};

interface AuditRow {
  action: string;
  actor_username: string;
  entity_id: string;
  details: Record<string, unknown>;
  created_at: Date;
}

/** All the records connected to one order, or null if there is no such order. */
export async function adminOrderDetail(id: string): Promise<AdminOrderDetail | null> {
  const [order] = await loadOrders("o.id = $1", [id]);
  if (!order) return null;
  const storeIds = [...new Set(order.items.map((i) => i.storeId))];

  const [buyer, stores, lines, payments, cases, adjustments, threads, audits] = await Promise.all([
    queryOne<{ id: string; username: string; name: string; email: string; status: "active" | "limited"; created_at: Date; order_count: number }>(
      `SELECT u.id, u.username, u.name, u.email, u.status, u.created_at, (SELECT count(*) FROM orders b WHERE b.buyer_id = u.id) AS order_count
         FROM orders o JOIN users u ON u.id = o.buyer_id WHERE o.id = $1`,
      [id],
    ),
    query<AdminOrderStore>(
      `SELECT id, slug, store_name AS "storeName", business_name AS "businessName", full_name AS "sellerName", telephone, email,
              address, city, status FROM stores WHERE id = ANY($1::uuid[]) ORDER BY store_name`,
      [storeIds],
    ),
    query<LineRow>(
      `SELECT oi.id, p.slug AS product_slug, p.images->>0 AS product_image, sh.shipped_at, sh.updated_at AS tracking_updated_at,
              oi.not_received_at, r.id AS report_id, r.issue AS report_issue, r.created_at AS report_at, r.reviewed_at, r.review_note,
              f.rating, f.comment, f.created_at AS feedback_at
         FROM order_items oi JOIN orders o ON o.id = oi.order_id
         LEFT JOIN products p ON p.id = oi.product_id
         LEFT JOIN shipments sh ON sh.order_item_id = oi.id
         LEFT JOIN purchase_reports r ON r.order_item_id = oi.id
         LEFT JOIN feedback f ON f.product_id = oi.product_id AND f.buyer_id = o.buyer_id
        WHERE oi.order_id = $1`,
      [id],
    ),
    query<PaymentRow>(
      `SELECT t.order_item_id, t.confirmed_at, t.closed_at, po.kind AS payout_kind, po.paid_at, po.received_at, ${TRANSACTION_SELECT}
         LEFT JOIN seller_payouts po ON po.id = t.payout_id WHERE oi.order_id = $1`,
      [id],
    ),
    casesOfOrder(id),
    query<{ id: string; store_id: string; case_id: string; amount: number; note: string; payout_id: string | null; created_at: Date }>(
      `SELECT a.id, a.store_id, a.case_id, a.amount, a.note, a.payout_id, a.created_at
         FROM seller_adjustments a JOIN order_cases c ON c.id = a.case_id WHERE c.order_id = $1 ORDER BY a.created_at`,
      [id],
    ),
    loadThreads(id, storeIds),
    query<AuditRow>(
      `SELECT action, actor_username, entity_id, details, created_at FROM audit_log
        WHERE (entity_type = 'seller_transaction' AND entity_id IN
                 (SELECT t.id FROM seller_transactions t JOIN order_items oi ON oi.id = t.order_item_id WHERE oi.order_id = $1))
           OR (entity_type = 'order_case' AND entity_id IN (SELECT c.id FROM order_cases c WHERE c.order_id = $1))
           OR (entity_type = 'purchase_report' AND entity_id IN
                 (SELECT r.id::text FROM purchase_reports r JOIN order_items oi ON oi.id = r.order_item_id WHERE oi.order_id = $1))
        ORDER BY created_at`,
      [id],
    ),
  ]);

  return {
    order,
    ...(buyer
      ? {
          buyer: {
            id: buyer.id,
            username: buyer.username,
            name: buyer.name,
            email: buyer.email,
            status: buyer.status,
            joinedAt: iso(buyer.created_at),
            orderCount: buyer.order_count,
          },
        }
      : {}),
    stores,
    lines: order.items.map((item): AdminOrderLine => {
      const l = lines.find((row) => row.id === item.id);
      const t = payments.find((row) => row.order_item_id === item.id);
      return {
        itemId: item.id,
        ...(l?.product_slug ? { productSlug: l.product_slug } : {}),
        ...(l?.product_image ? { productImage: l.product_image } : {}),
        ...(l?.shipped_at ? { shippedAt: iso(l.shipped_at) } : {}),
        ...(l?.tracking_updated_at ? { trackingUpdatedAt: iso(l.tracking_updated_at) } : {}),
        ...(l?.not_received_at ? { enquiryAt: iso(l.not_received_at) } : {}),
        ...(l?.report_id
          ? {
              report: {
                id: l.report_id,
                issue: l.report_issue,
                createdAt: iso(l.report_at),
                ...(l.reviewed_at ? { reviewedAt: iso(l.reviewed_at) } : {}),
                ...(l.review_note ? { reviewNote: l.review_note } : {}),
              },
            }
          : {}),
        ...(l?.rating ? { feedback: { rating: l.rating, comment: l.comment, createdAt: iso(l.feedback_at) } } : {}),
        ...(t
          ? {
              payment: {
                ...toTransaction(t),
                ...(t.confirmed_at ? { confirmedAt: iso(t.confirmed_at) } : {}),
                ...(t.closed_at ? { closedAt: iso(t.closed_at) } : {}),
                ...(t.paid_at && t.payout_kind
                  ? { payout: { kind: t.payout_kind, paidAt: iso(t.paid_at), ...(t.received_at ? { receivedAt: iso(t.received_at) } : {}) } }
                  : {}),
              },
            }
          : {}),
      };
    }),
    cases,
    adjustments: adjustments.map(
      (a): SellerAdjustment => ({
        id: a.id,
        storeId: a.store_id,
        caseId: a.case_id,
        amount: a.amount,
        note: a.note,
        ...(a.payout_id ? { payoutId: a.payout_id } : {}),
        createdAt: iso(a.created_at),
      }),
    ),
    threads,
    history: buildHistory(order, lines, payments, cases, audits),
  };
}

/**
 * The messages about an order:
 *  - buyer and seller: everything since the order was placed, except messages about another order;
 *  - with won.lk: the messages about this order or its requests, and (bank transfer) photos sent without choosing an order,
 *    which may be its payment receipt.
 */
async function loadThreads(orderId: string, storeIds: string[]): Promise<AdminOrderThread[]> {
  const rows = await query<{ id: string; kind: AdminOrderThread["kind"]; store_id: string | null; store_name: string | null; messages: AdminOrderThread["messages"] }>(
    `SELECT cv.id, cv.kind, cv.store_id, s.store_name,
            jsonb_agg(jsonb_build_object('id', m.id, 'sender', m.sender, 'text', m.text, 'images', m.images, 'timestamp', m.created_at)
                      || CASE WHEN m.case_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('caseId', m.case_id) END
                      ORDER BY m.created_at) AS messages
       FROM orders o
       JOIN conversations cv ON (cv.kind = 'store' AND cv.buyer_id = o.buyer_id AND cv.store_id = ANY($2::uuid[]))
                             OR (cv.kind = 'support' AND cv.buyer_id = o.buyer_id)
                             OR (cv.kind = 'seller_support' AND cv.store_id = ANY($2::uuid[]))
       JOIN messages m ON m.conversation_id = cv.id
       LEFT JOIN stores s ON s.id = cv.store_id
      WHERE o.id = $1
        AND (m.order_id = o.id
             OR m.case_id IN (SELECT c.id FROM order_cases c WHERE c.order_id = o.id)
             OR (m.order_id IS NULL AND m.created_at >= o.created_at
                 AND (cv.kind = 'store'
                      OR (cv.kind = 'support' AND o.payment_method = 'bank_transfer' AND m.sender = 'buyer' AND jsonb_array_length(m.images) > 0))))
      GROUP BY cv.id, cv.kind, cv.store_id, s.store_name
      ORDER BY array_position(ARRAY['store', 'support', 'seller_support'], cv.kind), s.store_name`,
    [orderId, storeIds],
  );
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    ...(r.store_id ? { storeId: r.store_id } : {}),
    ...(r.store_name ? { storeName: r.store_name } : {}),
    messages: r.messages,
  }));
}

const CASE_NAME = { cancel: "Cancellation", refund: "Refund", return: "Return" } as const;

const ADMIN_ACTION: Record<string, string> = {
  "payment.confirmed": "Payment marked as received",
  "payment.unconfirmed": "Payment marked as not received yet",
  "payment.not_received": "Cancelled: payment never received",
  "case.rejected": "Request rejected",
  "case.payment_not_received": "Request closed: payment not received",
  "case.refunded": "Refund issued",
  "report.reviewed": "Report reviewed",
  "report.reopened": "Report reopened",
};

/** What happened to the order, oldest first, put together from the dates on its records and the admins' audit log. */
function buildHistory(
  order: AdminOrderDetail["order"],
  lines: LineRow[],
  payments: PaymentRow[],
  cases: OrderCase[],
  audits: AuditRow[],
): AdminOrderHistoryEntry[] {
  const history: AdminOrderHistoryEntry[] = [{ at: order.createdAt, label: "Order placed", by: order.buyerUsername }];
  const add = (at: string | Date | null | undefined, label: string, detail?: string) => {
    if (at) history.push({ at: typeof at === "string" ? at : iso(at), label, ...(detail ? { detail } : {}) });
  };

  for (const item of order.items) {
    const l = lines.find((row) => row.id === item.id);
    add(l?.shipped_at, "Shipped", [item.title, item.courierName, item.trackingNumber].filter(Boolean).join(" · "));
    add(l?.not_received_at, "Buyer asked the seller about a missing package", item.title);
    if (l?.report_id) add(l.report_at, "Buyer reported the purchase", item.title);
    add(item.receivedConfirmedAt, "Package received", item.title);
    add(item.cancelledAt, "Item cancelled", item.title);
  }
  for (const t of payments) {
    // The audit log already has who marked the payment as received, and when.
    if (!audits.some((a) => a.entity_id === t.id && a.action === "payment.confirmed")) add(t.confirmed_at, "Payment received", t.product_title);
    const settled = t.payout_kind === "settlement";
    add(t.paid_at, settled ? "Settled with the seller's negative balance" : "Included in a payout to the seller", t.product_title);
    if (!settled) add(t.received_at, "Seller confirmed the payout", t.product_title);
  }
  for (const c of cases) {
    add(c.createdAt, `${CASE_NAME[c.kind]} requested`, `${c.id} · ${c.reason}`);
    add(c.closedAt, `${CASE_NAME[c.kind]} request closed`, c.id);
  }
  for (const a of audits) {
    const note = a.details.reason ?? a.details.note;
    history.push({
      at: iso(a.created_at),
      label: ADMIN_ACTION[a.action] ?? a.action,
      // A report's own id means nothing to a person.
      detail: [a.action.startsWith("report.") ? "" : a.entity_id, typeof note === "string" ? note : ""].filter(Boolean).join(" · "),
      by: `${a.actor_username} (admin)`,
    });
  }
  return history.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}
