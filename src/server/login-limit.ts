import type { NextRequest } from "next/server";
import { ApiError } from "./http";

const WINDOW_MS = 15 * 60 * 1000;
/** Wrong passwords for one account from one address, before that address has to wait. */
const MAX_PER_ADDRESS = 10;
/**
 * Wrong passwords for one account from everywhere. Much higher, because reaching it also keeps the real owner out; it is
 * there because an attacker can use (or claim) many addresses.
 */
const MAX_PER_ACCOUNT = 100;
const MAX_TRACKED = 20_000;

/**
 * Failed attempts per key, kept in this server's memory: they start again from zero when the server restarts, and each
 * server counts for itself if the site ever runs on several.
 */
const attempts = new Map<string, { count: number; resetAt: number }>();

function clientAddress(req: NextRequest): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
}

function current(key: string, now: number) {
  const entry = attempts.get(key);
  if (entry && entry.resetAt > now) return entry;
  const fresh = { count: 0, resetAt: now + WINDOW_MS };
  attempts.delete(key); // re-inserted last, so the map stays ordered from the oldest window to the newest
  attempts.set(key, fresh);
  return fresh;
}

/** Drops finished windows and, under a flood of made-up usernames, the oldest ones, so memory stays bounded. */
function prune(now: number) {
  if (attempts.size <= MAX_TRACKED) return;
  for (const [key, entry] of attempts) {
    if (entry.resetAt > now && attempts.size <= MAX_TRACKED) break;
    attempts.delete(key);
  }
}

/**
 * Counts a login attempt for `account`, refusing it (429) after too many wrong passwords in 15 minutes. The attempt is
 * counted as a failure at once; call `succeeded()` when the password was right, which clears this address's count.
 */
export function startLoginAttempt(req: NextRequest, account: string): { succeeded: () => void } {
  const now = Date.now();
  const addressKey = `${account}|${clientAddress(req)}`;
  const byAddress = current(addressKey, now);
  const byAccount = current(account, now);
  for (const [entry, max] of [
    [byAddress, MAX_PER_ADDRESS],
    [byAccount, MAX_PER_ACCOUNT],
  ] as const) {
    if (entry.count >= max) {
      const minutes = Math.max(1, Math.ceil((entry.resetAt - now) / 60_000));
      throw new ApiError(429, `Too many failed login attempts. Please try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`);
    }
  }
  byAddress.count++;
  byAccount.count++;
  prune(now);
  return {
    succeeded: () => {
      attempts.delete(addressKey);
      byAccount.count = Math.max(0, byAccount.count - 1);
    },
  };
}
