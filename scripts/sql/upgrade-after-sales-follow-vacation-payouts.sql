-- Upgrade for an EXISTING database (db/schema.sql already contains this for fresh ones). Safe to run more than once.
-- Take a pg_dump backup first. Adds: seller <-> won.lk threads, order cancellation / refund / return cases, store follows,
-- vacation mode, payout receipts and payment history, negative-balance settlement, purchase reports.
BEGIN;

-- ── 10. after-sales: cancellations, refunds, returns, follows, vacation mode, payout receipts ──────────────────────────
-- Conversations come in three kinds:
--   store           a buyer talking to a store (buyer_id, store_id)
--   support         a buyer talking to the won.lk team (store_id NULL)
--   seller_support  a seller talking to the won.lk team (buyer_id = the store's owner, store_id = the store)
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'store';
UPDATE conversations SET kind = 'support' WHERE store_id IS NULL AND kind <> 'support';
ALTER TABLE conversations DROP CONSTRAINT IF EXISTS conversations_kind_check;
ALTER TABLE conversations ADD CONSTRAINT conversations_kind_check
  CHECK ((kind = 'support' AND store_id IS NULL) OR (kind IN ('store', 'seller_support') AND store_id IS NOT NULL));
CREATE UNIQUE INDEX IF NOT EXISTS conversations_seller_support_key ON conversations (store_id) WHERE kind = 'seller_support';

-- Won.lk system messages can carry a button ({ label, href }) and point at the case they are about.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS action  jsonb;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS case_id text;

-- Notification kinds: followed stores' new listings, and payouts.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('message', 'order', 'return', 'refund', 'cancellation', 'store', 'payment'));

-- Stores: vacation mode hides listings and blocks purchases; admins can limit selling over an unpaid negative balance.
ALTER TABLE stores ADD COLUMN IF NOT EXISTS vacation_mode      boolean NOT NULL DEFAULT false;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS selling_limited_at timestamptz;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS negative_since     timestamptz;   -- when the available funds went below zero

CREATE TABLE IF NOT EXISTS store_follows (
  buyer_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  store_id   uuid NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  notify     boolean NOT NULL DEFAULT true,   -- "new listing" notifications; can be muted without unfollowing
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (buyer_id, store_id)
);
CREATE INDEX IF NOT EXISTS store_follows_store_idx ON store_follows (store_id);

-- Orders and their lines: cancellation, the delivery date promised at purchase, and the buyer confirming receipt.
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_status_check CHECK (status IN ('processing', 'shipped', 'delivered', 'cancelled'));
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS estimated_delivery    date;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS cancelled_at          timestamptz;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS received_confirmed_at timestamptz;
UPDATE order_items oi
   SET estimated_delivery = (o.created_at AT TIME ZONE 'Asia/Colombo')::date
                            + COALESCE((SELECT p.handling_days_max + p.delivery_days_max FROM products p WHERE p.id = oi.product_id), 0)
  FROM orders o
 WHERE o.id = oi.order_id AND oi.estimated_delivery IS NULL;

-- Payments: a line is 'cancelled' (no money moved) or 'refunded' (the buyer got their money back); both leave the balance.
ALTER TABLE seller_transactions ADD COLUMN IF NOT EXISTS status    text NOT NULL DEFAULT 'active';
ALTER TABLE seller_transactions ADD COLUMN IF NOT EXISTS closed_at timestamptz;
ALTER TABLE seller_transactions DROP CONSTRAINT IF EXISTS seller_transactions_status_check;
ALTER TABLE seller_transactions ADD CONSTRAINT seller_transactions_status_check CHECK (status IN ('active', 'cancelled', 'refunded'));

-- Payouts: 'payout' = won.lk paid the seller (the seller confirms receipt); 'settlement' = the seller paid off a negative
-- balance (amount below zero). Each closes a payout period: the payments and adjustments it covered point at it.
ALTER TABLE seller_payouts ADD COLUMN IF NOT EXISTS kind        text NOT NULL DEFAULT 'payout';
ALTER TABLE seller_payouts ADD COLUMN IF NOT EXISTS received_at timestamptz;
ALTER TABLE seller_payouts DROP CONSTRAINT IF EXISTS seller_payouts_amount_check;
ALTER TABLE seller_payouts DROP CONSTRAINT IF EXISTS seller_payouts_kind_check;
ALTER TABLE seller_payouts ADD CONSTRAINT seller_payouts_kind_check
  CHECK ((kind = 'payout' AND amount > 0) OR (kind = 'settlement' AND amount < 0));

-- Cancellation (CNL-), refund for an item not received (REF-) and return (RET-) cases, one active case per order line.
CREATE SEQUENCE IF NOT EXISTS order_case_seq START 10001;
CREATE TABLE IF NOT EXISTS order_cases (
  id                     text PRIMARY KEY,
  kind                   text NOT NULL CHECK (kind IN ('cancel', 'refund', 'return')),
  order_item_id          uuid NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  order_id               text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  store_id               uuid NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  buyer_id               uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status                 text NOT NULL DEFAULT 'open' CHECK (status IN (
                           'open',                      -- waiting for the seller
                           'awaiting_buyer',            -- refund: the seller wrote to the buyer, who must answer within 2 days
                           'awaiting_return_shipment',  -- return accepted: the buyer sends the package back
                           'awaiting_bank_details',     -- refund approved: the buyer gives the account to refund to
                           'awaiting_admin_refund',     -- won.lk pays the refund
                           'rearranging',               -- return: the seller sends the package again
                           'completed', 'declined', 'closed', 'cancelled')),
  payment_method         text NOT NULL CHECK (payment_method IN ('cod', 'bank_transfer')),
  item_amount            numeric(12,2) NOT NULL,   -- price × quantity
  shipping_cost          numeric(12,2) NOT NULL,
  fee_amount             numeric(12,2) NOT NULL,   -- won.lk fee on the line
  reason                 text NOT NULL DEFAULT '',
  details                text NOT NULL DEFAULT '',
  images                 jsonb NOT NULL DEFAULT '[]'::jsonb,
  buyer_requirement      text,                     -- return: what the buyer asks for
  refund_method          text CHECK (refund_method IN ('bank_transfer')),
  approved_by            text CHECK (approved_by IN ('seller', 'admin')),
  resolution             text,                     -- how it ended, e.g. 'refunded', 'declined_shipped', 'buyer_received'
  seller_deadline        timestamptz,              -- after this, won.lk can step in
  buyer_deadline         timestamptz,              -- refund: the buyer must answer the seller by then
  buyer_continued        boolean NOT NULL DEFAULT false,
  return_tracking_number text,
  return_courier_name    text,
  return_cost            numeric(12,2) CHECK (return_cost IS NULL OR return_cost >= 0),
  seller_tracking_number text,                     -- decline (already shipped) or re-arranged package
  seller_courier_name    text,
  dispatch_by            date,                     -- return re-arrangement deadline
  bank_details_enc       text,                     -- encrypted { accountHolder, accountNumber, bankName, branchName, telephone }
  refund_amount          numeric(12,2),
  closed_at              timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS order_cases_one_active_key ON order_cases (order_item_id)
  WHERE status NOT IN ('completed', 'declined', 'closed', 'cancelled');
CREATE INDEX IF NOT EXISTS order_cases_store_idx ON order_cases (store_id, created_at DESC);
CREATE INDEX IF NOT EXISTS order_cases_buyer_idx ON order_cases (buyer_id, created_at DESC);
DROP TRIGGER IF EXISTS order_cases_set_updated_at ON order_cases;
CREATE TRIGGER order_cases_set_updated_at BEFORE UPDATE ON order_cases FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Money moved after a payment line was closed (e.g. a refund of a sale already paid out); counted in the next payout.
CREATE TABLE IF NOT EXISTS seller_adjustments (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id   uuid NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  case_id    text REFERENCES order_cases(id) ON DELETE SET NULL,
  amount     numeric(12,2) NOT NULL CHECK (amount <> 0),
  note       text NOT NULL DEFAULT '',
  payout_id  uuid REFERENCES seller_payouts(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS seller_adjustments_store_idx ON seller_adjustments (store_id) WHERE payout_id IS NULL;

-- Cash-on-delivery buyers report a purchase that never arrived (admins see them grouped by seller).
CREATE TABLE IF NOT EXISTS purchase_reports (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id uuid NOT NULL UNIQUE REFERENCES order_items(id) ON DELETE CASCADE,
  buyer_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  store_id      uuid NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  issue         text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS purchase_reports_store_idx ON purchase_reports (store_id, created_at DESC);
COMMIT;
