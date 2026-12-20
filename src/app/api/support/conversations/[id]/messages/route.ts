import { NextResponse } from "next/server";
import { requireSession } from "@/server/auth";
import { queryOne } from "@/server/db";
import { forbidden, isUuid, notFound, parseBody, route } from "@/server/http";
import { notify, notifyAdmins } from "@/server/notifications";
import { messageSchema } from "@/server/validation";

/** Posts a message in a buyer's or a seller's thread with won.lk, as that buyer / seller or as the admin team. */
export const POST = route(async (req, ctx: RouteContext<"/api/support/conversations/[id]/messages">) => {
  const session = await requireSession(req);
  const { id } = await ctx.params;
  const input = await parseBody(req, messageSchema);
  if (!isUuid(id)) throw notFound("Conversation not found.");

  const conversation = await queryOne<{
    buyer_id: string;
    store_id: string | null;
    kind: "support" | "seller_support";
    owner_id: string | null;
    store_name: string | null;
  }>(
    `SELECT c.buyer_id, c.store_id, c.kind, s.owner_id, s.store_name FROM conversations c LEFT JOIN stores s ON s.id = c.store_id
      WHERE c.id = $1 AND c.kind IN ('support', 'seller_support')`,
    [id],
  );
  if (!conversation) throw notFound("Conversation not found.");
  const sellerThread = conversation.kind === "seller_support";

  const sender =
    session.role === "admin"
      ? "admin"
      : sellerThread
        ? session.storeId === conversation.store_id
          ? "seller"
          : null
        : conversation.buyer_id === session.userId
          ? "buyer"
          : null;
  if (!sender) throw forbidden();

  // An order is attached only when it is this buyer's own order / contains this seller's items.
  const order = input.orderId
    ? sellerThread
      ? await queryOne<{ id: string }>(
          "SELECT o.id FROM orders o WHERE o.id = $1 AND EXISTS (SELECT 1 FROM order_items x WHERE x.order_id = o.id AND x.store_id = $2)",
          [input.orderId.toUpperCase(), conversation.store_id],
        )
      : await queryOne<{ id: string }>("SELECT id FROM orders WHERE id = $1 AND buyer_id = $2", [input.orderId.toUpperCase(), conversation.buyer_id])
    : null;

  const message = await queryOne<{ id: string; sender: string; text: string; images: string[]; timestamp: Date }>(
    `INSERT INTO messages (conversation_id, sender, text, images, order_id) VALUES ($1, $2, $3, $4, $5)
     RETURNING id, sender, text, images, created_at AS timestamp`,
    [id, sender, input.text, JSON.stringify(input.images), order?.id ?? null],
  );

  if (sender === "admin") {
    await notify({
      userId: sellerThread ? conversation.owner_id! : conversation.buyer_id,
      type: "message",
      title: "New message from Won.lk Support",
      link: sellerThread ? "/seller/messages?support=1" : "/account/messages?support=1",
    });
  } else {
    await notifyAdmins({
      type: "message",
      title: `New message from ${sellerThread ? (conversation.store_name ?? session.username) : session.username}`,
      link: `/admin/messages?tab=${sellerThread ? "seller" : "buyer"}&c=${id}`,
    });
  }

  return NextResponse.json({ ...message, timestamp: message!.timestamp.toISOString() }, { status: 201 });
});
