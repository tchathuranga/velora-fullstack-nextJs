import { audit } from "@/server/audit";
import { requireAdmin } from "@/server/auth";
import { withTransaction } from "@/server/db";
import { isUuid, notFound, ok, parseBody, route } from "@/server/http";
import { reviewReportSchema } from "@/server/validation";

/** Marks a reported purchase as reviewed (with a note on what was done about it), or puts it back to be reviewed. */
export const PATCH = route(async (req, ctx: RouteContext<"/api/admin/reports/[id]">) => {
  const session = await requireAdmin(req);
  const { id } = await ctx.params;
  if (!isUuid(id)) throw notFound("Report not found.");
  const { reviewed, note } = await parseBody(req, reviewReportSchema);
  await withTransaction(async (db) => {
    const { rowCount } = await db.query(
      "UPDATE purchase_reports SET reviewed_at = CASE WHEN $2 THEN COALESCE(reviewed_at, now()) END, review_note = $3 WHERE id = $1",
      [id, reviewed, note],
    );
    if (!rowCount) throw notFound("Report not found.");
    await audit(session, reviewed ? "report.reviewed" : "report.reopened", "purchase_report", id, { note }, db);
  });
  return ok({ reviewed });
});
