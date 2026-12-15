// the site owner's sign-in, at /inbox (src/pages/inbox.astro). the password lives in
// the OWNER_PASSWORD secret; changing it signs the owner out everywhere.
//
// the cookie covers the whole site (path "/") so /api/comments can tell the owner's
// comments apart from everyone else's.
import { env } from "cloudflare:workers";
import { reservedNames } from "../site";
import { passwordGate, readCookie } from "./session";

export const OWNER_COOKIE = "owner_session";
export const INBOX_PATH = "/inbox";
/** how long a sign-in lasts. */
export const OWNER_MAX_AGE_S = 30 * 24 * 60 * 60;

export const ownerGate = passwordGate("owner-session", () => env.OWNER_PASSWORD, OWNER_MAX_AGE_S);

/** true when the request carries a valid owner session cookie. */
export function isOwner(request: Request): Promise<boolean> {
  return ownerGate.validSession(readCookie(request, OWNER_COOKIE));
}

/** "Regi", "regi!" and "R e g i" all read as the owner's name (reservedNames in src/site.ts). */
export function isReservedName(name: string): boolean {
  const plain = name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return reservedNames.includes(plain);
}
