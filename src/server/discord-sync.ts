// keeps each rambling's comments and its discord thread the same.
//
// discord to site: the bot (https://github.com/regiolantus/regiolantern) reports what
// happens in the threads through /api/discord/comments, which calls the functions here.
// site to discord: flushToDiscord() posts site comments into the threads through
// DISCORD_RAMBLINGS_WEBHOOK_URL, and takes down copies of ones that were hidden.
import { env } from "cloudflare:workers";
import { ownerDiscordId } from "../site";
import { ANON_NAME, MAX_BODY, MAX_NAME } from "../types/comments";
import { notifyNewComment } from "./discord";
import { logError } from "./log";
import { moderate } from "./moderation";
import { isReservedName } from "./owner";

const RAMBLINGS = "/ramblings/";
/** comments copied or taken down per flush; the rest go with the next one. */
const FLUSH_LIMIT = 10;
/** how long a flush has to itself before another may try the same comment again. */
const RETRY_MS = 60_000;
/** messages stored per call: each takes an automod check. */
export const MAX_CHANGES = 25;
/** discord's flag for a message whose links get no preview. */
const SUPPRESS_EMBEDS = 4;

export interface Thread {
  slug: string;
  thread_id: string;
  closed: boolean;
}

/** a message in a thread, as the bot sends it. */
export interface ThreadMessage {
  id: string;
  author_id: string;
  name: string;
  body: string;
  created_at: string;
  edited_at: string | null;
}

/** true for a page whose comments go to a discord thread. */
export function isRamblingPage(page: string): boolean {
  return page.startsWith(RAMBLINGS) && page.length > RAMBLINGS.length;
}

// --- threads -------------------------------------------------------------------

export async function listThreads(): Promise<Thread[]> {
  const { results } = await env.DB.prepare(`SELECT slug, thread_id, closed FROM rambling_threads ORDER BY slug`).all<{
    slug: string;
    thread_id: string;
    closed: number;
  }>();
  return results.map((t) => ({ ...t, closed: t.closed === 1 }));
}

export async function registerThread(slug: string, threadId: string): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO rambling_threads (slug, thread_id) VALUES (?, ?)
     ON CONFLICT (slug) DO UPDATE SET thread_id = excluded.thread_id, closed = 0`
  )
    .bind(slug, threadId)
    .run();
}

/** the page whose comments an open thread holds, or null for a thread we don't know. */
export async function pageOfThread(threadId: string): Promise<string | null> {
  const slug = await env.DB.prepare(`SELECT slug FROM rambling_threads WHERE thread_id = ? AND closed = 0`)
    .bind(threadId)
    .first<string>("slug");
  return slug === null ? null : RAMBLINGS + slug;
}

/** the thread was deleted in discord: its messages go, and site comments lose their copies. */
export async function closeThread(threadId: string, page: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM comments WHERE page = ? AND source = 'discord'`).bind(page),
    env.DB.prepare(`UPDATE comments SET discord_message_id = NULL, discord_due = NULL WHERE page = ?`).bind(page),
    env.DB.prepare(`UPDATE rambling_threads SET closed = 1 WHERE thread_id = ?`).bind(threadId),
  ]);
}

// --- discord to site -------------------------------------------------------------

interface StoredRow {
  id: number;
  discord_message_id: string;
  body: string;
  edited_at: string | null;
  approved: number;
  flag_reason: string | null;
}

/**
 * stores messages that are new or were edited. returns how many were left for a
 * later call, past MAX_CHANGES.
 */
export async function storeMessages(page: string, messages: ThreadMessage[], origin: string): Promise<number> {
  const { results } = await env.DB.prepare(
    `SELECT id, discord_message_id, body, edited_at, approved, flag_reason FROM comments
      WHERE discord_message_id IN (SELECT value FROM json_each(?))`
  )
    .bind(JSON.stringify(messages.map((m) => m.id)))
    .all<StoredRow>();
  const stored = new Map(results.map((r) => [r.discord_message_id, r]));

  const changed = messages.filter((m) => {
    const row = stored.get(m.id);
    if (!row) return true;
    // hidden or deleted by the owner: an edit doesn't bring it back
    if (row.approved === 0 && row.flag_reason === null) return false;
    // iso times in one format, so they compare as text
    return m.edited_at !== null && m.edited_at > (row.edited_at ?? "");
  });
  await Promise.all(changed.slice(0, MAX_CHANGES).map((m) => storeMessage(page, m, stored.get(m.id), origin)));
  return Math.max(0, changed.length - MAX_CHANGES);
}

async function storeMessage(page: string, m: ThreadMessage, row: StoredRow | undefined, origin: string): Promise<void> {
  const owner = m.author_id === ownerDiscordId;
  const given = m.name.trim().slice(0, MAX_NAME) || ANON_NAME;
  // a nickname like "Regi" would pass for the owner's
  const name = !owner && isReservedName(given) ? ANON_NAME : given;
  const verdict = owner ? { safe: true as const } : await moderate(`Name: ${name}\n\n${m.body}`);
  const heldReason = verdict.safe ? null : verdict.reason;
  const approved = heldReason ? 0 : 1;

  if (row) {
    await env.DB.prepare(
      // the checks again: the owner may have hidden it, or a newer edit landed, meanwhile
      `UPDATE comments SET name = ?, body = ?, edited_at = ?, approved = ?, flag_reason = ?
        WHERE id = ? AND NOT (approved = 0 AND flag_reason IS NULL) AND COALESCE(edited_at, '') < ?`
    )
      .bind(name, m.body, m.edited_at, approved, heldReason, row.id, m.edited_at)
      .run();
  } else {
    const { meta } = await env.DB.prepare(
      `INSERT INTO comments (page, name, body, created_at, edited_at, approved, is_owner, flag_reason,
                             source, discord_message_id, discord_author_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'discord', ?, ?)
       ON CONFLICT (discord_message_id) DO NOTHING`
    )
      .bind(page, name, m.body, m.created_at, m.edited_at, approved, owner ? 1 : 0, heldReason, m.id, m.author_id)
      .run();
    // the bot sent it twice at once, and the other one won
    if (meta.changes === 0) return;
    row = { id: meta.last_row_id } as StoredRow;
  }

  // live ones need no ping, the owner is in the server. held ones wait in the inbox.
  if (heldReason) {
    const comment = { id: row.id, name, body: m.body, created_at: m.created_at, owner };
    notifyNewComment(comment, page, origin, heldReason);
  }
}

/**
 * messages were deleted in discord. what was written there is deleted here too; a site
 * comment whose copy a moderator removed is hidden, as if from the inbox.
 */
export async function deleteMessages(page: string, ids: string[]): Promise<void> {
  const list = JSON.stringify(ids);
  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM comments WHERE page = ? AND source = 'discord'
          AND discord_message_id IN (SELECT value FROM json_each(?))`
    ).bind(page, list),
    env.DB.prepare(
      `UPDATE comments SET approved = 0, discord_message_id = NULL, discord_due = NULL
        WHERE page = ? AND source = 'site' AND discord_message_id IN (SELECT value FROM json_each(?))`
    ).bind(page, list),
  ]);
}

/** deletes discord comments with after < id <= through that aren't among `keep`. */
export async function deleteMissing(page: string, after: string, through: string, keep: string[]): Promise<void> {
  await env.DB.prepare(
    `DELETE FROM comments WHERE page = ? AND source = 'discord'
        AND CAST(discord_message_id AS INTEGER) > CAST(? AS INTEGER)
        AND CAST(discord_message_id AS INTEGER) <= CAST(? AS INTEGER)
        AND discord_message_id NOT IN (SELECT value FROM json_each(?))`
  )
    .bind(page, after, through, JSON.stringify(keep))
    .run();
}

// --- site to discord ---------------------------------------------------------------

interface DueRow {
  id: number;
  name: string;
  body: string;
  approved: number;
  discord_message_id: string | null;
  thread_id: string;
}

/**
 * copies waiting site comments into their threads, and removes copies of hidden ones.
 * for waitUntil: never throws. what fails is tried again by a later flush; the bot asks
 * for one every few minutes.
 */
export async function flushToDiscord(): Promise<void> {
  const webhook = env.DISCORD_RAMBLINGS_WEBHOOK_URL;
  if (!webhook) return;
  try {
    const now = Date.now();
    // claims them by moving them forward, so two flushes at once don't post one twice
    const { results } = await env.DB.prepare(
      `UPDATE comments SET discord_due = ?1
        WHERE id IN (
          SELECT c.id FROM comments c
            JOIN rambling_threads t ON c.page = '${RAMBLINGS}' || t.slug AND t.closed = 0
           WHERE c.source = 'site'
             AND ((c.approved = 1 AND c.discord_message_id IS NULL AND c.discord_due <= ?2)
               OR (c.approved = 0 AND c.discord_message_id IS NOT NULL AND COALESCE(c.discord_due, 0) <= ?2))
           ORDER BY c.discord_due, c.id LIMIT ${FLUSH_LIMIT})
       RETURNING id, name, body, approved, discord_message_id,
         (SELECT thread_id FROM rambling_threads WHERE '${RAMBLINGS}' || slug = comments.page) AS thread_id`
    )
      .bind(now + RETRY_MS, now)
      .all<DueRow>();

    // one by one, oldest first, so they read in order in the thread
    for (const row of results.sort((a, b) => a.id - b.id)) {
      // one comment discord won't take shouldn't hold up the rest
      try {
        const messageId = row.approved ? await postCopy(webhook, row) : await deleteCopy(webhook, row);
        await env.DB.prepare(
          // hidden while it was being posted: due again, to take the copy down
          `UPDATE comments SET discord_message_id = ?1,
                  discord_due = CASE WHEN approved = 0 AND ?1 IS NOT NULL THEN 0 END
            WHERE id = ?2`
        )
          .bind(messageId, row.id)
          .run();
      } catch (err) {
        logError("discord sync", err);
      }
    }
  } catch (err) {
    logError("discord sync", err);
  }
}

/** posts the comment into its thread; returns the message's id. */
async function postCopy(webhook: string, row: DueRow): Promise<string> {
  const url = new URL(webhook);
  // wait: answer with the message, whose id we keep
  url.searchParams.set("wait", "true");
  url.searchParams.set("thread_id", row.thread_id);
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: copyName(row.name),
      content: copyBody(row.body),
      flags: SUPPRESS_EMBEDS,
      // visitor text untrusted: never ping @everyone, @here, users or roles.
      allowed_mentions: { parse: [] },
    }),
  });
  if (!res.ok) throw new Error(`posting comment ${row.id}: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { id: string }).id;
}

async function deleteCopy(webhook: string, row: DueRow): Promise<null> {
  const url = new URL(webhook);
  url.pathname += `/messages/${row.discord_message_id}`;
  url.searchParams.set("thread_id", row.thread_id);
  const res = await fetch(url, { method: "DELETE" });
  // 404: gone already
  if (!res.ok && res.status !== 404) {
    throw new Error(`deleting the copy of comment ${row.id}: ${res.status} ${await res.text()}`);
  }
  return null;
}

/** marked, so a visitor can't pass for a server member. discord refuses names with these words. */
function copyName(name: string): string {
  return `${name.replace(/(d)(iscord)|(c)(lyde)/gi, "$1$3.$2$4")} (from site)`;
}

/** [text](url) would hide where a link goes; the site shows it as typed, so discord does too. */
function copyBody(body: string): string {
  const text = body.replace(/\[/g, "\\[");
  return text.length > MAX_BODY ? text.slice(0, MAX_BODY - 1) + "…" : text;
}
