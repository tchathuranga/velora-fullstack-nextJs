import { audit } from "@/server/audit";
import { requireAdmin } from "@/server/auth";
import { queryOne, withTransaction } from "@/server/db";
import { isUuid, notFound, ok, parseBody, route } from "@/server/http";
import { notify } from "@/server/notifications";
import { STORE_SELECT, StoreRow, toStore } from "@/server/serializers";
import { storeStatusSchema } from "@/server/validation";

const STATUS_TITLES = {
  active: "Your store is approved",
  rejected: "Your store application was declined",
  limited: "Your store access is limited",
  under_review: "Your store is under review",
} as const;

/** Approve / decline / limit a seller's store. The seller hears about it on their bell, once per change. */
export const PATCH = route(async (req, ctx: RouteContext<"/api/admin/stores/[id]">) => {
  const session = await requireAdmin(req);
  const { id } = await ctx.params;
  const { status } = await parseBody(req, storeStatusSchema);
  if (!isUuid(id)) throw notFound("Store not found.");

  await withTransaction(async (client) => {
    // Locked, so two admins clicking at once can't both see the old status and tell the seller twice.
    const { rows } = await client.query<{ status: keyof typeof STATUS_TITLES; owner_id: string; store_name: string }>(
      "SELECT status, owner_id, store_name FROM stores WHERE id = $1 FOR UPDATE",
      [id],
    );
    if (rows.length === 0) throw notFound("Store not found.");
    const [store] = rows;
    await client.query("UPDATE stores SET status = $2 WHERE id = $1", [id, status]);
    await audit(session, "store.status_changed", "store", id, { status }, client);
    if (store.status !== status) {
      const title = status === "active" && store.status === "limited" ? "Your store access is restored" : STATUS_TITLES[status];
      await notify({ userId: store.owner_id, type: "store", title, body: store.store_name, link: "/sell/pending" }, client);
    }
  });

  const row = await queryOne<StoreRow>(`SELECT ${STORE_SELECT} FROM stores s WHERE s.id = $1`, [id]);
  return ok(toStore(row!, true));
});
