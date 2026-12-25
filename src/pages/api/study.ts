// GET /api/study  totals, deck progress and most-forgotten words for /study, as the
// anki add-on last pushed them (POST /api/anki). rendered on demand from D1.
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { logError } from "../../server/log";
import type { AnkiStats, StudyResponse } from "../../types/anki";

export const prerender = false;

export const GET: APIRoute = async () => {
  try {
    const row = await env.DB.prepare(`SELECT body, pushed_at FROM anki_stats WHERE id = 1`).first<{
      body: string;
      pushed_at: number;
    }>();
    // an empty answer hides the stats; never let a browser keep that. a push
    // should show within a minute.
    if (!row) return json({ stats: null, pushedAt: null });
    return json({ stats: JSON.parse(row.body) as AnkiStats, pushedAt: row.pushed_at }, 200, "public, max-age=60");
  } catch (err) {
    logError("study", err);
    return json({ stats: null, pushedAt: null, error: "Could not load study stats" }, 500);
  }
};

export const ALL: APIRoute = () =>
  new Response(JSON.stringify({ error: "Method not allowed" }), {
    status: 405,
    headers: { "Content-Type": "application/json; charset=utf-8", Allow: "GET" },
  });

function json(payload: StudyResponse, status = 200, cache = "no-store"): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": cache },
  });
}
