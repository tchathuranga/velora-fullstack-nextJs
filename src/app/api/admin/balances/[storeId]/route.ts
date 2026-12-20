import { audit } from "@/server/audit";
import { requireAdmin } from "@/server/auth";
import { withTransaction } from "@/server/db";
import { isUuid, notFound, ok, parseBody, route } from "@/server/http";
import { negativeBalances, settleNegativeBalance } from "@/server/payments";
import { sendWonMessage } from "@/server/support";
import { balanceActionSchema } from "@/server/validation";

/**
 *   settled     "Received Negative Balance": the seller paid what they owed; the balance returns to zero.
 *   limit       "Limit Selling": the store's listings are hidden and can't be bought until reactivated.
 *   reactivate  "Reactivate Selling".
 */
export const POST = route(async (req, ctx: RouteContext<"/api/admin/balances/[storeId]">) => {
  const session = await requireAdmin(req);
  const { storeId } = await ctx.params;
  if (!isUuid(storeId)) throw notFound("Store not found.");
  const { action } = await parseBody(req, balanceActionSchema);

  await withTransaction(async (db) => {
    if (action === "settled") {
      const amount = await settleNegativeBalance(db, storeId);
      await audit(session, "balance.settled", "store", storeId, { amount }, db);
      return;
    }
    const limit = action === "limit";
    const { rowCount } = await db.query(
      `UPDATE stores SET selling_limited_at = CASE WHEN $2 THEN COALESCE(selling_limited_at, now()) END WHERE id = $1`,
      [storeId, limit],
    );
    if (rowCount === 0) throw notFound("Store not found.");
    await sendWonMessage(
      { storeId },
      {
        text: limit
          ? "Your selling has been limited because your negative balance was not settled within 7 days. Your listings are hidden until it is settled. Please open your Payment Overview and click Settle Negative Balance."
          : "Your selling has been reactivated. Your listings are visible to buyers again.",
        action: { label: "Open Payment Overview", href: "/seller/payments" },
      },
      { type: "payment", title: limit ? "Selling limited" : "Selling reactivated", link: "/seller/payments" },
      db,
    );
    await audit(session, limit ? "store.selling_limited" : "store.selling_reactivated", "store", storeId, {}, db);
  });

  return ok(await negativeBalances());
});
