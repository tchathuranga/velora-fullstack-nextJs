import { requireSeller } from "@/server/auth";
import { queryOne } from "@/server/db";
import { ok, parseBody, route } from "@/server/http";
import { STORE_SELECT, StoreRow, toStore } from "@/server/serializers";
import { vacationSchema } from "@/server/validation";

/**
 * Vacation Mode: while on, the store's listings are hidden from listings and search and can't be bought (they are kept,
 * not ended); buyers can still message the seller and are told the seller is on vacation. Turning it off restores them.
 */
export const PATCH = route(async (req) => {
  const session = await requireSeller(req);
  const { vacationMode } = await parseBody(req, vacationSchema);
  await queryOne("UPDATE stores SET vacation_mode = $2 WHERE id = $1 RETURNING id", [session.storeId, vacationMode]);
  const row = await queryOne<StoreRow>(`SELECT ${STORE_SELECT} FROM stores s WHERE s.id = $1`, [session.storeId]);
  return ok({ store: toStore(row!, true) });
});
