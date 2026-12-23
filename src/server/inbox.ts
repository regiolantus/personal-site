// what the owner's inbox (src/pages/inbox.astro) reads and changes in D1:
// private messages, comments automod held, and recent live comments.
import { env, waitUntil } from "cloudflare:workers";
import { flushToDiscord } from "./discord-sync";

export interface InboxMessage {
  id: number;
  name: string;
  contact: string;
  body: string;
  created_at: string;
  is_read: number;
  flag_reason: string | null;
}

export interface InboxComment {
  id: number;
  page: string;
  name: string;
  body: string;
  created_at: string;
  is_owner: number;
  flag_reason: string | null;
  /** 'site' or 'discord'. */
  source: string;
}

export interface Inbox {
  /** newest first. */
  messages: InboxMessage[];
  /** held by automod, waiting for review; newest first. */
  held: InboxComment[];
  /** the latest live comments across the site, newest first. */
  recent: InboxComment[];
}

/** how many recent live comments the inbox lists. */
export const RECENT_LIMIT = 30;

export async function loadInbox(): Promise<Inbox> {
  const [messages, held, recent] = await Promise.all([
    env.DB.prepare(
      `SELECT id, name, contact, body, created_at, is_read, flag_reason
         FROM messages ORDER BY created_at DESC LIMIT 200`
    ).all<InboxMessage>(),
    env.DB.prepare(
      `SELECT id, page, name, body, created_at, is_owner, flag_reason, source
         FROM comments WHERE approved = 0 AND flag_reason IS NOT NULL
        ORDER BY created_at DESC LIMIT 200`
    ).all<InboxComment>(),
    env.DB.prepare(
      `SELECT id, page, name, body, created_at, is_owner, flag_reason, source
         FROM comments WHERE approved = 1
        ORDER BY created_at DESC LIMIT ?`
    )
      .bind(RECENT_LIMIT)
      .all<InboxComment>(),
  ]);
  return { messages: messages.results, held: held.results, recent: recent.results };
}

const ACTIONS = {
  "message-read": "UPDATE messages SET is_read = 1 WHERE id = ?",
  "message-unread": "UPDATE messages SET is_read = 0 WHERE id = ?",
  "message-delete": "DELETE FROM messages WHERE id = ?",
  // approving clears the reason, so it leaves the review queue. one from the site can go
  // to the rambling's discord thread now.
  "comment-approve": `UPDATE comments SET approved = 1, flag_reason = NULL,
      discord_due = CASE WHEN source = 'site' AND page LIKE '/ramblings/%' THEN 0 END
    WHERE id = ? AND flag_reason IS NOT NULL`,
  // only held comments: a live one is hidden instead, which can be undone. one from discord
  // is emptied and hidden: with no row left, the bot's next sync would bring it back.
  "comment-delete": [
    "DELETE FROM comments WHERE id = ? AND approved = 0 AND flag_reason IS NOT NULL AND source = 'site'",
    "UPDATE comments SET name = '', body = '', flag_reason = NULL WHERE id = ? AND approved = 0 AND flag_reason IS NOT NULL",
  ],
  // hidden, not deleted: same as the discord hide command, and undone in sql. the flush
  // below removes its copy from the discord thread.
  "comment-hide": "UPDATE comments SET approved = 0 WHERE id = ?",
} as const;

export type InboxAction = keyof typeof ACTIONS;

export function isInboxAction(action: string): action is InboxAction {
  return Object.hasOwn(ACTIONS, action);
}

/** applies one of the inbox's buttons to a row. false for an unknown action or id. */
export async function applyInboxAction(action: string, id: unknown): Promise<boolean> {
  const rowId = Number(id);
  if (!isInboxAction(action) || !Number.isSafeInteger(rowId) || rowId <= 0) return false;
  await env.DB.batch([ACTIONS[action]].flat().map((sql) => env.DB.prepare(sql).bind(rowId)));
  if (action.startsWith("comment-")) waitUntil(flushToDiscord());
  return true;
}
