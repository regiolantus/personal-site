// /api/comments: listing, posting, validation, the turnstile check, automod, the
// owner's comments, and the discord notification a new comment triggers.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ALL, GET, POST } from "../../src/pages/api/comments";
import { OWNER_COOKIE, ownerGate } from "../../src/server/owner";
import { ANON_NAME, MAX_BODY, MAX_NAME, MAX_PAGE, type SiteComment } from "../../src/types/comments";
import { fakeAi, unsafe, type FakeAi } from "../helpers/ai";
import { call, freshEnv, ORIGIN, quietErrors } from "../helpers/api";
import { env, settleWaitUntil } from "../helpers/cloudflare-workers";
import type { TestD1Database } from "../helpers/d1";
import { json, mockFetch, type FetchMock } from "../helpers/fetch";

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const WEBHOOK = "https://discord.test/api/webhooks/1/abc";

let db: TestD1Database;
let net: FetchMock;
let ai: FakeAi;

beforeEach(() => {
  ai = fakeAi();
  db = freshEnv({ TURNSTILE_SECRET: "turnstile-secret", OWNER_PASSWORD: "owner pass", AI: ai });
  net = mockFetch().on(SITEVERIFY, { success: true });
});

function post(body: unknown, opts: { clientAddress?: string; headers?: Record<string, string> } = {}) {
  return call(POST, "/api/comments", { method: "POST", body, ...opts });
}

/** a Cookie header carrying a valid owner session. */
async function ownerCookie(): Promise<Record<string, string>> {
  return { Cookie: `theme=dark; ${OWNER_COOKIE}=${await ownerGate.newSession()}` };
}

const valid = { page: "/about", name: "Ada", body: "Nice page!", token: "tok-123" };

function insert(page: string, name: string, body: string, createdAt: string, approved = 1) {
  db.sqlite
    .prepare(`INSERT INTO comments (page, name, body, created_at, approved) VALUES (?, ?, ?, ?, ?)`)
    .run(page, name, body, createdAt, approved);
}

describe("GET /api/comments", () => {
  it("lists a page's approved comments, oldest first", async () => {
    insert("/about", "B", "second", "2026-01-02T00:00:00.000Z");
    insert("/about", "A", "first", "2026-01-01T00:00:00.000Z");
    insert("/about", "Hidden", "spam", "2026-01-03T00:00:00.000Z", 0);
    insert("/photos", "C", "other page", "2026-01-01T00:00:00.000Z");

    const res = await call(GET, "/api/comments?page=/about");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toMatch(/^application\/json/);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const { comments, viewerIsOwner } = (await res.json()) as { comments: SiteComment[]; viewerIsOwner: boolean };
    expect(comments.map((c) => c.body)).toEqual(["first", "second"]);
    expect(Object.keys(comments[0]).sort()).toEqual(["body", "created_at", "id", "name", "owner"]);
    expect(comments[0].owner).toBe(false);
    expect(viewerIsOwner).toBe(false);
  });

  it("returns an empty list for a page with no comments", async () => {
    const res = await call(GET, "/api/comments?page=/nothing-here");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ comments: [], viewerIsOwner: false });
  });

  it("caps the list at the latest 200 comments, oldest first", async () => {
    const stmt = db.sqlite.prepare(
      `INSERT INTO comments (page, name, body, created_at) VALUES ('/busy', 'n', ?, ?)`
    );
    for (let i = 0; i < 205; i++) stmt.run(`c${i}`, new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString());
    const { comments } = (await (await call(GET, "/api/comments?page=/busy")).json()) as { comments: SiteComment[] };
    expect(comments).toHaveLength(200);
    expect(comments[0].body).toBe("c5");
    expect(comments[199].body).toBe("c204");
  });

  it.each([
    ["missing", "/api/comments"],
    ["relative", "/api/comments?page=about"],
    ["absolute url", "/api/comments?page=https://evil.test/"],
    ["too long", `/api/comments?page=/${"a".repeat(MAX_PAGE)}`],
  ])("rejects a %s page with 400", async (_, path) => {
    const res = await call(GET, path);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid page" });
  });

  it("accepts a page exactly MAX_PAGE long", async () => {
    const res = await call(GET, `/api/comments?page=/${"a".repeat(MAX_PAGE - 1)}`);
    expect(res.status).toBe(200);
  });

  it("answers 500 without leaking details when the database fails", async () => {
    const errors = quietErrors();
    db.failNext = new Error("D1_ERROR: disk on fire");
    const res = await call(GET, "/api/comments?page=/about");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Internal error" });
    expect(errors).toHaveBeenCalled();
  });
});

describe("POST /api/comments", () => {
  it("stores the comment and returns it with 201", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-01T12:00:00.000Z") });
    try {
      const res = await post(valid);
      expect(res.status).toBe(201);
      const { comment } = (await res.json()) as { comment: SiteComment };
      expect(comment).toEqual({
        id: expect.any(Number),
        name: "Ada",
        body: "Nice page!",
        created_at: "2026-06-01T12:00:00.000Z",
        owner: false,
      });
      expect(db.rows("SELECT id, page, name, body, created_at, approved, is_owner, flag_reason FROM comments")).toEqual([
        {
          id: comment.id,
          page: "/about",
          name: "Ada",
          body: "Nice page!",
          created_at: "2026-06-01T12:00:00.000Z",
          approved: 1,
          is_owner: 0,
          flag_reason: null,
        },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a posted comment in the page's list", async () => {
    await post(valid);
    await post({ ...valid, body: "Second thought" });
    const { comments } = (await (await call(GET, "/api/comments?page=/about")).json()) as { comments: SiteComment[] };
    expect(comments.map((c) => c.body)).toEqual(["Nice page!", "Second thought"]);
  });

  it("gives each comment a new id", async () => {
    const a = (await (await post(valid)).json()) as { comment: SiteComment };
    const b = (await (await post(valid)).json()) as { comment: SiteComment };
    expect(b.comment.id).toBeGreaterThan(a.comment.id);
  });

  it.each([
    ["blank", ""],
    ["whitespace", "   "],
    ["missing", undefined],
    ["not a string", 42],
  ])("posts as %s name as Anon", async (_, name) => {
    const res = await post({ ...valid, name });
    expect(res.status).toBe(201);
    expect(((await res.json()) as { comment: SiteComment }).comment.name).toBe(ANON_NAME);
  });

  it("trims the name and body", async () => {
    const res = await post({ ...valid, name: "  Ada  ", body: "\n  hello  \n" });
    const { comment } = (await res.json()) as { comment: SiteComment };
    expect(comment).toMatchObject({ name: "Ada", body: "hello" });
  });

  it("stores markup as plain text, unchanged", async () => {
    const body = `<img src=x onerror="alert(1)"> & '; DROP TABLE comments; --`;
    await post({ ...valid, body });
    expect(db.rows<{ body: string }>("SELECT body FROM comments")[0].body).toBe(body);
  });

  it("keeps unicode intact", async () => {
    const res = await post({ ...valid, name: "Zoë 🦊", body: "日本語のコメント" });
    expect(((await res.json()) as { comment: SiteComment }).comment).toMatchObject({
      name: "Zoë 🦊",
      body: "日本語のコメント",
    });
  });

  it("accepts a name and body exactly at their limits", async () => {
    const res = await post({ ...valid, name: "n".repeat(MAX_NAME), body: "b".repeat(MAX_BODY) });
    expect(res.status).toBe(201);
  });

  it.each([
    ["invalid JSON", "{not json", "Invalid JSON"],
    ["a JSON string", JSON.stringify("hello"), "Invalid JSON"],
    ["JSON null", "null", "Invalid JSON"],
    ["no page", JSON.stringify({ ...valid, page: undefined }), "Invalid page"],
    ["a relative page", JSON.stringify({ ...valid, page: "about" }), "Invalid page"],
    ["a numeric page", JSON.stringify({ ...valid, page: 5 }), "Invalid page"],
    ["a long page", JSON.stringify({ ...valid, page: "/" + "p".repeat(MAX_PAGE) }), "Invalid page"],
    ["a long name", JSON.stringify({ ...valid, name: "n".repeat(MAX_NAME + 1) }), `Name must be at most ${MAX_NAME} characters`],
    ["an empty body", JSON.stringify({ ...valid, body: "" }), `Comment must be 1-${MAX_BODY} characters`],
    ["a blank body", JSON.stringify({ ...valid, body: " \n\t " }), `Comment must be 1-${MAX_BODY} characters`],
    ["a non-string body", JSON.stringify({ ...valid, body: ["hi"] }), `Comment must be 1-${MAX_BODY} characters`],
    ["a long body", JSON.stringify({ ...valid, body: "b".repeat(MAX_BODY + 1) }), `Comment must be 1-${MAX_BODY} characters`],
  ])("rejects %s with 400 before checking the captcha", async (_, raw, error) => {
    const res = await post(raw);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error });
    expect(net.calls(SITEVERIFY)).toHaveLength(0);
    expect(db.rows("SELECT * FROM comments")).toEqual([]);
  });

  it("checks the body length after trimming", async () => {
    const res = await post({ ...valid, body: "  " + "b".repeat(MAX_BODY) + "  " });
    expect(res.status).toBe(201);
  });

  describe("turnstile", () => {
    it("sends the secret, token and visitor ip to siteverify", async () => {
      await post(valid, { clientAddress: "198.51.100.4" });
      const [req] = net.calls(SITEVERIFY);
      expect(req.method).toBe("POST");
      const form = await req.formData();
      expect(form.get("secret")).toBe("turnstile-secret");
      expect(form.get("response")).toBe("tok-123");
      expect(form.get("remoteip")).toBe("198.51.100.4");
    });

    it("refuses with 403 and stores nothing when the token fails", async () => {
      net.on(SITEVERIFY, { success: false, "error-codes": ["invalid-input-response"] });
      const res = await post(valid);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "Captcha check failed, please try again" });
      expect(db.rows("SELECT * FROM comments")).toEqual([]);
    });

    it("treats a truthy non-boolean success as a failure", async () => {
      net.on(SITEVERIFY, { success: "true" });
      expect((await post(valid)).status).toBe(403);
    });

    it.each([
      ["missing", undefined],
      ["empty", ""],
      ["not a string", 123],
    ])("refuses a %s token without calling siteverify", async (_, token) => {
      const res = await post({ ...valid, token });
      expect(res.status).toBe(403);
      expect(net.calls(SITEVERIFY)).toHaveLength(0);
    });

    it("refuses every comment when no secret is configured", async () => {
      delete env.TURNSTILE_SECRET;
      const res = await post(valid);
      expect(res.status).toBe(403);
      expect(net.calls(SITEVERIFY)).toHaveLength(0);
    });

    it("answers 500 when siteverify is unreachable", async () => {
      const errors = quietErrors();
      net.on(SITEVERIFY, () => {
        throw new TypeError("fetch failed");
      });
      const res = await post(valid);
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "Internal error" });
      expect(errors).toHaveBeenCalled();
      expect(db.rows("SELECT * FROM comments")).toEqual([]);
    });

    it("answers 500 when siteverify returns something other than JSON", async () => {
      quietErrors();
      net.on(SITEVERIFY, new Response("<html>bad gateway</html>", { status: 502 }));
      expect((await post(valid)).status).toBe(500);
    });
  });

  describe("discord notification", () => {
    it("sends nothing when no webhook is configured", async () => {
      await post(valid);
      await settleWaitUntil();
      expect(net.requests.map((r) => r.url)).toEqual([SITEVERIFY]);
    });

    it("posts an embed for the new comment after responding", async () => {
      env.DISCORD_WEBHOOK_URL = WEBHOOK;
      net.on(WEBHOOK, new Response(null, { status: 204 }));
      const res = await post(valid);
      const { comment } = (await res.json()) as { comment: SiteComment };
      await settleWaitUntil();

      const [hook] = net.calls(WEBHOOK);
      expect(hook.method).toBe("POST");
      const payload = (await hook.json()) as any;
      expect(payload.allowed_mentions).toEqual({ parse: [] });
      expect(payload.embeds[0]).toMatchObject({
        title: "New comment on /about",
        url: `${ORIGIN}/about#comments`,
        description: "Nice page!",
        timestamp: comment.created_at,
      });
    });

    it("ignores the private messages webhook", async () => {
      const MESSAGES_HOOK = "https://discord.test/api/webhooks/2/messages";
      env.DISCORD_WEBHOOK_URL = WEBHOOK;
      env.DISCORD_MESSAGES_WEBHOOK_URL = MESSAGES_HOOK;
      net.on(WEBHOOK, new Response(null, { status: 204 }));
      await post(valid);
      await settleWaitUntil();
      expect(net.calls(WEBHOOK)).toHaveLength(1);
      expect(net.calls(MESSAGES_HOOK)).toHaveLength(0);
    });

    it("still returns 201 when the webhook fails", async () => {
      const errors = quietErrors();
      env.DISCORD_WEBHOOK_URL = WEBHOOK;
      net.on(WEBHOOK, json({ message: "Unknown Webhook" }, 404));
      const res = await post(valid);
      await settleWaitUntil();
      expect(res.status).toBe(201);
      expect(db.rows("SELECT * FROM comments")).toHaveLength(1);
      expect(errors).toHaveBeenCalledWith(expect.stringContaining("Discord webhook failed: 404"));
    });
  });

  it("answers 500 when the insert fails", async () => {
    quietErrors();
    // the turnstile fetch comes first; fail the insert that follows it.
    db.failNext = new Error("D1_ERROR: database is locked");
    const res = await post(valid);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Internal error" });
  });
});

describe("the owner", () => {
  it("marks the signed-in owner as the viewer", async () => {
    const res = await call(GET, "/api/comments?page=/about", { headers: await ownerCookie() });
    expect(((await res.json()) as { viewerIsOwner: boolean }).viewerIsOwner).toBe(true);
  });

  it.each([
    ["a forged cookie", `${OWNER_COOKIE}=9999999999.forged`],
    ["no cookie", undefined],
  ])("does not trust %s", async (_, cookie) => {
    const headers: Record<string, string> = cookie === undefined ? {} : { Cookie: cookie };
    const listed = await call(GET, "/api/comments?page=/about", { headers });
    expect(((await listed.json()) as { viewerIsOwner: boolean }).viewerIsOwner).toBe(false);
    const res = await post({ ...valid, token: "" }, { headers });
    expect(res.status).toBe(403);
  });

  it("posts without a captcha or automod, marked as the owner's, and lists it so", async () => {
    const res = await post({ page: "/about", body: "Thanks for visiting!" }, { headers: await ownerCookie() });
    expect(res.status).toBe(201);
    const { comment } = (await res.json()) as { comment: SiteComment };
    expect(comment).toMatchObject({ name: "Regi", body: "Thanks for visiting!", owner: true });
    expect(net.calls(SITEVERIFY)).toHaveLength(0);
    expect(ai.calls).toHaveLength(0);

    const { comments } = (await (await call(GET, "/api/comments?page=/about")).json()) as { comments: SiteComment[] };
    expect(comments).toEqual([expect.objectContaining({ name: "Regi", owner: true })]);
  });

  it("keeps a name the owner types", async () => {
    const res = await post({ ...valid, name: "regiolantus" }, { headers: await ownerCookie() });
    expect(((await res.json()) as { comment: SiteComment }).comment.name).toBe("regiolantus");
  });

  it("does not ping discord for the owner's own comments", async () => {
    env.DISCORD_WEBHOOK_URL = WEBHOOK;
    net.on(WEBHOOK, new Response(null, { status: 204 }));
    await post(valid, { headers: await ownerCookie() });
    await settleWaitUntil();
    expect(net.calls(WEBHOOK)).toHaveLength(0);
  });

  it("stops trusting the cookie once the password changes", async () => {
    const headers = await ownerCookie();
    env.OWNER_PASSWORD = "new pass";
    expect((await post({ ...valid, token: "" }, { headers })).status).toBe(403);
  });

  it.each(["Regi", "regi", "REGI!", "R e g i", "Regiolantus", "regi.olantus"])(
    "refuses a visitor posting as %j",
    async (name) => {
      const res = await post({ ...valid, name });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "That name is reserved, please pick another" });
      expect(net.calls(SITEVERIFY)).toHaveLength(0);
    }
  );

  it.each(["Regina", "Reginald", "not regi"])("lets a visitor post as %j", async (name) => {
    expect((await post({ ...valid, name })).status).toBe(201);
  });
});

describe("automod", () => {
  it("asks llama guard about the name and body, after the captcha", async () => {
    await post(valid);
    expect(ai.calls).toHaveLength(1);
    expect(ai.calls[0].model).toBe("@cf/meta/llama-guard-3-8b");
    expect(ai.calls[0].input.messages).toEqual([{ role: "user", content: "Name: Ada\n\nNice page!" }]);
  });

  it("does not run when the captcha fails", async () => {
    net.on(SITEVERIFY, { success: false });
    await post(valid);
    expect(ai.calls).toHaveLength(0);
  });

  it("holds a hateful comment: stored hidden with the reason, answered 202, not listed", async () => {
    ai.answer(unsafe("S10"));
    const res = await post(valid);
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ held: true });
    expect(db.rows("SELECT approved, flag_reason FROM comments")).toEqual([{ approved: 0, flag_reason: "hate" }]);
    const { comments } = (await (await call(GET, "/api/comments?page=/about")).json()) as { comments: SiteComment[] };
    expect(comments).toEqual([]);
  });

  it("holds the comment when the model can't be reached", async () => {
    quietErrors();
    ai.answer(() => {
      throw new Error("AiError: 3040: capacity");
    });
    expect((await post(valid)).status).toBe(202);
    expect(db.rows("SELECT flag_reason FROM comments")).toEqual([{ flag_reason: "automod unavailable" }]);
  });

  it("holds the comment when no AI binding is configured", async () => {
    quietErrors();
    delete env.AI;
    expect((await post(valid)).status).toBe(202);
  });

  it("pings discord with the text behind a spoiler and a link to the inbox", async () => {
    env.DISCORD_WEBHOOK_URL = WEBHOOK;
    net.on(WEBHOOK, new Response(null, { status: 204 }));
    ai.answer(unsafe("S10", "S1"));
    await post(valid);
    await settleWaitUntil();
    const payload = (await net.calls(WEBHOOK)[0].json()) as any;
    expect(payload.embeds[0]).toMatchObject({
      title: "Comment held for review on /about",
      url: `${ORIGIN}/inbox`,
      description: "||Nice page!||",
      fields: expect.arrayContaining([{ name: "Automod", value: "hate, violent crimes", inline: true }]),
    });
  });
});

describe("other methods", () => {
  it.each(["PUT", "DELETE", "PATCH"])("answers %s with 405 and an Allow header", async (method) => {
    const res = await call(ALL, "/api/comments", { method });
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("GET, POST");
  });
});
