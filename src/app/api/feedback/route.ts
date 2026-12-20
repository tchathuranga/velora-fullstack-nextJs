import { NextRequest, NextResponse } from "next/server";
import { requireBuyer } from "@/server/auth";
import { query, queryOne } from "@/server/db";
import { badRequest, forbidden, isUuid, ok, parseBody, route } from "@/server/http";
import { FeedbackRow, toFeedback } from "@/server/serializers";
import { feedbackSchema } from "@/server/validation";

export const GET = route(async (req: NextRequest) => {
  const productId = req.nextUrl.searchParams.get("productId");
  if (!productId || !isUuid(productId)) throw badRequest("productId is required.");
  const rows = await query<FeedbackRow>(
    "SELECT id, product_id, buyer_name, rating, comment, created_at FROM feedback WHERE product_id = $1 ORDER BY created_at DESC",
    [productId],
  );
  return ok(rows.map(toFeedback));
});

/**
 * Only a buyer who ordered the product, and whose order wasn't cancelled, can review it - never its own seller
 * (one review per product; resubmitting updates it).
 */
export const POST = route(async (req) => {
  const session = await requireBuyer(req);
  const { productId, rating, comment } = await parseBody(req, feedbackSchema);

  const purchase = await queryOne<{ own: boolean; kept: boolean }>(
    `SELECT bool_or(s.owner_id = $2) AS own, bool_or(oi.cancelled_at IS NULL) AS kept
       FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN stores s ON s.id = oi.store_id
      WHERE oi.product_id = $1 AND o.buyer_id = $2
      GROUP BY oi.product_id`,
    [productId, session.userId],
  );
  if (!purchase) throw forbidden("You can only review products you've purchased.");
  if (purchase.own) throw forbidden("You can't review your own listing.");
  if (!purchase.kept) throw forbidden("This order was cancelled, so it can't be reviewed.");

  const row = await queryOne<FeedbackRow>(
    `INSERT INTO feedback (product_id, buyer_id, buyer_name, rating, comment)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (product_id, buyer_id) DO UPDATE SET rating = $4, comment = $5, buyer_name = $3
     RETURNING id, product_id, buyer_name, rating, comment, created_at`,
    [productId, session.userId, session.username, rating, comment],
  );
  return NextResponse.json(toFeedback(row!), { status: 201 });
});
