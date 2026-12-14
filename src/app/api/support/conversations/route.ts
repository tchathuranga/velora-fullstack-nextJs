import { NextResponse } from "next/server";
import { requireSession } from "@/server/auth";
import { query, queryOne } from "@/server/db";
import { forbidden, ok, route } from "@/server/http";
import { ConversationRow, SUPPORT_SELECT, toSupportConversation } from "@/server/serializers";

/**
 * The won.lk admin message center.
 *  - Admin: every buyer's support thread that has messages, most recently active first.
 *  - Buyer: their own support thread (an empty list until they have written, or called POST).
 */
export const GET = route(async (req) => {
  const session = await requireSession(req);
  const admin = session.role === "admin";
  const rows = await query<ConversationRow>(
    `SELECT ${SUPPORT_SELECT} WHERE c.store_id IS NULL ${admin ? "AND EXISTS (SELECT 1 FROM messages x WHERE x.conversation_id = c.id)" : "AND c.buyer_id = $1"}
      ORDER BY COALESCE((SELECT max(m.created_at) FROM messages m WHERE m.conversation_id = c.id), c.created_at) DESC`,
    admin ? [] : [session.userId],
  );
  return ok(rows.map(toSupportConversation));
});

/** A buyer opens (or finds) their support thread, e.g. from "Send Payment Details". */
export const POST = route(async (req) => {
  const session = await requireSession(req);
  if (session.role === "admin") throw forbidden("Admin accounts can't use buyer features.");

  const created = await queryOne<{ id: string }>(
    `INSERT INTO conversations (buyer_id, store_id) VALUES ($1, NULL)
     ON CONFLICT (buyer_id) WHERE store_id IS NULL DO UPDATE SET buyer_id = EXCLUDED.buyer_id RETURNING id`,
    [session.userId],
  );
  const row = await queryOne<ConversationRow>(`SELECT ${SUPPORT_SELECT} WHERE c.id = $1`, [created!.id]);
  return NextResponse.json(toSupportConversation(row!), { status: 201 });
});
