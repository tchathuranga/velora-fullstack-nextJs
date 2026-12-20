import { requireSeller } from "@/server/auth";
import { runCaseSweeps } from "@/server/cases";
import { ok, route } from "@/server/http";
import { paymentOverview } from "@/server/payments";

/** The seller's Payment Overview: available funds, next payout date, current transactions and payment history. */
export const GET = route(async (req) => {
  const session = await requireSeller(req);
  await runCaseSweeps();
  return ok(await paymentOverview(session.storeId));
});
