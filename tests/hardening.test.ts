import { beforeAll, describe, expect, it } from "vitest";
import { PATCH as updateBanner } from "@/app/api/admin/banners/[id]/route";
import { POST as addBanner } from "@/app/api/admin/banners/route";
import { PATCH as setStoreStatus } from "@/app/api/admin/stores/[id]/route";
import { POST as adminLogin } from "@/app/api/auth/admin-login/route";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as review } from "@/app/api/feedback/route";
import { POST as confirmReceived } from "@/app/api/orders/[id]/items/[itemId]/received/route";
import { POST as placeOrder } from "@/app/api/orders/route";
import { GET as getProduct, PATCH as editProduct } from "@/app/api/products/[slug]/route";
import { POST as addProduct } from "@/app/api/products/route";
import { POST as sendSupport } from "@/app/api/support/conversations/[id]/messages/route";
import { hasContent, sanitizeDescription } from "@/server/html";
import { billing, call, createProduct, createStore, createUser, makeRequest, params, query, queryOne } from "./helpers/api";

type User = Awaited<ReturnType<typeof createUser>>;
let seller: User;
let buyer: User;
let admin: User;
let store: Awaited<ReturnType<typeof createStore>>;

beforeAll(async () => {
  [seller, buyer, admin] = [await createUser(), await createUser(), await createUser({ role: "admin" })];
  store = await createStore(seller.id);
});

const listing = {
  title: "Lamp",
  price: 1000,
  quantity: 5,
  brand: "Acme",
  condition: "New",
  description: "<p>Nice</p>",
  handlingTime: "2-3 days",
  deliveryTime: "3-5 days",
  returnsAccepted: true,
  paymentMethods: ["cod"],
  location: "Colombo",
};
const add = (body: object) => call(addProduct, "/api/products", { method: "POST", body: { ...listing, ...body }, cookie: seller.cookie });
const buy = (productId: string, who = buyer, b: object = billing) =>
  call(placeOrder, "/api/orders", { method: "POST", body: { items: [{ productId, quantity: 1 }], paymentMethod: "cod", billing: b }, cookie: who.cookie });
const bellOf = (userId: string, type: string) =>
  query<{ title: string; link: string }>("SELECT title, link FROM notifications WHERE user_id = $1 AND type = $2 ORDER BY created_at", [userId, type]);

describe("listing descriptions", () => {
  it("keeps the editor's formatting and drops everything that could run", () => {
    const formatted =
      '<h2>Size</h2><p><strong>Big</strong> <em>and</em> <s>small</s><br />x</p><ul><li>a</li></ul><ol start="2"><li>b</li></ol><blockquote><p>q</p></blockquote><img src="https://res.cloudinary.com/x/a.jpg" alt="A" />';
    expect(sanitizeDescription(formatted)).toBe(formatted);

    const dirty = sanitizeDescription(
      `<p onclick="x()" style="position:fixed">Hi</p><script>alert(1)</script><img src="x" onerror="alert(1)"><img src="https://a.lk/b.png" onerror="alert(1)">
       <svg onload="alert(1)"></svg><iframe src="https://evil.example"></iframe><a href="javascript:alert(1)">a</a><a href="JaVa&#9;script:alert(1)">b</a><form action="/x"><input></form>`,
    );
    expect(dirty).toContain("<p>Hi</p>");
    expect(dirty).toContain('<img src="https://a.lk/b.png" />');
    expect(dirty).not.toMatch(/on(click|error|load)|script|alert|style|iframe|svg|form|input/i);
    expect(hasContent(sanitizeDescription("<p> </p><script>x</script>"))).toBe(false);
  });

  it("cleans a description when it is saved, edited, and when an older listing is opened", async () => {
    const bad = '<p>Good</p><img src=x onerror="alert(1)">';
    const made = await add({ description: bad });
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    const { slug, id } = made.json as { slug: string; id: string };
    const stored = async () => (await queryOne<{ description: string }>("SELECT description FROM products WHERE id = $1", [id]))!.description;
    expect(await stored()).toBe("<p>Good</p>");

    const ctx = params({ slug });
    await call(editProduct, `/api/products/${slug}`, { method: "PATCH", body: { ...listing, description: `<p>New</p>${bad}` }, cookie: seller.cookie }, ctx);
    expect(await stored()).toBe("<p>New</p><p>Good</p>");

    await query("UPDATE products SET description = $2 WHERE id = $1", [id, bad]);
    expect((await call(getProduct, `/api/products/${slug}`, {}, ctx)).json.description).toBe("<p>Good</p>");
    expect((await add({ description: "<script>alert(1)</script>" })).status).toBe(400);
  });
});

describe("listing validation", () => {
  it("answers an unknown category with 400, when adding and when editing", async () => {
    const categoryId = "00000000-0000-4000-8000-000000000000";
    expect((await add({ categoryId })).status).toBe(400);
    const p = await createProduct(store.id);
    const body = { ...listing, categoryId };
    expect((await call(editProduct, `/api/products/${p.slug}`, { method: "PATCH", body, cookie: seller.cookie }, params({ slug: p.slug }))).status).toBe(400);
  });

  it("needs a real price: on the listing, or on every variation", async () => {
    expect((await add({ price: 0 })).status).toBe(400);
    expect((await add({ price: 0.001 })).status).toBe(400);
    const variations = (price: number) => ({
      attributes: [{ name: "Color", options: ["Red"] }],
      images: {},
      combinations: [{ id: "red", values: { Color: "Red" }, quantity: 1, price }],
    });
    expect((await add({ price: 0, variations: variations(0) })).status).toBe(400);
    expect((await add({ price: 0, variations: variations(50) })).status).toBe(201); // the listing's own price isn't used then
  });
});

describe("phone numbers and banner images", () => {
  it("accepts phone numbers however they are written, and nothing else", async () => {
    const p = await createProduct(store.id, { quantity: 50 });
    for (const phone1 of ["0771234567", "+94 77 123 4567", "(011) 234-5678"]) expect((await buy(p.id, buyer, { ...billing, phone1 })).status).toBe(201);
    for (const phone1 of ["abc", "12", "0771234567 ext"]) expect((await buy(p.id, buyer, { ...billing, phone1 })).status).toBe(400);
    expect((await buy(p.id, buyer, { ...billing, phone2: "" })).status).toBe(201);
    expect((await buy(p.id, buyer, { ...billing, phone2: "nope" })).status).toBe(400);
  });

  it("only takes pictures as banner images", async () => {
    const { id } = (await call(addBanner, "/api/admin/banners", { method: "POST", body: { title: "B" }, cookie: admin.cookie })).json;
    const set = async (imageUrl: string | null) =>
      (await call(updateBanner, `/api/admin/banners/${id}`, { method: "PATCH", body: { imageUrl }, cookie: admin.cookie }, params({ id }))).status;
    for (const good of ["https://images.unsplash.com/photo-1?w=1600&q=80", "data:image/png;base64,aGk=", `data:image/jpeg;base64,${"A".repeat(3_000_000)}`, null]) {
      expect(await set(good)).toBe(200);
    }
    for (const bad of ["javascript:alert(1)", "hello", "http://x.lk/a.png", "https://x.lk/a.png') , url('x", "data:text/html;base64,aGk=", "data:image/svg+xml;base64,aGk=", "data:image/png;base64,<b>"]) {
      expect(await set(bad), bad).toBe(400);
    }
  });
});

describe("a seller's own listing, cancelled orders and packages that can't have arrived", () => {
  it("can't be bought or reviewed by its seller", async () => {
    const p = await createProduct(store.id);
    expect((await buy(p.id, seller)).status).toBe(403);
    expect((await queryOne<{ quantity: number }>("SELECT quantity FROM products WHERE id = $1", [p.id]))!.quantity).toBe(10);

    // An order from before this was refused still doesn't let the seller review.
    const { id } = (await buy(p.id)).json;
    await query("UPDATE orders SET buyer_id = $2 WHERE id = $1", [id, seller.id]);
    const body = { productId: p.id, rating: 5, comment: "Great" };
    expect((await call(review, "/api/feedback", { method: "POST", body, cookie: seller.cookie })).status).toBe(403);
  });

  it("a product can be reviewed only while an order for it stands", async () => {
    const p = await createProduct(store.id);
    const post = async () => (await call(review, "/api/feedback", { method: "POST", body: { productId: p.id, rating: 1 }, cookie: buyer.cookie })).status;
    const order = (await buy(p.id)).json;
    await query("UPDATE order_items SET cancelled_at = now() WHERE order_id = $1", [order.id]);
    expect(await post()).toBe(403);
    await buy(p.id);
    expect(await post()).toBe(201);
  });

  it("'I received the package' needs a package that was shipped or is past its delivery date, and not cancelled", async () => {
    const p = await createProduct(store.id);
    const received = async (order: { id: string; items: { id: string }[] }) => {
      const itemId = order.items[0].id;
      return (await call(confirmReceived, `/api/orders/${order.id}/items/${itemId}/received`, { method: "POST", cookie: buyer.cookie }, params({ id: order.id, itemId }))).status;
    };
    const [a, b] = [(await buy(p.id)).json, (await buy(p.id)).json];
    expect(await received(a)).toBe(409);
    await query("INSERT INTO shipments (order_item_id, tracking_number, courier_name, shipped_at) VALUES ($1, 'T1', 'C', now())", [a.items[0].id]);
    expect(await received(a)).toBe(200);

    await query("UPDATE order_items SET estimated_delivery = current_date - 5 WHERE id = $1", [b.items[0].id]);
    await query("UPDATE order_items SET cancelled_at = now() WHERE id = $1", [b.items[0].id]);
    expect(await received(b)).toBe(409);
    await query("UPDATE order_items SET cancelled_at = NULL WHERE id = $1", [b.items[0].id]);
    expect(await received(b)).toBe(200);
  });
});

describe("notifications", () => {
  it("tells the seller when an admin changes the store's status, once per change", async () => {
    const owner = await createUser();
    const s = await createStore(owner.id, "under_review");
    const set = (status: string) => call(setStoreStatus, `/api/admin/stores/${s.id}`, { method: "PATCH", body: { status }, cookie: admin.cookie }, params({ id: s.id }));
    for (const status of ["active", "active", "limited", "active", "rejected"]) expect((await set(status)).status).toBe(200);
    expect((await bellOf(owner.id, "store")).map((n) => n.title)).toEqual([
      "Your store is approved",
      "Your store access is limited",
      "Your store access is restored",
      "Your store application was declined",
    ]);
  });

  it("rings the admins' bell for support messages, one unread notification per conversation", async () => {
    const thread = await queryOne<{ id: string }>("INSERT INTO conversations (buyer_id, kind) VALUES ($1, 'support') RETURNING id", [buyer.id]);
    const link = `/admin/messages?tab=buyer&c=${thread!.id}`;
    const send = (text: string, cookie: string) =>
      call(sendSupport, `/api/support/conversations/${thread!.id}/messages`, { method: "POST", body: { text }, cookie }, params({ id: thread!.id }));
    const mine = async () => (await bellOf(admin.id, "message")).filter((n) => n.link === link);

    expect((await send("Hello", buyer.cookie)).status).toBe(201);
    await send("Anyone?", buyer.cookie);
    expect(await mine()).toEqual([{ title: `New message from ${buyer.username}`, link }]);
    await query("UPDATE notifications SET read_at = now() WHERE user_id = $1", [admin.id]);
    await send("Still here", buyer.cookie);
    expect(await mine()).toHaveLength(2);
    await send("Hi", admin.cookie); // the admin's own reply doesn't ring it
    expect(await mine()).toHaveLength(2);
  });
});

describe("repeated wrong passwords", () => {
  const from = (ip: string, path: string, body: object) => {
    const req = makeRequest(path, { method: "POST", body });
    req.headers.set("x-forwarded-for", ip);
    return req;
  };

  it("makes that address wait after 10, whichever name is used, without keeping out other addresses or accounts", async () => {
    const u = await createUser({ password: "right-one" });
    const attempt = async (identifier: string, password: string, ip = "10.0.0.1") =>
      (await login(from(ip, "/api/auth/login", { identifier, password }), {})).status;
    // Sent together, so they can't all be let through before the first failure is counted.
    const results = await Promise.all(Array.from({ length: 13 }, (_, i) => attempt(i % 2 ? u.username : u.email, "wrong")));
    expect(results.filter((s) => s === 401)).toHaveLength(10);
    expect(results.filter((s) => s === 429)).toHaveLength(3);
    expect(await attempt(u.username, "right-one")).toBe(429);
    expect(await attempt(u.username, "right-one", "10.0.0.2")).toBe(200);
    expect(await attempt(buyer.username, buyer.password)).toBe(200);
  });

  it("starts again after a correct password, and covers the admin login too", async () => {
    const a = await createUser({ role: "admin", password: "right-one" });
    const attempt = async (password: string) => (await adminLogin(from("10.0.0.3", "/api/auth/admin-login", { username: a.username, password }), {})).status;
    for (let i = 0; i < 9; i++) expect(await attempt("wrong")).toBe(401);
    expect(await attempt("right-one")).toBe(200);
    for (let i = 0; i < 10; i++) expect(await attempt("wrong")).toBe(401);
    expect(await attempt("right-one")).toBe(429);
  });
});
