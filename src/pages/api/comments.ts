// GET  /api/comments?page=/some-page  list approved comments for a page.
// POST /api/comments                  add a comment after turnstile check.
// rendered on demand; DB and TURNSTILE_SECRET come from cloudflare.config.ts.
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { notifyNewComment } from "../../server/discord";
import { logError } from "../../server/log";
import {
  ANON_NAME,
  MAX_BODY,
  MAX_NAME,
  MAX_PAGE,
  type NewCommentRequest,
  type SiteComment,
} from "../../types/comments";

export const prerender = false;

interface TurnstileResponse {
  success: boolean;
  "error-codes"?: string[];
}

export const GET: APIRoute = async ({ url }) => {
  try {
    const page = url.searchParams.get("page");
    if (!validPage(page)) return json({ error: "Invalid page" }, 400);

    const { results } = await env.DB.prepare(
      `SELECT id, name, body, created_at
         FROM comments
        WHERE page = ? AND approved = 1
        ORDER BY created_at ASC
        LIMIT 200`
    )
      .bind(page)
      .all<SiteComment>();

    return json({ comments: results });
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

    const page = data.page;
    // name optional: blank posts anonymously.
    const name = (typeof data.name === "string" ? data.name.trim() : "") || ANON_NAME;
    const body = typeof data.body === "string" ? data.body.trim() : "";
    const token = typeof data.token === "string" ? data.token : "";

    if (!validPage(page)) return json({ error: "Invalid page" }, 400);
    if (name.length > MAX_NAME) {
      return json({ error: `Name must be at most ${MAX_NAME} characters` }, 400);
    }
    if (!body || body.length > MAX_BODY) {
      return json({ error: `Comment must be 1-${MAX_BODY} characters` }, 400);
    }

    if (!(await verifyTurnstile(token, clientAddress))) {
      return json({ error: "Captcha check failed, please try again" }, 403);
    }

    const createdAt = new Date().toISOString();
    const { meta } = await env.DB.prepare(
      `INSERT INTO comments (page, name, body, created_at) VALUES (?, ?, ?, ?)`
    )
      .bind(page, name, body, createdAt)
      .run();

    const comment: SiteComment = {
      id: meta.last_row_id,
      name,
      body,
      created_at: createdAt,
    };
    notifyNewComment(comment, page, new URL(request.url).origin);
    return json({ comment }, 201);
  } catch (err) {
    logError("comments", err);
    return json({ error: "Internal error" }, 500);
  }
};

export const ALL: APIRoute = () =>
  json({ error: "Method not allowed" }, 405, { Allow: "GET, POST" });

async function verifyTurnstile(token: string, ip: string | undefined): Promise<boolean> {
  if (!token || !env.TURNSTILE_SECRET) return false;

  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET);
  form.append("response", token);
  if (ip) form.append("remoteip", ip);

  const res = await fetch(
    "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    { method: "POST", body: form }
  );
  const outcome = (await res.json()) as TurnstileResponse;
  return outcome.success === true;
}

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
