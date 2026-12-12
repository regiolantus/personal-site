// calls an astro APIRoute handler the way the adapter would, without a server.
import type { APIContext, APIRoute } from "astro";
import { vi } from "vitest";
import { TestD1Database } from "./d1";
import { resetEnv, type TestEnv } from "./cloudflare-workers";

export const ORIGIN = "https://site.test";

export interface CallOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  clientAddress?: string;
}

export async function call(route: APIRoute, path: string, opts: CallOptions = {}): Promise<Response> {
  const url = new URL(path, ORIGIN);
  const headers = new Headers(opts.headers);
  let body: BodyInit | undefined;
  if (opts.body !== undefined) {
    body = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
    if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  }
  const request = new Request(url, { method: opts.method ?? (body ? "POST" : "GET"), headers, body });
  const ctx = {
    request,
    url,
    clientAddress: opts.clientAddress ?? "203.0.113.7",
    params: {},
    site: new URL(ORIGIN),
  } as unknown as APIContext;
  return route(ctx);
}

/** a fresh, migrated database and the given secrets as the worker's bindings. */
export function freshEnv(extra: Omit<TestEnv, "DB"> = {}): TestD1Database {
  const DB = new TestD1Database();
  resetEnv({ DB, ...extra });
  return DB;
}

/** silences console.error for the routes' logged failures, and returns the spy. */
export function quietErrors() {
  return vi.spyOn(console, "error").mockImplementation(() => {});
}
