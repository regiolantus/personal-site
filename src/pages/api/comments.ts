// GET  /api/comments?page=/some-page  list approved comments for a page.
// POST /api/comments                  add a comment.
//
// visitors pass a turnstile check, then automod (src/server/moderation.ts): a
// comment it flags is stored hidden and held for the owner to review at /inbox.
// the signed-in owner (src/server/owner.ts) skips both, and their comments are
// marked as theirs.
// rendered on demand; DB, AI and secrets come from cloudflare.config.ts.
import type { APIRoute } from "astro";
import { env, waitUntil } from "cloudflare:workers";
import { notifyNewComment } from "../../server/discord";
import { flushToDiscord, isRamblingPage } from "../../server/discord-sync";
import { logError } from "../../server/log";
import { moderate } from "../../server/moderation";
import { isOwner, isReservedName } from "../../server/owner";
import { verifyTurnstile } from "../../server/turnstile";
import { ownerName } from "../../site";
import {
  ANON_NAME,
  MAX_BODY,
  MAX_NAME,
  MAX_PAGE,
  type NewCommentRequest,
  type SiteComment,
} from "../../types/comments";

export const prerender = false;

interface CommentRow {
  id: number;
  name: string;
  body: string;
  created_at: string;
  is_owner: number;
  source: string;
}

export const GET: APIRoute = async ({ url, request }) => {
  try {
    const page = url.searchParams.get("page");
    if (!validPage(page)) return json({ error: "Invalid page" }, 400);

    const [{ results }, viewerIsOwner] = await Promise.all([
      env.DB.prepare(
        // the latest 200, oldest first
        `SELECT * FROM (
           SELECT id, name, body, created_at, is_owner, source
             FROM comments
            WHERE page = ? AND approved = 1
            ORDER BY created_at DESC, id DESC
            LIMIT 200)
          ORDER BY created_at ASC, id ASC`
      )
        .bind(page)
        .all<CommentRow>(),
      isOwner(request),
    ]);

    const comments: SiteComment[] = results.map(({ is_owner, source, ...c }) => ({
      ...c,
      owner: is_owner === 1,
      ...(source === "discord" && { discord: true as const }),
    }));
    return json({ comments, viewerIsOwner });
  } catch (err) {
    logError("comments", err);
    return json({ error: "Internal error" }, 500);
  }
};

export const POST: APIRoute = async ({ request, clientAddress }) => {
  try {
    let data: NewCommentRequest;
    try {
      data = await request.json();
    } catch {
      return json({ error: "Invalid JSON" }, 400);
    }
    if (typeof data !== "object" || data === null) {
      return json({ error: "Invalid JSON" }, 400);
    }

    const owner = await isOwner(request);
    const page = data.page;
    // name optional: blank posts anonymously, or under the owner's name for the owner.
    const name = (typeof data.name === "string" ? data.name.trim() : "") || (owner ? ownerName : ANON_NAME);
    const body = typeof data.body === "string" ? data.body.trim() : "";
    const token = typeof data.token === "string" ? data.token : "";

    if (!validPage(page)) return json({ error: "Invalid page" }, 400);
    if (name.length > MAX_NAME) {
      return json({ error: `Name must be at most ${MAX_NAME} characters` }, 400);
    }
    if (!body || body.length > MAX_BODY) {
      return json({ error: `Comment must be 1-${MAX_BODY} characters` }, 400);
    }
    if (!owner && isReservedName(name)) {
      return json({ error: "That name is reserved, please pick another" }, 400);
    }

    if (!owner && !(await verifyTurnstile(token, clientAddress))) {
      return json({ error: "Captcha check failed, please try again" }, 403);
    }

    // the name is checked too: it shows on the page as much as the body does.
    const verdict = owner ? { safe: true as const } : await moderate(`Name: ${name}\n\n${body}`);
    const heldReason = verdict.safe ? null : verdict.reason;

    const createdAt = new Date().toISOString();
    // a held one waits for the owner's approval first (src/server/inbox.ts)
    const forDiscord = isRamblingPage(page) && !heldReason;
    const { meta } = await env.DB.prepare(
      `INSERT INTO comments (page, name, body, created_at, approved, is_owner, flag_reason, discord_due)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(page, name, body, createdAt, heldReason ? 0 : 1, owner ? 1 : 0, heldReason, forDiscord ? 0 : null)
      .run();
    if (forDiscord) waitUntil(flushToDiscord());

    const comment: SiteComment = {
      id: meta.last_row_id,
      name,
      body,
      created_at: createdAt,
      owner,
    };
    // no ping for the owner's own comments.
    if (!owner) notifyNewComment(comment, page, new URL(request.url).origin, heldReason ?? undefined);

    // a held comment is not echoed back: the page has nothing to show yet.
    if (heldReason) return json({ held: true }, 202);
    return json({ comment }, 201);
  } catch (err) {
    logError("comments", err);
    return json({ error: "Internal error" }, 500);
  }
};

export const ALL: APIRoute = () =>
  json({ error: "Method not allowed" }, 405, { Allow: "GET, POST" });

function validPage(page: unknown): page is string {
  return (
    typeof page === "string" &&
    page.startsWith("/") &&
    page.length <= MAX_PAGE
  );
}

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
