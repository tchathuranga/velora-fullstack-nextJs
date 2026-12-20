// Adds test conversations to the admin message center (/admin/messages): seller threads, buyer threads and admin replies.
//   npm run db:seed-messages                add them (safe to repeat: replaces the ones added before)
//   npm run db:seed-messages -- --remove    remove them
// Uses DATABASE_URL from .env.local. Needs the demo accounts (demo_*). Only messages added by this script are ever deleted.
import pg from "pg";
import { sslFor } from "./lib/pg-ssl.mjs";
import { img } from "./lib/test-images.mjs";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set (expected in .env.local).");
  process.exit(1);
}
const remove = process.argv.includes("--remove");

// Each message: who wrote it, how many minutes ago, the text, and optionally an order, photos or a Won.lk button.
const THREADS = [
  {
    store: "demo-tech-hub",
    messages: [
      { from: "seller", ago: 2900, text: "Hello, I delivered order ORD-DEMO0003 last week. When will I get the payment for it?", order: "ORD-DEMO0003" },
      { from: "admin", ago: 2840, text: "Hi Tech Hub, thanks for your message. We are checking this order now." },
      {
        from: "admin", ago: 2700, text: "The order is confirmed as delivered. You can see the amount in your payment overview.",
        action: { label: "Open Payment Overview", href: "/seller/payments" },
      },
      { from: "seller", ago: 95, text: "Thank you, I can see it now. Can I also change the bank account you pay into?" },
    ],
  },
  {
    store: "demo-style-corner",
    messages: [
      { from: "seller", ago: 1500, text: "The buyer of this order says the shoes arrived with a mark on them. What should I do?", order: "ORD-DEMO0002" },
      { from: "seller", ago: 1495, text: "This is how they looked before I packed them.", images: [img("sneaker1")] },
      { from: "admin", ago: 1380, text: "Thanks for the photo. Please ask the buyer to open a return request, so that we can follow it from our side." },
      { from: "seller", ago: 30, text: "OK, I have told the buyer. Please let me know when you see the request." },
    ],
  },
  {
    store: "demo-new-seller", // the admin writes first
    messages: [
      { from: "admin", ago: 400, text: "Welcome to Won.lk! We are reviewing your store. Please check that your telephone number and address are correct." },
    ],
  },
  {
    buyer: "demo_kasun",
    messages: [
      { from: "buyer", ago: 4300, text: "I have paid for this order by bank transfer. Can you confirm that you received it?", order: "ORD-DEMO0002" },
      { from: "admin", ago: 4200, text: "Hi, we have received your payment. The seller has been told to ship your order." },
      { from: "buyer", ago: 60, text: "Great, thank you! How long does delivery usually take?" },
    ],
  },
  {
    buyer: "demo_nimal",
    messages: [
      { from: "buyer", ago: 700, text: "Can I change the delivery address for this order?", order: "ORD-DEMO0001" },
      { from: "admin", ago: 640, text: "It has not been shipped yet, so please message the seller with the new address as soon as you can." },
    ],
  },
];

// Fixed ids, so the script can find its own messages again and never deletes anyone else's.
let n = 0;
for (const t of THREADS) for (const m of t.messages) m.id = `de305e5d-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const ID_PATTERN = "de305e5d-0000-4000-8000-%";

const client = new pg.Client({ connectionString: url, ssl: sslFor(url) });
await client.connect();
try {
  await client.query("BEGIN");
  const old = await client.query("DELETE FROM messages WHERE id::text LIKE $1 RETURNING conversation_id", [ID_PATTERN]);

  if (remove) {
    // The threads too, unless something else has been written in them since.
    await client.query(
      `DELETE FROM conversations c WHERE c.id = ANY($1) AND c.kind IN ('support', 'seller_support')
          AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id)`,
      [old.rows.map((r) => r.conversation_id)],
    );
  } else {
    for (const t of THREADS) {
      // Same upserts as src/server/support.ts: one thread per store, one per buyer.
      const { rows } = t.store
        ? await client.query(
            `INSERT INTO conversations (buyer_id, store_id, kind) SELECT owner_id, id, 'seller_support' FROM stores WHERE slug = $1
             ON CONFLICT (store_id) WHERE kind = 'seller_support' DO UPDATE SET buyer_id = EXCLUDED.buyer_id RETURNING id`,
            [t.store],
          )
        : await client.query(
            `INSERT INTO conversations (buyer_id, store_id, kind) SELECT id, NULL, 'support' FROM users WHERE username = $1
             ON CONFLICT (buyer_id) WHERE store_id IS NULL DO UPDATE SET buyer_id = EXCLUDED.buyer_id RETURNING id`,
            [t.buyer],
          );
      if (!rows[0]) throw new Error(`${t.store ?? t.buyer} not found: the demo accounts are missing (TEST_DATA=on, then npm run db:test-data)`);
      for (const m of t.messages) {
        await client.query(
          `INSERT INTO messages (id, conversation_id, sender, text, images, order_id, action, created_at)
           VALUES ($1, $2, $3, $4, $5, (SELECT id FROM orders WHERE id = $6), $7, now() - make_interval(mins => $8))`,
          [m.id, rows[0].id, m.from, m.text, JSON.stringify(m.images ?? []), m.order ?? null, m.action ? JSON.stringify(m.action) : null, m.ago],
        );
      }
    }
  }
  await client.query("COMMIT");
  console.log(remove ? `Removed ${old.rowCount} test messages.` : `Added ${n} test messages in ${THREADS.length} threads. Open /admin/messages.`);
} catch (err) {
  await client.query("ROLLBACK").catch(() => {});
  console.error(`Failed, nothing was changed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
