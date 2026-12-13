// sends a discord message per new comment via DISCORD_WEBHOOK_URL.
// runs after response (waitUntil), never throws: failed notification must not fail the comment.
// no-op without webhook url (e.g. local dev, unless .dev.vars sets one).
import { env, waitUntil } from "cloudflare:workers";
import type { SiteComment } from "../types/comments";
import { logError } from "./log";

/** D1 database id, replaced at build time (see astro.config.ts). */
declare const __D1_DATABASE_ID__: string;

/** max comment body length in the message. */
const MAX_EXCERPT = 500;

/**
 * paste-ready command that hides the comment (run in project folder).
 * local dev db only queryable via `cf d1 raw --local` (`cf d1 query` has no local mode);
 * production uses `cf d1 query`.
 */
function hideCommand(id: number): string {
  const sql = `UPDATE comments SET approved = 0 WHERE id = ${id}`;
  return import.meta.env.DEV
    ? `npx cf d1 raw ${__D1_DATABASE_ID__} --local --sql "${sql}"`
    : `npx cf d1 query ${__D1_DATABASE_ID__} --sql "${sql}"`;
}

export function notifyNewComment(comment: SiteComment, page: string, origin: string): void {
  const webhook = env.DISCORD_WEBHOOK_URL;
  if (!webhook) return;
  waitUntil(send(webhook, comment, page, origin));
}

async function send(
  webhook: string,
  comment: SiteComment,
  page: string,
  origin: string
): Promise<void> {
  const excerpt =
    comment.body.length > MAX_EXCERPT
      ? comment.body.slice(0, MAX_EXCERPT) + "…"
      : comment.body;

  const payload = {
    username: "Site comments",
    // comment text untrusted: never ping @everyone, @here, users or roles.
    allowed_mentions: { parse: [] },
    embeds: [
      {
        title: `New comment on ${page}`,
        url: origin + page + "#comments",
        description: excerpt,
        color: 0x5865f2,
        fields: [
          { name: "Name", value: comment.name, inline: true },
          { name: "ID", value: String(comment.id), inline: true },
          {
            name: import.meta.env.DEV ? "Hide it (local dev database)" : "Hide it",
            value: "```\n" + hideCommand(comment.id) + "\n```",
          },
        ],
        timestamp: comment.created_at,
      },
    ],
  };

  try {
    const res = await fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      console.error(`Discord webhook failed: ${res.status} ${await res.text()}`);
    }
  } catch (err) {
    logError("Discord webhook failed", err);
  }
}
