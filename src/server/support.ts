import type { PoolClient } from "pg";
import type { MessageAction } from "@/types";
import { query } from "./db";
import { notify } from "./notifications";

type Db = Pick<PoolClient, "query">;

const exec = async <T>(db: Db | undefined, text: string, params: unknown[]): Promise<T[]> =>
  db ? ((await db.query(text, params)).rows as T[]) : query(text, params) as Promise<T[]>;

/** The buyer's single thread with the won.lk team, created on first use. */
export async function buyerSupportThread(buyerId: string, db?: Db): Promise<string> {
  const rows = await exec<{ id: string }>(
    db,
    `INSERT INTO conversations (buyer_id, store_id, kind) VALUES ($1, NULL, 'support')
     ON CONFLICT (buyer_id) WHERE store_id IS NULL DO UPDATE SET buyer_id = EXCLUDED.buyer_id RETURNING id`,
    [buyerId],
  );
  return rows[0].id;
}

/** The store's single thread with the won.lk team ("Message to Won"), created on first use. */
export async function sellerSupportThread(storeId: string, db?: Db): Promise<string> {
  const rows = await exec<{ id: string }>(
    db,
    `INSERT INTO conversations (buyer_id, store_id, kind)
     SELECT owner_id, id, 'seller_support' FROM stores WHERE id = $1
     ON CONFLICT (store_id) WHERE kind = 'seller_support' DO UPDATE SET buyer_id = EXCLUDED.buyer_id RETURNING id`,
    [storeId],
  );
  if (!rows[0]) throw new Error(`Store ${storeId} not found`);
  return rows[0].id;
}

export interface WonMessage {
  text: string;
  action?: MessageAction;
  orderId?: string;
  caseId?: string;
}

export interface WonNotification {
  type: "message" | "order" | "return" | "refund" | "cancellation" | "store" | "payment";
  title: string;
  body?: string;
  /** Defaults to the recipient's won.lk thread. */
  link?: string;
}

/**
 * Sends a message "from Won.lk" into a buyer's or a store's thread with the admin team, with a bell notification.
 * Pass the transaction's client to make it part of the change it reports.
 */
export async function sendWonMessage(to: { buyerId: string } | { storeId: string }, message: WonMessage, notification: WonNotification, db?: Db) {
  const toBuyer = "buyerId" in to;
  const threadId = toBuyer ? await buyerSupportThread(to.buyerId, db) : await sellerSupportThread(to.storeId, db);
  await exec(
    db,
    `INSERT INTO messages (conversation_id, sender, text, order_id, action, case_id) VALUES ($1, 'admin', $2, $3, $4, $5)`,
    [threadId, message.text, message.orderId ?? null, message.action ? JSON.stringify(message.action) : null, message.caseId ?? null],
  );

  const userId = toBuyer
    ? to.buyerId
    : (await exec<{ owner_id: string }>(db, "SELECT owner_id FROM stores WHERE id = $1", [to.storeId]))[0].owner_id;
  const link = notification.link ?? (toBuyer ? "/account/messages?support=1" : "/seller/messages?support=1");
  const client = db as PoolClient | undefined;
  await notify({ userId, type: notification.type, title: notification.title, body: notification.body, link }, client);
}
