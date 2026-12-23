// POST /api/discord/comments  what happened in the ramblings' discord threads, sent by the
//                             bot (https://github.com/regiolantus/regiolantern) with
//                             `Authorization: Bearer <DISCORD_SYNC_TOKEN>`.
//
// the body's `action` says what (the bot's site.py describes each):
//   checkin   {}                                     lists the threads, and sends waiting comments
//   register  { slug, thread_id }                    a rambling's thread was opened
//   message   { thread_id, message }                 a message was posted or edited
//   delete    { thread_id, message_ids }             messages were deleted
//   sync      { thread_id, after, through, messages } everything in the thread with after < id <= through
//   close     { thread_id }                          the thread was deleted
// rendered on demand; DB, AI and secrets come from cloudflare.config.ts.
import type { APIRoute } from "astro";
import { env, waitUntil } from "cloudflare:workers";
import { bearerMatches } from "../../../server/bearer";
import {
  closeThread,
  deleteMessages,
  deleteMissing,
  flushToDiscord,
  listThreads,
  pageOfThread,
  registerThread,
  storeMessages,
  type ThreadMessage,
} from "../../../server/discord-sync";
import { logError } from "../../../server/log";
import { MAX_BODY } from "../../../types/comments";

export const prerender = false;

/** a request larger than this is refused unread: 100 of the longest messages fit. */
const MAX_REQUEST_BYTES = 1024 * 1024;
/** discord's page size, and so the bot's. */
const MAX_MESSAGES = 100;
const ID = /^\d{1,20}$/;
const SLUG = /^[^/?#\s]{1,150}$/;

export const POST: APIRoute = async ({ request }) => {
  try {
    if (!(await bearerMatches(request.headers.get("Authorization"), env.DISCORD_SYNC_TOKEN))) {
      return json({ error: "Unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
    }
    if (Number(request.headers.get("Content-Length") ?? 0) > MAX_REQUEST_BYTES) {
      return json({ error: "Body too large" }, 413);
    }
    const data = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (typeof data !== "object" || data === null) return json({ error: "Invalid JSON" }, 400);

    if (data.action === "checkin") {
      waitUntil(flushToDiscord());
      return json({ threads: await listThreads() });
    }

    const threadId = data.thread_id;
    if (!isId(threadId)) return json({ error: "Invalid thread_id" }, 400);
    if (data.action === "register") {
      if (typeof data.slug !== "string" || !SLUG.test(data.slug)) return json({ error: "Invalid slug" }, 400);
      await registerThread(data.slug, threadId);
      waitUntil(flushToDiscord());
      return json({ ok: true });
    }

    const page = await pageOfThread(threadId);
    // closing twice is fine: the bot repeats what it isn't sure got through
    if (page === null) return data.action === "close" ? json({ ok: true }) : json({ error: "Unknown thread" }, 404);
    const origin = new URL(request.url).origin;

    switch (data.action) {
      case "message": {
        const message = parseMessage(data.message);
        if (!message) return json({ error: "Invalid message" }, 400);
        await storeMessages(page, [message], origin);
        return json({ ok: true });
      }
      case "delete": {
        const ids = data.message_ids;
        if (!Array.isArray(ids) || ids.length > MAX_MESSAGES || !ids.every(isId)) {
          return json({ error: "Invalid message_ids" }, 400);
        }
        await deleteMessages(page, ids);
        return json({ ok: true });
      }
      case "sync": {
        const { after, through, messages } = data;
        if (!isId(after) || !isId(through)) return json({ error: "Invalid range" }, 400);
        if (!Array.isArray(messages) || messages.length > MAX_MESSAGES) return json({ error: "Invalid messages" }, 400);
        const parsed = messages.map(parseMessage);
        // one bad message refuses the lot: left out, it would count as deleted
        if (!parsed.every((m) => m !== null)) return json({ error: "Invalid messages" }, 400);
        await deleteMissing(page, after, through, parsed.map((m) => m.id));
        const left = await storeMessages(page, parsed, origin);
        // not done, so not ok: the bot sends the range again
        if (left > 0) return json({ error: `${left} messages left, send them again` }, 503);
        return json({ ok: true });
      }
      case "close":
        await closeThread(threadId, page);
        return json({ ok: true });
      default:
        return json({ error: "Unknown action" }, 400);
    }
  } catch (err) {
    logError("discord sync", err);
    return json({ error: "Internal error" }, 500);
  }
};

export const ALL: APIRoute = () => json({ error: "Method not allowed" }, 405, { Allow: "POST" });

function isId(value: unknown): value is string {
  return typeof value === "string" && ID.test(value);
}

function parseMessage(data: unknown): ThreadMessage | null {
  const { id, author_id, name, body, created_at, edited_at } = (data ?? {}) as Record<string, unknown>;
  const created = isoTime(created_at);
  const edited = edited_at === null || edited_at === undefined ? null : isoTime(edited_at);
  if (!isId(id) || !isId(author_id) || typeof name !== "string" || typeof body !== "string") return null;
  if (!body.trim() || created === null || (edited === null && edited_at)) return null;
  return { id, author_id, name, body: body.slice(0, MAX_BODY), created_at: created, edited_at: edited };
}

/** the time as the comments table writes it, or null when it isn't one. */
function isoTime(value: unknown): string | null {
  const ms = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

function json(payload: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}
