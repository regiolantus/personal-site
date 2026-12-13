// a fake global fetch that answers from a list of routes and records every
// request. an unmatched request fails the call (and so the test) instead of
// reaching the network.
import { vi } from "vitest";

export type Handler = (req: Request) => Response | Promise<Response>;

interface Route {
  method: string | null;
  match: (url: URL) => boolean;
  handler: Handler;
}

export interface FetchMock {
  /** answers requests whose url starts with `prefix` (or matches the predicate). */
  on(prefix: string | ((url: URL) => boolean), handler: Handler | Response | object): FetchMock;
  /** same, only for `method`. */
  onMethod(method: string, prefix: string | ((url: URL) => boolean), handler: Handler | Response | object): FetchMock;
  /** every request seen, oldest first. */
  readonly requests: Request[];
  /** requests whose url starts with `prefix`. */
  calls(prefix: string): Request[];
}

export function mockFetch(): FetchMock {
  const routes: Route[] = [];
  const requests: Request[] = [];

  const add = (method: string | null, prefix: string | ((url: URL) => boolean), handler: Handler | Response | object) => {
    routes.push({
      method,
      match: typeof prefix === "string" ? (u) => u.href.startsWith(prefix) : prefix,
      handler: toHandler(handler),
    });
    return mock;
  };

  const mock: FetchMock = {
    on: (prefix, handler) => add(null, prefix, handler),
    onMethod: (method, prefix, handler) => add(method.toUpperCase(), prefix, handler),
    requests,
    calls: (prefix) => requests.filter((r) => r.url.startsWith(prefix)),
  };

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      requests.push(req.clone());
      const url = new URL(req.url);
      // last registered wins, so a test can override a default from beforeEach.
      const route = [...routes].reverse().find((r) => (!r.method || r.method === req.method) && r.match(url));
      if (!route) throw new Error(`unexpected fetch: ${req.method} ${req.url}`);
      return route.handler(req);
    })
  );
  return mock;
}

/** a JSON response, the shape most fakes need. */
export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function toHandler(h: Handler | Response | object): Handler {
  if (typeof h === "function") return h as Handler;
  // a Response body can be read once; hand out a fresh copy per call.
  if (h instanceof Response) return () => h.clone();
  return () => json(h);
}

/**
 * a fetch that hangs until `cancel()`, then fails the way workerd fails the fetches
 * of a request whose visitor went away. register the next answer before cancelling:
 * a retry can run as soon as the cancel lands.
 */
export function cancellable(): { handler: Handler; cancel: () => void } {
  let cancel!: () => void;
  const lost = new Promise<never>((_, reject) => {
    cancel = () => reject(new Error("Network connection lost."));
  });
  // only the requests that fetched it should see the rejection.
  lost.catch(() => {});
  return { handler: () => lost, cancel };
}
