import type { PoolClient } from "pg";
import { query } from "./db";

interface NewNotification {
  userId: string;
  type: "message" | "order" | "return" | "refund" | "cancellation" | "store" | "payment";
  title: string;
  body?: string;
  link?: string;
}

/**
 * Records a bell-icon notification. Pass `client` to make it part of an open transaction.
 * A burst of messages in one conversation refreshes the single unread notification instead of piling up new ones.
 */
export async function notify(n: NewNotification, client?: PoolClient) {
  const exec = async (text: string, params: unknown[]) => (client ? (await client.query(text, params)).rows : query(text, params));
  const params = [n.userId, n.type, n.title, n.body ?? "", n.link ?? ""];

  if (n.type === "message") {
    const refreshed = await exec(
      `UPDATE notifications SET title = $3, body = $4, created_at = now()
        WHERE user_id = $1 AND type = $2 AND link = $5 AND read_at IS NULL
        RETURNING id`,
      params,
    );
    if (refreshed.length > 0) return;
  }

  await exec("INSERT INTO notifications (user_id, type, title, body, link) VALUES ($1, $2, $3, $4, $5)", params);
}

/** Rings every admin's bell. As with `notify`, a burst of messages in one conversation keeps a single unread notification per admin. */
export async function notifyAdmins(n: Omit<NewNotification, "userId">, client?: PoolClient) {
  const text = `WITH refreshed AS (
       UPDATE notifications n SET title = $2, body = $3, created_at = now()
         FROM users u
        WHERE $1 = 'message' AND u.id = n.user_id AND u.role = 'admin' AND n.type = $1 AND n.link = $4 AND n.read_at IS NULL
       RETURNING n.user_id)
     INSERT INTO notifications (user_id, type, title, body, link)
     SELECT id, $1, $2, $3, $4 FROM users WHERE role = 'admin' AND id NOT IN (SELECT user_id FROM refreshed)`;
  const params = [n.type, n.title, n.body ?? "", n.link ?? ""];
  if (client) await client.query(text, params);
  else await query(text, params);
}

/** Tells the store's followers (except those who muted it) about these new listings, as long as buyers can see them. */
export async function notifyNewListings(storeId: string, productIds: string[], client: PoolClient) {
  await client.query(
    `INSERT INTO notifications (user_id, type, title, body, link)
     SELECT f.buyer_id, 'store', 'New from ' || s.store_name, p.title, '/product/' || p.slug
       FROM products p
       JOIN stores s ON s.id = p.store_id AND NOT s.vacation_mode AND s.selling_limited_at IS NULL
       JOIN store_follows f ON f.store_id = s.id AND f.notify
      WHERE p.store_id = $1 AND p.id = ANY($2::uuid[]) AND p.status = 'active'`,
    [storeId, productIds],
  );
}

const REQUEST_TITLES = { return: "Return request", refund: "Refund request", cancellation: "Cancellation request" } as const;

/**
 * Tells a seller a buyer opened a return, refund or cancellation request, as one short line that opens the request.
 * Call it when such a request is created (the storefront has no request flow yet).
 */
export function notifySellerRequest(kind: keyof typeof REQUEST_TITLES, sellerUserId: string, link: string, client?: PoolClient) {
  return notify({ userId: sellerUserId, type: kind, title: REQUEST_TITLES[kind], link }, client);
}
