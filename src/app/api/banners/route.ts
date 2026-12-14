import { query } from "@/server/db";
import { ok, route } from "@/server/http";
import { BANNER_COLUMNS, BannerRow, toBanner } from "@/server/serializers";

export const GET = route(async () => {
  const rows = await query<BannerRow>(`SELECT ${BANNER_COLUMNS} FROM banners ORDER BY position, id`);
  return ok(rows.map(toBanner));
});
