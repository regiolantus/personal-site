// discord webhook (src/server/discord.ts): payload shape, safety, and failure handling.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SiteComment } from "../../src/types/comments";
import { freshEnv, quietErrors } from "../helpers/api";
import { env, pendingWaitUntil, settleWaitUntil } from "../helpers/cloudflare-workers";
import { mockFetch, type FetchMock } from "../helpers/fetch";

const WEBHOOK = "https://discord.test/api/webhooks/1/abc";
const comment: SiteComment = { id: 42, name: "Ada", body: "Hello there", created_at: "2026-06-01T12:00:00.000Z", owner: false };

let net: FetchMock;
beforeEach(() => {
  vi.resetModules();
  freshEnv({ DISCORD_WEBHOOK_URL: WEBHOOK });
  net = mockFetch().on(WEBHOOK, new Response(null, { status: 204 }));
});

async function notify(c: SiteComment = comment, page = "/about") {
  const { notifyNewComment } = await import("../../src/server/discord");
  notifyNewComment(c, page, "https://example.test");
  await settleWaitUntil();
  const [req] = net.calls(WEBHOOK);
  return req ? ((await req.json()) as any) : null;
}

describe("notifyNewComment", () => {
  it("does nothing without a webhook url", async () => {
    delete env.DISCORD_WEBHOOK_URL;
    const { notifyNewComment } = await import("../../src/server/discord");
    notifyNewComment(comment, "/about", "https://example.test");
    expect(pendingWaitUntil()).toBe(0);
    expect(net.requests).toHaveLength(0);
  });

  it("sends after the response through waitUntil", async () => {
    const { notifyNewComment } = await import("../../src/server/discord");
    notifyNewComment(comment, "/about", "https://example.test");
    expect(pendingWaitUntil()).toBe(1);
    await settleWaitUntil();
    expect(net.calls(WEBHOOK)).toHaveLength(1);
  });

  it("posts JSON with an embed describing the comment", async () => {
    const payload = await notify();
    expect(net.requests[0].headers.get("Content-Type")).toBe("application/json");
    expect(payload).toMatchObject({
      username: "Site comments",
      embeds: [
        {
          title: "New comment on /about",
          url: "https://example.test/about#comments",
          description: "Hello there",
          timestamp: "2026-06-01T12:00:00.000Z",
          fields: [
            { name: "Name", value: "Ada", inline: true },
            { name: "ID", value: "42", inline: true },
            expect.objectContaining({ name: expect.stringMatching(/^Hide it/) }),
          ],
        },
      ],
    });
  });

  it("never lets comment text ping anyone", async () => {
    const payload = await notify({ ...comment, name: "@everyone", body: "@here <@&123> <@456>" });
    expect(payload.allowed_mentions).toEqual({ parse: [] });
  });

  it("cuts long comments to 500 characters plus an ellipsis", async () => {
    const payload = await notify({ ...comment, body: "x".repeat(501) });
    expect(payload.embeds[0].description).toBe("x".repeat(500) + "…");
  });

  it("keeps a comment of exactly 500 characters whole", async () => {
    const payload = await notify({ ...comment, body: "y".repeat(500) });
    expect(payload.embeds[0].description).toBe("y".repeat(500));
  });

  it("gives a local d1 hide command in dev", async () => {
    vi.stubEnv("DEV", true);
    const payload = await notify();
    const hide = payload.embeds[0].fields[2];
    expect(hide.name).toBe("Hide it (local dev database)");
    expect(hide.value).toBe(
      '```\nnpx cf d1 raw 00000000-test-d1-id --local --sql "UPDATE comments SET approved = 0 WHERE id = 42"\n```'
    );
  });

  it("gives a production d1 hide command outside dev", async () => {
    vi.stubEnv("DEV", false);
    const payload = await notify();
    const hide = payload.embeds[0].fields[2];
    expect(hide.name).toBe("Hide it");
    expect(hide.value).toBe(
      '```\nnpx cf d1 query 00000000-test-d1-id --sql "UPDATE comments SET approved = 0 WHERE id = 42"\n```'
    );
  });

  it("logs and swallows a rejected webhook", async () => {
    const errors = quietErrors();
    net.on(WEBHOOK, new Response('{"message":"Unknown Webhook"}', { status: 404 }));
    await expect(notify()).resolves.not.toBeNull();
    expect(errors).toHaveBeenCalledWith('Discord webhook failed: 404 {"message":"Unknown Webhook"}');
  });

  it("logs and swallows a network failure", async () => {
    const errors = quietErrors();
    net.on(WEBHOOK, () => {
      throw new TypeError("fetch failed");
    });
    const { notifyNewComment } = await import("../../src/server/discord");
    expect(() => notifyNewComment(comment, "/about", "https://example.test")).not.toThrow();
    await settleWaitUntil();
    expect(errors).toHaveBeenCalledWith("Discord webhook failed: TypeError: fetch failed");
  });
});
