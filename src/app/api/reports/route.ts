import { NextResponse } from "next/server";
import { todayInColombo } from "@/lib/shipping";
import { requireBuyer } from "@/server/auth";
import { queryOne } from "@/server/db";
import { badRequest, conflict, notFound, parseBody, route } from "@/server/http";
import { purchaseReportSchema } from "@/server/validation";

/** "Report Purchase": a cash-on-delivery buyer whose package has not arrived by the estimated delivery date tells won.lk. */
export const POST = route(async (req) => {
  const session = await requireBuyer(req);
  const { orderItemId, issue } = await parseBody(req, purchaseReportSchema);

  const item = await queryOne<{ store_id: string; payment_method: string; estimated_delivery: string | null; cancelled_at: Date | null; reported: boolean }>(
    `SELECT oi.store_id, o.payment_method, to_char(oi.estimated_delivery, 'YYYY-MM-DD') AS estimated_delivery, oi.cancelled_at,
            EXISTS (SELECT 1 FROM purchase_reports r WHERE r.order_item_id = oi.id) AS reported
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE oi.id = $1 AND o.buyer_id = $2`,
    [orderItemId, session.userId],
  );
  if (!item) throw notFound("Order item not found.");
  if (item.payment_method !== "cod") throw badRequest("Report Purchase is for cash-on-delivery orders.");
  if (item.cancelled_at) throw conflict("This item was cancelled.");
  if (!item.estimated_delivery || todayInColombo() <= item.estimated_delivery) {
    throw conflict("You can report this purchase once the estimated delivery date has passed.");
  }
  if (item.reported) throw conflict("You have already reported this purchase.");

  const row = await queryOne<{ id: string }>(
    "INSERT INTO purchase_reports (order_item_id, buyer_id, store_id, issue) VALUES ($1, $2, $3, $4) RETURNING id",
    [orderItemId, session.userId, item.store_id, issue],
  );
  return NextResponse.json({ id: row!.id }, { status: 201 });
});
