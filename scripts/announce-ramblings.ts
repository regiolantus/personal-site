// posts each new rambling to discord via DISCORD_RAMBLINGS_WEBHOOK_URL. deploy.yml
// runs it after every deploy; the announced_ramblings table in D1 remembers what was
// posted, so a redeploy repeats nothing and a draft is announced once it's published.
// reads the feed `astro build` wrote, so what's announced is what's on the site.
import { readFileSync } from "node:fs";
import { XMLParser } from "fast-xml-parser";
import config from "../cloudflare.config.ts";

const FEED = new URL("../.cloudflare/output/v1/workers/default/assets/rss.xml", import.meta.url);
const POST_PATH = "/ramblings/";
const PETAL = 0xff928c;
/** discord refuses an embed with a longer title. */
const MAX_TITLE = 256;

interface Post {
  slug: string;
  title: string;
  url: string;
  summary?: string;
}

interface Env {
  DISCORD_RAMBLINGS_WEBHOOK_URL?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  CLOUDFLARE_API_TOKEN?: string;
}

/** the feed's posts, oldest first: the order to announce them in. */
export function readFeed(xml: string): Post[] {
  const parser = new XMLParser({
    // text stays text: a post titled "2048" is not a number
    parseTagValue: false,
    // one post is still a list
    isArray: (name) => name === "item",
  });
  const channel = parser.parse(xml).rss?.channel;
  if (!channel) throw new Error("rss.xml is not an rss feed");
  const items: { title: string; link: string; description?: string }[] = channel.item ?? [];
  return items
    .map((item) => {
      const { pathname } = new URL(item.link);
      if (!pathname.startsWith(POST_PATH)) throw new Error(`not a rambling: ${item.link}`);
      return {
        slug: pathname.slice(POST_PATH.length),
        title: item.title,
        url: item.link,
        summary: item.description,
      };
    })
    .reverse();
}

/** announces every post in the feed that hasn't been. returns the slugs it posted. */
export async function announce(xml: string, env: Env): Promise<string[]> {
  const webhook = env.DISCORD_RAMBLINGS_WEBHOOK_URL;
  if (!webhook) {
    console.log("DISCORD_RAMBLINGS_WEBHOOK_URL is not set; nothing announced.");
    return [];
  }

  const rows = await query(env, "SELECT slug FROM announced_ramblings");
  const announced = new Set(rows.map((row) => row.slug));
  const fresh = readFeed(xml).filter((post) => !announced.has(post.slug));

  for (const post of fresh) {
    // recorded only after discord took it: a failed post is tried again next deploy
    await send(webhook, post);
    await query(env, "INSERT OR IGNORE INTO announced_ramblings (slug, announced_at) VALUES (?, ?)", [
      post.slug,
      new Date().toISOString(),
    ]);
    console.log(`Announced ${post.slug}`);
  }
  if (fresh.length === 0) console.log("No new ramblings to announce.");
  return fresh.map((post) => post.slug);
}

async function send(webhook: string, post: Post): Promise<void> {
  const url = new URL(webhook);
  // answer once the message is saved, so an error shows up here
  url.searchParams.set("wait", "true");
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: "Ramblings",
      content: "New rambling on the site!",
      allowed_mentions: { parse: [] },
      embeds: [
        { title: post.title.slice(0, MAX_TITLE), url: post.url, description: post.summary, color: PETAL },
      ],
    }),
  });
  if (!res.ok) throw new Error(`Discord webhook failed for ${post.slug}: ${res.status} ${await res.text()}`);
}

/** runs one statement on the production D1 db over cloudflare's http api. */
async function query(env: Env, sql: string, params: string[] = []): Promise<Record<string, unknown>[]> {
  if (!env.CLOUDFLARE_ACCOUNT_ID || !env.CLOUDFLARE_API_TOKEN) {
    throw new Error("CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN must be set.");
  }
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/d1/database/${config.worker.env.DB.id}/query`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ sql, params }),
    }
  );
  if (!res.ok) throw new Error(`D1 query failed: ${res.status} ${await res.text()}`);
  const { result } = (await res.json()) as { result: { results: Record<string, unknown>[] }[] };
  return result[0].results;
}

if (import.meta.main) await announce(readFileSync(FEED, "utf8"), process.env);
