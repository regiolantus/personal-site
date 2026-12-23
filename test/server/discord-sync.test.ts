// ramblings' comments and their discord threads (src/server/discord-sync.ts, through
// /api/discord/comments, /api/comments and the inbox): both directions, and no loops.
import { beforeEach, describe, expect, it } from "vitest";
import { GET as getComments, POST as postComment } from "../../src/pages/api/comments";
import { ALL, POST } from "../../src/pages/api/discord/comments";
import { MAX_CHANGES, flushToDiscord } from "../../src/server/discord-sync";
import { applyInboxAction, loadInbox } from "../../src/server/inbox";
import { ownerDiscordId } from "../../src/site";
import { ANON_NAME, MAX_BODY, type SiteComment } from "../../src/types/comments";
import { fakeAi, unsafe, SAFE, type FakeAi } from "../helpers/ai";
import { call, freshEnv, quietErrors } from "../helpers/api";
import { env, settleWaitUntil } from "../helpers/cloudflare-workers";
import type { TestD1Database } from "../helpers/d1";
import { json, mockFetch, type FetchMock } from "../helpers/fetch";

const TOKEN = "sync-token";
const WEBHOOK = "https://discord.test/api/webhooks/1/abc";
const OWNER_WEBHOOK = "https://discord.test/api/webhooks/2/owner";
const PAGE = "/ramblings/jobful";
const THREAD = "500";

let db: TestD1Database;
let net: FetchMock;
let ai: FakeAi;
let nextCopy: number;

beforeEach(async () => {
  ai = fakeAi();
  db = freshEnv({
    TURNSTILE_SECRET: "s",
    AI: ai,
    DISCORD_SYNC_TOKEN: TOKEN,
    DISCORD_WEBHOOK_URL: OWNER_WEBHOOK,
    DISCORD_RAMBLINGS_WEBHOOK_URL: WEBHOOK,
  });
  nextCopy = 9000;
  net = mockFetch()
    .on("https://challenges.cloudflare.com/", { success: true })
    .on(OWNER_WEBHOOK, new Response(null, { status: 204 }))
    .onMethod("POST", WEBHOOK, () => json({ id: String(nextCopy++) }))
    .onMethod("DELETE", WEBHOOK, new Response(null, { status: 204 }));
});

function bot(action: string, fields: Record<string, unknown> = {}, token: string | null = TOKEN) {
  return call(POST, "/api/discord/comments", {
    body: { action, ...fields },
    headers: token === null ? {} : { Authorization: `Bearer ${token}` },
  });
}

const register = () => bot("register", { slug: "jobful", thread_id: THREAD });

function msg(id: string, body = "hi", changes: Record<string, unknown> = {}) {
  return { id, author_id: "7", name: "Nick", body, created_at: "2026-12-23T10:00:00+00:00", edited_at: null, ...changes };
}
const say = (message: unknown) => bot("message", { thread_id: THREAD, message });

async function visitorSays(body: string, name = "Ada", page = PAGE) {
  const res = await call(postComment, "/api/comments", { body: { page, name, body, token: "t" } });
  await settleWaitUntil();
  return res;
}

async function onSite(): Promise<SiteComment[]> {
  const res = await call(getComments, `/api/comments?page=${PAGE}`);
  return ((await res.json()) as { comments: SiteComment[] }).comments;
}
const bodies = async () => (await onSite()).map((c) => c.body);

/** what was posted into threads, without the edits and deletes. */
const copies = () => net.calls(WEBHOOK).filter((r) => r.method === "POST");
const takedowns = () => net.calls(WEBHOOK).filter((r) => r.method === "DELETE").map((r) => new URL(r.url));

describe("the sync route", () => {
  it("refuses a missing or wrong token without touching the database", async () => {
    for (const token of [null, "", "wrong"]) expect((await bot("checkin", {}, token)).status).toBe(401);
    delete env.DISCORD_SYNC_TOKEN;
    expect((await bot("checkin", {}, "undefined")).status).toBe(401);
    expect(db.queries).toEqual([]);
  });

  it("only takes POST", async () => {
    expect((await call(ALL, "/api/discord/comments")).status).toBe(405);
  });

  it("registers threads and lists them", async () => {
    expect(await (await bot("checkin")).json()).toEqual({ threads: [] });
    await register();
    await register();
    expect(await (await bot("checkin")).json()).toEqual({
      threads: [{ slug: "jobful", thread_id: THREAD, closed: false }],
    });
  });

  it.each([
    ["an unknown action", "explode", { thread_id: THREAD }],
    ["a bad thread id", "message", { thread_id: "x", message: msg("1") }],
    ["a numeric id", "delete", { thread_id: THREAD, message_ids: [1] }],
    ["a bad slug", "register", { thread_id: THREAD, slug: "a/b" }],
    ["a message without a body", "message", { thread_id: THREAD, message: msg("1", " ") }],
    ["a bad time", "message", { thread_id: THREAD, message: msg("1", "hi", { created_at: "soon" }) }],
    ["a bad range", "sync", { thread_id: THREAD, after: 0, through: "9", messages: [] }],
    ["one bad message among good ones", "sync", { thread_id: THREAD, after: "0", through: "9", messages: [msg("1"), {}] }],
  ])("refuses %s with 400", async (_, action, fields) => {
    await register();
    await say(msg("5", "kept"));
    expect((await bot(action, fields)).status).toBe(400);
    expect(await bodies()).toEqual(["kept"]);
  });

  it("answers 404 for a thread nobody registered", async () => {
    expect((await say(msg("1"))).status).toBe(404);
  });
});

describe("discord to site", () => {
  beforeEach(register);

  it("shows a message as a comment, marked as from discord", async () => {
    expect((await say(msg("1", "nice post"))).status).toBe(200);
    expect(await onSite()).toEqual([
      { id: expect.any(Number), name: "Nick", body: "nice post", created_at: "2026-12-23T10:00:00.000Z", owner: false, discord: true },
    ]);
  });

  it("never copies it back to discord", async () => {
    await say(msg("1"));
    await flushToDiscord();
    await settleWaitUntil();
    expect(copies()).toHaveLength(0);
  });

  it("stores a repeated message once, even at the same moment", async () => {
    await Promise.all([say(msg("1")), say(msg("1"))]);
    await say(msg("1"));
    expect(await bodies()).toEqual(["hi"]);
  });

  it("marks the owner's messages, and skips automod for them", async () => {
    await say(msg("1", "thanks", { author_id: ownerDiscordId, name: "Regi" }));
    expect(await onSite()).toMatchObject([{ name: "Regi", owner: true }]);
    expect(ai.calls).toHaveLength(0);
  });

  it("doesn't let anyone else go by the owner's name", async () => {
    await say(msg("1", "hi", { name: "R e g i" }));
    expect(await onSite()).toMatchObject([{ name: ANON_NAME, owner: false }]);
  });

  it("holds a flagged message for review and tells the owner", async () => {
    ai.answer(unsafe("S10"));
    await say(msg("1", "awful"));
    await settleWaitUntil();
    expect(await bodies()).toEqual([]);
    expect((await loadInbox()).held).toMatchObject([{ body: "awful", source: "discord", flag_reason: "hate" }]);
    expect(net.calls(OWNER_WEBHOOK)).toHaveLength(1);
  });

  it("follows an edit, checks it again, and ignores an older one", async () => {
    await say(msg("1", "first"));
    await say(msg("1", "second", { edited_at: "2026-12-23T10:05:00.123456+00:00" }));
    await say(msg("1", "late", { edited_at: "2026-12-23T10:04:00+00:00" }));
    expect(await bodies()).toEqual(["second"]);
    expect(ai.calls).toHaveLength(2);

    ai.answer(unsafe("S10"));
    await say(msg("1", "awful", { edited_at: "2026-12-23T10:06:00+00:00" }));
    expect(await bodies()).toEqual([]);
  });

  it("keeps a comment the owner hid hidden, whatever the bot sends", async () => {
    await say(msg("1"));
    await applyInboxAction("comment-hide", (await onSite())[0].id);
    await say(msg("1", "edited", { edited_at: "2026-12-23T10:05:00+00:00" }));
    await bot("sync", { thread_id: THREAD, after: "0", through: "9", messages: [msg("1")] });
    expect(await bodies()).toEqual([]);
  });

  it("keeps a held message the owner deleted from coming back to the queue", async () => {
    ai.answer(unsafe("S10"));
    await say(msg("1", "awful"));
    await applyInboxAction("comment-delete", (await loadInbox()).held[0].id);
    expect(db.rows("SELECT name, body FROM comments")).toEqual([{ name: "", body: "" }]);
    await bot("sync", { thread_id: THREAD, after: "0", through: "9", messages: [msg("1", "awful")] });
    expect((await loadInbox()).held).toEqual([]);
  });

  it("deletes for good what was deleted in discord", async () => {
    await say(msg("1"));
    await say(msg("2", "stays"));
    await bot("delete", { thread_id: THREAD, message_ids: ["1", "404"] });
    expect(db.rows("SELECT body FROM comments")).toEqual([{ body: "stays" }]);
  });
});

describe("a sync of a range", () => {
  beforeEach(register);
  const sync = (after: string, through: string, messages: unknown[]) =>
    bot("sync", { thread_id: THREAD, after, through, messages });

  it("adds what's missing and removes what's gone, inside the range only", async () => {
    for (const id of ["10", "20", "30", "100"]) await say(msg(id, `m${id}`));
    expect((await sync("10", "30", [msg("25", "m25"), msg("30", "m30")])).status).toBe(200);
    expect((await bodies()).sort()).toEqual(["m10", "m100", "m25", "m30"]);
  });

  it("compares ids as numbers, past what a javascript number holds", async () => {
    await say(msg("999", "short id"));
    await say(msg("1321400000000000001", "long id"));
    await sync("1321400000000000000", "1321400000000000001", []);
    expect(await bodies()).toEqual(["short id"]);
  });

  it("leaves site comments and other pages alone", async () => {
    await visitorSays("from the site");
    await visitorSays("elsewhere", "Ada", "/about");
    await sync("0", "99999", []);
    expect(await bodies()).toEqual(["from the site"]);
    expect(db.rows("SELECT id FROM comments")).toHaveLength(2);
  });

  it("checks nothing again when nothing changed", async () => {
    await sync("0", "9", [msg("1"), msg("2")]);
    await sync("0", "9", [msg("1"), msg("2")]);
    expect(ai.calls).toHaveLength(2);
  });

  it(`stores ${MAX_CHANGES} at a time and asks for the rest again`, async () => {
    const many = Array.from({ length: MAX_CHANGES + 5 }, (_, i) => msg(String(i + 1)));
    expect((await sync("0", "99", many)).status).toBe(503);
    expect(await onSite()).toHaveLength(MAX_CHANGES);
    expect((await sync("0", "99", many)).status).toBe(200);
    expect(await onSite()).toHaveLength(MAX_CHANGES + 5);
  });
});

describe("site to discord", () => {
  it("copies a comment into the thread, marked as from the site and pinging nobody", async () => {
    await register();
    expect((await visitorSays("hi @everyone, see [this](https://evil.test)")).status).toBe(201);
    const [copy] = copies();
    expect(new URL(copy.url).searchParams.get("thread_id")).toBe(THREAD);
    expect(await copy.json()).toEqual({
      username: "Ada (from site)",
      content: "hi @everyone, see \\[this](https://evil.test)",
      flags: 4,
      allowed_mentions: { parse: [] },
    });
    await flushToDiscord();
    expect(copies()).toHaveLength(1);
  });

  it("stays within discord's limits", async () => {
    await register();
    await visitorSays("[".repeat(MAX_BODY), "Discord Clyde");
    const { username, content } = (await copies()[0].json()) as { username: string; content: string };
    expect(username).toBe("D.iscord C.lyde (from site)");
    expect(content).toHaveLength(MAX_BODY);
  });

  it("keeps comments on other pages, and ones from before threads, out of discord", async () => {
    await register();
    await visitorSays("hi", "Ada", "/about");
    db.sqlite.exec(`INSERT INTO comments (page, name, body, created_at) VALUES ('${PAGE}', 'Old', 'old', '2026-12-20')`);
    await flushToDiscord();
    expect(copies()).toHaveLength(0);
  });

  it("waits for the thread when a comment comes first", async () => {
    await visitorSays("early");
    expect(copies()).toHaveLength(0);
    await register();
    await settleWaitUntil();
    expect(copies()).toHaveLength(1);
  });

  it("posts once when two flushes run together", async () => {
    await visitorSays("early");
    await register();
    await Promise.all([flushToDiscord(), flushToDiscord()]);
    await settleWaitUntil();
    expect(copies()).toHaveLength(1);
  });

  it("sends a held comment only once it's approved", async () => {
    await register();
    ai.answer(unsafe("S10"));
    expect((await visitorSays("borderline")).status).toBe(202);
    expect(copies()).toHaveLength(0);
    ai.answer(SAFE);
    await applyInboxAction("comment-approve", (await loadInbox()).held[0].id);
    await settleWaitUntil();
    expect(copies()).toHaveLength(1);
  });

  it("takes the copy down when the comment is hidden", async () => {
    await register();
    await visitorSays("oops");
    await applyInboxAction("comment-hide", (await onSite())[0].id);
    await settleWaitUntil();
    const [url] = takedowns();
    expect(url.pathname).toBe("/api/webhooks/1/abc/messages/9000");
    expect(url.searchParams.get("thread_id")).toBe(THREAD);
    await flushToDiscord();
    expect(takedowns()).toHaveLength(1);
  });

  it("takes the copy down after the hide command from the notification", async () => {
    await register();
    await visitorSays("oops");
    db.sqlite.exec("UPDATE comments SET approved = 0 WHERE id = 1");
    await bot("checkin");
    await settleWaitUntil();
    expect(takedowns()).toHaveLength(1);
  });

  it("hides the comment when a moderator deletes its copy", async () => {
    await register();
    await visitorSays("spam");
    await bot("delete", { thread_id: THREAD, message_ids: ["9000"] });
    expect(await bodies()).toEqual([]);
    expect(db.rows("SELECT approved FROM comments")).toEqual([{ approved: 0 }]);
    await flushToDiscord();
    expect(takedowns()).toHaveLength(0);
  });

  it("tries a failed one again later, without holding up the others or the visitor", async () => {
    quietErrors();
    await register();
    let refuse = true;
    net.onMethod("POST", WEBHOOK, async (req) => {
      const { content } = (await req.json()) as { content: string };
      return refuse && content === "first" ? new Response("no", { status: 500 }) : json({ id: String(nextCopy++) });
    });
    expect((await visitorSays("first")).status).toBe(201);
    await visitorSays("second");
    expect(copies()).toHaveLength(2);

    refuse = false;
    await flushToDiscord();
    expect(copies()).toHaveLength(2);
    // a minute on
    db.sqlite.exec("UPDATE comments SET discord_due = 0 WHERE discord_due IS NOT NULL");
    await flushToDiscord();
    expect(copies()).toHaveLength(3);
  });

  it("does nothing without the webhook", async () => {
    delete env.DISCORD_RAMBLINGS_WEBHOOK_URL;
    await register();
    expect((await visitorSays("hi")).status).toBe(201);
    expect(copies()).toHaveLength(0);
  });
});

describe("a deleted thread", () => {
  beforeEach(async () => {
    await register();
    await say(msg("1", "from discord"));
    await visitorSays("from the site");
    await bot("close", { thread_id: THREAD });
  });

  it("takes its messages off the site and leaves site comments", async () => {
    expect(await bodies()).toEqual(["from the site"]);
    expect(await (await bot("checkin")).json()).toMatchObject({ threads: [{ slug: "jobful", closed: true }] });
  });

  it("gets no more copies, and can be closed twice", async () => {
    await visitorSays("later");
    expect(copies()).toHaveLength(1);
    expect((await bot("close", { thread_id: THREAD })).status).toBe(200);
  });

  it("can be replaced by a new one", async () => {
    await bot("register", { slug: "jobful", thread_id: "600" });
    expect((await bot("message", { thread_id: "600", message: msg("2", "back") })).status).toBe(200);
    expect((await bodies()).sort()).toEqual(["back", "from the site"]);
  });
});
