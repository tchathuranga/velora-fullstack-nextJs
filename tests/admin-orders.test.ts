import { beforeAll, describe, expect, it } from "vitest";
import { GET as listOrders } from "@/app/api/admin/orders/route";
import { GET as orderDetail } from "@/app/api/admin/orders/[id]/route";
import { PATCH as confirmTransaction } from "@/app/api/admin/transactions/[id]/route";
import { POST as openCase } from "@/app/api/cases/route";
import { POST as startConversation } from "@/app/api/conversations/route";
import { POST as sendMessage } from "@/app/api/conversations/[id]/messages/route";
import { POST as placeOrder } from "@/app/api/orders/route";
import type { AdminOrderDetail, AdminOrdersPage } from "@/types";
import { billing, call, createProduct, createStore, createUser, params, query } from "./helpers/api";

type User = Awaited<ReturnType<typeof createUser>>;
type Store = Awaited<ReturnType<typeof createStore>>;

let admin: User;
let buyer: User;
let other: User;
let seller: User;
let store: Store;
let store2: Store;
/** Bank transfer by `buyer`, with items of both stores. */
let first: string;
/** Cash on delivery by `other`, from the second store. */
let second: string;

async function order(user: User, productIds: string[], paymentMethod: "cod" | "bank_transfer", address = {}) {
  const res = await call(placeOrder, "/api/orders", {
    method: "POST",
    cookie: user.cookie,
    body: {
      items: productIds.map((productId) => ({ productId, quantity: 2 })),
      paymentMethod,
      billing: { ...billing, phone2: "", ...address },
      saveAddress: false,
    },
  });
  expect(res.status, JSON.stringify(res.json)).toBe(201);
  return res.json.id as string;
}

const list = async (search: Record<string, string>, cookie = admin.cookie) => {
  const res = await call(listOrders, "/api/admin/orders", { cookie, search: `?${new URLSearchParams(search)}` });
  const json = res.json as AdminOrdersPage;
  return { status: res.status, json, ids: (json?.items ?? []).map((o) => o.id) };
};
const detail = async (id: string, cookie = admin.cookie) => {
  const res = await call(orderDetail, `/api/admin/orders/${id}`, { cookie }, params({ id }));
  return { status: res.status, json: res.json as AdminOrderDetail };
};

beforeAll(async () => {
  [admin, buyer, other, seller] = await Promise.all([createUser({ role: "admin" }), createUser(), createUser(), createUser()]);
  const seller2 = await createUser();
  [store, store2] = await Promise.all([createStore(seller.id), createStore(seller2.id)]);
  const [a, b] = await Promise.all([createProduct(store.id), createProduct(store2.id, { price: 500 })]);
  first = await order(buyer, [a.id, b.id], "bank_transfer");
  second = await order(other, [b.id], "cod", { fullName: "Nimal_Perera", phone1: "071 999 8877", city: "Galle" });
});

describe("GET /api/admin/orders", () => {
  it("is for admins only", async () => {
    expect((await call(listOrders, "/api/admin/orders")).status).toBe(401);
    expect((await list({}, buyer.cookie)).status).toBe(403);
    expect((await list({}, seller.cookie)).status).toBe(403);
  });

  it("filters by buyer, seller and status", async () => {
    expect((await list({ buyerId: buyer.id })).ids).toEqual([first]);
    expect((await list({ storeId: store.id })).ids).toEqual([first]);
    expect((await list({ storeId: store2.id })).ids).toEqual([second, first]);
    expect((await list({ storeId: store2.id, status: "cancelled" })).ids).toEqual([]);

    const [row] = (await list({ buyerId: buyer.id })).json.items;
    expect(row).toMatchObject({ buyerUsername: buyer.username, paymentMethod: "bank_transfer", awaitingPayment: true, openCases: 0, reported: false });
    expect(row.items).toHaveLength(2);
    expect(row.stores).toHaveLength(2);
  });

  it("searches by order, buyer, phone and transaction, matching wildcards literally", async () => {
    expect((await list({ q: first.toLowerCase() })).ids).toEqual([first]);
    expect((await list({ q: other.email })).ids).toEqual([second]);
    expect((await list({ q: "0719998877" })).ids).toEqual([second]);
    expect((await list({ q: "nimal_p" })).ids).toEqual([second]);
    expect((await list({ q: "nimal%p" })).ids).toEqual([]);
    expect((await list({ q: `TXN-${first.slice(4)}-1` })).ids).toEqual([first]);
  });

  it("uses whole days in Sri Lanka for the dates", async () => {
    // 18:29 and 18:30 UTC are 23:59 on 31 January and 00:00 on 1 February in Sri Lanka.
    await query("UPDATE orders SET created_at = '2020-01-31T18:29:59Z' WHERE id = $1", [first]);
    await query("UPDATE orders SET created_at = '2020-01-31T18:30:00Z' WHERE id = $1", [second]);
    const january = await list({ from: "2020-01-01", to: "2020-01-31" });
    const february = await list({ from: "2020-02-01", to: "2020-02-29" });
    await query("UPDATE orders SET created_at = now() WHERE id = ANY($1)", [[first, second]]);
    expect(january.ids).toEqual([first]);
    expect(february.ids).toEqual([second]);
  });

  it("pages through the results and refuses bad filters", async () => {
    const page1 = await list({ storeId: store2.id, limit: "1" });
    const page2 = await list({ storeId: store2.id, limit: "1", offset: "1" });
    expect(page1.json.total).toBe(2);
    expect([...page1.ids, ...page2.ids].sort()).toEqual([first, second].sort());

    const bad: Record<string, string>[] = [
      { from: "2026-02-31" },
      { from: "2026-03-01", to: "2026-02-01" },
      { buyerId: "x" },
      { status: "lost" },
      { limit: "0" },
    ];
    for (const filters of bad) expect((await list(filters)).status, JSON.stringify(filters)).toBe(400);
  });
});

describe("GET /api/admin/orders/[id]", () => {
  it("is for admins only, and 404s for an unknown order", async () => {
    expect((await detail(first, buyer.cookie)).status).toBe(403);
    expect((await detail("ORD-0")).status).toBe(404);
  });

  it("returns everything connected to the order, and nothing from other orders", async () => {
    const before = (await detail(first.toLowerCase())).json;
    expect(before.buyer).toMatchObject({ id: buyer.id, email: buyer.email, orderCount: 1 });
    expect(before.stores.map((s) => s.id).sort()).toEqual([store.id, store2.id].sort());
    expect(JSON.stringify(before)).not.toContain("accountNumber");
    const item = before.order.items.find((i) => i.storeId === store.id)!;
    const line = before.lines.find((l) => l.itemId === item.id)!;
    expect(line.payment).toMatchObject({ amount: 2200, confirmed: false, storeId: store.id });

    const confirmed = await call(
      confirmTransaction,
      "/api/admin/transactions/x",
      { method: "PATCH", cookie: admin.cookie, body: { confirmed: true } },
      params({ id: line.payment!.id }),
    );
    expect(confirmed.status).toBe(200);
    const opened = await call(openCase, "/api/cases", {
      method: "POST",
      cookie: buyer.cookie,
      body: { kind: "cancel", orderItemId: item.id, reason: "I changed my mind", refundMethod: "bank_transfer" },
    });
    expect(opened.status, JSON.stringify(opened.json)).toBe(201);
    const chat = await call(startConversation, "/api/conversations", { method: "POST", cookie: buyer.cookie, body: { storeId: store.id } });
    const said = await call(
      sendMessage,
      "/api/conversations/x/messages",
      { method: "POST", cookie: buyer.cookie, body: { text: "Please cancel it", images: [] } },
      params({ id: chat.json.id }),
    );
    expect(said.status).toBe(201);

    const { json } = await detail(first);
    expect(json.lines.find((l) => l.itemId === item.id)!.payment).toMatchObject({ confirmed: true, onHold: true, caseId: opened.json.id });
    expect(json.cases.map((c) => c.id)).toEqual([opened.json.id]);
    expect(json.threads.map((t) => t.kind)).toEqual(["store", "support", "seller_support"]);
    expect(json.threads[0].messages.map((m) => m.text)).toEqual(["Please cancel it"]);
    const labels = json.history.map((h) => h.label);
    expect(labels).toEqual(expect.arrayContaining(["Order placed", "Payment marked as received", "Cancellation requested"]));
    expect(labels.filter((l) => l.startsWith("Payment"))).toHaveLength(1);
    expect((await list({ q: opened.json.id })).json.items[0]).toMatchObject({ id: first, openCases: 1 });

    const unrelated = (await detail(second)).json;
    expect(unrelated.cases).toEqual([]);
    expect(unrelated.threads).toEqual([]);
    expect(unrelated.history.map((h) => h.label)).toEqual(["Order placed"]);
  });
});
