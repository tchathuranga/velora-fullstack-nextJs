import { NextResponse } from "next/server";
import { requireSession } from "@/server/auth";
import { listCases, openCase, runCaseSweeps } from "@/server/cases";
import { badRequest, ok, parseBody, route } from "@/server/http";
import { openCaseSchema } from "@/server/validation";
import type { CaseKind } from "@/types";

const KINDS: CaseKind[] = ["cancel", "refund", "return"];

/**
 * Cancellation / refund / return requests.
 *   GET            the buyer's own requests;  ?as=seller  the store's;  ?as=admin  every request.  ?kind=cancel|refund|return
 *   POST           a buyer opens a request for one of their order lines.
 */
export const GET = route(async (req) => {
  const session = await requireSession(req);
  const sp = req.nextUrl.searchParams;
  const as = sp.get("as") === "admin" ? "admin" : sp.get("as") === "seller" ? "seller" : "buyer";
  const kind = sp.get("kind");
  if (kind && !KINDS.includes(kind as CaseKind)) throw badRequest("Unknown kind of request.");
  await runCaseSweeps();
  return ok(await listCases(session, as, (kind as CaseKind) || undefined));
});

export const POST = route(async (req) => {
  const session = await requireSession(req);
  const input = await parseBody(req, openCaseSchema);
  const id = await openCase(session, input);
  return NextResponse.json({ id }, { status: 201 });
});
