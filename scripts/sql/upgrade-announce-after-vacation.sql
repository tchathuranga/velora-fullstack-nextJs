-- Upgrade for an EXISTING database (db/schema.sql already contains this for fresh ones). Safe to run more than once.
-- Take a pg_dump backup first. Adds: followers hear about products listed during a vacation once the vacation ends.
BEGIN;

-- ── 11. new listings added while the store is on vacation ────────────────────────────────────────────────────────────
-- Set on a product listed during Vacation Mode; its followers are notified (and this is cleared) when the vacation ends.
ALTER TABLE products ADD COLUMN IF NOT EXISTS announce_after_vacation boolean NOT NULL DEFAULT false;

COMMIT;
