// POST /api/messages  send the owner a private message.
//
// never shown on the site: the owner reads them at /inbox (src/pages/inbox.astro).
// visitors pass a turnstile check; automod (src/server/moderation.ts) still runs,
// but only to flag a message so the inbox folds it away. every message is kept.
// rendered on demand; DB, AI and secrets come from cloudflare.config.ts.
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { notifyNewMessage } from "../../server/discord";
import { logError } from "../../server/log";
import { moderate } from "../../server/moderation";
import { verifyTurnstile } from "../../server/turnstile";
import {
  ANON_NAME,
  MAX_CONTACT,
  MAX_MESSAGE,
  MAX_NAME,
  type NewMessageRequest,
} from "../../types/comments";

export const prerender = false;

export const POST: APIRoute = async ({ request, clientAddress }) => {
  try {
    let data: NewMessageRequest;
    try {
      data = await request.json();
    } catch {
      return json({ error: "Invalid JSON" }, 400);
    }
    if (typeof data !== "object" || data === null) {
      return json({ error: "Invalid JSON" }, 400);
    }

    const name = (typeof data.name === "string" ? data.name.trim() : "") || ANON_NAME;
    const contact = typeof data.contact === "string" ? data.contact.trim() : "";
    const body = typeof data.body === "string" ? data.body.trim() : "";
    const token = typeof data.token === "string" ? data.token : "";

    if (name.length > MAX_NAME) {
      return json({ error: `Name must be at most ${MAX_NAME} characters` }, 400);
    }
    if (contact.length > MAX_CONTACT) {
      return json({ error: `Contact must be at most ${MAX_CONTACT} characters` }, 400);
    }
    if (!body || body.length > MAX_MESSAGE) {
      return json({ error: `Message must be 1-${MAX_MESSAGE} characters` }, 400);
    }

    if (!(await verifyTurnstile(token, clientAddress))) {
      return json({ error: "Captcha check failed, please try again" }, 403);
    }

    const verdict = await moderate(`Name: ${name}\n\n${body}`);
    const flagReason = verdict.safe ? null : verdict.reason;

    const createdAt = new Date().toISOString();
    const { meta } = await env.DB.prepare(
      `INSERT INTO messages (name, contact, body, created_at, flag_reason) VALUES (?, ?, ?, ?, ?)`
    )
      .bind(name, contact, body, createdAt, flagReason)
      .run();

    notifyNewMessage(
      { id: meta.last_row_id, name, contact, body, created_at: createdAt, flagReason },
      new URL(request.url).origin
    );
    // the sender learns nothing about the flag: it changes only how the inbox shows it.
    return json({ sent: true }, 201);
  } catch (err) {
    logError("messages", err);
    return json({ error: "Internal error" }, 500);
  }
};

export const ALL: APIRoute = () =>
  json({ error: "Method not allowed" }, 405, { Allow: "POST" });

function json(
  payload: unknown,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}
