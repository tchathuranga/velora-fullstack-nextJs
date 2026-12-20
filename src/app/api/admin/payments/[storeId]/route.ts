import { requireAdmin } from "@/server/auth";
import { isUuid, notFound, ok, route } from "@/server/http";
import { paymentOverview } from "@/server/payments";

/** One store's payments as the admin sees them: the two transaction tables, the balance and the payment history. */
export const GET = route(async (req, ctx: RouteContext<"/api/admin/payments/[storeId]">) => {
  await requireAdmin(req);
  const { storeId } = await ctx.params;
  if (!isUuid(storeId)) throw notFound("Store not found.");
  return ok(await paymentOverview(storeId));
});
