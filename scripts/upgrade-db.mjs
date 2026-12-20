// Brings an EXISTING database up to date with db/schema.sql without wiping it (db:reset is the one that deletes everything).
//   npm run db:upgrade                 apply the upgrades
//   npm run db:upgrade -- --dry-run    run them, then undo everything (checks that they work on this database)
// Uses DATABASE_URL from .env.local. Safe to run more than once. All upgrades share one transaction: all apply, or none.
import { readFileSync } from "node:fs";
import pg from "pg";
import { sslFor } from "./lib/pg-ssl.mjs";

// In order. Add new upgrade files at the end.
const UPGRADES = [
  "upgrade-other-category.sql",
  "upgrade-after-sales-follow-vacation-payouts.sql",
  "upgrade-announce-after-vacation.sql",
  "upgrade-refund-enquiry-report-review.sql",
  "upgrade-store-city.sql",
];

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set (expected in .env.local).");
  process.exit(1);
}
const dryRun = process.argv.includes("--dry-run");

const client = new pg.Client({ connectionString: url, ssl: sslFor(url) });
await client.connect();
try {
  await client.query("BEGIN");
  await client.query("SET LOCAL lock_timeout = '15s'"); // give up instead of hanging if something holds a table
  for (const file of UPGRADES) {
    // Each file has its own BEGIN; / COMMIT; lines; drop them so everything stays inside the one transaction here.
    const sql = readFileSync(new URL(`./sql/${file}`, import.meta.url), "utf8").replace(/^(BEGIN|COMMIT);[ \t]*\r?$/gm, "");
    await client.query(sql);
    console.log(`ok  ${file}`);
  }
  // The columns the product, store and category pages read.
  await client.query("SELECT s.vacation_mode, s.city FROM stores s LIMIT 1");
  await client.query("SELECT c.is_protected FROM categories c LIMIT 1");
  await client.query("SELECT p.announce_after_vacation FROM products p LIMIT 1");
  // The columns the order and reported-purchases pages read.
  await client.query("SELECT oi.not_received_at, oi.not_received_reply_by FROM order_items oi LIMIT 1");
  await client.query("SELECT r.reviewed_at, r.review_note FROM purchase_reports r LIMIT 1");
  const { rows } = await client.query(
    `SELECT (SELECT count(*) FROM products) AS products, (SELECT count(*) FROM stores) AS stores,
            (SELECT count(*) FROM categories) AS categories, (SELECT count(*) FROM orders) AS orders`,
  );
  await client.query(dryRun ? "ROLLBACK" : "COMMIT");
  console.log(dryRun ? "Dry run passed. Nothing was saved." : "Database upgraded.", rows[0]);
} catch (err) {
  await client.query("ROLLBACK").catch(() => {});
  console.error(`Upgrade failed, nothing was changed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
