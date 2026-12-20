import { describe, expect, it } from "vitest";
import { POST as addCategory } from "@/app/api/admin/categories/route";
import { PATCH as renameCategory, DELETE as deleteCategory } from "@/app/api/admin/categories/[id]/route";
import { PATCH as renameSub, DELETE as deleteSub } from "@/app/api/admin/categories/[id]/subcategories/[subId]/route";
import { GET as listCategories } from "@/app/api/categories/route";
import { POST as addBanner } from "@/app/api/admin/banners/route";
import { PATCH as updateBanner } from "@/app/api/admin/banners/[id]/route";
import { GET as listBanners } from "@/app/api/banners/route";
import { call, createUser, params, queryOne } from "./helpers/api";

describe("admin content creation", () => {
  it("lets an admin add a category", async () => {
    const admin = await createUser({ role: "admin" });
    const res = await call(addCategory, "/api/admin/categories", { method: "POST", body: { name: `Cat ${Date.now()}` }, cookie: admin.cookie });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
  });
  it("lets an admin add a banner", async () => {
    const admin = await createUser({ role: "admin" });
    const res = await call(addBanner, "/api/admin/banners", { method: "POST", body: { title: "Hello" }, cookie: admin.cookie });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
  });
  it("keeps separate desktop and mobile banner images, each set or cleared on its own", async () => {
    const admin = await createUser({ role: "admin" });
    const created = await call(addBanner, "/api/admin/banners", { method: "POST", body: { title: "Split" }, cookie: admin.cookie });
    const id = created.json.id as string;
    const patch = (body: object) => call(updateBanner, `/api/admin/banners/${id}`, { method: "PATCH", body, cookie: admin.cookie }, params({ id }));
    const DESKTOP = "data:image/jpeg;base64,ZGVza3RvcA==";
    const MOBILE = "data:image/jpeg;base64,bW9iaWxl";

    expect((await patch({ imageUrl: DESKTOP })).json).toMatchObject({ imageUrl: DESKTOP });
    const both = (await patch({ mobileImageUrl: MOBILE })).json;
    expect(both).toMatchObject({ imageUrl: DESKTOP, mobileImageUrl: MOBILE }); // setting one leaves the other alone

    const listed = ((await call(listBanners, "/api/banners")).json as { id: string }[]).find((b) => b.id === id);
    expect(listed).toMatchObject({ imageUrl: DESKTOP, mobileImageUrl: MOBILE });

    const cleared = (await patch({ mobileImageUrl: null })).json;
    expect(cleared.imageUrl).toBe(DESKTOP);
    expect(cleared).not.toHaveProperty("mobileImageUrl"); // phones then fall back to the desktop image
  });
});

describe('the permanent "Other" category', () => {
  it("exists, every category has an Other subcategory, and neither can be renamed or removed", async () => {
    const admin = await createUser({ role: "admin" });
    const created = await call(addCategory, "/api/admin/categories", { method: "POST", body: { name: `Gadgets ${Date.now()}` }, cookie: admin.cookie });
    expect(created.json.subcategories.map((s: { name: string }) => s.name)).toEqual(["Other"]);
    expect(created.json.subcategories[0].protected).toBe(true);

    const all = (await call(listCategories, "/api/categories")).json as { id: string; slug: string; protected?: boolean; subcategories: { id: string; name: string }[] }[];
    const other = all.find((c) => c.slug === "other")!;
    expect(other.protected).toBe(true);
    expect(all.at(-1)!.slug).toBe("other"); // always listed last, even after new categories are added
    expect(other.subcategories.map((s) => s.name)).toContain("Other");

    const ctx = (id: string) => params({ id });
    expect((await call(renameCategory, `/api/admin/categories/${other.id}`, { method: "PATCH", body: { name: "Misc" }, cookie: admin.cookie }, ctx(other.id))).status).toBe(400);
    expect((await call(deleteCategory, `/api/admin/categories/${other.id}`, { method: "DELETE", cookie: admin.cookie }, ctx(other.id))).status).toBe(400);

    const sub = created.json.subcategories[0];
    const subCtx = params({ id: created.json.id, subId: sub.id });
    expect((await call(renameSub, "/x", { method: "PATCH", body: { name: "Misc" }, cookie: admin.cookie }, subCtx)).status).toBe(400);
    expect((await call(deleteSub, "/x", { method: "DELETE", cookie: admin.cookie }, subCtx)).status).toBe(400);

    // The database refuses too, and deleting a normal category still removes its Other subcategory with it.
    await expect(queryOne("DELETE FROM subcategories WHERE id = $1", [sub.id])).rejects.toThrow(/cannot be removed/);
    expect((await call(deleteCategory, "/x", { method: "DELETE", cookie: admin.cookie }, ctx(created.json.id))).status).toBe(200);
  });
});
