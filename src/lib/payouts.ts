/** The payout schedule: every other Monday, as calendar dates in Sri Lanka (so the server's time zone doesn't matter). */
import { addDays, todayInColombo } from "./shipping";

/** Any one payout Monday; the others are 14 days apart. */
const A_PAYOUT_MONDAY = "2026-12-21";
const EVERY_DAYS = 14;

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** The first payout date on or after `date` (YYYY-MM-DD). */
export function payoutDateFrom(date: string): string {
  const since = ((daysBetween(A_PAYOUT_MONDAY, date) % EVERY_DAYS) + EVERY_DAYS) % EVERY_DAYS;
  return addDays(date, (EVERY_DAYS - since) % EVERY_DAYS);
}

/** The payout date a payment made on `paidOn` was for: the nearest one, as payments are made a little early or late. */
export function payoutDateSettledBy(paidOn: string): string {
  const next = payoutDateFrom(paidOn);
  return daysBetween(paidOn, next) < EVERY_DAYS / 2 ? next : addDays(next, -EVERY_DAYS);
}

/**
 * The next payout date to show a seller. Once they confirm a payout, it is the date after the one that payout was for;
 * `lastConfirmedPaidOn` is the day won.lk made the latest payout the seller has confirmed.
 */
export function nextPayoutDate(lastConfirmedPaidOn: string | null, today: string = todayInColombo()): string {
  const upcoming = payoutDateFrom(today);
  if (!lastConfirmedPaidOn) return upcoming;
  const following = addDays(payoutDateSettledBy(lastConfirmedPaidOn), EVERY_DAYS);
  return following > upcoming ? following : upcoming;
}
