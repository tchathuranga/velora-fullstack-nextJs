import { requireAdmin } from "@/server/auth";
import { cancelNotReceived } from "@/server/cases";
import { ok, route } from "@/server/http";

/** "Not received": cancels a bank-transfer order the buyer did not pay for, e.g. after checking a receipt that has no payment behind it. */
export const POST = route(async (req, ctx: RouteContext<"/api/admin/transactions/[id]/not-received">) => {
  const session = await requireAdmin(req);
  const { id } = await ctx.params;
  await cancelNotReceived(session, id);
  return ok({ id, cancelled: true });
});
