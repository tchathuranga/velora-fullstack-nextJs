import { NextResponse } from "next/server";
import { audit } from "@/server/audit";
import { requireAdmin } from "@/server/auth";
import { withTransaction } from "@/server/db";
import { parseBody, route } from "@/server/http";
import { payOut } from "@/server/payments";
import { payoutSchema } from "@/server/validation";

/** "Paid": won.lk pays a store its available funds (which then read zero) and asks the seller to confirm receipt. */
export const POST = route(async (req) => {
  const session = await requireAdmin(req);
  const { storeId } = await parseBody(req, payoutSchema);

  const amount = await withTransaction(async (client) => {
    const { payoutId, amount } = await payOut(client, storeId);
    await audit(session, "payout.created", "store", storeId, { amount, payoutId }, client);
    return amount;
  });

  return NextResponse.json({ storeId, amount }, { status: 201 });
});
