import { requireBuyer } from "@/server/auth";
import { query } from "@/server/db";
import { ok, route } from "@/server/http";
import type { FollowedStore } from "@/types";

/** The stores the signed-in buyer follows. */
export const GET = route(async (req) => {
  const session = await requireBuyer(req);
  const rows = await query<{ store_id: string; slug: string; store_name: string; profile_image_url: string | null; vacation_mode: boolean; notify: boolean; created_at: Date }>(
    `SELECT f.store_id, s.slug, s.store_name, s.profile_image_url, s.vacation_mode, f.notify, f.created_at
       FROM store_follows f JOIN stores s ON s.id = f.store_id AND s.status = 'active'
      WHERE f.buyer_id = $1 ORDER BY f.created_at DESC`,
    [session.userId],
  );
  return ok(
    rows.map(
      (r): FollowedStore => ({
        storeId: r.store_id,
        slug: r.slug,
        storeName: r.store_name,
        ...(r.profile_image_url ? { profileImage: r.profile_image_url } : {}),
        vacationMode: r.vacation_mode,
        notify: r.notify,
        followedAt: r.created_at.toISOString(),
      }),
    ),
  );
});
