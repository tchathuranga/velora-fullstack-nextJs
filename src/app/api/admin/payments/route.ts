import { requireAdmin } from "@/server/auth";
import { runCaseSweeps } from "@/server/cases";
import { query } from "@/server/db";
import { ok, route } from "@/server/http";
import { fullBalance } from "@/server/payments";

/** Every approved (or limited) store with its current balance, for the admin's seller payments menu. */
export const GET = route(async (req) => {
  await requireAdmin(req);
  await runCaseSweeps();
  const stores = await query<{ id: string; store_name: string; slug: string; selling_limited_at: Date | null; awaiting_receipt: boolean; last_paid_at: Date | null }>(
    `SELECT s.id, s.store_name, s.slug, s.selling_limited_at,
            EXISTS (SELECT 1 FROM seller_payouts p WHERE p.store_id = s.id AND p.kind = 'payout' AND p.received_at IS NULL) AS awaiting_receipt,
            (SELECT max(p.paid_at) FROM seller_payouts p WHERE p.store_id = s.id) AS last_paid_at
       FROM stores s WHERE s.status IN ('active', 'limited') ORDER BY s.store_name`,
  );
  const rows = [];
  for (const s of stores) {
    rows.push({
      storeId: s.id,
      storeName: s.store_name,
      storeSlug: s.slug,
      sellingLimited: s.selling_limited_at !== null,
      awaitingReceipt: s.awaiting_receipt,
      ...(s.last_paid_at ? { lastPaidAt: s.last_paid_at.toISOString() } : {}),
      balance: await fullBalance(s.id),
    });
  }
  return ok(rows);
});
