// the owner's inbox (src/server/inbox.ts): what it lists, and what each button changes.
import { beforeEach, describe, expect, it } from "vitest";
import { RECENT_LIMIT, applyInboxAction, isInboxAction, loadInbox } from "../../src/server/inbox";
import { freshEnv } from "../helpers/api";
import type { TestD1Database } from "../helpers/d1";

let db: TestD1Database;

beforeEach(() => {
  db = freshEnv();
});

function comment(fields: { name?: string; approved?: number; flag?: string | null; at?: string; owner?: number } = {}) {
  const { lastInsertRowid } = db.sqlite
    .prepare(
      `INSERT INTO comments (page, name, body, created_at, approved, is_owner, flag_reason) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run("/messages", fields.name ?? "Ada", "body", fields.at ?? "2026-01-01T00:00:00.000Z", fields.approved ?? 1, fields.owner ?? 0, fields.flag ?? null);
  return Number(lastInsertRowid);
}

function message(fields: { name?: string; at?: string; read?: number; flag?: string | null } = {}) {
  return Number(db.sqlite
    .prepare(`INSERT INTO messages (name, contact, body, created_at, is_read, flag_reason) VALUES (?, '', 'hi', ?, ?, ?)`)
    .run(fields.name ?? "Ada", fields.at ?? "2026-01-01T00:00:00.000Z", fields.read ?? 0, fields.flag ?? null).lastInsertRowid);
}

describe("loadInbox", () => {
  it("is empty on a fresh database", async () => {
    expect(await loadInbox()).toEqual({ messages: [], held: [], recent: [] });
  });

  it("lists messages newest first", async () => {
    message({ name: "old", at: "2026-01-01T00:00:00.000Z" });
    message({ name: "new", at: "2026-02-01T00:00:00.000Z" });
    expect((await loadInbox()).messages.map((m) => m.name)).toEqual(["new", "old"]);
  });

  it("sorts comments into held and live, leaving out ones hidden by hand", async () => {
    comment({ name: "live" });
    comment({ name: "held", approved: 0, flag: "hate" });
    comment({ name: "hidden by hand", approved: 0 });
    const { held, recent } = await loadInbox();
    expect(held.map((c) => [c.name, c.flag_reason])).toEqual([["held", "hate"]]);
    expect(recent.map((c) => c.name)).toEqual(["live"]);
  });

  it(`lists only the latest ${RECENT_LIMIT} live comments`, async () => {
    for (let i = 0; i < RECENT_LIMIT + 5; i++) {
      comment({ name: `c${i}`, at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString() });
    }
    const { recent } = await loadInbox();
    expect(recent).toHaveLength(RECENT_LIMIT);
    expect(recent[0].name).toBe(`c${RECENT_LIMIT + 4}`);
  });
});

describe("applyInboxAction", () => {
  const row = (table: string, id: number) => db.rows(`SELECT * FROM ${table} WHERE id = ?`, id)[0] as Record<string, unknown> | undefined;

  it("marks a message read and unread", async () => {
    const id = message();
    expect(await applyInboxAction("message-read", String(id))).toBe(true);
    expect(row("messages", id)?.is_read).toBe(1);
    await applyInboxAction("message-unread", String(id));
    expect(row("messages", id)?.is_read).toBe(0);
  });

  it("deletes a message", async () => {
    const id = message();
    await applyInboxAction("message-delete", String(id));
    expect(row("messages", id)).toBeUndefined();
  });

  it("approves a held comment: live, and out of the queue", async () => {
    const id = comment({ approved: 0, flag: "hate" });
    await applyInboxAction("comment-approve", String(id));
    expect(row("comments", id)).toMatchObject({ approved: 1, flag_reason: null });
    expect((await loadInbox()).held).toEqual([]);
  });

  it("will not approve a comment hidden by hand", async () => {
    const id = comment({ approved: 0 });
    await applyInboxAction("comment-approve", String(id));
    expect(row("comments", id)?.approved).toBe(0);
  });

  it("deletes a held comment", async () => {
    const id = comment({ approved: 0, flag: "hate" });
    await applyInboxAction("comment-delete", String(id));
    expect(row("comments", id)).toBeUndefined();
  });

  it("will not delete a live comment: it can only be hidden", async () => {
    const id = comment();
    await applyInboxAction("comment-delete", String(id));
    expect(row("comments", id)).toBeDefined();
  });

  it("hides a live comment without deleting it or queueing it for review", async () => {
    const id = comment();
    await applyInboxAction("comment-hide", String(id));
    expect(row("comments", id)).toMatchObject({ approved: 0, flag_reason: null });
    expect(await loadInbox()).toMatchObject({ held: [], recent: [] });
  });

  it.each([
    ["an unknown action", "drop-table", "1"],
    ["a prototype key", "constructor", "1"],
    ["a missing id", "message-delete", null],
    ["a blank id", "message-delete", ""],
    ["a fractional id", "message-delete", "1.5"],
    ["a negative id", "message-delete", "-1"],
    ["a non-numeric id", "message-delete", "1 OR 1=1"],
  ])("refuses %s and changes nothing", async (_, action, id) => {
    message();
    const before = db.queries.length;
    expect(await applyInboxAction(action, id)).toBe(false);
    expect(db.queries.length).toBe(before);
    expect(db.rows("SELECT * FROM messages")).toHaveLength(1);
  });

  it("knows its own actions", () => {
    expect(isInboxAction("comment-hide")).toBe(true);
    expect(isInboxAction("toString")).toBe(false);
  });
});
