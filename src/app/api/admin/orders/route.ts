import { listAdminOrders } from "@/server/admin-orders";
import { requireAdmin } from "@/server/auth";
import { runCaseSweeps } from "@/server/cases";
import { ok, route } from "@/server/http";
import { adminOrdersQuerySchema } from "@/server/validation";

/**
 * Every order, newest first, a page at a time: { items, total }.
 *   ?from= &to=            dates (YYYY-MM-DD, Sri Lanka time), both included
 *   ?q=                    order, request, transaction or tracking number; buyer, seller, product, phone, email, address
 *   ?buyerId= &storeId= &status= &limit= &offset=
 */
export const GET = route(async (req) => {
  await requireAdmin(req);
  const filters = adminOrdersQuerySchema.parse(Object.fromEntries(req.nextUrl.searchParams));
  await runCaseSweeps();
  return ok(await listAdminOrders(filters));
});
