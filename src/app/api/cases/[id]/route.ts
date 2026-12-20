import { requireSession } from "@/server/auth";
import { getCase } from "@/server/cases";
import { ok, route } from "@/server/http";

/** One request, as the buyer, the store's seller or an admin sees it (admins also get the bank details, admins and the seller the chat). */
export const GET = route(async (req, ctx: RouteContext<"/api/cases/[id]">) => {
  const session = await requireSession(req);
  const { id } = await ctx.params;
  return ok(await getCase(session, id));
});
