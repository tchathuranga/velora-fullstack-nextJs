-- Upgrade for an EXISTING database (db/schema.sql already contains this for fresh ones). Safe to run more than once.
-- Adds: the seller's city, shown to a buyer who has to send a package back.
BEGIN;

-- ── 13. the seller's city ────────────────────────────────────────────────────────────────────────────────────────────
-- Required when registering a store; empty for stores registered before that, until the seller adds it on their store page.
ALTER TABLE stores ADD COLUMN IF NOT EXISTS city text NOT NULL DEFAULT '';

COMMIT;
