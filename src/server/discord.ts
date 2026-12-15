// sends a discord message per new comment and held comment via DISCORD_WEBHOOK_URL,
// and per private message via DISCORD_MESSAGES_WEBHOOK_URL (another channel), or
// DISCORD_WEBHOOK_URL when that's unset. runs after response (waitUntil), never
// throws: a failed notification must not fail the post.
// no-op without webhook url (e.g. local dev, unless .dev.vars sets one).
import { env, waitUntil } from "cloudflare:workers";
import type { SiteComment } from "../types/comments";
import { logError } from "./log";
import { INBOX_PATH } from "./owner";

/** D1 database id, replaced at build time (see astro.config.ts). */
declare const __D1_DATABASE_ID__: string;

/** max comment body length in the message. */
const MAX_EXCERPT = 500;

const BLURPLE = 0x5865f2;
const AMBER = 0xdc8c5d;
const PETAL = 0xff928c;

/** a private message as the notification needs it. */
export interface MessageNotice {
  id: number;
  name: string;
  contact: string;
  body: string;
  created_at: string;
  /** why automod flagged it, if it did. */
  flagReason: string | null;
}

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

/**
 * @param heldReason  set when automod held the comment: the message then links to
 *   the inbox and hides the text behind a spoiler, so hate isn't shown in discord.
 */
export function notifyNewComment(
  comment: SiteComment,
  page: string,
  origin: string,
  heldReason?: string
): void {
  const webhook = env.DISCORD_WEBHOOK_URL;
  if (!webhook) return;

  const embed = heldReason
    ? {
        title: `Comment held for review on ${page}`,
        url: origin + INBOX_PATH,
        description: spoiler(excerpt(comment.body)),
        color: AMBER,
        fields: [
          { name: "Name", value: comment.name, inline: true },
          { name: "Automod", value: heldReason, inline: true },
          { name: "Review it", value: origin + INBOX_PATH },
        ],
        timestamp: comment.created_at,
      }
    : {
        title: `New comment on ${page}`,
        url: origin + page + "#comments",
        description: excerpt(comment.body),
        color: BLURPLE,
        fields: [
          { name: "Name", value: comment.name, inline: true },
          { name: "ID", value: String(comment.id), inline: true },
          {
            name: import.meta.env.DEV ? "Hide it (local dev database)" : "Hide it",
            value: "```\n" + hideCommand(comment.id) + "\n```",
          },
        ],
        timestamp: comment.created_at,
      };

  waitUntil(send(webhook, "Site comments", embed));
}

export function notifyNewMessage(message: MessageNotice, origin: string): void {
  // a discord webhook posts to one channel only: messages get their own.
  const webhook = env.DISCORD_MESSAGES_WEBHOOK_URL || env.DISCORD_WEBHOOK_URL;
  if (!webhook) return;

  const fields = [{ name: "From", value: message.name, inline: true }];
  if (message.contact) fields.push({ name: "Reply to", value: message.contact, inline: true });
  if (message.flagReason) fields.push({ name: "Automod", value: message.flagReason, inline: true });

  const text = excerpt(message.body);
  waitUntil(
    send(webhook, "Site messages", {
      title: "New private message",
      url: origin + INBOX_PATH,
      description: message.flagReason ? spoiler(text) : text,
      color: message.flagReason ? AMBER : PETAL,
      fields,
      timestamp: message.created_at,
    })
  );
}

function excerpt(body: string): string {
  return body.length > MAX_EXCERPT ? body.slice(0, MAX_EXCERPT) + "…" : body;
}

/** discord's ||spoiler||: click to reveal. pipes inside would end it early. */
function spoiler(text: string): string {
  return `||${text.replace(/\|/g, "¦")}||`;
}

async function send(webhook: string, username: string, embed: Record<string, unknown>): Promise<void> {
  const payload = {
    username,
    // visitor text untrusted: never ping @everyone, @here, users or roles.
    allowed_mentions: { parse: [] },
    embeds: [embed],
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
