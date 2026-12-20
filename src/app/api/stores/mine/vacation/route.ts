import { requireSeller } from "@/server/auth";
import { queryOne, withTransaction } from "@/server/db";
import { ok, parseBody, route } from "@/server/http";
import { notifyNewListings } from "@/server/notifications";
import { STORE_SELECT, StoreRow, toStore } from "@/server/serializers";
import { vacationSchema } from "@/server/validation";

/**
 * Vacation Mode: while on, the store's listings are hidden from listings and search and can't be bought (they are kept,
 * not ended); buyers can still message the seller and are told the seller is on vacation. Turning it off restores them
 * and tells followers about the products that were listed in the meantime.
 */
export const PATCH = route(async (req) => {
  const session = await requireSeller(req);
  const { vacationMode } = await parseBody(req, vacationSchema);
  await withTransaction(async (client) => {
    await client.query("UPDATE stores SET vacation_mode = $2 WHERE id = $1", [session.storeId, vacationMode]);
    if (vacationMode) return;
    const { rows } = await client.query<{ id: string }>(
      "UPDATE products SET announce_after_vacation = false WHERE store_id = $1 AND announce_after_vacation RETURNING id",
      [session.storeId],
    );
    if (rows.length > 0) await notifyNewListings(session.storeId, rows.map((r) => r.id), client);
  });
  const row = await queryOne<StoreRow>(`SELECT ${STORE_SELECT} FROM stores s WHERE s.id = $1`, [session.storeId]);
  return ok({ store: toStore(row!, true) });
});
