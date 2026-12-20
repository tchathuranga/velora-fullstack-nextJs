-- Upgrade for an EXISTING database (db/schema.sql already contains this for fresh ones). Safe to run more than once.
-- Take a pg_dump backup first. Adds: messaging the seller about a missing package before a refund, and reviewing reported purchases.
BEGIN;

-- ── 12. "I haven't received the package": the enquiry before a refund, and reviewed purchase reports ──────────────────────
-- The buyer chose "Message to seller" about a missing package (before applying for a refund). Once the seller has answered
-- a shipped line, the buyer has until not_received_reply_by to write back; otherwise the package is taken as received.
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS not_received_at       timestamptz;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS not_received_reply_by timestamptz;
CREATE INDEX IF NOT EXISTS order_items_not_received_idx ON order_items (not_received_reply_by) WHERE not_received_reply_by IS NOT NULL;
-- An admin looked at a reported purchase, with a note on what was done about it.
ALTER TABLE purchase_reports ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;
ALTER TABLE purchase_reports ADD COLUMN IF NOT EXISTS review_note text NOT NULL DEFAULT '';

COMMIT;
