import { requireSeller } from "@/server/auth";
import { withTransaction } from "@/server/db";
import { isUuid, notFound, ok, route } from "@/server/http";
import { confirmPayoutReceived, paymentOverview } from "@/server/payments";

/** The seller confirms a payout reached their bank account ("Mark as received"); the period moves to Payment History. */
export const POST = route(async (req, ctx: RouteContext<"/api/seller/payouts/[id]/received">) => {
  const session = await requireSeller(req);
  const { id } = await ctx.params;
  if (!isUuid(id)) throw notFound("Payout not found.");
  const result = await withTransaction((db) => confirmPayoutReceived(db, session.storeId, id));
  return ok({ ...result, overview: await paymentOverview(session.storeId) });
});
