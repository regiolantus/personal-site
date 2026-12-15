// cloudflare serves static assets before the worker. once assets.runWorkerFirst
// in cloudflare.config.ts lists any path, a path left off it never reaches the
// worker: it gets the 404 page. so every route rendered per request must be listed.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import config from "../../cloudflare.config";

const PAGES = fileURLToPath(new URL("../../src/pages", import.meta.url));

/** the url path of every page or endpoint with `prerender = false`. */
function onDemandRoutes(): string[] {
  const files = readdirSync(PAGES, { recursive: true, encoding: "utf8" }).filter((f) => /\.(astro|ts)$/.test(f));
  return files
    .filter((f) => /export const prerender = false/.test(readFileSync(join(PAGES, f), "utf8")))
    .map((f) => "/" + relative(PAGES, join(PAGES, f)).split(sep).join("/").replace(/\.(astro|ts)$/, "").replace(/\/?index$/, ""));
}

/** cloudflare's run_worker_first patterns: exact paths, or a trailing /* for everything under. */
function matches(pattern: string, path: string): boolean {
  return pattern.endsWith("/*") ? path.startsWith(pattern.slice(0, -1)) : pattern === path;
}

describe("assets.runWorkerFirst", () => {
  const patterns = config.worker.assets?.runWorkerFirst;

  it("finds the routes rendered per request", () => {
    expect(onDemandRoutes()).toEqual(expect.arrayContaining(["/api/comments", "/api/anki", "/inbox"]));
  });

  it.each(onDemandRoutes())("sends %s to the worker", (route) => {
    expect(Array.isArray(patterns)).toBe(true);
    expect((patterns as string[]).some((p) => matches(p, route))).toBe(true);
  });
});
