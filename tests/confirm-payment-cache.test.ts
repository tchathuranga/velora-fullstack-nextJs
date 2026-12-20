import { configureStore } from "@reduxjs/toolkit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/Redux/api";
import type { PaymentOverview } from "@/types";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** The payments page as the browser sees it, with a background poll (notifications) that never finishes. */
async function openPayments(patch: () => Response) {
  const NodeRequest = Request;
  vi.stubGlobal("Request", class extends NodeRequest {
    constructor(url: string, init?: RequestInit) {
      super(new URL(url, "http://localhost"), init);
    }
  });
  vi.stubGlobal("fetch", async (req: Request) => {
    const path = new URL(req.url).pathname;
    if (path === "/api/notifications") return new Promise<Response>(() => {});
    if (req.method === "PATCH") return patch();
    return json({ storeId: "s1", transactions: [{ id: "T1", confirmed: false }, { id: "T2", confirmed: false }] });
  });
  const store = configureStore({ reducer: { [api.reducerPath]: api.reducer }, middleware: (d) => d().concat(api.middleware) });
  await store.dispatch(api.endpoints.getStorePayments.initiate("s1"));
  store.dispatch(api.endpoints.getNotifications.initiate());
  const confirmed = () =>
    (api.endpoints.getStorePayments.select("s1")(store.getState()).data as PaymentOverview).transactions.map((t) => t.confirmed);
  return { store, confirmed };
}

describe("admin 'Mark as received' on the page", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("turns the payment to Paid once saved, without waiting for other requests", async () => {
    const { store, confirmed } = await openPayments(() => json({ id: "T1", confirmed: true }));
    await store.dispatch(api.endpoints.confirmTransaction.initiate({ id: "T1", storeId: "s1", confirmed: true })).unwrap();
    await vi.waitFor(() => expect(confirmed()).toEqual([true, false]));
  });

  it("keeps the payment unpaid when saving fails", async () => {
    const { store, confirmed } = await openPayments(() => json({ error: "This order was cancelled or refunded." }, 409));
    await expect(
      store.dispatch(api.endpoints.confirmTransaction.initiate({ id: "T1", storeId: "s1", confirmed: true })).unwrap(),
    ).rejects.toMatchObject({ status: 409 });
    expect(confirmed()).toEqual([false, false]);
  });
});
