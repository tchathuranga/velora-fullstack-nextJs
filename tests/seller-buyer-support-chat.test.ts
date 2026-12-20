import { beforeAll, describe, expect, it } from "vitest";
import { GET as listConversations, POST as startConversation } from "@/app/api/conversations/route";
import { POST as sendMessage } from "@/app/api/conversations/[id]/messages/route";
import { GET as listNotifications } from "@/app/api/notifications/route";
import { POST as placeOrder } from "@/app/api/orders/route";
import { GET as supportThreads, POST as openSupport } from "@/app/api/support/conversations/route";
import { POST as sendSupportMessage } from "@/app/api/support/conversations/[id]/messages/route";
import { billing, call, createProduct, createStore, createUser, params } from "./helpers/api";

let seller: Awaited<ReturnType<typeof createUser>>;
let buyer: Awaited<ReturnType<typeof createUser>>;
let admin: Awaited<ReturnType<typeof createUser>>;
let orderId: string;

beforeAll(async () => {
  seller = await createUser();
  buyer = await createUser();
  admin = await createUser({ role: "admin" });
  const store = await createStore(seller.id);
  const product = await createProduct(store.id, { price: 100, quantity: 5, paymentMethods: ["cod", "bank_transfer"] });
  const placed = await call(placeOrder, "/api/orders", {
    method: "POST",
    cookie: buyer.cookie,
    body: { items: [{ productId: product.id, quantity: 1 }], paymentMethod: "bank_transfer", billing },
  });
  orderId = placed.json.id;
});

describe("seller contacts the buyer of an order", () => {
  it("opens the conversation from the order, attaches the order, and notifies the buyer", async () => {
    const started = await call(startConversation, "/api/conversations", { method: "POST", cookie: seller.cookie, body: { orderId } });
    expect(started.status).toBe(201);
    expect(started.json.buyerName).toBe(buyer.username);

    const sent = await call(
      sendMessage,
      `/api/conversations/${started.json.id}/messages`,
      { method: "POST", cookie: seller.cookie, body: { text: "Your order is being packed", orderId } },
      params({ id: started.json.id }),
    );
    expect(sent.status).toBe(201);

    const mine = await call(listConversations, "/api/conversations", { cookie: buyer.cookie });
    const chat = mine.json.find((c: { id: string }) => c.id === started.json.id);
    expect(chat.messages[0]).toMatchObject({ sender: "seller", order: { id: orderId } });
  });

  it("refuses a seller who has nothing in that order, and buyers using orderId", async () => {
    const other = await createUser();
    await createStore(other.id);
    expect((await call(startConversation, "/api/conversations", { method: "POST", cookie: other.cookie, body: { orderId } })).status).toBe(404);
    expect((await call(startConversation, "/api/conversations", { method: "POST", cookie: buyer.cookie, body: { orderId } })).status).toBe(403);
  });

  it("keeps seller notifications to one short line (a bank-transfer sale waits for the payment)", async () => {
    const bell = await call(listNotifications, "/api/notifications", { cookie: seller.cookie });
    const titles = bell.json.notifications.map((n: { title: string }) => n.title);
    expect(titles).toContain("New sale - awaiting payment");
  });
});

describe("bank transfer: buyer sends payment details to the admin message center", () => {
  it("lets the buyer open a support thread, attach the order, and the admin reply", async () => {
    const opened = await call(openSupport, "/api/support/conversations", { method: "POST", cookie: buyer.cookie });
    expect(opened.status).toBe(201);
    expect(opened.json).toMatchObject({ support: true, buyerName: buyer.username });
    // Opening twice gives the same single thread.
    expect((await call(openSupport, "/api/support/conversations", { method: "POST", cookie: buyer.cookie })).json.id).toBe(opened.json.id);

    const id = opened.json.id;
    const post = (cookie: string, body: unknown) =>
      call(sendSupportMessage, `/api/support/conversations/${id}/messages`, { method: "POST", cookie, body }, params({ id }));
    expect((await post(buyer.cookie, { text: "Paid, ref 12345", orderId })).status).toBe(201);

    const adminView = await call(supportThreads, "/api/support/conversations", { cookie: admin.cookie });
    const thread = adminView.json.find((c: { id: string }) => c.id === id);
    // won.lk's automatic "please pay within 2 days" message comes first, then the buyer's.
    expect(thread.messages[0]).toMatchObject({ sender: "admin", order: { id: orderId } });
    expect(thread.messages.find((m: { sender: string }) => m.sender === "buyer")).toMatchObject({ order: { id: orderId } });

    expect((await post(admin.cookie, { text: "Payment received, thank you" })).status).toBe(201);
    const buyerBell = await call(listNotifications, "/api/notifications", { cookie: buyer.cookie });
    expect(buyerBell.json.notifications.some((n: { title: string; link: string }) => n.title.includes("Support") && n.link.includes("support=1"))).toBe(true);

    // Support threads are private to the buyer and the admin team.
    const nosy = await createUser();
    expect((await post(nosy.cookie, { text: "hi" })).status).toBe(403);
    expect((await call(supportThreads, "/api/support/conversations", { cookie: nosy.cookie })).json).toEqual([]);
    // Store conversation lists never include support threads.
    expect((await call(listConversations, "/api/conversations", { cookie: buyer.cookie })).json.some((c: { support?: boolean }) => c.support)).toBe(false);
  });

  it("does not attach someone else's order", async () => {
    const other = await createUser();
    const opened = await call(openSupport, "/api/support/conversations", { method: "POST", cookie: other.cookie });
    const sent = await call(
      sendSupportMessage,
      `/api/support/conversations/${opened.json.id}/messages`,
      { method: "POST", cookie: other.cookie, body: { text: "hi", orderId } },
      params({ id: opened.json.id }),
    );
    expect(sent.status).toBe(201);
    const thread = (await call(supportThreads, "/api/support/conversations", { cookie: other.cookie })).json[0];
    expect(thread.messages[0].order).toBeUndefined();
  });
});
