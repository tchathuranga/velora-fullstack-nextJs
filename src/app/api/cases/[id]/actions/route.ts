import { requireSession } from "@/server/auth";
import { caseAction, getCase } from "@/server/cases";
import { ok, parseBody, route } from "@/server/http";
import { caseActionSchema } from "@/server/validation";

/**
 * Moves a request on, as whoever the caller is in it:
 *   seller  accept | decline_shipped | decline_message | message_buyer | rearrange | rearranged
 *   buyer   continue | received | return_shipment | bank_details | cancel_request
 *   admin   approve (after the seller's deadline) | refund_issued | payment_not_received, reject (cancellations)
 * Returns the updated request, plus the chat to open for actions that message the other side.
 */
export const POST = route(async (req, ctx: RouteContext<"/api/cases/[id]/actions">) => {
  const session = await requireSession(req);
  const { id } = await ctx.params;
  const input = await parseBody(req, caseActionSchema);
  const result = await caseAction(session, id, input);
  return ok({ ...(await getCase(session, id)), ...(result.conversationId ? { conversationId: result.conversationId } : {}) });
});
