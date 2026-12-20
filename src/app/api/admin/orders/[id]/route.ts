import { adminOrderDetail } from "@/server/admin-orders";
import { requireAdmin } from "@/server/auth";
import { runCaseSweeps } from "@/server/cases";
import { notFound, ok, route } from "@/server/http";

/** One order with everything connected to it: buyer, sellers, payments, requests, reports, messages and history. */
export const GET = route(async (req, ctx: RouteContext<"/api/admin/orders/[id]">) => {
  await requireAdmin(req);
  const { id } = await ctx.params;
  await runCaseSweeps();
  const detail = await adminOrderDetail(id.toUpperCase());
  if (!detail) throw notFound("Order not found.");
  return ok(detail);
});
