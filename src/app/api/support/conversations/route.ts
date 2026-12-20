import { NextResponse } from "next/server";
import { requireSession } from "@/server/auth";
import { query, queryOne } from "@/server/db";
import { badRequest, forbidden, isUuid, notFound, ok, route } from "@/server/http";
import { ConversationRow, SUPPORT_SELECT, toSupportConversation } from "@/server/serializers";
import { buyerSupportThread, sellerSupportThread } from "@/server/support";

const LATEST = "ORDER BY COALESCE((SELECT max(m.created_at) FROM messages m WHERE m.conversation_id = c.id), c.created_at) DESC";

/**
 * The won.lk admin message center.
 *  - Admin: every buyer's and seller's thread that has messages (\`party\` says which), most recently active first.
 *  - Seller (?as=seller): their store's thread with the won.lk team ("Message to Won").
 *  - Buyer: their own thread (an empty list until they have written, or called POST).
 */
export const GET = route(async (req) => {
  const session = await requireSession(req);
  if (session.role === "admin") {
    const rows = await query<ConversationRow>(
      `SELECT ${SUPPORT_SELECT} WHERE c.kind IN ('support', 'seller_support')
          AND EXISTS (SELECT 1 FROM messages x WHERE x.conversation_id = c.id) ${LATEST}`,
    );
    return ok(rows.map(toSupportConversation));
  }
  if (req.nextUrl.searchParams.get("as") === "seller") {
    if (!session.storeId) throw forbidden("Only approved sellers can message won.lk as a store.");
    const rows = await query<ConversationRow>(`SELECT ${SUPPORT_SELECT} WHERE c.kind = 'seller_support' AND c.store_id = $1`, [session.storeId]);
    return ok(rows.map(toSupportConversation));
  }
  const rows = await query<ConversationRow>(`SELECT ${SUPPORT_SELECT} WHERE c.kind = 'support' AND c.buyer_id = $1 ${LATEST}`, [session.userId]);
  return ok(rows.map(toSupportConversation));
});

/**
 * A buyer (e.g. from "Send Payment Details") or, with ?as=seller, a seller opens (or finds) their thread with won.lk.
 * An admin opens a buyer's (?buyerId=) or a store's (?storeId=) thread to write to them first.
 */
export const POST = route(async (req) => {
  const session = await requireSession(req);
  const sp = req.nextUrl.searchParams;
  let id: string;
  if (session.role === "admin") {
    const buyerId = sp.get("buyerId");
    const storeId = sp.get("storeId");
    if (buyerId && isUuid(buyerId)) {
      const buyer = await queryOne("SELECT 1 FROM users WHERE id = $1 AND role = 'buyer'", [buyerId]);
      if (!buyer) throw notFound("Buyer not found.");
      id = await buyerSupportThread(buyerId);
    } else if (storeId && isUuid(storeId)) {
      const store = await queryOne("SELECT 1 FROM stores WHERE id = $1", [storeId]);
      if (!store) throw notFound("Store not found.");
      id = await sellerSupportThread(storeId);
    } else {
      throw badRequest("Choose the buyer or store to message.");
    }
  } else if (sp.get("as") === "seller") {
    if (!session.storeId) throw forbidden("Only approved sellers can message won.lk as a store.");
    id = await sellerSupportThread(session.storeId);
  } else {
    id = await buyerSupportThread(session.userId);
  }
  const row = await queryOne<ConversationRow>(`SELECT ${SUPPORT_SELECT} WHERE c.id = $1`, [id]);
  return NextResponse.json(toSupportConversation(row!), { status: 201 });
});
