import { requireBuyer } from "@/server/auth";
import { startEnquiry } from "@/server/cases";
import { isUuid, notFound, ok, route } from "@/server/http";

/** "Message to seller" about a package that hasn't arrived: opens the chat, which then offers the refund and "received" options. */
export const POST = route(async (req, ctx: RouteContext<"/api/orders/[id]/items/[itemId]/enquiry">) => {
  const session = await requireBuyer(req);
  const { id, itemId } = await ctx.params;
  if (!isUuid(itemId)) throw notFound("Order item not found.");
  return ok({ conversationId: await startEnquiry(session, id.toUpperCase(), itemId) });
});
