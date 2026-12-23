// new-post announcements (scripts/announce-ramblings.ts): each post goes to discord
// once, whatever is redeployed or fails. D1's http api is answered by the test db.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { announce, readFeed } from "../../scripts/announce-ramblings";
import { TestD1Database } from "../helpers/d1";
import { json, mockFetch, type FetchMock } from "../helpers/fetch";

const WEBHOOK = "https://discord.test/api/webhooks/1/abc";
const D1 = "https://api.cloudflare.com/client/v4/accounts/acct/d1/database/";
const env = {
  DISCORD_RAMBLINGS_WEBHOOK_URL: WEBHOOK,
  CLOUDFLARE_ACCOUNT_ID: "acct",
  CLOUDFLARE_API_TOKEN: "token",
};

const item = (slug: string, title = slug, summary = "") =>
  `<item><title>${title}</title><link>https://example.test/ramblings/${slug}</link>${summary && `<description>${summary}</description>`}</item>`;
const feed = (...items: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>t</title>${items.join("")}</channel></rss>`;

let db: TestD1Database;
let net: FetchMock;
beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  db = new TestD1Database();
  net = mockFetch()
    .on(WEBHOOK, { id: "1" })
    .on(D1, async (req) => {
      const { sql, params } = (await req.json()) as { sql: string; params: string[] };
      return json({ success: true, result: [await db.prepare(sql).bind(...params).all()] });
    });
});

const sent = () => Promise.all(net.calls(WEBHOOK).map(async (req) => (await req.json()) as any));

describe("readFeed", () => {
  it("reads posts oldest first, with entities decoded", () => {
    expect(readFeed(feed(item("b", "B &amp; C", "I&apos;m here"), item("a", "2048")))).toEqual([
      { slug: "a", title: "2048", url: "https://example.test/ramblings/a", summary: undefined },
      { slug: "b", title: "B & C", url: "https://example.test/ramblings/b", summary: "I'm here" },
    ]);
  });

  it("reads a feed with no posts", () => {
    expect(readFeed(feed())).toEqual([]);
  });

  it("refuses something that isn't a feed", () => {
    expect(() => readFeed("<html></html>")).toThrow("not an rss feed");
  });
});

describe("announce", () => {
  it("posts a new rambling with its title, link and summary, pinging nobody", async () => {
    expect(await announce(feed(item("new", "New post", "About it")), env)).toEqual(["new"]);
    const [payload] = await sent();
    expect(payload.embeds).toMatchObject([
      { title: "New post", url: "https://example.test/ramblings/new", description: "About it" },
    ]);
    expect(payload.allowed_mentions).toEqual({ parse: [] });
  });

  it("says nothing on a redeploy", async () => {
    await announce(feed(item("new")), env);
    expect(await announce(feed(item("new")), env)).toEqual([]);
    expect(net.calls(WEBHOOK)).toHaveLength(1);
  });

  it("skips the posts published before announcements existed", async () => {
    const old = feed(item("jobful"), item("where-are-the-other-language-learning-resources"));
    expect(await announce(old, env)).toEqual([]);
    expect(net.calls(WEBHOOK)).toHaveLength(0);
  });

  it("retries only the post discord refused", async () => {
    const xml = feed(item("second"), item("first"));
    let calls = 0;
    net.on(WEBHOOK, () => (++calls === 2 ? new Response("rate limited", { status: 429 }) : json({ id: "1" })));
    await expect(announce(xml, env)).rejects.toThrow("Discord webhook failed for second: 429 rate limited");
    expect(await announce(xml, env)).toEqual(["second"]);
  });

  it("posts nothing when it can't tell what was announced", async () => {
    net.on(D1, new Response("no", { status: 403 }));
    await expect(announce(feed(item("new")), env)).rejects.toThrow("D1 query failed: 403");
    expect(net.calls(WEBHOOK)).toHaveLength(0);
  });

  it("does nothing without a webhook url", async () => {
    expect(await announce(feed(item("new")), { ...env, DISCORD_RAMBLINGS_WEBHOOK_URL: "" })).toEqual([]);
    expect(net.requests).toHaveLength(0);
  });
});
