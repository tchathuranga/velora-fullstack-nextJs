import { requireAdmin } from "@/server/auth";
import { ok, route } from "@/server/http";
import { negativeBalances } from "@/server/payments";

/** Negative Available Funds list: stores that owe won.lk, their deadline, and recent settlements. */
export const GET = route(async (req) => {
  await requireAdmin(req);
  return ok(await negativeBalances());
});
