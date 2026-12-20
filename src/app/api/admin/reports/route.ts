import { requireAdmin } from "@/server/auth";
import { query } from "@/server/db";
import { ok, route } from "@/server/http";
import type { PurchaseReport } from "@/types";

/** Reported purchases, grouped by seller (most reported first). */
export const GET = route(async (req) => {
  await requireAdmin(req);
  const rows = await query<{
    id: string;
    order_id: string;
    order_item_id: string;
    store_id: string;
    store_name: string;
    store_slug: string;
    buyer_id: string;
    buyer_username: string;
    title: string;
    price: number;
    quantity: number;
    shipping_cost: number;
    tracking_number: string | null;
    courier_name: string | null;
    estimated_delivery: string | null;
    issue: string;
    created_at: Date;
    reviewed_at: Date | null;
    review_note: string;
  }>(
    `SELECT r.id, oi.order_id, r.order_item_id, r.store_id, s.store_name, s.slug AS store_slug, r.buyer_id, u.username AS buyer_username,
            oi.title, oi.price, oi.quantity, oi.shipping_cost, sh.tracking_number, sh.courier_name,
            to_char(oi.estimated_delivery, 'YYYY-MM-DD') AS estimated_delivery, r.issue, r.created_at, r.reviewed_at, r.review_note
       FROM purchase_reports r
       JOIN order_items oi ON oi.id = r.order_item_id
       JOIN stores s ON s.id = r.store_id
       JOIN users u ON u.id = r.buyer_id
       LEFT JOIN shipments sh ON sh.order_item_id = oi.id
      ORDER BY r.reviewed_at IS NOT NULL, r.created_at DESC`,
  );

  const groups = new Map<string, { storeId: string; storeName: string; storeSlug: string; count: number; toReview: number; reports: PurchaseReport[] }>();
  for (const r of rows) {
    const group = groups.get(r.store_id) ?? { storeId: r.store_id, storeName: r.store_name, storeSlug: r.store_slug, count: 0, toReview: 0, reports: [] };
    group.count += 1;
    if (!r.reviewed_at) group.toReview += 1;
    group.reports.push({
      id: r.id,
      orderId: r.order_id,
      orderItemId: r.order_item_id,
      storeId: r.store_id,
      storeName: r.store_name,
      buyerId: r.buyer_id,
      buyerUsername: r.buyer_username,
      productTitle: r.title,
      price: r.price * r.quantity,
      shippingCost: r.shipping_cost,
      ...(r.tracking_number ? { trackingNumber: r.tracking_number } : {}),
      ...(r.courier_name ? { courierName: r.courier_name } : {}),
      ...(r.estimated_delivery ? { estimatedDelivery: r.estimated_delivery } : {}),
      issue: r.issue,
      createdAt: r.created_at.toISOString(),
      ...(r.reviewed_at ? { reviewedAt: r.reviewed_at.toISOString() } : {}),
      ...(r.review_note ? { reviewNote: r.review_note } : {}),
    });
    groups.set(r.store_id, group);
  }
  return ok([...groups.values()].sort((a, b) => b.count - a.count));
});
