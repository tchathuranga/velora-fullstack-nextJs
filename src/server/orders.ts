import { query } from "./db";
import { OrderItemRow, OrderRow, toOrder } from "./serializers";

const ORDER_COLUMNS = `o.id, o.buyer_id, u.username AS buyer_username, o.buyer_name, o.subtotal, o.delivery_cost, o.total,
  o.payment_method, o.order_note, o.save_address, o.status, o.created_at,
  jsonb_strip_nulls(jsonb_build_object('fullName', o.billing_full_name, 'street', o.billing_street, 'city', o.billing_city,
    'province', o.billing_province, 'phone1', o.billing_phone1, 'phone2', o.billing_phone2, 'zipCode', o.billing_zip_code,
    'email', o.billing_email)) AS billing,
  order_tracking_steps(o.id) AS tracking_steps`;
const ITEM_COLUMNS = `oi.id, oi.order_id, oi.product_id, oi.store_id, oi.title, oi.price, oi.quantity, oi.icon, oi.variation,
  oi.variation_id, oi.shipping_cost, sh.tracking_number, sh.courier_name, to_char(oi.ship_by, 'YYYY-MM-DD') AS ship_by,
  to_char(oi.estimated_delivery, 'YYYY-MM-DD') AS estimated_delivery, oi.cancelled_at, oi.received_confirmed_at,
  oi.not_received_at, oi.not_received_reply_by,
  (t.payment_method = 'cod' OR COALESCE(t.confirmed, false)) AS payment_received,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'status', c.status, 'resolution', c.resolution)
                             ORDER BY c.created_at DESC)
              FROM order_cases c WHERE c.order_item_id = oi.id), '[]'::jsonb) AS cases,
  EXISTS (SELECT 1 FROM purchase_reports r WHERE r.order_item_id = oi.id) AS reported`;

/** What a seller sees instead of the delivery address until won.lk has received a bank-transfer payment. */
const HIDDEN_ADDRESS = { fullName: "Hidden until payment is received", street: "", city: "", province: "", phone1: "", phone2: "", zipCode: "" };

/** Loads orders matching `where` (aliased `o`) with their items, optionally keeping only one store's items. */
export async function loadOrders(where: string, params: unknown[], onlyStoreId?: string) {
  const orders = await query<OrderRow>(
    `SELECT ${ORDER_COLUMNS} FROM orders o LEFT JOIN users u ON u.id = o.buyer_id WHERE ${where} ORDER BY o.created_at DESC`,
    params,
  );
  if (orders.length === 0) return [];

  const items = await query<OrderItemRow>(
    `SELECT ${ITEM_COLUMNS} FROM order_items oi LEFT JOIN shipments sh ON sh.order_item_id = oi.id
       LEFT JOIN seller_transactions t ON t.order_item_id = oi.id
      WHERE oi.order_id = ANY($1::text[]) ${onlyStoreId ? "AND oi.store_id = $2" : ""} ORDER BY oi.title, oi.variation_id`,
    onlyStoreId ? [orders.map((o) => o.id), onlyStoreId] : [orders.map((o) => o.id)],
  );
  return orders.map((o) => {
    const own = items.filter((i) => i.order_id === o.id);
    const order = toOrder(o, own);
    // A seller only sees their own lines, so the totals they see are for those lines alone.
    if (onlyStoreId) {
      order.subtotal = own.reduce((sum, i) => sum + i.price * i.quantity, 0);
      order.deliveryCost = own.reduce((sum, i) => sum + i.shipping_cost, 0);
      order.total = order.subtotal + order.deliveryCost;
      // Bank transfer: the buyer pays won.lk first. Until that payment is confirmed the seller can't see who or where to ship
      // to, and never does if the order was cancelled without being paid.
      const awaiting = own.some((i) => !i.payment_received && !i.cancelled_at);
      if (awaiting) order.awaitingPayment = true;
      if (awaiting || !own.some((i) => i.payment_received)) {
        order.addressHidden = true;
        order.buyerName = order.buyerUsername;
        order.billing = HIDDEN_ADDRESS;
        order.orderNote = undefined;
      }
    }
    return order;
  });
}
