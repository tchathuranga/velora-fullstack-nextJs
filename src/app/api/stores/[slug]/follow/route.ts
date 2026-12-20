import { getSession, requireBuyer } from "@/server/auth";
import { query, queryOne } from "@/server/db";
import { forbidden, notFound, ok, parseBody, route } from "@/server/http";
import { followSchema } from "@/server/validation";
import type { NextRequest } from "next/server";

async function findStore(slug: string) {
  const store = await queryOne<{ id: string; owner_id: string }>("SELECT id, owner_id FROM stores WHERE slug = $1 AND status = 'active'", [slug]);
  if (!store) throw notFound("Store not found.");
  return store;
}

async function state(storeId: string, buyerId: string | null) {
  const row = await queryOne<{ followers: number; notify: boolean | null }>(
    `SELECT (SELECT count(*) FROM store_follows WHERE store_id = $1)::int AS followers,
            (SELECT notify FROM store_follows WHERE store_id = $1 AND buyer_id = $2) AS notify`,
    [storeId, buyerId],
  );
  return { following: row!.notify !== null, notify: row!.notify ?? false, followers: row!.followers };
}

async function buyerFor(req: NextRequest, ownerId: string) {
  const session = await requireBuyer(req);
  if (session.userId === ownerId) throw forbidden("You can't follow your own store.");
  return session;
}

/** Whether the caller follows the store (and gets its new-listing notifications), plus its follower count. */
export const GET = route(async (req, ctx: RouteContext<"/api/stores/[slug]/follow">) => {
  const { slug } = await ctx.params;
  const store = await findStore(slug);
  const session = await getSession(req);
  return ok(await state(store.id, session && session.role !== "admin" ? session.userId : null));
});

/** Follow: the buyer is notified whenever the store lists a new product. */
export const POST = route(async (req, ctx: RouteContext<"/api/stores/[slug]/follow">) => {
  const { slug } = await ctx.params;
  const store = await findStore(slug);
  const session = await buyerFor(req, store.owner_id);
  await query("INSERT INTO store_follows (buyer_id, store_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [session.userId, store.id]);
  return ok(await state(store.id, session.userId));
});

/** Turns the store's notifications off (or back on) without unfollowing. */
export const PATCH = route(async (req, ctx: RouteContext<"/api/stores/[slug]/follow">) => {
  const { slug } = await ctx.params;
  const store = await findStore(slug);
  const session = await buyerFor(req, store.owner_id);
  const { notify } = await parseBody(req, followSchema);
  const updated = await query("UPDATE store_follows SET notify = $3 WHERE buyer_id = $1 AND store_id = $2 RETURNING 1", [session.userId, store.id, notify]);
  if (updated.length === 0) throw notFound("You don't follow this store.");
  return ok(await state(store.id, session.userId));
});

export const DELETE = route(async (req, ctx: RouteContext<"/api/stores/[slug]/follow">) => {
  const { slug } = await ctx.params;
  const store = await findStore(slug);
  const session = await buyerFor(req, store.owner_id);
  await query("DELETE FROM store_follows WHERE buyer_id = $1 AND store_id = $2", [session.userId, store.id]);
  return ok(await state(store.id, session.userId));
});
