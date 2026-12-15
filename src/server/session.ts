// a password gate with signed session cookies, used by the owner's inbox
// (src/server/owner.ts).
//
// a correct password earns a cookie holding an expiry time and an HMAC of it. the
// HMAC key is derived from the password and a per-gate domain, so changing the
// password signs everyone out, and a cookie from one gate (domain) is never valid at another.

export interface PasswordGate {
  /** compares hashes of both, every byte, so timing says nothing about how much matched. */
  passwordMatches(given: string): Promise<boolean>;
  /** a cookie value good until maxAgeS from now, or null with no password set. */
  newSession(): Promise<string | null>;
  /** true for an unexpired cookie signed with the current password. */
  validSession(value: string | undefined): Promise<boolean>;
}

const encoder = new TextEncoder();

/**
 * @param domain  separates this gate's signing key from every other's
 * @param password  read on each call, so tests and secret changes take effect at once
 */
export function passwordGate(domain: string, password: () => string | undefined, maxAgeS: number): PasswordGate {
  async function signingKey(): Promise<CryptoKey | null> {
    const secret = password();
    if (!secret) return null;
    // domain-separated so the key is not just the hash passwordMatches compares.
    const raw = await sha256(`${domain}:${secret}`);
    return crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  }

  return {
    async passwordMatches(given) {
      const expected = password();
      if (!expected || !given) return false;
      const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
      return sameBytes(a, b);
    },

    async newSession() {
      const key = await signingKey();
      if (!key) return null;
      const expires = String(Math.floor(Date.now() / 1000) + maxAgeS);
      return `${expires}.${await sign(key, expires)}`;
    },

    async validSession(value) {
      const [expires, mac] = value?.split(".") ?? [];
      if (!expires || !mac || !(Number(expires) > Date.now() / 1000)) return false;
      const key = await signingKey();
      if (!key) return false;
      return sameBytes(encoder.encode(await sign(key, expires)), encoder.encode(mac));
    },
  };
}

/** a cookie's value from a request's Cookie header, or undefined. */
export function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get("Cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq !== -1 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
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
