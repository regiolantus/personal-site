// /api/messages: private messages to the owner. validation, the turnstile check,
// automod flags, storage, and the discord notification.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ALL, POST } from "../../src/pages/api/messages";
import { ANON_NAME, MAX_CONTACT, MAX_MESSAGE, MAX_NAME } from "../../src/types/comments";
import { fakeAi, unsafe, type FakeAi } from "../helpers/ai";
import { call, freshEnv, ORIGIN, quietErrors } from "../helpers/api";
import { env, settleWaitUntil } from "../helpers/cloudflare-workers";
import type { TestD1Database } from "../helpers/d1";
import { mockFetch, type FetchMock } from "../helpers/fetch";

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const WEBHOOK = "https://discord.test/api/webhooks/1/abc";

let db: TestD1Database;
let net: FetchMock;
let ai: FakeAi;

beforeEach(() => {
  ai = fakeAi();
  db = freshEnv({ TURNSTILE_SECRET: "turnstile-secret", AI: ai });
  net = mockFetch().on(SITEVERIFY, { success: true });
});

function post(body: unknown, opts: { clientAddress?: string } = {}) {
  return call(POST, "/api/messages", { method: "POST", body, ...opts });
}

const valid = { name: "Ada", contact: "ada@example.test", body: "Loved the photos!", token: "tok-123" };

const stored = () => db.rows("SELECT name, contact, body, is_read, flag_reason FROM messages");

describe("POST /api/messages", () => {
  it("stores the message and answers 201 without echoing it", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-01T12:00:00.000Z") });
    try {
      const res = await post(valid);
      expect(res.status).toBe(201);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(await res.json()).toEqual({ sent: true });
      expect(db.rows("SELECT name, contact, body, created_at, is_read, flag_reason FROM messages")).toEqual([
        {
          name: "Ada",
          contact: "ada@example.test",
          body: "Loved the photos!",
          created_at: "2026-06-01T12:00:00.000Z",
          is_read: 0,
          flag_reason: null,
        },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never puts a message in the comments", async () => {
    await post(valid);
    expect(db.rows("SELECT * FROM comments")).toEqual([]);
  });

  it("defaults the name to Anon and the contact to blank, and trims all three", async () => {
    await post({ body: "  hi  ", name: "   ", contact: "  ", token: "t" });
    expect(stored()).toEqual([{ name: ANON_NAME, contact: "", body: "hi", is_read: 0, flag_reason: null }]);
  });

  it("accepts every field exactly at its limit", async () => {
    const res = await post({
      ...valid,
      name: "n".repeat(MAX_NAME),
      contact: "c".repeat(MAX_CONTACT),
      body: "b".repeat(MAX_MESSAGE),
    });
    expect(res.status).toBe(201);
  });

  it("lets a visitor use the owner's name: nobody else sees it", async () => {
    expect((await post({ ...valid, name: "Regi" })).status).toBe(201);
  });

  it.each([
    ["invalid JSON", "{nope", "Invalid JSON"],
    ["JSON null", "null", "Invalid JSON"],
    ["a long name", JSON.stringify({ ...valid, name: "n".repeat(MAX_NAME + 1) }), `Name must be at most ${MAX_NAME} characters`],
    ["a long contact", JSON.stringify({ ...valid, contact: "c".repeat(MAX_CONTACT + 1) }), `Contact must be at most ${MAX_CONTACT} characters`],
    ["an empty body", JSON.stringify({ ...valid, body: " " }), `Message must be 1-${MAX_MESSAGE} characters`],
    ["a long body", JSON.stringify({ ...valid, body: "b".repeat(MAX_MESSAGE + 1) }), `Message must be 1-${MAX_MESSAGE} characters`],
  ])("rejects %s with 400 before checking the captcha", async (_, raw, error) => {
    const res = await post(raw);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error });
    expect(net.calls(SITEVERIFY)).toHaveLength(0);
    expect(stored()).toEqual([]);
  });

  it("refuses with 403 and stores nothing when the captcha fails", async () => {
    net.on(SITEVERIFY, { success: false });
    const res = await post(valid);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Captcha check failed, please try again" });
    expect(stored()).toEqual([]);
    expect(ai.calls).toHaveLength(0);
  });

  it("sends the visitor ip to siteverify", async () => {
    await post(valid, { clientAddress: "198.51.100.4" });
    expect((await net.calls(SITEVERIFY)[0].formData()).get("remoteip")).toBe("198.51.100.4");
  });

  describe("automod", () => {
    it("keeps a flagged message, with the reason, and tells the sender nothing", async () => {
      ai.answer(unsafe("S10"));
      const res = await post(valid);
      expect(res.status).toBe(201);
      expect(await res.json()).toEqual({ sent: true });
      expect(stored()).toEqual([expect.objectContaining({ flag_reason: "hate" })]);
    });

    it("keeps the message when the model fails, marked unchecked", async () => {
      quietErrors();
      ai.answer(() => {
        throw new Error("down");
      });
      expect((await post(valid)).status).toBe(201);
      expect(stored()).toEqual([expect.objectContaining({ flag_reason: "automod unavailable" })]);
    });
  });

  describe("discord notification", () => {
    beforeEach(() => {
      env.DISCORD_WEBHOOK_URL = WEBHOOK;
      net.on(WEBHOOK, new Response(null, { status: 204 }));
    });

    it("pings with the message, sender and reply-to, linking the inbox", async () => {
      await post(valid);
      await settleWaitUntil();
      const payload = (await net.calls(WEBHOOK)[0].json()) as any;
      expect(payload.allowed_mentions).toEqual({ parse: [] });
      expect(payload.embeds[0]).toMatchObject({
        title: "New private message",
        url: `${ORIGIN}/inbox`,
        description: "Loved the photos!",
        fields: [
          { name: "From", value: "Ada", inline: true },
          { name: "Reply to", value: "ada@example.test", inline: true },
        ],
      });
    });

    it("leaves out a blank reply-to", async () => {
      await post({ ...valid, contact: "" });
      await settleWaitUntil();
      const payload = (await net.calls(WEBHOOK)[0].json()) as any;
      expect(payload.embeds[0].fields.map((f: { name: string }) => f.name)).toEqual(["From"]);
    });

    it("posts as Site messages", async () => {
      await post(valid);
      await settleWaitUntil();
      expect(((await net.calls(WEBHOOK)[0].json()) as any).username).toBe("Site messages");
    });

    it("goes to the messages webhook when one is set, not the comments one", async () => {
      const MESSAGES_HOOK = "https://discord.test/api/webhooks/2/messages";
      env.DISCORD_MESSAGES_WEBHOOK_URL = MESSAGES_HOOK;
      net.on(MESSAGES_HOOK, new Response(null, { status: 204 }));
      await post(valid);
      await settleWaitUntil();
      expect(net.calls(MESSAGES_HOOK)).toHaveLength(1);
      expect(net.calls(WEBHOOK)).toHaveLength(0);
    });

    it("hides a flagged message behind a spoiler", async () => {
      ai.answer(unsafe("S10"));
      await post({ ...valid, body: "a | b" });
      await settleWaitUntil();
      const payload = (await net.calls(WEBHOOK)[0].json()) as any;
      expect(payload.embeds[0].description).toBe("||a ¦ b||");
      expect(payload.embeds[0].fields).toContainEqual({ name: "Automod", value: "hate", inline: true });
    });
  });

  it("answers 500 when the insert fails", async () => {
    quietErrors();
    db.failNext = new Error("D1_ERROR: locked");
    const res = await post(valid);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Internal error" });
  });
});

describe("other methods", () => {
  it.each(["GET", "PUT", "DELETE"])("answers %s with 405: messages can't be read back", async (method) => {
    const res = await call(ALL, "/api/messages", { method });
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("POST");
  });
});
