import { requireAdmin } from "@/server/auth";
import { audit } from "@/server/audit";
import { withTransaction } from "@/server/db";
import { badRequest, conflict, notFound, ok, parseBody, route } from "@/server/http";
import { balanceChanged } from "@/server/payments";
import { sendWonMessage } from "@/server/support";
import { transactionConfirmSchema } from "@/server/validation";

/**
 * "Mark as received" on a bank-transfer payment (or undo it before it is paid out). Once won.lk has the buyer's money the
 * seller is told they can ship, and the order's delivery address becomes visible to them.
 * Undoing keeps confirmed_at: a payment that was ever marked as received is never cancelled automatically (see runCaseSweeps).
 */
export const PATCH = route(async (req, ctx: RouteContext<"/api/admin/transactions/[id]">) => {
  const session = await requireAdmin(req);
  const { id } = await ctx.params;
  const { confirmed } = await parseBody(req, transactionConfirmSchema);

  const storeId = await withTransaction(async (db) => {
    const { rows } = await db.query<{ payout_id: string | null; payment_method: string; status: string; confirmed: boolean; store_id: string; order_id: string; title: string; cancelled_at: Date | null }>(
      `SELECT t.payout_id, t.payment_method, t.status, t.confirmed, t.store_id, oi.order_id, oi.title, oi.cancelled_at
         FROM seller_transactions t JOIN order_items oi ON oi.id = t.order_item_id WHERE t.id = $1 FOR UPDATE OF t`,
      [id],
    );
    const tx = rows[0];
    if (!tx) throw notFound("Transaction not found.");
    if (tx.payment_method !== "bank_transfer") throw badRequest("Only bank-transfer payments are marked as received; cash on delivery is paid to the seller.");
    if (tx.status !== "active") throw conflict("This order was cancelled or refunded.");
    if (tx.payout_id && !confirmed) throw conflict("This payment has already been paid out to the seller, so it can't be marked as not received.");
    if (tx.confirmed === confirmed) return null;

    await db.query("UPDATE seller_transactions SET confirmed = $2, confirmed_at = CASE WHEN $2 THEN now() ELSE confirmed_at END WHERE id = $1", [id, confirmed]);
    if (confirmed && !tx.cancelled_at) {
      await sendWonMessage(
        { storeId: tx.store_id },
        {
          text: `Won.lk has received the buyer's payment for order ${tx.order_id} ("${tx.title}"). You can now see the delivery address and ship the order.`,
          action: { label: "Open order", href: `/seller/orders/${tx.order_id}` },
          orderId: tx.order_id,
        },
        { type: "order", title: "Payment received - ready to ship", body: tx.order_id, link: `/seller/orders/${tx.order_id}` },
        db,
      );
    }
    await audit(session, confirmed ? "payment.confirmed" : "payment.unconfirmed", "seller_transaction", id, {}, db);
    return tx.store_id;
  });
  if (storeId) await balanceChanged(storeId);
  return ok({ id, confirmed });
});
