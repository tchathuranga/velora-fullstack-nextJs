import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { SESSION_COOKIE, sessionFromToken } from "./auth";
import { queryOne } from "./db";

/**
 * The storefront pages load their data in the browser, which is too late to answer with a 404 status. Their layouts call
 * these first, so an address that doesn't exist is a real 404 (for search engines and links) and not a page that says so.
 */
async function orNotFound(exists: () => Promise<boolean>) {
  await connection(); // looked up on every request, never remembered from the first one
  let found = true;
  try {
    found = await exists();
  } catch (err) {
    console.error("[page-exists]", err); // a database hiccup is not a missing page: let the page itself report it
  }
  if (!found) notFound();
}

interface Found {
  visible: boolean;
  owner_id: string;
}

/** What the public can't see exists only for its seller and for admins, the same rule the API follows. */
async function canOpen(row: Found | null): Promise<boolean> {
  if (!row || row.visible) return Boolean(row);
  const session = await sessionFromToken((await cookies()).get(SESSION_COOKIE)?.value);
  return Boolean(session && (session.role === "admin" || session.userId === row.owner_id));
}

export const requireProductPage = (slug: string) =>
  orNotFound(async () =>
    canOpen(
      await queryOne<Found>(
        `SELECT s.owner_id, p.status = 'active' AND s.status = 'active' AND s.selling_limited_at IS NULL AS visible
           FROM products p JOIN stores s ON s.id = p.store_id
          WHERE p.slug = $1`,
        [slug],
      ),
    ),
  );

export const requireStorePage = (slug: string) =>
  orNotFound(async () => canOpen(await queryOne<Found>("SELECT owner_id, status = 'active' AS visible FROM stores WHERE slug = $1", [slug])));

export const requireCategoryPage = (slug: string) =>
  orNotFound(async () => Boolean(await queryOne("SELECT 1 FROM categories WHERE slug = $1", [slug])));
