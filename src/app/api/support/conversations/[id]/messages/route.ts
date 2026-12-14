import { NextResponse } from "next/server";
import { requireSession } from "@/server/auth";
import { queryOne } from "@/server/db";
import { forbidden, isUuid, notFound, parseBody, route } from "@/server/http";
import { notify } from "@/server/notifications";
import { messageSchema } from "@/server/validation";

/** Posts a message in a buyer's support thread, as that buyer or as the admin team. */
export const POST = route(async (req, ctx: RouteContext<"/api/support/conversations/[id]/messages">) => {
  const session = await requireSession(req);
  const { id } = await ctx.params;
  const input = await parseBody(req, messageSchema);
  if (!isUuid(id)) throw notFound("Conversation not found.");

  const conversation = await queryOne<{ buyer_id: string }>("SELECT buyer_id FROM conversations WHERE id = $1 AND store_id IS NULL", [id]);
  if (!conversation) throw notFound("Conversation not found.");

  const sender = session.role === "admin" ? "admin" : conversation.buyer_id === session.userId ? "buyer" : null;
  if (!sender) throw forbidden();

  // The order is attached only when it is this buyer's own order.
  const order = input.orderId
    ? await queryOne<{ id: string }>("SELECT id FROM orders WHERE id = $1 AND buyer_id = $2", [input.orderId.toUpperCase(), conversation.buyer_id])
    : null;

  const message = await queryOne<{ id: string; sender: string; text: string; images: string[]; timestamp: Date }>(
    `INSERT INTO messages (conversation_id, sender, text, images, order_id) VALUES ($1, $2, $3, $4, $5)
     RETURNING id, sender, text, images, created_at AS timestamp`,
    [id, sender, input.text, JSON.stringify(input.images), order?.id ?? null],
  );

  if (sender === "admin") {
    await notify({ userId: conversation.buyer_id, type: "message", title: "New message from Won.lk Support", link: "/account/messages?support=1" });
  }

  return NextResponse.json({ ...message, timestamp: message!.timestamp.toISOString() }, { status: 201 });
});
