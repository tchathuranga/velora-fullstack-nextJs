import { beforeAll, describe, expect, it } from "vitest";
import { GET as adminPayments } from "@/app/api/admin/payments/route";
import { GET as storePayments } from "@/app/api/admin/payments/[storeId]/route";
import { POST as payout } from "@/app/api/admin/payouts/route";
import { PATCH as confirmTransaction } from "@/app/api/admin/transactions/[id]/route";
import { POST as caseActionRoute } from "@/app/api/cases/[id]/actions/route";
import { POST as openCaseRoute } from "@/app/api/cases/route";
import { GET as notifications } from "@/app/api/notifications/route";
import { GET as listOrders, POST as placeOrder } from "@/app/api/orders/route";
import { GET as getOrder } from "@/app/api/orders/[id]/route";
import { PATCH as setShipment } from "@/app/api/orders/[id]/items/[itemId]/route";
import { GET as sellerPayments } from "@/app/api/seller/payments/route";
import { POST as payoutReceived } from "@/app/api/seller/payouts/[id]/received/route";
import { GET as supportThreads, POST as openSupport } from "@/app/api/support/conversations/route";
import { POST as sendSupportMessage } from "@/app/api/support/conversations/[id]/messages/route";
import { addDays, todayInColombo } from "@/lib/shipping";
import { nextPayoutDate, payoutDateFrom } from "@/lib/payouts";
import { runCaseSweeps } from "@/server/cases";
import { call, createProduct, createStore, createUser, params, query, queryOne } from "./helpers/api";

/** One test per rule of the "Admin dashboard (Seller payment)" requirements document. */

type User = Awaited<ReturnType<typeof createUser>>;
const address = { fullName: "Zelda Secretname", street: "77 Hidden Lane", city: "Galle", province: "Southern", phone1: "0719998887", zipCode: "80000" };
const SECRETS = ["Zelda Secretname", "77 Hidden Lane", "0719998887", "ring the bell"];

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

async function buy(s: Seller, paymentMethod: "cod" | "bank_transfer", price = 550, deliveryFee = 450) {
  const p = await createProduct(s.store.id, { price, deliveryFee, quantity: 5 });
  const res = await call(placeOrder, "/api/orders", {
    method: "POST",
    cookie: buyer.cookie,
    body: { items: [{ productId: p.id, quantity: 1 }], paymentMethod, billing: address, orderNote: "ring the bell" },
  });
  expect(res.status).toBe(201);
  const itemId: string = res.json.items[0].id;
  const tx = (await queryOne<{ id: string }>("SELECT id FROM seller_transactions WHERE order_item_id = $1", [itemId]))!;
  return { orderId: res.json.id as string, itemId, txId: tx.id, productId: p.id };
}

const mark = (txId: string, confirmed = true, cookie = admin.cookie) =>
  call(confirmTransaction, `/api/admin/transactions/${txId}`, { method: "PATCH", cookie, body: { confirmed } }, params({ id: txId }));
const ship = (s: Seller, o: { orderId: string; itemId: string }) =>
  call(
    setShipment,
    `/api/orders/${o.orderId}/items/${o.itemId}`,
    { method: "PATCH", cookie: s.user.cookie, body: { trackingNumber: "T1", courierName: "C" } },
    params({ id: o.orderId, itemId: o.itemId }),
  );
const sellerOrder = async (s: Seller, orderId: string) =>
  (await call(getOrder, `/api/orders/${orderId}`, { cookie: s.user.cookie, search: "?as=seller" }, params({ id: orderId }))).json;
const sellerList = async (s: Seller) => (await call(listOrders, "/api/orders", { cookie: s.user.cookie, search: "?as=seller" })).json;
const leaks = (json: unknown) => SECRETS.filter((x) => JSON.stringify(json).includes(x));
const sellerView = async (s: Seller) => (await call(sellerPayments, "/api/seller/payments", { cookie: s.user.cookie })).json;
const adminView = async (s: Seller) =>
  (await call(storePayments, `/api/admin/payments/${s.store.id}`, { cookie: admin.cookie }, params({ storeId: s.store.id }))).json;
const pay = (s: Seller, cookie = admin.cookie) => call(payout, "/api/admin/payouts", { method: "POST", cookie, body: { storeId: s.store.id } });
const receive = (s: Seller, id: string) =>
  call(payoutReceived, `/api/seller/payouts/${id}/received`, { method: "POST", cookie: s.user.cookie }, params({ id }));
const age = (orderId: string, hours: number) => query("UPDATE orders SET created_at = now() - make_interval(hours => $2) WHERE id = $1", [orderId, hours]);
const orderStatus = async (orderId: string) => (await queryOne<{ status: string }>("SELECT status FROM orders WHERE id = $1", [orderId]))!.status;
const bells = async (u: User) => (await call(notifications, "/api/notifications", { cookie: u.cookie })).json.notifications as { title: string; body: string }[];

describe("admin payment tables and available fund", () => {
  it("reproduces the document's example rows and formula", async () => {
    const s = await newSeller();
    const a = await buy(s, "bank_transfer", 550, 450);
    const b = await buy(s, "bank_transfer", 1550, 450);
    await buy(s, "cod", 550, 450);
    await buy(s, "cod", 1550, 450);
    await mark(a.txId);
    await mark(b.txId);
    const v = await adminView(s);
    const rows = v.transactions.map((t: { paymentMethod: string; amount: number; shippingCost: number; feeAmount: number }) => [
      t.paymentMethod,
      t.amount - t.shippingCost,
      t.shippingCost,
      t.amount,
      t.feeAmount,
      t.amount - t.feeAmount,
    ]);
    for (const m of ["bank_transfer", "cod"]) {
      expect(rows).toContainEqual([m, 550, 450, 1000, 30, 970]);
      expect(rows).toContainEqual([m, 1550, 450, 2000, 60, 1940]);
    }
    // The document's COD total (120) is a slip: 30 + 60 = 90.
    expect(v.balance).toMatchObject({ bankNet: 2910, codFees: 90, available: 2820 });
  });

  it("a bank transfer counts only once it is marked as received", async () => {
    const s = await newSeller();
    const a = await buy(s, "bank_transfer");
    expect((await adminView(s)).balance.available).toBe(0);
    await mark(a.txId);
    expect((await adminView(s)).balance.available).toBe(970);
  });
});

describe("bank transfer process", () => {
  it("the buyer's receipt photo reaches the admin message center with the order attached", async () => {
    const s = await newSeller();
    const o = await buy(s, "bank_transfer");
    const thread = await call(openSupport, "/api/support/conversations", { method: "POST", cookie: buyer.cookie });
    const image = "https://res.cloudinary.com/demo/image/upload/v1/receipt.jpg";
    const sent = await call(
      sendSupportMessage,
      `/api/support/conversations/${thread.json.id}/messages`,
      { method: "POST", cookie: buyer.cookie, body: { images: [image], orderId: o.orderId } },
      params({ id: thread.json.id }),
    );
    expect(sent.status).toBe(201);
    const inbox = await call(supportThreads, "/api/support/conversations", { cookie: admin.cookie });
    const text = JSON.stringify(inbox.json.find((c: { id: string }) => c.id === thread.json.id));
    expect(text).toContain(image);
    expect(text).toContain(o.orderId);
  });

  it("before confirmation: the seller is notified but sees no shipping details and can't process the order", async () => {
    const s = await newSeller();
    const o = await buy(s, "bank_transfer");
    expect((await bells(s.user)).map((n) => n.title)).toContain("New sale - awaiting payment");
    expect((await ship(s, o)).status).toBe(409);
    expect(leaks((await sellerOrder(s, o.orderId)).billing)).toEqual([]);
    expect(leaks((await sellerList(s))[0].billing)).toEqual([]);
  });

  it("before confirmation: nothing in the seller's API response identifies the recipient", async () => {
    const s = await newSeller();
    const o = await buy(s, "bank_transfer");
    expect(leaks(await sellerOrder(s, o.orderId))).toEqual([]);
    expect(leaks(await sellerList(s))).toEqual([]);
  });

  it("after 'Mark as received': shown as paid, address visible, order can be processed", async () => {
    const s = await newSeller();
    const o = await buy(s, "bank_transfer");
    expect((await mark(o.txId)).status).toBe(200);
    expect((await adminView(s)).transactions[0].confirmed).toBe(true);
    expect((await sellerOrder(s, o.orderId)).billing).toMatchObject(address);
    expect((await ship(s, o)).status).toBe(200);
  });

  it("only an admin can mark a payment as received", async () => {
    const s = await newSeller();
    const o = await buy(s, "bank_transfer");
    expect((await mark(o.txId, true, s.user.cookie)).status).toBe(403);
    expect((await mark(o.txId, true, buyer.cookie)).status).toBe(403);
    expect((await adminView(s)).transactions[0].confirmed).toBe(false);
  });
});

describe("automatic cancellation after 2 days", () => {
  it("cancels an unpaid bank transfer after 48 h, not before, and tells both sides", async () => {
    const s = await newSeller();
    const early = await buy(s, "bank_transfer");
    const late = await buy(s, "bank_transfer");
    await age(early.orderId, 47);
    await age(late.orderId, 49);
    await runCaseSweeps({ force: true });
    expect(await orderStatus(early.orderId)).toBe("processing");
    expect(await orderStatus(late.orderId)).toBe("cancelled");
    for (const u of [buyer, s.user]) expect((await bells(u)).some((n) => n.title === "Order cancelled" && n.body.includes(late.orderId))).toBe(true);
    expect((await mark(late.txId)).status).toBe(409);
    expect((await ship(s, late)).status).toBe(409);
  });

  it("never cancels cash-on-delivery or confirmed bank-transfer orders", async () => {
    const s = await newSeller();
    const cod = await buy(s, "cod");
    const paid = await buy(s, "bank_transfer");
    await mark(paid.txId);
    await age(cod.orderId, 100);
    await age(paid.orderId, 100);
    await runCaseSweeps({ force: true });
    expect(await orderStatus(cod.orderId)).toBe("processing");
    expect(await orderStatus(paid.orderId)).toBe("processing");
  });

  it("keeps the shipping details hidden after an unpaid order is cancelled", async () => {
    const s = await newSeller();
    const o = await buy(s, "bank_transfer");
    await age(o.orderId, 49);
    await runCaseSweeps({ force: true });
    expect(await orderStatus(o.orderId)).toBe("cancelled");
    expect(leaks((await sellerOrder(s, o.orderId)).billing)).toEqual([]);
    expect(leaks((await sellerList(s))[0].billing)).toEqual([]);
  });

  it("keeps the shipping details hidden when the seller accepts a cancel request on an unpaid order", async () => {
    const s = await newSeller();
    const o = await buy(s, "bank_transfer");
    const opened = await call(openCaseRoute, "/api/cases", {
      method: "POST",
      cookie: buyer.cookie,
      body: { kind: "cancel", orderItemId: o.itemId, reason: "Duplicate order", refundMethod: "bank_transfer" },
    });
    expect(opened.status).toBe(201);
    const id: string = opened.json.id;
    const done = await call(caseActionRoute, `/api/cases/${id}/actions`, { method: "POST", cookie: s.user.cookie, body: { action: "accept" } }, params({ id }));
    expect(done.status).toBe(200);
    expect(leaks((await sellerOrder(s, o.orderId)).billing)).toEqual([]);
  });

  it("shows the address for the paid item when another item of the same order was cancelled unpaid", async () => {
    const s = await newSeller();
    const [a, b] = [await createProduct(s.store.id), await createProduct(s.store.id)];
    const placed = await call(placeOrder, "/api/orders", {
      method: "POST",
      cookie: buyer.cookie,
      body: { items: [a, b].map((p) => ({ productId: p.id, quantity: 1 })), paymentMethod: "bank_transfer", billing: address },
    });
    const orderId: string = placed.json.id;
    const txs = await query<{ id: string }>("SELECT t.id FROM seller_transactions t JOIN order_items i ON i.id = t.order_item_id WHERE i.order_id = $1", [orderId]);
    await mark(txs[0].id);
    expect(leaks(await sellerOrder(s, orderId))).toEqual([]); // the other item is still unpaid
    await age(orderId, 49);
    await runCaseSweeps({ force: true });
    expect((await sellerOrder(s, orderId)).billing).toMatchObject(address);
  });

  it("does not cancel an order whose receipt is waiting for the admin's check", async () => {
    const s = await newSeller();
    const o = await buy(s, "bank_transfer");
    const thread = await call(openSupport, "/api/support/conversations", { method: "POST", cookie: buyer.cookie });
    await call(
      sendSupportMessage,
      `/api/support/conversations/${thread.json.id}/messages`,
      { method: "POST", cookie: buyer.cookie, body: { images: ["https://res.cloudinary.com/demo/image/upload/v1/r.jpg"], orderId: o.orderId } },
      params({ id: thread.json.id }),
    );
    await age(o.orderId, 49);
    await runCaseSweeps({ force: true });
    expect(await orderStatus(o.orderId)).toBe("processing");
  });

  it("does not cancel a paid order the moment an admin undoes 'Paid' by mistake", async () => {
    const s = await newSeller();
    const o = await buy(s, "bank_transfer");
    await mark(o.txId);
    await age(o.orderId, 72);
    expect((await mark(o.txId, false)).status).toBe(200);
    await runCaseSweeps({ force: true });
    expect(await orderStatus(o.orderId)).toBe("processing");
  });
});

describe("cash on delivery", () => {
  it("the seller sees the address and can ship at once; 'Mark as received' is refused", async () => {
    const s = await newSeller();
    const o = await buy(s, "cod");
    expect((await sellerOrder(s, o.orderId)).billing).toMatchObject(address);
    expect((await mark(o.txId)).status).toBe(400);
    expect((await ship(s, o)).status).toBe(200);
  });
});

describe("admin payout and seller Payment Overview", () => {
  it("'Paid' zeroes the available funds for the admin (list and store view) and the seller", async () => {
    const s = await newSeller();
    await mark((await buy(s, "bank_transfer")).txId);
    await buy(s, "cod");
    expect((await pay(s, s.user.cookie)).status).toBe(403);
    expect((await pay(s)).json.amount).toBe(940);
    expect((await sellerView(s)).balance.available).toBe(0);
    expect((await adminView(s)).balance.available).toBe(0);
    const list = (await call(adminPayments, "/api/admin/payments", { cookie: admin.cookie })).json;
    expect(list.find((r: { storeId: string }) => r.storeId === s.store.id)).toMatchObject({ awaitingReceipt: true, balance: { available: 0 } });
  });

  it("two simultaneous 'Paid' clicks pay once", async () => {
    const s = await newSeller();
    await mark((await buy(s, "bank_transfer")).txId);
    const statuses = (await Promise.all([pay(s), pay(s)])).map((r) => r.status).sort();
    expect(statuses).toEqual([201, 400]);
  });

  it("only the paid store can confirm, once; status Paid -> Received and a new period collects new sales", async () => {
    const s = await newSeller();
    const other = await newSeller();
    await mark((await buy(s, "bank_transfer")).txId);
    await pay(s);
    const id: string = (await sellerView(s)).pendingReceipts[0].id;
    expect((await receive(other, id)).status).toBe(404);
    const r = await receive(s, id);
    expect(r.status).toBe(200);
    expect((await receive(s, id)).status).toBe(404);

    let v = await sellerView(s);
    expect(v.pendingReceipts).toEqual([]);
    expect(v.transactions).toEqual([]);
    expect(v.history[0].receivedAt).toBeTruthy();
    expect(v.history[0].transactions).toHaveLength(1);

    await mark((await buy(s, "bank_transfer", 1550, 450)).txId);
    v = await sellerView(s);
    expect(v.balance.available).toBe(1940);
    expect(v.transactions).toHaveLength(1);
    expect(v.history).toHaveLength(1);
    expect((await pay(s)).json.amount).toBe(1940);
  });

  it("the period joins Payment History only after the seller confirms receipt", async () => {
    const s = await newSeller();
    await mark((await buy(s, "bank_transfer")).txId);
    await pay(s);
    const before = await sellerView(s);
    expect(before.history).toEqual([]);
    await receive(s, before.pendingReceipts[0].id);
    expect((await sellerView(s)).history).toHaveLength(1);
  });

  it("confirming receipt moves the next payout date on by one payout", async () => {
    const s = await newSeller();
    const upcoming = payoutDateFrom(todayInColombo());
    await mark((await buy(s, "bank_transfer")).txId);
    await pay(s);
    const id: string = (await sellerView(s)).pendingReceipts[0].id;
    await query("UPDATE seller_payouts SET paid_at = $2::date - 1 WHERE id = $1", [id, upcoming]); // paid just before the payout date
    expect((await sellerView(s)).nextPayoutDate).toBe(upcoming);
    expect((await receive(s, id)).json.nextPayoutDate).toBe(addDays(upcoming, 14));
    expect((await sellerView(s)).nextPayoutDate).toBe(addDays(upcoming, 14));
    expect((await adminView(s)).nextPayoutDate).toBe(addDays(upcoming, 14));
  });

  it("lists every unconfirmed payout, so an earlier one is not lost when won.lk pays again", async () => {
    const s = await newSeller();
    for (const price of [550, 1550]) {
      await mark((await buy(s, "bank_transfer", price)).txId);
      await pay(s);
    }
    const ids = (await sellerView(s)).pendingReceipts.map((p: { id: string }) => p.id);
    expect(ids).toHaveLength(2);
    await receive(s, ids[1]);
    const v = await sellerView(s);
    expect(v.pendingReceipts.map((p: { id: string }) => p.id)).toEqual([ids[0]]);
    expect(v.history.map((p: { id: string }) => p.id)).toEqual([ids[1]]);
  });

  it("keeps payment history for about 3 months", async () => {
    const s = await newSeller();
    await mark((await buy(s, "bank_transfer")).txId);
    await pay(s);
    const id: string = (await sellerView(s)).pendingReceipts[0].id;
    await receive(s, id);
    const receivedDaysAgo = (d: number) =>
      query("UPDATE seller_payouts SET paid_at = now() - make_interval(days => $2), received_at = now() - make_interval(days => $2) WHERE id = $1", [id, d]);
    await receivedDaysAgo(85);
    expect((await sellerView(s)).history).toHaveLength(1);
    await receivedDaysAgo(95);
    expect((await sellerView(s)).history).toHaveLength(0);
  });
});

describe("payout dates (every other Monday, Sri Lanka time)", () => {
  it("are always a Monday, 14 days apart, whatever the server's time zone", () => {
    const zone = process.env.TZ;
    try {
      for (const tz of ["UTC", "Asia/Colombo", "America/New_York"]) {
        process.env.TZ = tz;
        const seen = new Set<string>();
        for (let t = Date.UTC(2026, 11, 1); t < Date.UTC(2027, 5, 1); t += 3_600_000) seen.add(nextPayoutDate(null, todayInColombo(new Date(t))));
        const dates = [...seen];
        expect(dates.slice(0, 3)).toEqual(["2026-12-07", "2026-12-21", "2027-01-04"]);
        for (const [i, d] of dates.entries()) {
          expect(new Date(d).getUTCDay()).toBe(1);
          if (i > 0) expect(d).toBe(addDays(dates[i - 1], 14));
        }
      }
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });

  it.each([
    ["no payout yet", null, "2026-12-19", "2026-12-21"],
    ["on the payout date, before it is paid", null, "2026-12-21", "2026-12-21"],
    ["paid early and confirmed", "2026-12-19", "2026-12-19", "2027-01-04"],
    ["paid on the day and confirmed", "2026-12-21", "2026-12-21", "2027-01-04"],
    ["paid late: no payout is skipped", "2026-12-23", "2026-12-23", "2027-01-04"],
    ["an old confirmed payout", "2026-11-23", "2026-12-19", "2026-12-21"],
  ])("%s", (_name, paidOn, today, expected) => expect(nextPayoutDate(paidOn, today)).toBe(expected));
});
