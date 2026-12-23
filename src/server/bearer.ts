// the token check for routes that a program calls, not a visitor.

/**
 * true when the header is `Bearer <expected>`. false when no token is configured.
 * compares hashes of both, every byte, so timing says nothing about how much of the token matched.
 */
export async function bearerMatches(header: string | null, expected: string | undefined): Promise<boolean> {
  const given = header?.match(/^Bearer\s+(\S+)$/)?.[1];
  if (!expected || !given) return false;
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}
