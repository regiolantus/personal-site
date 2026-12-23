// stands in for the `cloudflare:workers` module (aliased in vitest.config.ts).
// state lives on globalThis so it survives vi.resetModules(): route modules keep
// per-isolate caches, and tests re-import them fresh to start each case cold.
import type { TestD1Database } from "./d1";

export interface TestEnv {
  DB: TestD1Database;
  TURNSTILE_SECRET?: string;
  DISCORD_WEBHOOK_URL?: string;
  DISCORD_MESSAGES_WEBHOOK_URL?: string;
  DISCORD_RAMBLINGS_WEBHOOK_URL?: string;
  DISCORD_SYNC_TOKEN?: string;
  ANKI_TOKEN?: string;
  OWNER_PASSWORD?: string;
  /** workers ai; tests that post comments give a fake (test/helpers/ai.ts). */
  AI?: { run(model: string, input: unknown): Promise<unknown> };
}

interface WorkersState {
  env: TestEnv;
  pending: Promise<unknown>[];
}

const g = globalThis as typeof globalThis & { __workersTestState?: WorkersState };
const state = (g.__workersTestState ??= { env: {} as TestEnv, pending: [] });

/** the bindings route modules read; tests assign to its fields. */
export const env: TestEnv = new Proxy({} as TestEnv, {
  get: (_, key) => state.env[key as keyof TestEnv],
  set: (_, key, value) => {
    (state.env as unknown as Record<PropertyKey, unknown>)[key] = value;
    return true;
  },
  has: (_, key) => key in state.env,
  deleteProperty: (_, key) => delete (state.env as unknown as Record<PropertyKey, unknown>)[key],
  ownKeys: () => Reflect.ownKeys(state.env),
  getOwnPropertyDescriptor: (_, key) => Reflect.getOwnPropertyDescriptor(state.env, key),
});

export function waitUntil(promise: Promise<unknown>): void {
  state.pending.push(promise);
}

/** replaces every binding at once, e.g. in beforeEach. */
export function resetEnv(next: TestEnv): void {
  state.env = next;
  state.pending = [];
}

/** awaits everything handed to waitUntil so far, including work it schedules in turn. */
export async function settleWaitUntil(): Promise<void> {
  while (state.pending.length) {
    const batch = state.pending.splice(0);
    await Promise.allSettled(batch);
  }
}

/** how many promises are waiting, without awaiting them. */
export function pendingWaitUntil(): number {
  return state.pending.length;
}

/** takes the promises handed to waitUntil so far and reports how each settled. */
export async function takeWaitUntilResults(): Promise<PromiseSettledResult<unknown>[]> {
  return Promise.allSettled(state.pending.splice(0));
}
