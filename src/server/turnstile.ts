// cloudflare turnstile (captcha) token check, for the routes that take posts from
// visitors: /api/comments and /api/messages.
import { env } from "cloudflare:workers";

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

interface TurnstileResponse {
  success: boolean;
  "error-codes"?: string[];
}

/** false without a token or a configured secret. */
export async function verifyTurnstile(token: string, ip: string | undefined): Promise<boolean> {
  if (!token || !env.TURNSTILE_SECRET) return false;

  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET);
  form.append("response", token);
  if (ip) form.append("remoteip", ip);

  const res = await fetch(SITEVERIFY, { method: "POST", body: form });
  const outcome = (await res.json()) as TurnstileResponse;
  return outcome.success === true;
}
