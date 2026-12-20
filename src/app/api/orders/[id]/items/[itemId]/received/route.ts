import { requireBuyer } from "@/server/auth";
import { queryOne } from "@/server/db";
import { conflict, isUuid, notFound, ok, route } from "@/server/http";

/** "I received the package": the buyer confirms delivery, which closes off a refund request for an item not received. */
export const POST = route(async (req, ctx: RouteContext<"/api/orders/[id]/items/[itemId]/received">) => {
  const session = await requireBuyer(req);
  const { id, itemId } = await ctx.params;
  if (!isUuid(itemId)) throw notFound("Order item not found.");
  const item = await queryOne<{ received_confirmed_at: Date | null; active: boolean }>(
    `SELECT oi.received_confirmed_at,
            EXISTS (SELECT 1 FROM order_cases c WHERE c.order_item_id = oi.id AND c.kind = 'refund'
                       AND c.status NOT IN ('completed', 'declined', 'closed', 'cancelled')) AS active
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE oi.id = $1 AND o.id = $2 AND o.buyer_id = $3`,
    [itemId, id.toUpperCase(), session.userId],
  );
  if (!item) throw notFound("Order item not found.");
  if (item.active) throw conflict("You have an open refund request for this item - answer it from the request page.");
  await queryOne("UPDATE order_items SET received_confirmed_at = COALESCE(received_confirmed_at, now()) WHERE id = $1 RETURNING id", [itemId]);
  return ok({ received: true });
});
