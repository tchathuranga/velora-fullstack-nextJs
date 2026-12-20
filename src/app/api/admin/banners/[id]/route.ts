import { audit } from "@/server/audit";
import { requireAdmin } from "@/server/auth";
import { queryOne } from "@/server/db";
import { isUuid, notFound, ok, parseBody, route } from "@/server/http";
import { BANNER_COLUMNS, BannerRow, toBanner } from "@/server/serializers";
import { bannerUpdateSchema } from "@/server/validation";

export const PATCH = route(async (req, ctx: RouteContext<"/api/admin/banners/[id]">) => {
  await requireAdmin(req);
  const { id } = await ctx.params;
  const input = await parseBody(req, bannerUpdateSchema);
  if (!isUuid(id)) throw notFound("Banner not found.");

  // `imageUrl: null` clears the image; an omitted field is left unchanged.
  const row = await queryOne<BannerRow>(
    `UPDATE banners SET
       title     = COALESCE($2, title),
       subtitle  = COALESCE($3, subtitle),
       image_url = CASE WHEN $4::boolean THEN $5 ELSE image_url END,
       mobile_image_url = CASE WHEN $6::boolean THEN $7 ELSE mobile_image_url END
     WHERE id = $1 RETURNING ${BANNER_COLUMNS}`,
    [
      id,
      input.title ?? null,
      input.subtitle ?? null,
      input.imageUrl !== undefined,
      input.imageUrl ?? null,
      input.mobileImageUrl !== undefined,
      input.mobileImageUrl ?? null,
    ],
  );
  if (!row) throw notFound("Banner not found.");
  return ok(toBanner(row));
});

export const DELETE = route(async (req, ctx: RouteContext<"/api/admin/banners/[id]">) => {
  const session = await requireAdmin(req);
  const { id } = await ctx.params;
  if (!isUuid(id)) throw notFound("Banner not found.");
  const row = await queryOne<{ title: string }>("DELETE FROM banners WHERE id = $1 RETURNING title", [id]);
  if (!row) throw notFound("Banner not found.");
  await audit(session, "banner.deleted", "banner", id, { title: row.title });
  return ok({ ok: true });
});
