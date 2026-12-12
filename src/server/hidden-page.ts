// password gate for the unlisted page at /howdidyoufindthis (src/pages/howdidyoufindthis.astro).
// the password lives in the HIDDEN_PAGE_PASSWORD secret. a correct password earns a
// cookie holding an expiry time and an HMAC of it; the HMAC key is derived from the
// password, so changing the secret signs everyone out.
import { env } from "cloudflare:workers";

export const COOKIE = "hidden_session";
export const PATH = "/howdidyoufindthis";
/** how long a sign-in lasts. */
export const MAX_AGE_S = 30 * 24 * 60 * 60;

const encoder = new TextEncoder();

/** compares hashes of both, every byte, so timing says nothing about how much matched. */
export async function passwordMatches(given: string): Promise<boolean> {
  const expected = env.HIDDEN_PAGE_PASSWORD;
  if (!expected || !given) return false;
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  return sameBytes(a, b);
}

/** a cookie value good until MAX_AGE_S from now, or null with no password set. */
export async function newSession(): Promise<string | null> {
  const key = await signingKey();
  if (!key) return null;
  const expires = String(Math.floor(Date.now() / 1000) + MAX_AGE_S);
  return `${expires}.${await sign(key, expires)}`;
}

/** true for an unexpired cookie signed with the current password. */
export async function validSession(value: string | undefined): Promise<boolean> {
  const [expires, mac] = value?.split(".") ?? [];
  if (!expires || !mac || !(Number(expires) > Date.now() / 1000)) return false;
  const key = await signingKey();
  if (!key) return false;
  return sameBytes(encoder.encode(await sign(key, expires)), encoder.encode(mac));
}

async function signingKey(): Promise<CryptoKey | null> {
  const password = env.HIDDEN_PAGE_PASSWORD;
  if (!password) return null;
  // domain-separated so the key is not just the hash passwordMatches compares.
  const raw = await sha256(`hidden-page-session:${password}`);
  return crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}

async function sign(key: CryptoKey, data: string): Promise<string> {
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(data)));
  return btoa(String.fromCharCode(...mac)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256(text: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
