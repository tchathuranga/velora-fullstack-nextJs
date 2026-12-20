import { beforeAll, describe, expect, it, vi } from "vitest";
import { GET as negativeBalances } from "@/app/api/admin/balances/route";
import { POST as balanceAction } from "@/app/api/admin/balances/[storeId]/route";
import { GET as storePayments } from "@/app/api/admin/payments/[storeId]/route";
import { POST as payout } from "@/app/api/admin/payouts/route";
import { GET as adminReports } from "@/app/api/admin/reports/route";
import { PATCH as reviewReport } from "@/app/api/admin/reports/[id]/route";
import { PATCH as confirmTransaction } from "@/app/api/admin/transactions/[id]/route";
import { POST as notReceived } from "@/app/api/admin/transactions/[id]/not-received/route";
import { GET as listCases, POST as openCaseRoute } from "@/app/api/cases/route";
import { GET as getCaseRoute } from "@/app/api/cases/[id]/route";
import { POST as caseActionRoute } from "@/app/api/cases/[id]/actions/route";
import { GET as listConversations, POST as startConversation } from "@/app/api/conversations/route";
import { POST as sendMessage } from "@/app/api/conversations/[id]/messages/route";
import { GET as followsList } from "@/app/api/follows/route";
import { POST as placeOrder } from "@/app/api/orders/route";
import { GET as getOrder } from "@/app/api/orders/[id]/route";
import { PATCH as setShipment } from "@/app/api/orders/[id]/items/[itemId]/route";
import { POST as enquire } from "@/app/api/orders/[id]/items/[itemId]/enquiry/route";
import { POST as confirmReceived } from "@/app/api/orders/[id]/items/[itemId]/received/route";
import { GET as listProducts, POST as createListing } from "@/app/api/products/route";
import { GET as getProduct } from "@/app/api/products/[slug]/route";
import { POST as reportPurchase } from "@/app/api/reports/route";
import { GET as sellerPayments } from "@/app/api/seller/payments/route";
import { POST as payoutReceived } from "@/app/api/seller/payouts/[id]/received/route";
import { DELETE as unfollow, GET as followState, PATCH as muteFollow, POST as follow } from "@/app/api/stores/[slug]/follow/route";
import { PATCH as setVacation } from "@/app/api/stores/mine/vacation/route";
import { GET as supportThreads, POST as openSupport } from "@/app/api/support/conversations/route";
import { POST as sendSupportMessage } from "@/app/api/support/conversations/[id]/messages/route";
import { hasReturnOrRefundOption } from "@/lib/cases";
import { addDays, todayInColombo } from "@/lib/shipping";
import { runCaseSweeps } from "@/server/cases";
import { billing, call, createProduct, createStore, createUser, params, query, queryOne } from "./helpers/api";

// Each flow makes many sequential requests; against a remote database they need more than the default 20 s.
vi.setConfig({ testTimeout: 120_000 });

type User = Awaited<ReturnType<typeof createUser>>;
type Store = Awaited<ReturnType<typeof createStore>>;

const photo = "https://res.cloudinary.com/demo/image/upload/v1/evidence.jpg";
const bankDetails = { accountHolder: "Jane Buyer", accountNumber: "123456", bankName: "BOC", branchName: "Colombo", telephone: "0771234567" };

let admin: User;
let buyer: User;
let seller: User;
let store: Store;

beforeAll(async () => {
  process.env.CLOUDINARY_CLOUD_NAME = "demo";
  admin = await createUser({ role: "admin" });
  buyer = await createUser();
  seller = await createUser();
  store = await createStore(seller.id);
});

/** A fresh seller with their own store (so balances don't mix between tests). */
async function newSeller() {
  const user = await createUser();
  return { user, store: await createStore(user.id) };
}

/** The buyer buys one unit (Rs. 1000 + Rs. 200 shipping) from `s`. */
async function buy(method: "cod" | "bank_transfer", s: Store = store, who: User = buyer) {
  const p = await createProduct(s.id, { price: 1000, deliveryFee: 200, quantity: 5 });
  const res = await call(placeOrder, "/api/orders", {
    method: "POST",
    cookie: who.cookie,
    body: { items: [{ productId: p.id, quantity: 1 }], paymentMethod: method, billing },
  });
  expect(res.status).toBe(201);
  const itemId: string = res.json.items[0].id;
  const tx = (await queryOne<{ id: string }>("SELECT id FROM seller_transactions WHERE order_item_id = $1", [itemId]))!;
  return { orderId: res.json.id as string, itemId, txId: tx.id, product: p };
}

const markPaid = (txId: string) =>
  call(confirmTransaction, `/api/admin/transactions/${txId}`, { method: "PATCH", cookie: admin.cookie, body: { confirmed: true } }, params({ id: txId }));

const ship = (cookie: string, orderId: string, itemId: string) =>
  call(
    setShipment,
    `/api/orders/${orderId}/items/${itemId}`,
    { method: "PATCH", cookie, body: { trackingNumber: "TRK1", courierName: "Courier" } },
    params({ id: orderId, itemId }),
  );

const deliveryPassed = (itemId: string, daysAgo = 1) =>
  query("UPDATE order_items SET estimated_delivery = current_date - $2::int WHERE id = $1", [itemId, daysAgo]);

const open = (body: unknown, cookie = buyer.cookie) => call(openCaseRoute, "/api/cases", { method: "POST", cookie, body });
const act = (cookie: string, id: string, body: unknown) =>
  call(caseActionRoute, `/api/cases/${id}/actions`, { method: "POST", cookie, body }, params({ id }));
const getCase = (cookie: string, id: string) => call(getCaseRoute, `/api/cases/${id}`, { cookie }, params({ id }));
const txOf = (itemId: string) =>
  queryOne<{ status: string; payout_id: string | null }>("SELECT status, payout_id FROM seller_transactions WHERE order_item_id = $1", [itemId]);
const overview = async (cookie: string) => (await call(sellerPayments, "/api/seller/payments", { cookie })).json;
const wonMessages = (storeId: string) =>
  query<{ text: string; action: { label: string; href: string } | null }>(
    `SELECT m.text, m.action FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE c.kind = 'seller_support' AND c.store_id = $1 AND m.sender = 'admin' ORDER BY m.created_at`,
    [storeId],
  );

describe("bank transfer: the seller waits for won.lk to receive the payment", () => {
  it("hides the delivery address and blocks shipping until the admin marks the payment received", async () => {
    const { orderId, itemId, txId } = await buy("bank_transfer");
    const sellerView = () => call(getOrder, `/api/orders/${orderId}`, { cookie: seller.cookie, search: "?as=seller" }, params({ id: orderId }));

    const before = await sellerView();
    expect(before.json.awaitingPayment).toBe(true);
    expect(before.json.billing.street).toBe("");
    expect((await ship(seller.cookie, orderId, itemId)).status).toBe(409);

    expect((await markPaid(txId)).status).toBe(200);
    const after = await sellerView();
    expect(after.json.awaitingPayment).toBeUndefined();
    expect(after.json.billing.street).toBe(billing.street);
    expect((await ship(seller.cookie, orderId, itemId)).status).toBe(200);
    const bell = await query<{ title: string }>("SELECT title FROM notifications WHERE user_id = $1", [seller.id]);
    expect(bell.map((n) => n.title)).toContain("Payment received - ready to ship");
  });

  it("only marks bank-transfer payments as received", async () => {
    const { txId } = await buy("cod");
    expect((await markPaid(txId)).status).toBe(400);
  });

  it("cancels lines that are not paid within 2 days and puts the stock back", async () => {
    const { orderId, itemId, product } = await buy("bank_transfer");
    await query("UPDATE orders SET created_at = now() - interval '3 days' WHERE id = $1", [orderId]);
    await runCaseSweeps({ force: true });

    expect((await txOf(itemId))!.status).toBe("cancelled");
    const item = await queryOne<{ cancelled_at: Date | null }>("SELECT cancelled_at FROM order_items WHERE id = $1", [itemId]);
    expect(item!.cancelled_at).not.toBeNull();
    expect((await queryOne<{ status: string }>("SELECT status FROM orders WHERE id = $1", [orderId]))!.status).toBe("cancelled");
    expect((await queryOne<{ quantity: number }>("SELECT quantity FROM products WHERE id = $1", [product.id]))!.quantity).toBe(5);
  });
});

describe("bank transfer past 2 days: an admin decides when the buyer may have paid", () => {
  const status = async (orderId: string) => (await queryOne<{ status: string }>("SELECT status FROM orders WHERE id = $1", [orderId]))!.status;
  const passDeadline = async (orderId: string) => {
    await query("UPDATE orders SET created_at = now() - interval '49 hours' WHERE id = $1", [orderId]);
    await runCaseSweeps({ force: true });
  };
  const sendToWon = async (who: User, body: object) => {
    const thread = await call(openSupport, "/api/support/conversations", { method: "POST", cookie: who.cookie });
    const sent = await call(
      sendSupportMessage,
      `/api/support/conversations/${thread.json.id}/messages`,
      { method: "POST", cookie: who.cookie, body },
      params({ id: thread.json.id }),
    );
    expect(sent.status).toBe(201);
  };
  const reject = (txId: string, cookie = admin.cookie) =>
    call(notReceived, `/api/admin/transactions/${txId}/not-received`, { method: "POST", cookie }, params({ id: txId }));
  const unmark = (txId: string) =>
    call(confirmTransaction, `/api/admin/transactions/${txId}`, { method: "PATCH", cookie: admin.cookie, body: { confirmed: false } }, params({ id: txId }));
  const row = async (s: Store, txId: string) =>
    (await call(storePayments, `/api/admin/payments/${s.id}`, { cookie: admin.cookie }, params({ storeId: s.id }))).json.transactions.find(
      (t: { id: string }) => t.id === txId,
    );

  it("keeps an order whose receipt was sent, with or without the order attached, and can still be marked received", async () => {
    for (const attach of [true, false]) {
      const who = await createUser();
      const o = await buy("bank_transfer", store, who);
      await sendToWon(who, { images: [photo], ...(attach ? { orderId: o.orderId } : {}) });
      expect(await row(store, o.txId)).toMatchObject({ receiptSent: true });
      expect((await row(store, o.txId)).overdue).toBeUndefined();
      await passDeadline(o.orderId);
      expect(await status(o.orderId)).toBe("processing");
      expect(await row(store, o.txId)).toMatchObject({ receiptSent: true, overdue: true });
      expect((await ship(seller.cookie, o.orderId, o.itemId)).status).toBe(409); // still not shippable
      expect((await markPaid(o.txId)).status).toBe(200);
      expect((await ship(seller.cookie, o.orderId, o.itemId)).status).toBe(200);
    }
  });

  it("still cancels when there is no receipt for that order: text only, an older photo, another order's or another buyer's receipt", async () => {
    const who = await createUser();
    await sendToWon(who, { images: [photo] });
    await query("UPDATE messages SET created_at = now() - interval '5 days' WHERE conversation_id IN (SELECT id FROM conversations WHERE buyer_id = $1)", [who.id]);
    const unpaid = await buy("bank_transfer", store, who);
    const other = await buy("bank_transfer", store, who);
    await sendToWon(who, { text: "How do I pay?", orderId: unpaid.orderId });
    await sendToWon(who, { images: [photo], orderId: other.orderId });
    await sendToWon(await createUser(), { images: [photo] });
    await passDeadline(unpaid.orderId);
    expect(await status(unpaid.orderId)).toBe("cancelled");
    expect(await status(other.orderId)).toBe("processing");
  });

  it("'Not received' cancels after the 2 days, restocks and tells both sides; never earlier, never a paid or COD order", async () => {
    const who = await createUser();
    const o = await buy("bank_transfer", store, who);
    await sendToWon(who, { images: [photo], orderId: o.orderId });
    expect((await reject(o.txId)).status).toBe(409); // the buyer still has time
    await passDeadline(o.orderId);
    expect((await reject(o.txId, seller.cookie)).status).toBe(403);
    expect((await reject("TXN-0-0")).status).toBe(404);
    expect((await reject(o.txId)).status).toBe(200);
    expect((await reject(o.txId)).status).toBe(409);
    expect(await status(o.orderId)).toBe("cancelled");
    expect((await queryOne<{ quantity: number }>("SELECT quantity FROM products WHERE id = $1", [o.product.id]))!.quantity).toBe(5);
    for (const id of [who.id, seller.id]) {
      expect(await query("SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'Order cancelled' AND body LIKE $2", [id, `${o.orderId}%`])).toHaveLength(1);
    }

    const paid = await buy("bank_transfer", store, who);
    await markPaid(paid.txId);
    const cod = await buy("cod", store, who);
    for (const x of [paid, cod]) {
      await passDeadline(x.orderId);
      expect((await reject(x.txId)).status).toBe(409);
      expect(await status(x.orderId)).toBe("processing");
    }
  });

  it("undoing 'Paid' by mistake never lets an old order be cancelled automatically", async () => {
    const o = await buy("bank_transfer");
    await markPaid(o.txId);
    await passDeadline(o.orderId);
    expect((await unmark(o.txId)).status).toBe(200);
    await runCaseSweeps({ force: true });
    expect(await status(o.orderId)).toBe("processing");
    const view = await call(getOrder, `/api/orders/${o.orderId}`, { cookie: seller.cookie, search: "?as=seller" }, params({ id: o.orderId }));
    expect(view.json.awaitingPayment).toBe(true); // unpaid again, so the address is hidden again
    expect((await markPaid(o.txId)).status).toBe(200);
  });
});

describe("order cancellation", () => {
  it("cash on delivery: the seller accepts and the request completes at once", async () => {
    const { orderId, itemId, product } = await buy("cod");
    const opened = await open({ kind: "cancel", orderItemId: itemId, reason: "Duplicate order", refundMethod: "bank_transfer" });
    expect(opened.status).toBe(201);
    const id: string = opened.json.id;
    expect(id).toMatch(/^CNL-\d+$/);

    // The seller hears about it, with a button to the request, and the payment is on hold meanwhile.
    const message = (await wonMessages(store.id)).find((m) => m.text.includes(id))!;
    expect(message.text).toContain("within 2 days (48 hours)");
    expect(message.action).toMatchObject({ label: "Manage Cancel Requests" });
    const held = (await overview(seller.cookie)).transactions.find((t: { orderId: string }) => t.orderId === orderId);
    expect(held.onHold).toBe(true);
    expect((await open({ kind: "cancel", orderItemId: itemId, reason: "Duplicate order", refundMethod: "bank_transfer" })).status).toBe(409);

    const accepted = await act(seller.cookie, id, { action: "accept" });
    expect(accepted.status).toBe(200);
    expect(accepted.json).toMatchObject({ status: "completed", resolution: "cancelled" });
    expect((await txOf(itemId))!.status).toBe("cancelled");
    expect((await queryOne<{ quantity: number }>("SELECT quantity FROM products WHERE id = $1", [product.id]))!.quantity).toBe(5);
    expect((await queryOne<{ status: string }>("SELECT status FROM orders WHERE id = $1", [orderId]))!.status).toBe("cancelled");
  });

  it("requires a reason (and words for 'Other') and is not possible once shipped", async () => {
    const { orderId, itemId } = await buy("cod");
    expect((await open({ kind: "cancel", orderItemId: itemId, reason: "Other", refundMethod: "bank_transfer" })).status).toBe(400);
    expect((await open({ kind: "cancel", orderItemId: itemId, reason: "Duplicate order" })).status).toBe(400);
    await ship(seller.cookie, orderId, itemId);
    expect((await open({ kind: "cancel", orderItemId: itemId, reason: "Duplicate order", refundMethod: "bank_transfer" })).status).toBe(409);
  });

  it("paid bank transfer: accept → buyer's bank details → won.lk refunds", async () => {
    const { itemId, txId } = await buy("bank_transfer");
    await markPaid(txId);
    const { id } = (await open({ kind: "cancel", orderItemId: itemId, reason: "I changed my mind", refundMethod: "bank_transfer" })).json;

    expect((await act(seller.cookie, id, { action: "accept" })).json.status).toBe("awaiting_bank_details");
    expect((await act(buyer.cookie, id, { action: "bank_details", bankDetails: { ...bankDetails, branchName: "" } })).status).toBe(400);
    expect((await act(buyer.cookie, id, { action: "bank_details", bankDetails })).json.status).toBe("awaiting_admin_refund");

    // Only admins see the bank details.
    expect((await getCase(admin.cookie, id)).json.bankDetails).toEqual(bankDetails);
    expect((await getCase(buyer.cookie, id)).json.bankDetails).toBeUndefined();
    expect((await getCase(seller.cookie, id)).json.bankDetails).toBeUndefined();
    expect((await act(seller.cookie, id, { action: "refund_issued" })).status).toBe(403);

    const refunded = await act(admin.cookie, id, { action: "refund_issued" });
    expect(refunded.json).toMatchObject({ status: "completed", resolution: "refunded", refundAmount: 1200 });
    expect((await txOf(itemId))!.status).toBe("refunded");
  });

  it("bank details that can't be decrypted only affect their own request", async () => {
    const refundable = async () => {
      const { itemId, txId } = await buy("bank_transfer");
      await markPaid(txId);
      const id: string = (await open({ kind: "cancel", orderItemId: itemId, reason: "Duplicate order", refundMethod: "bank_transfer" })).json.id;
      await act(seller.cookie, id, { action: "accept" });
      await act(buyer.cookie, id, { action: "bank_details", bankDetails });
      return id;
    };
    const good = await refundable();
    const bad = await refundable();
    const saved = process.env.BANK_DETAILS_KEY;
    process.env.BANK_DETAILS_KEY = Buffer.alloc(32, 7).toString("base64");
    const { encryptBankDetails } = await import("@/server/crypto");
    const otherKey = encryptBankDetails(bankDetails);
    process.env.BANK_DETAILS_KEY = saved;
    await query("UPDATE order_cases SET bank_details_enc = $2 WHERE id = $1", [bad, otherKey]);

    const list = await call(listCases, "/api/cases", { cookie: admin.cookie, search: "?as=admin" });
    expect(list.status).toBe(200);
    const find = (id: string) => list.json.find((c: { id: string }) => c.id === id);
    expect(find(good).bankDetails).toEqual(bankDetails);
    expect(find(good).bankDetailsUnreadable).toBeUndefined();
    expect(find(bad)).toMatchObject({ hasBankDetails: true, bankDetailsUnreadable: true });
    expect(find(bad).bankDetails).toBeUndefined();
    expect((await getCase(admin.cookie, bad)).json.bankDetailsUnreadable).toBe(true);
    expect((await getCase(buyer.cookie, bad)).json.bankDetailsUnreadable).toBeUndefined();
  });

  it("declined because it was already shipped (with tracking), or by messaging the buyer", async () => {
    const a = await buy("cod");
    const first = (await open({ kind: "cancel", orderItemId: a.itemId, reason: "Duplicate order", refundMethod: "bank_transfer" })).json.id;
    const declined = await act(seller.cookie, first, { action: "decline_shipped", trackingNumber: "TRK9", courierName: "Fast" });
    expect(declined.json).toMatchObject({ status: "declined", resolution: "declined_shipped", sellerTrackingNumber: "TRK9" });
    expect(await queryOne("SELECT 1 FROM shipments WHERE order_item_id = $1", [a.itemId])).not.toBeNull();

    const b = await buy("cod");
    const second = (await open({ kind: "cancel", orderItemId: b.itemId, reason: "Duplicate order", refundMethod: "bank_transfer" })).json.id;
    const messaged = await act(seller.cookie, second, { action: "decline_message" });
    expect(messaged.json.status).toBe("declined");
    expect(messaged.json.conversationId).toBeTruthy();
  });

  it("lets won.lk step in only after the seller's 48 hours", async () => {
    const { itemId } = await buy("cod");
    const id = (await open({ kind: "cancel", orderItemId: itemId, reason: "Duplicate order", refundMethod: "bank_transfer" })).json.id;
    expect((await act(admin.cookie, id, { action: "approve" })).status).toBe(409);
    await query("UPDATE order_cases SET seller_deadline = now() - interval '1 minute' WHERE id = $1", [id]);
    expect((await getCase(admin.cookie, id)).json.escalated).toBe(true);
    const approved = await act(admin.cookie, id, { action: "approve" });
    expect(approved.json).toMatchObject({ status: "completed", approvedBy: "admin" });
  });

  it("keeps the refund open when the buyer sent a receipt that no admin has checked yet", async () => {
    const start = async () => {
      const who = await createUser();
      const o = await buy("bank_transfer", store, who);
      const thread = await call(openSupport, "/api/support/conversations", { method: "POST", cookie: who.cookie });
      await call(
        sendSupportMessage,
        `/api/support/conversations/${thread.json.id}/messages`,
        { method: "POST", cookie: who.cookie, body: { images: [photo], orderId: o.orderId } },
        params({ id: thread.json.id }),
      );
      const id: string = (await open({ kind: "cancel", orderItemId: o.itemId, reason: "Duplicate order", refundMethod: "bank_transfer" }, who.cookie)).json.id;
      expect((await act(seller.cookie, id, { action: "accept" })).json).toMatchObject({ status: "awaiting_bank_details", paymentReceived: false });
      return { ...o, who, caseId: id };
    };

    // The money did arrive: the buyer is refunded, and the seller only loses the sale.
    const paid = await start();
    const before = (await overview(seller.cookie)).balance.available;
    expect((await act(paid.who.cookie, paid.caseId, { action: "bank_details", bankDetails })).json.status).toBe("awaiting_admin_refund");
    expect((await act(admin.cookie, paid.caseId, { action: "refund_issued" })).json).toMatchObject({ resolution: "refunded", refundAmount: 1200 });
    expect((await txOf(paid.itemId))!.status).toBe("refunded");
    expect((await overview(seller.cookie)).balance.available).toBe(before);

    // It never arrived: only an admin can close the request without a refund.
    const unpaid = await start();
    expect((await act(seller.cookie, unpaid.caseId, { action: "payment_not_received" })).status).toBe(403);
    expect((await act(admin.cookie, unpaid.caseId, { action: "payment_not_received" })).json).toMatchObject({ status: "completed", resolution: "cancelled" });
    expect((await txOf(unpaid.itemId))!.status).toBe("cancelled");
    expect((await act(admin.cookie, unpaid.caseId, { action: "refund_issued" })).status).toBe(409);
  });

  it("never closes a payment marked as received as not received", async () => {
    const { itemId, txId } = await buy("bank_transfer");
    await markPaid(txId);
    const id = (await open({ kind: "cancel", orderItemId: itemId, reason: "Duplicate order", refundMethod: "bank_transfer" })).json.id;
    await act(seller.cookie, id, { action: "accept" });
    expect((await act(admin.cookie, id, { action: "payment_not_received" })).status).toBe(409);
    expect((await getCase(buyer.cookie, id)).json.status).toBe("awaiting_bank_details");
  });

  it("completes at once when the buyer neither paid nor sent a receipt", async () => {
    const who = await createUser();
    const { itemId } = await buy("bank_transfer", store, who);
    const id = (await open({ kind: "cancel", orderItemId: itemId, reason: "Duplicate order", refundMethod: "bank_transfer" }, who.cookie)).json.id;
    expect((await act(seller.cookie, id, { action: "accept" })).json).toMatchObject({ status: "completed", resolution: "cancelled" });
  });

  it("can't be declined as shipped before won.lk has the buyer's payment", async () => {
    const { itemId, txId } = await buy("bank_transfer");
    const id = (await open({ kind: "cancel", orderItemId: itemId, reason: "Duplicate order", refundMethod: "bank_transfer" })).json.id;
    const decline = () => act(seller.cookie, id, { action: "decline_shipped", trackingNumber: "TRK9", courierName: "Fast" });
    expect((await decline()).status).toBe(409);
    expect(await query("SELECT 1 FROM shipments WHERE order_item_id = $1", [itemId])).toHaveLength(0);
    await markPaid(txId);
    expect((await decline()).json.status).toBe("declined");
  });

  it("can't be declined once the seller's 48 hours are over, only accepted or approved by won.lk", async () => {
    for (const finish of ["seller", "admin"] as const) {
      const { itemId } = await buy("cod");
      const id = (await open({ kind: "cancel", orderItemId: itemId, reason: "Duplicate order", refundMethod: "bank_transfer" })).json.id;
      await query("UPDATE order_cases SET seller_deadline = now() - interval '1 minute' WHERE id = $1", [id]);
      expect((await act(seller.cookie, id, { action: "decline_message" })).status).toBe(409);
      expect((await act(seller.cookie, id, { action: "decline_shipped", trackingNumber: "T", courierName: "C" })).status).toBe(409);
      const done = finish === "seller" ? await act(seller.cookie, id, { action: "accept" }) : await act(admin.cookie, id, { action: "approve" });
      expect(done.json).toMatchObject({ status: "completed", approvedBy: finish });
      if (finish === "admin") expect((await wonMessages(store.id)).at(-1)!.text).toContain("Nothing is deducted from your funds");
    }
  });

  it("won.lk can reject a late cancellation with a reason: the order goes on and the payment is released", async () => {
    const s = await newSeller();
    const { orderId, itemId, txId } = await buy("bank_transfer", s.store);
    await markPaid(txId);
    const id = (await open({ kind: "cancel", orderItemId: itemId, reason: "Duplicate order", refundMethod: "bank_transfer" })).json.id;
    const reject = (cookie: string, reason = "Already on its way") => act(cookie, id, { action: "reject", reason });

    expect((await reject(admin.cookie)).status).toBe(409); // the seller still has time
    await query("UPDATE order_cases SET seller_deadline = now() - interval '1 minute' WHERE id = $1", [id]);
    expect((await reject(admin.cookie, " ")).status).toBe(400);
    expect((await reject(s.user.cookie)).status).toBe(403);
    expect((await reject(buyer.cookie)).status).toBe(403);
    expect((await overview(s.user.cookie)).balance).toMatchObject({ onHold: 1200, available: 0 });

    expect((await reject(admin.cookie)).json).toMatchObject({ status: "declined", resolution: "declined_admin" });
    expect((await overview(s.user.cookie)).balance).toMatchObject({ onHold: 0, available: 1164 });
    expect((await wonMessages(s.store.id)).at(-1)!.text).toContain("Reason: Already on its way");
    const toBuyer = await query<{ text: string }>("SELECT text FROM messages WHERE case_id = $1 AND text LIKE 'Dear Buyer%'", [id]);
    expect(toBuyer[0].text).toContain("Reason: Already on its way");

    expect((await act(admin.cookie, id, { action: "approve" })).status).toBe(409);
    expect((await ship(s.user.cookie, orderId, itemId)).status).toBe(200); // the seller can ship again
  });

  it("only rejects cancellations, not returns", async () => {
    const { orderId, itemId, txId } = await buy("bank_transfer");
    await markPaid(txId);
    await ship(seller.cookie, orderId, itemId);
    const body = { kind: "return", orderItemId: itemId, reason: "Poor quality", details: "x", images: [photo], buyerRequirement: "refund" };
    const id = (await open(body)).json.id;
    await query("UPDATE order_cases SET seller_deadline = now() - interval '1 minute' WHERE id = $1", [id]);
    expect((await act(admin.cookie, id, { action: "reject", reason: "No" })).status).toBe(409);
  });

  it("keeps requests private to the buyer, the store and admins", async () => {
    const { itemId } = await buy("cod");
    const id = (await open({ kind: "cancel", orderItemId: itemId, reason: "Duplicate order", refundMethod: "bank_transfer" })).json.id;
    const stranger = await newSeller();
    expect((await getCase(stranger.user.cookie, id)).status).toBe(404);
    expect((await act(stranger.user.cookie, id, { action: "accept" })).status).toBe(404);
    expect((await open({ kind: "cancel", orderItemId: itemId, reason: "Duplicate order", refundMethod: "bank_transfer" }, stranger.user.cookie)).status).toBe(404);

    const sellerList = await call(listCases, "/api/cases", { cookie: seller.cookie, search: "?as=seller&kind=cancel" });
    expect(sellerList.json.some((c: { id: string }) => c.id === id)).toBe(true);
    expect((await call(listCases, "/api/cases", { cookie: buyer.cookie, search: "?as=admin" })).status).toBe(403);
  });
});

describe("refund for an item not received", () => {
  it("message → buyer continues → seller refunds → won.lk pays", async () => {
    const { orderId, itemId, txId } = await buy("bank_transfer");
    await markPaid(txId);
    await ship(seller.cookie, orderId, itemId);
    const body = { kind: "refund", orderItemId: itemId, details: "Nothing arrived" };
    expect((await open(body)).status).toBe(409); // not before the estimated delivery date
    await deliveryPassed(itemId);

    const id = (await open(body)).json.id;
    expect(id).toMatch(/^REF-/);
    const messaged = await act(seller.cookie, id, { action: "message_buyer" });
    expect(messaged.json.status).toBe("awaiting_buyer");
    expect(messaged.json.conversationId).toBeTruthy();

    expect((await act(buyer.cookie, id, { action: "continue" })).json).toMatchObject({ status: "open", buyerContinued: true });
    expect((await act(seller.cookie, id, { action: "message_buyer" })).status).toBe(409); // only "Issue refund" is left
    expect((await act(seller.cookie, id, { action: "accept" })).json.status).toBe("awaiting_bank_details");
    await act(buyer.cookie, id, { action: "bank_details", bankDetails });
    expect((await act(admin.cookie, id, { action: "refund_issued" })).json.status).toBe("completed");

    // An item is refunded once: a return can't be opened on top of the completed refund.
    const again = await open({ kind: "return", orderItemId: itemId, reason: "Product received with damages", details: "Broken", images: [photo], buyerRequirement: "refund" });
    expect(again.status).toBe(409);
    expect(again.json.error).toMatch(/already been refunded/);
  });

  it("takes back a refund of a sale that was already paid out", async () => {
    const s = await newSeller();
    const { orderId, itemId, txId } = await buy("bank_transfer", s.store);
    await markPaid(txId);
    await call(payout, "/api/admin/payouts", { method: "POST", cookie: admin.cookie, body: { storeId: s.store.id } });
    await ship(s.user.cookie, orderId, itemId);
    await deliveryPassed(itemId);
    const id = (await open({ kind: "refund", orderItemId: itemId, details: "Nothing arrived" })).json.id;
    await act(s.user.cookie, id, { action: "accept" });
    await act(buyer.cookie, id, { action: "bank_details", bankDetails });
    await act(admin.cookie, id, { action: "refund_issued" });

    const { balance, adjustments } = await overview(s.user.cookie);
    expect(adjustments).toHaveLength(1);
    expect(balance.available).toBe(-(1200 - 36));
  });

  it("closes the request when the buyer doesn't answer the seller within 2 days", async () => {
    const { orderId, itemId, txId } = await buy("bank_transfer");
    await markPaid(txId);
    await ship(seller.cookie, orderId, itemId);
    await deliveryPassed(itemId);
    const id = (await open({ kind: "refund", orderItemId: itemId, details: "Late" })).json.id;
    await act(seller.cookie, id, { action: "message_buyer" });
    await query("UPDATE order_cases SET buyer_deadline = now() - interval '1 minute' WHERE id = $1", [id]);
    await runCaseSweeps({ force: true });

    expect((await getCase(buyer.cookie, id)).json).toMatchObject({ status: "closed", resolution: "auto_closed" });
    expect((await open({ kind: "refund", orderItemId: itemId, details: "Again" })).status).toBe(409);
  });

  it("'I received the package' rules out a refund, and cash-on-delivery orders use Report Purchase instead", async () => {
    const paid = await buy("bank_transfer");
    await markPaid(paid.txId);
    await ship(seller.cookie, paid.orderId, paid.itemId);
    await deliveryPassed(paid.itemId);
    const received = await call(
      confirmReceived,
      `/api/orders/${paid.orderId}/items/${paid.itemId}/received`,
      { method: "POST", cookie: buyer.cookie },
      params({ id: paid.orderId, itemId: paid.itemId }),
    );
    expect(received.status).toBe(200);
    expect((await open({ kind: "refund", orderItemId: paid.itemId, details: "x" })).status).toBe(409);

    const cod = await buy("cod");
    await ship(seller.cookie, cod.orderId, cod.itemId);
    await deliveryPassed(cod.itemId);
    expect((await open({ kind: "refund", orderItemId: cod.itemId, details: "x" })).status).toBe(400);
  });
});

describe("refund for an item not received: answering, deadlines and packages never sent", () => {
  /** A paid bank-transfer order from its own seller and buyer, past the estimated delivery date. */
  async function overdue({ shipped = true } = {}) {
    const s = await newSeller();
    const b = await createUser();
    const order = await buy("bank_transfer", s.store, b);
    await markPaid(order.txId);
    if (shipped) await ship(s.user.cookie, order.orderId, order.itemId);
    await deliveryPassed(order.itemId);
    return { s, b, ...order };
  }
  const apply = async (b: User, itemId: string) => (await open({ kind: "refund", orderItemId: itemId, details: "Nothing arrived" }, b.cookie)).json.id as string;
  const write = (cookie: string, conversationId: string, text: string) =>
    call(sendMessage, "/api/conversations/x/messages", { method: "POST", cookie, body: { text, images: [] } }, params({ id: conversationId }));
  const ask = (b: User, orderId: string, itemId: string) =>
    call(enquire, "/api/orders/x/items/x/enquiry", { method: "POST", cookie: b.cookie }, params({ id: orderId, itemId }));
  const itemOf = async (b: User, orderId: string) => (await call(getOrder, "/api/orders/x", { cookie: b.cookie }, params({ id: orderId }))).json.items[0];
  const expire = (id: string, column: "buyer_deadline" | "seller_deadline") =>
    query(`UPDATE order_cases SET ${column} = now() - interval '1 minute' WHERE id = $1 AND ${column} IS NOT NULL`, [id]);
  const sweep = () => runCaseSweeps({ force: true });

  it("a buyer who writes back in the chat is not closed as silent; the seller's next answer starts another 2 days", async () => {
    const { s, b, itemId } = await overdue();
    const id = await apply(b, itemId);
    const chat = (await act(s.user.cookie, id, { action: "message_buyer" })).json.conversationId;
    expect((await write(b.cookie, chat, "It still has not arrived")).status).toBe(201);
    expect((await getCase(b.cookie, id)).json).toMatchObject({ status: "open", buyerContinued: false, sellerMessaged: true });
    await expire(id, "buyer_deadline");
    await sweep();
    expect((await getCase(b.cookie, id)).json.status).toBe("open");

    await write(s.user.cookie, chat, "The courier says Friday");
    const waiting = (await getCase(b.cookie, id)).json;
    expect(waiting.status).toBe("awaiting_buyer");
    expect(Date.parse(waiting.buyerDeadline) - Date.now()).toBeGreaterThan(47 * 3600_000);
    await expire(id, "buyer_deadline");
    await sweep();
    expect((await getCase(b.cookie, id)).json).toMatchObject({ status: "closed", resolution: "auto_closed" });
  });

  it("the buyer can still continue after writing back, which doesn't give the seller more time", async () => {
    const { s, b, itemId } = await overdue();
    const id = await apply(b, itemId);
    expect((await act(b.cookie, id, { action: "continue" })).status).toBe(409); // the seller hasn't written yet
    const chat = (await act(s.user.cookie, id, { action: "message_buyer" })).json.conversationId;
    await write(b.cookie, chat, "No");
    const deadline = (await getCase(b.cookie, id)).json.sellerDeadline;
    expect((await act(b.cookie, id, { action: "continue" })).json).toMatchObject({ status: "open", buyerContinued: true, sellerDeadline: deadline });
    await write(s.user.cookie, chat, "Please wait");
    expect((await getCase(b.cookie, id)).json.status).toBe("open"); // only the refund is left
  });

  it("once the seller's 3 days are over, messaging the buyer no longer takes the case back from won.lk", async () => {
    const { s, b, itemId } = await overdue();
    const id = await apply(b, itemId);
    const chat = (await act(s.user.cookie, id, { action: "message_buyer" })).json.conversationId;
    await write(b.cookie, chat, "No");
    await expire(id, "seller_deadline");
    expect((await act(s.user.cookie, id, { action: "message_buyer" })).status).toBe(409);
    await write(s.user.cookie, chat, "Please wait");
    expect((await getCase(admin.cookie, id)).json).toMatchObject({ status: "open", escalated: true });
    expect((await act(admin.cookie, id, { action: "approve" })).json).toMatchObject({ status: "awaiting_bank_details", approvedBy: "admin" });
  });

  it("refunding a package that was never sent calls the line off: stock back, no shipping; silence can't count as received", async () => {
    const { s, b, orderId, itemId, product } = await overdue({ shipped: false });
    const id = await apply(b, itemId);
    expect((await act(s.user.cookie, id, { action: "message_buyer" })).status).toBe(409);
    expect((await act(s.user.cookie, id, { action: "accept" })).json.status).toBe("awaiting_bank_details");
    expect((await ship(s.user.cookie, orderId, itemId)).status).toBe(409);
    await act(b.cookie, id, { action: "bank_details", bankDetails });
    expect((await act(admin.cookie, id, { action: "refund_issued" })).json).toMatchObject({ status: "completed", resolution: "refunded" });
    const stock = await queryOne<{ quantity: number }>("SELECT quantity FROM products WHERE id = $1", [product.id]);
    expect(stock!.quantity).toBe(5);
    expect((await queryOne<{ status: string }>("SELECT status FROM orders WHERE id = $1", [orderId]))!.status).toBe("cancelled");
    expect((await txOf(itemId))!.status).toBe("refunded");
  });

  it("refunding a package that was sent doesn't put it back in stock, and tells the buyer who issued it", async () => {
    const { s, b, orderId, itemId, product } = await overdue();
    const id = await apply(b, itemId);
    await act(s.user.cookie, id, { action: "accept" });
    expect((await itemOf(b, orderId)).cancelledAt).toBeUndefined();
    expect((await queryOne<{ quantity: number }>("SELECT quantity FROM products WHERE id = $1", [product.id]))!.quantity).toBe(4);
    const bell = await query<{ title: string }>("SELECT title FROM notifications WHERE user_id = $1 AND type = 'refund'", [b.id]);
    expect(bell.map((n) => n.title)).toEqual(["The seller has issued your refund"]);
  });

  it("the seller sees the conversation of their own request, the buyer's view doesn't repeat it", async () => {
    const { s, b, itemId } = await overdue();
    const id = await apply(b, itemId);
    const chat = (await act(s.user.cookie, id, { action: "message_buyer" })).json.conversationId;
    await write(b.cookie, chat, "Where is it?");
    const seen = (await getCase(s.user.cookie, id)).json;
    expect(seen.conversation.map((m: { text: string }) => m.text)).toContain("Where is it?");
    expect(seen.bankDetails).toBeUndefined();
    expect((await getCase(b.cookie, id)).json.conversation).toBeUndefined();
  });

  it("asking the seller before applying: only for a package that is due; silence after the answer means received", async () => {
    const { s, b, orderId, itemId } = await overdue();
    const stranger = await createUser();
    expect((await ask(stranger, orderId, itemId)).status).toBe(404);
    const early = await buy("bank_transfer", s.store, b);
    await markPaid(early.txId);
    expect((await ask(b, early.orderId, early.itemId)).status).toBe(409);
    const cod = await buy("cod", s.store, b);
    await deliveryPassed(cod.itemId);
    expect((await ask(b, cod.orderId, cod.itemId)).status).toBe(400);

    const chat = (await ask(b, orderId, itemId)).json.conversationId;
    expect((await itemOf(b, orderId)).enquiry).toEqual({});
    await write(s.user.cookie, chat, "Hello"); // the buyer hasn't asked anything yet
    expect((await itemOf(b, orderId)).enquiry).toEqual({});
    await write(b.cookie, chat, "Where is my package?");
    await write(s.user.cookie, chat, "It was delivered on Monday");
    expect((await itemOf(b, orderId)).enquiry.replyBy).toBeTruthy();

    const late = () => query("UPDATE order_items SET not_received_reply_by = now() - interval '1 minute' WHERE id = $1 AND not_received_reply_by IS NOT NULL", [itemId]);
    await write(b.cookie, chat, "No it wasn't");
    await late();
    await sweep();
    expect((await itemOf(b, orderId)).receivedConfirmedAt).toBeUndefined(); // the buyer answered

    await write(s.user.cookie, chat, "Please check again");
    await late();
    await sweep();
    const item = await itemOf(b, orderId);
    expect(item.receivedConfirmedAt).toBeTruthy();
    expect(item.enquiry).toBeUndefined();
    expect((await open({ kind: "refund", orderItemId: itemId, details: "x" }, b.cookie)).status).toBe(409);
  });

  it("asking the seller doesn't stop the buyer from applying, and a package never sent is never taken as received", async () => {
    const { s, b, orderId, itemId } = await overdue({ shipped: false });
    const chat = (await ask(b, orderId, itemId)).json.conversationId;
    await write(b.cookie, chat, "Did you send it?");
    await write(s.user.cookie, chat, "Soon");
    expect((await itemOf(b, orderId)).enquiry).toEqual({});
    await apply(b, itemId);
    expect((await itemOf(b, orderId)).enquiry).toBeUndefined();
  });
});

describe("returns", () => {
  const returnBody = (orderItemId: string, extra: object = {}) => ({
    kind: "return",
    orderItemId,
    reason: "Product received with damages",
    details: "Broken screen",
    images: [photo],
    buyerRequirement: "refund",
    ...extra,
  });

  it("needs the package shipped, evidence photos, and to be within 14 days of the estimated delivery", async () => {
    const { orderId, itemId, txId } = await buy("bank_transfer");
    await markPaid(txId);
    expect((await open(returnBody(itemId))).status).toBe(409);
    await ship(seller.cookie, orderId, itemId);
    expect((await open(returnBody(itemId, { images: [] }))).status).toBe(400);
    expect((await open(returnBody(itemId, { images: Array(6).fill(photo) }))).status).toBe(400);
    await deliveryPassed(itemId, 20);
    expect((await open(returnBody(itemId))).status).toBe(409);
  });

  it("accepted: the buyer sends it back, gives bank details and is refunded (including the return cost)", async () => {
    const s = await newSeller();
    const { orderId, itemId, txId } = await buy("bank_transfer", s.store);
    await markPaid(txId);
    await ship(s.user.cookie, orderId, itemId);
    const id = (await open(returnBody(itemId))).json.id;
    expect(id).toMatch(/^RET-/);

    expect((await overview(s.user.cookie)).balance.onHold).toBe(1200);
    expect((await act(s.user.cookie, id, { action: "accept" })).json.status).toBe("awaiting_return_shipment");
    expect((await getCase(buyer.cookie, id)).json.returnAddress).toMatchObject({ businessName: "Shop Ltd", address: "Addr", city: "Kandy" });
    expect((await getCase(s.user.cookie, id)).json.returnAddress).toBeUndefined();

    const shipped = await act(buyer.cookie, id, { action: "return_shipment", trackingNumber: "RT1", courierName: "Post", returnCost: 150 });
    expect(shipped.json.status).toBe("awaiting_bank_details");
    await act(buyer.cookie, id, { action: "bank_details", bankDetails });
    const done = await act(admin.cookie, id, { action: "refund_issued" });
    expect(done.json).toMatchObject({ status: "completed", refundAmount: 1350 });
    const told = (await query<{ text: string }>("SELECT text FROM messages WHERE case_id = $1 AND sender = 'admin' AND text LIKE '%Refund details%'", [id]))[0];
    expect(told.text).toContain("Buyer name: Jane Buyer\nRefund amount: Rs. 1,350");

    const after = await overview(s.user.cookie);
    expect(after.balance.onHold).toBe(0);
    expect(after.balance.available).toBe(-150); // the sale left the balance; the return postage is the seller's
  });

  it("re-arranged: the seller sends it again, which completes the case and releases the payment", async () => {
    const { orderId, itemId, txId } = await buy("bank_transfer");
    await markPaid(txId);
    await ship(seller.cookie, orderId, itemId);
    const id = (await open(returnBody(itemId, { buyerRequirement: "rearrange" }))).json.id;
    const rearranging = await act(seller.cookie, id, { action: "rearrange" });
    expect(rearranging.json.status).toBe("rearranging");
    expect(rearranging.json.dispatchBy).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const done = await act(seller.cookie, id, { action: "rearranged", trackingNumber: "NEW1", courierName: "Fast" });
    expect(done.json).toMatchObject({ status: "completed", resolution: "rearranged", sellerTrackingNumber: "NEW1" });
    expect((await txOf(itemId))!.status).toBe("active");
  });

  it("can be cancelled by the buyer before it completes", async () => {
    const { orderId, itemId } = await buy("cod");
    await ship(seller.cookie, orderId, itemId);
    const id = (await open(returnBody(itemId))).json.id;
    expect((await act(buyer.cookie, id, { action: "cancel_request" })).json.status).toBe("cancelled");
    expect((await act(buyer.cookie, id, { action: "cancel_request" })).status).toBe(409);
    expect((await open(returnBody(itemId))).status).toBe(409); // closed for good
  });

  it("holds the full amount of a sale that was already paid out, without changing the available funds or that payout", async () => {
    const s = await newSeller();
    const { orderId, itemId, txId } = await buy("bank_transfer", s.store);
    await markPaid(txId);
    await ship(s.user.cookie, orderId, itemId);
    await call(payout, "/api/admin/payouts", { method: "POST", cookie: admin.cookie, body: { storeId: s.store.id } });
    expect((await overview(s.user.cookie)).balance).toMatchObject({ available: 0, onHold: 0 });

    const id = (await open(returnBody(itemId))).json.id;
    const held = await overview(s.user.cookie);
    expect(held.balance).toMatchObject({ bankNet: 0, available: 0, onHold: 1200 });
    expect(held.transactions).toHaveLength(1);
    expect(held.transactions[0]).toMatchObject({ id: txId, onHold: true, caseId: id });
    expect(held.pendingReceipts[0].transactions[0]).toMatchObject({ id: txId, onHold: false });
    const adminView = await call(storePayments, `/api/admin/payments/${s.store.id}`, { cookie: admin.cookie }, params({ storeId: s.store.id }));
    expect(adminView.json.balance.onHold).toBe(1200);

    await act(buyer.cookie, id, { action: "cancel_request" });
    const released = await overview(s.user.cookie);
    expect(released.balance).toMatchObject({ available: 0, onHold: 0 });
    expect(released.transactions).toHaveLength(0);
  });

  it("tells the admins when a return is opened and when the buyer cancels it", async () => {
    const { orderId, itemId } = await buy("cod");
    await ship(seller.cookie, orderId, itemId);
    const id = (await open(returnBody(itemId))).json.id;
    await act(buyer.cookie, id, { action: "cancel_request" });
    const bell = await query<{ title: string; link: string }>(
      "SELECT title, link FROM notifications WHERE user_id = $1 AND body LIKE $2 ORDER BY created_at",
      [admin.id, `${id}%`],
    );
    const link = `/admin/cases?kind=return&id=${id}`;
    expect(bell).toEqual([
      { title: "New return request", link },
      { title: "Return request cancelled", link },
    ]);
  });

  it("can't be re-arranged once the seller's 3 days are over, only accepted", async () => {
    const { orderId, itemId } = await buy("cod");
    await ship(seller.cookie, orderId, itemId);
    const id = (await open(returnBody(itemId))).json.id;
    await query("UPDATE order_cases SET seller_deadline = now() - interval '1 minute' WHERE id = $1", [id]);
    expect((await act(seller.cookie, id, { action: "rearrange" })).status).toBe(409);
    expect((await act(seller.cookie, id, { action: "accept" })).json.status).toBe("awaiting_return_shipment");
  });

  it("lets won.lk issue the refund when the re-arranged package isn't sent by its dispatch date", async () => {
    const { orderId, itemId } = await buy("cod");
    await ship(seller.cookie, orderId, itemId);
    const id = (await open(returnBody(itemId))).json.id;
    const rearranging = await act(seller.cookie, id, { action: "rearrange" });
    expect(rearranging.json).toMatchObject({ handlingDays: { min: 2, max: 3 }, dispatchBy: addDays(todayInColombo(), 3), escalated: false });
    expect((await act(admin.cookie, id, { action: "approve" })).status).toBe(409);
    await query("UPDATE order_cases SET dispatch_by = $2 WHERE id = $1", [id, todayInColombo()]);
    expect((await act(admin.cookie, id, { action: "approve" })).status).toBe(409); // the last day is still the seller's
    await query("UPDATE order_cases SET dispatch_by = $2 WHERE id = $1", [id, addDays(todayInColombo(), -1)]);
    expect((await getCase(admin.cookie, id)).json.escalated).toBe(true);

    const approved = await act(admin.cookie, id, { action: "approve" });
    expect(approved.json).toMatchObject({ status: "awaiting_return_shipment", approvedBy: "admin" });
    expect(approved.json.dispatchBy).toBeUndefined();
    expect((await act(seller.cookie, id, { action: "rearranged", trackingNumber: "N", courierName: "C" })).status).toBe(409);
  });

  it("offers Return/Refund after a finished return only while another option is left", async () => {
    const item = (extra: object) => ({ estimatedDelivery: addDays(todayInColombo(), -1), ...extra }) as Parameters<typeof hasReturnOrRefundOption>[0];
    const cases = [{ id: "RET-1", kind: "return", status: "completed", resolution: "rearranged" }];
    expect(hasReturnOrRefundOption(item({ cases: [] }), "cod")).toBe(true);
    expect(hasReturnOrRefundOption(item({ cases, estimatedDelivery: todayInColombo() }), "bank_transfer")).toBe(false);
    expect(hasReturnOrRefundOption(item({ cases }), "bank_transfer")).toBe(true); // the package sent again may not arrive
    expect(hasReturnOrRefundOption(item({ cases, receivedConfirmedAt: "2026-01-01" }), "bank_transfer")).toBe(false);
    expect(hasReturnOrRefundOption(item({ cases }), "cod")).toBe(true);
    expect(hasReturnOrRefundOption(item({ cases, reported: true }), "cod")).toBe(false);
  });
});

describe("payments: available funds, payouts, negative balances", () => {
  it("available = net bank-transfer sales − COD fees; paid out, confirmed by the seller and kept in the history", async () => {
    const s = await newSeller();
    const bank = await buy("bank_transfer", s.store);
    await markPaid(bank.txId);
    await buy("cod", s.store);
    await buy("bank_transfer", s.store); // not paid yet: not available

    const before = await overview(s.user.cookie);
    expect(before.balance).toMatchObject({ bankNet: 1164, codFees: 36, available: 1128, awaitingPayment: 1200 });
    const adminView = await call(storePayments, `/api/admin/payments/${s.store.id}`, { cookie: admin.cookie }, params({ storeId: s.store.id }));
    expect(adminView.json.balance.available).toBe(1128);

    const paid = await call(payout, "/api/admin/payouts", { method: "POST", cookie: admin.cookie, body: { storeId: s.store.id } });
    expect(paid.json.amount).toBe(1128);
    const after = await overview(s.user.cookie);
    expect(after.balance.available).toBe(0);
    expect(after.pendingReceipts[0].amount).toBe(1128);
    expect(after.transactions).toHaveLength(1); // only the unpaid bank transfer is left in the period

    const received = await call(
      payoutReceived,
      `/api/seller/payouts/${after.pendingReceipts[0].id}/received`,
      { method: "POST", cookie: s.user.cookie },
      params({ id: after.pendingReceipts[0].id }),
    );
    expect(received.status).toBe(200);
    const last = (await wonMessages(s.store.id)).at(-1)!;
    expect(last.text).toMatch(/^You have received Rs\. 1,128 in your available funds\. Your next payout date is \d{4}\/\d{2}\/\d{2}\.$/);
    const history = (await overview(s.user.cookie)).history;
    expect(history[0]).toMatchObject({ kind: "payout", amount: 1128 });
    expect(history[0].receivedAt).toBeTruthy();
    expect(history[0].transactions).toHaveLength(2);
  });

  it("a negative balance: 7 days to settle, selling can be limited, and the admin clears it", async () => {
    const s = await newSeller();
    const sold = await buy("cod", s.store);
    const { balance } = await overview(s.user.cookie);
    expect(balance.available).toBe(-36);
    expect(new Date(balance.settleBy).getTime() - new Date(balance.negativeSince).getTime()).toBe(7 * 24 * 60 * 60 * 1000);
    expect((await call(payout, "/api/admin/payouts", { method: "POST", cookie: admin.cookie, body: { storeId: s.store.id } })).status).toBe(400);

    const list = await call(negativeBalances, "/api/admin/balances", { cookie: admin.cookie });
    expect(list.json.outstanding.find((r: { storeId: string }) => r.storeId === s.store.id)).toMatchObject({ amount: -36, status: "outstanding" });

    const run = (action: string) =>
      call(balanceAction, `/api/admin/balances/${s.store.id}`, { method: "POST", cookie: admin.cookie, body: { action } }, params({ storeId: s.store.id }));
    const catalog = async () => (await call(listProducts, "/api/products", { search: `?storeId=${s.store.id}&limit=10` })).json.total;
    expect(await catalog()).toBe(1);
    expect((await run("limit")).status).toBe(409); // the seller still has time
    await query("UPDATE stores SET negative_since = now() - interval '8 days' WHERE id = $1", [s.store.id]);
    expect((await run("limit")).status).toBe(200);
    expect(await catalog()).toBe(0);
    const product = await call(getProduct, `/api/products/${sold.product.slug}`, {}, params({ slug: sold.product.slug }));
    expect(product.status).toBe(404);

    expect((await run("settled")).status).toBe(200);
    const settled = await overview(s.user.cookie);
    expect(settled.balance.available).toBe(0);
    expect(settled.balance.negativeSince).toBeUndefined();
    expect(settled.history[0]).toMatchObject({ kind: "settlement", amount: -36 });
    await run("reactivate");
    expect(await catalog()).toBe(1);
  });
});

describe("follow and vacation", () => {
  const listing = {
    title: "Fresh listing",
    categoryId: null,
    subcategoryId: null,
    price: 500,
    quantity: 3,
    brand: "Acme",
    condition: "New",
    customSpecs: [],
    description: "<p>New</p>",
    handlingTime: "1-2 days",
    deliveryTime: "2-3 days",
    freeDelivery: true,
    deliveryFee: 0,
    extraDeliveryFee: 0,
    returnsAccepted: true,
    paymentMethods: ["cod"],
    location: "Colombo",
    images: [],
    variations: null,
  };

  it("notifies followers of new listings unless they muted the store", async () => {
    const s = await newSeller();
    const fan = await createUser();
    const slug = s.store.slug;
    const ctx = () => params({ slug });
    expect((await call(follow, `/api/stores/${slug}/follow`, { method: "POST", cookie: s.user.cookie }, ctx())).status).toBe(403);
    expect((await call(follow, `/api/stores/${slug}/follow`, { method: "POST", cookie: fan.cookie }, ctx())).json).toMatchObject({
      following: true,
      notify: true,
      followers: 1,
    });
    expect((await call(followsList, "/api/follows", { cookie: fan.cookie })).json[0]).toMatchObject({ storeId: s.store.id, notify: true });

    const newsFor = async () => query("SELECT 1 FROM notifications WHERE user_id = $1 AND type = 'store'", [fan.id]);
    const created = await call(createListing, "/api/products", { method: "POST", cookie: s.user.cookie, body: listing });
    expect(created.json).toMatchObject({ title: "Fresh listing" });
    expect(await newsFor()).toHaveLength(1);

    await call(muteFollow, `/api/stores/${slug}/follow`, { method: "PATCH", cookie: fan.cookie, body: { notify: false } }, ctx());
    await call(createListing, "/api/products", { method: "POST", cookie: s.user.cookie, body: listing });
    expect(await newsFor()).toHaveLength(1);

    await call(unfollow, `/api/stores/${slug}/follow`, { method: "DELETE", cookie: fan.cookie }, ctx());
    expect((await call(followState, `/api/stores/${slug}/follow`, { cookie: fan.cookie }, ctx())).json).toMatchObject({ following: false, followers: 0 });
  });

  it("announces products listed during a vacation once, when the vacation ends", async () => {
    const s = await newSeller();
    const [fan, muted] = [await createUser(), await createUser()];
    const ctx = () => params({ slug: s.store.slug });
    for (const u of [fan, muted]) await call(follow, "/api/stores/x/follow", { method: "POST", cookie: u.cookie }, ctx());
    await call(muteFollow, "/api/stores/x/follow", { method: "PATCH", cookie: muted.cookie, body: { notify: false } }, ctx());
    const vacation = (vacationMode: boolean) => call(setVacation, "/api/stores/mine/vacation", { method: "PATCH", cookie: s.user.cookie, body: { vacationMode } });
    const add = (title: string) => call(createListing, "/api/products", { method: "POST", cookie: s.user.cookie, body: { ...listing, title } });
    const news = async (id: string) =>
      (await query<{ body: string }>("SELECT body FROM notifications WHERE user_id = $1 AND type = 'store' ORDER BY body", [id])).map((n) => n.body);

    await add("Before");
    await vacation(true);
    await add("During");
    const ended = await add("Ended");
    await query("UPDATE products SET status = 'ended' WHERE id = $1", [ended.json.id]);
    expect(await news(fan.id)).toEqual(["Before"]);

    await vacation(false);
    expect(await news(fan.id)).toEqual(["Before", "During"]);
    expect(await news(muted.id)).toEqual([]);

    // Another vacation doesn't announce the same product again.
    await vacation(true);
    await vacation(false);
    expect(await news(fan.id)).toEqual(["Before", "During"]);
  });

  it("vacation mode hides listings and blocks purchases, but messages still work", async () => {
    const s = await newSeller();
    const p = await createProduct(s.store.id);
    const catalog = async () => (await call(listProducts, "/api/products", { search: `?storeId=${s.store.id}&limit=10` })).json.total;
    expect((await call(setVacation, "/api/stores/mine/vacation", { method: "PATCH", cookie: s.user.cookie, body: { vacationMode: true } })).json.store.vacationMode).toBe(true);

    expect(await catalog()).toBe(0);
    expect((await call(getProduct, `/api/products/${p.slug}`, {}, params({ slug: p.slug }))).json.storeOnVacation).toBe(true);
    const order = await call(placeOrder, "/api/orders", {
      method: "POST",
      cookie: buyer.cookie,
      body: { items: [{ productId: p.id, quantity: 1 }], paymentMethod: "cod", billing },
    });
    expect(order.status).toBe(409);
    expect(order.json.error).toMatch(/vacation/);

    const chat = await call(startConversation, "/api/conversations", { method: "POST", cookie: buyer.cookie, body: { storeId: s.store.id } });
    expect(chat.json.storeOnVacation).toBe(true);
    const sent = await call(sendMessage, `/api/conversations/${chat.json.id}/messages`, { method: "POST", cookie: buyer.cookie, body: { text: "Hi" } }, params({ id: chat.json.id }));
    expect(sent.status).toBe(201);

    await call(setVacation, "/api/stores/mine/vacation", { method: "PATCH", cookie: s.user.cookie, body: { vacationMode: false } });
    expect(await catalog()).toBe(1);
  });
});

describe("admin message center: sellers' threads", () => {
  it("a seller messages won.lk, the admin sees it under seller messages and replies", async () => {
    const s = await newSeller();
    const opened = await call(openSupport, "/api/support/conversations", { method: "POST", cookie: s.user.cookie, search: "?as=seller" });
    expect(opened.status).toBe(201);
    expect(opened.json.party).toBe("seller");
    const id: string = opened.json.id;
    const post = (cookie: string, body: unknown) =>
      call(sendSupportMessage, `/api/support/conversations/${id}/messages`, { method: "POST", cookie, body }, params({ id }));

    expect((await post(s.user.cookie, { text: "Receipt attached", images: [photo] })).status).toBe(201);
    expect((await post(buyer.cookie, { text: "hi" })).status).toBe(403);

    const adminView = await call(supportThreads, "/api/support/conversations", { cookie: admin.cookie });
    expect(adminView.json.find((c: { id: string }) => c.id === id)).toMatchObject({ party: "seller", sellerStoreName: "Shop" });

    expect((await post(admin.cookie, { text: "Thanks, received" })).status).toBe(201);
    const bell = await query<{ link: string }>("SELECT link FROM notifications WHERE user_id = $1 AND type = 'message'", [s.user.id]);
    expect(bell.some((n) => n.link === "/seller/messages?support=1")).toBe(true);

    // The thread never shows up among the seller's buyer chats, nor among their own chats as a shopper.
    expect((await call(listConversations, "/api/conversations", { cookie: s.user.cookie, search: "?as=seller" })).json).toEqual([]);
    expect((await call(listConversations, "/api/conversations", { cookie: s.user.cookie })).json).toEqual([]);
  });

  it("lets an admin start a thread with a buyer", async () => {
    const someone = await createUser();
    const opened = await call(openSupport, "/api/support/conversations", { method: "POST", cookie: admin.cookie, search: `?buyerId=${someone.id}` });
    expect(opened.status).toBe(201);
    expect(opened.json).toMatchObject({ party: "buyer", buyerName: someone.username });
  });
});

describe("report purchase (cash on delivery)", () => {
  it("is possible after the estimated delivery date, once, and grouped by seller for admins", async () => {
    const s = await newSeller();
    const { itemId } = await buy("cod", s.store);
    const report = () => call(reportPurchase, "/api/reports", { method: "POST", cookie: buyer.cookie, body: { orderItemId: itemId, issue: "Never came" } });
    expect((await report()).status).toBe(409);
    await deliveryPassed(itemId);
    expect((await report()).status).toBe(201);
    expect((await report()).status).toBe(409);

    const groups = await call(adminReports, "/api/admin/reports", { cookie: admin.cookie });
    expect(groups.json.find((g: { storeId: string }) => g.storeId === s.store.id)).toMatchObject({ count: 1 });

    // An admin reviews it and notes what was done; it still counts for the seller.
    const mine = async () => (await call(adminReports, "/api/admin/reports", { cookie: admin.cookie })).json.find((g: { storeId: string }) => g.storeId === s.store.id);
    const before = await mine();
    expect(before).toMatchObject({ count: 1, toReview: 1 });
    const reportId: string = before.reports[0].id;
    const review = (cookie: string, body: unknown) => call(reviewReport, "/api/admin/reports/x", { method: "PATCH", cookie, body }, params({ id: reportId }));
    expect((await review(buyer.cookie, { reviewed: true, note: "" })).status).toBe(403);
    expect((await review(admin.cookie, { reviewed: true, note: "Seller warned" })).status).toBe(200);
    const after = await mine();
    expect(after).toMatchObject({ count: 1, toReview: 0 });
    expect(after.reports[0]).toMatchObject({ reviewNote: "Seller warned", buyerId: buyer.id });
    expect(after.reports[0].reviewedAt).toBeTruthy();

    const bank = await buy("bank_transfer", s.store);
    await deliveryPassed(bank.itemId);
    expect((await call(reportPurchase, "/api/reports", { method: "POST", cookie: buyer.cookie, body: { orderItemId: bank.itemId, issue: "x" } })).status).toBe(400);
  });
});
