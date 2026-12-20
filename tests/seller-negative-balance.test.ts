import { beforeAll, describe, expect, it } from "vitest";
import { GET as listBalances } from "@/app/api/admin/balances/route";
import { POST as balanceAction } from "@/app/api/admin/balances/[storeId]/route";
import { POST as payout } from "@/app/api/admin/payouts/route";
import { PATCH as confirmTransaction } from "@/app/api/admin/transactions/[id]/route";
import { POST as openCaseRoute } from "@/app/api/cases/route";
import { GET as notifications } from "@/app/api/notifications/route";
import { POST as placeOrder } from "@/app/api/orders/route";
import { GET as listProducts } from "@/app/api/products/route";
import { GET as sellerPayments } from "@/app/api/seller/payments/route";
import { POST as payoutReceived } from "@/app/api/seller/payouts/[id]/received/route";
import { GET as supportThreads, POST as openSupport } from "@/app/api/support/conversations/route";
import { POST as sendSupportMessage } from "@/app/api/support/conversations/[id]/messages/route";
import { payoutDateFrom } from "@/lib/payouts";
import { addDays, todayInColombo } from "@/lib/shipping";
import { billing, call, createProduct, createStore, createUser, params, query, queryOne } from "./helpers/api";

/** The "Seller's payment overview" requirements document: payout confirmation and the negative balance settlement system. */

type User = Awaited<ReturnType<typeof createUser>>;
let admin: User;
let buyer: User;
beforeAll(async () => {
  process.env.CLOUDINARY_CLOUD_NAME = "demo";
  admin = await createUser({ role: "admin" });
  buyer = await createUser();
});

async function newSeller() {
  const user = await createUser();
  return { user, store: await createStore(user.id) };
}
type Seller = Awaited<ReturnType<typeof newSeller>>;

const order = (productId: string, paymentMethod: string) =>
  call(placeOrder, "/api/orders", { method: "POST", cookie: buyer.cookie, body: { items: [{ productId, quantity: 1 }], paymentMethod, billing } });

/** Sells one item (shipping 450); a bank transfer is marked as received. */
async function sell(s: Seller, paymentMethod: "cod" | "bank_transfer", price = 550) {
  const product = await createProduct(s.store.id, { price, deliveryFee: 450, quantity: 5 });
  const res = await order(product.id, paymentMethod);
  expect(res.status).toBe(201);
  const itemId: string = res.json.items[0].id;
  if (paymentMethod === "bank_transfer") {
    const { id } = (await queryOne<{ id: string }>("SELECT id FROM seller_transactions WHERE order_item_id = $1", [itemId]))!;
    await call(confirmTransaction, "/x", { method: "PATCH", cookie: admin.cookie, body: { confirmed: true } }, params({ id }));
  }
  return { product, itemId };
}

const overview = async (s: Seller) => (await call(sellerPayments, "/x", { cookie: s.user.cookie })).json;
const pay = (s: Seller) => call(payout, "/x", { method: "POST", cookie: admin.cookie, body: { storeId: s.store.id } });
const act = (s: Seller, action: "settled" | "limit" | "reactivate", cookie = admin.cookie) =>
  call(balanceAction, "/x", { method: "POST", cookie, body: { action } }, params({ storeId: s.store.id }));
const listed = async (s: Seller) =>
  (await call(listBalances, "/x", { cookie: admin.cookie })).json.outstanding.find((r: { storeId: string }) => r.storeId === s.store.id);
/** Reads the clock straight from the database: opening a payments page must not be what starts it. */
const negativeSince = async (s: Seller) =>
  (await queryOne<{ negative_since: Date | null }>("SELECT negative_since FROM stores WHERE id = $1", [s.store.id]))!.negative_since;
const passDeadline = (s: Seller) => query("UPDATE stores SET negative_since = now() - interval '8 days' WHERE id = $1", [s.store.id]);

describe("payout confirmation", () => {
  it("'Paid' moves the next payout date at once, before the seller confirms", async () => {
    const s = await newSeller();
    await sell(s, "bank_transfer");
    const upcoming = payoutDateFrom(todayInColombo());
    await pay(s);
    await query("UPDATE seller_payouts SET paid_at = $2::date - 1 WHERE store_id = $1", [s.store.id, upcoming]); // paid just before the payout date
    expect((await overview(s)).nextPayoutDate).toBe(addDays(upcoming, 14));
  });

  it("the admin is told that the seller confirmed receipt", async () => {
    const s = await newSeller();
    await sell(s, "bank_transfer");
    await pay(s);
    const { id } = (await overview(s)).pendingReceipts[0];
    await call(payoutReceived, "/x", { method: "POST", cookie: s.user.cookie }, params({ id }));
    const bells = (await call(notifications, "/x", { cookie: admin.cookie })).json.notifications;
    expect(bells[0].body).toBe("Rs. 970: The seller has received the payment and confirmed its receipt.");
  });
});

describe("the 7 days to settle", () => {
  it("start with the sale that made the balance negative, and stop once a payment covers it", async () => {
    const s = await newSeller();
    await sell(s, "cod");
    expect(await negativeSince(s)).not.toBeNull();
    await sell(s, "bank_transfer");
    expect(await negativeSince(s)).toBeNull();
  });

  it("start again when the balance is negative a second time", async () => {
    const s = await newSeller();
    await sell(s, "cod");
    await passDeadline(s);
    await sell(s, "bank_transfer"); // +970: recovered
    await sell(s, "cod", 39_550); // fee 1,200: negative again
    expect(await listed(s)).toMatchObject({ overdue: false, status: "outstanding" });
  });

  it("are not restarted by further sales while the balance stays negative", async () => {
    const s = await newSeller();
    await sell(s, "cod");
    await passDeadline(s);
    await sell(s, "cod");
    expect(await listed(s)).toMatchObject({ amount: -60, overdue: true });
  });

  it("start when a buyer's request puts the payment that covered the fees on hold", async () => {
    const s = await newSeller();
    const { itemId } = await sell(s, "bank_transfer");
    await sell(s, "cod");
    expect(await negativeSince(s)).toBeNull();
    const opened = await call(openCaseRoute, "/x", {
      method: "POST",
      cookie: buyer.cookie,
      body: { kind: "cancel", orderItemId: itemId, reason: "Duplicate order", refundMethod: "bank_transfer" },
    });
    expect(opened.status).toBe(201);
    expect(await negativeSince(s)).not.toBeNull();
  });

  it("a clock left over from before is corrected when the balance is read", async () => {
    const s = await newSeller();
    await sell(s, "bank_transfer");
    await passDeadline(s);
    expect((await overview(s)).balance.settleBy).toBeUndefined();
    expect(await negativeSince(s)).toBeNull();
  });
});

describe("limit and reactivate selling", () => {
  it("can't be limited before the deadline, or without a negative balance", async () => {
    const s = await newSeller();
    expect((await act(s, "limit")).status).toBe(409);
    await sell(s, "cod");
    expect((await act(s, "limit")).status).toBe(409);
    expect((await overview(s)).sellingLimited).toBe(false);
  });

  it("after the deadline it can; selling only comes back once the balance is settled", async () => {
    const s = await newSeller();
    const { product } = await sell(s, "cod");
    await passDeadline(s);
    expect((await act(s, "limit", s.user.cookie)).status).toBe(403);
    expect((await act(s, "limit")).status).toBe(200);
    expect((await call(listProducts, "/x", { search: `?storeId=${s.store.id}&limit=5` })).json.total).toBe(0);
    expect((await order(product.id, "cod")).status).toBe(409);

    expect((await act(s, "reactivate")).status).toBe(409);
    expect((await overview(s)).sellingLimited).toBe(true);

    expect((await act(s, "settled", s.user.cookie)).status).toBe(403);
    expect((await act(s, "settled")).status).toBe(200);
    expect(await listed(s)).toMatchObject({ amount: 0, status: "settled", sellingLimited: true });
    const v = await overview(s);
    expect(v.balance.available).toBe(0);
    expect(v.nextPayoutDate).toBe(payoutDateFrom(todayInColombo()));
    expect((await act(s, "reactivate")).status).toBe(200);
    expect((await order(product.id, "cod")).status).toBe(201);
  });

  it("two admins limiting at once tell the seller once", async () => {
    const s = await newSeller();
    await sell(s, "cod");
    await passDeadline(s);
    expect((await Promise.all([act(s, "limit"), act(s, "limit")])).map((r) => r.status)).toEqual([200, 200]);
    const bells = (await call(notifications, "/x", { cookie: s.user.cookie })).json.notifications as { title: string }[];
    expect(bells.filter((n) => n.title === "Selling limited")).toHaveLength(1);
  });
});

it("the receipt sent with 'Message to Won' reaches the admin; the balance stays until the admin confirms", async () => {
  const s = await newSeller();
  await sell(s, "cod");
  const thread = await call(openSupport, "/x", { method: "POST", cookie: s.user.cookie, search: "?as=seller" });
  const image = "https://res.cloudinary.com/demo/image/upload/v1/slip.jpg";
  const ctx = params({ id: thread.json.id });
  await call(sendSupportMessage, "/x", { method: "POST", cookie: s.user.cookie, body: { text: "Ref 991", images: [image] } }, ctx);
  const inbox = (await call(supportThreads, "/x", { cookie: admin.cookie })).json.find((c: { id: string }) => c.id === thread.json.id);
  expect(inbox.messages.at(-1)).toMatchObject({ text: "Ref 991", images: [image] });
  expect((await overview(s)).balance.available).toBe(-30);
});

it("payouts, COD sales and payment confirmations for one store at the same time don't fail or lose the clock", async () => {
  const s = await newSeller();
  await sell(s, "bank_transfer");
  const products = await Promise.all([1, 2, 3].map(() => createProduct(s.store.id, { price: 550, deliveryFee: 450 })));
  const [paid, ...orders] = await Promise.all([pay(s), ...products.map((p) => order(p.id, "cod"))]);
  expect(paid.status).toBe(201);
  expect(orders.map((o) => o.status)).toEqual([201, 201, 201]);
  const since = await negativeSince(s);
  expect((await overview(s)).balance.available < 0).toBe(since !== null);
});
