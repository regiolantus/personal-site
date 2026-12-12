// helpers for the browser-script tests: mount a rendered component fixture
// (see test/components/render.test.ts) and run a script against it.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { vi } from "vitest";

// a path, not a URL: happy-dom replaces the global URL with one node's fs refuses.
const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

/** puts a component's rendered markup in the page, replacing what was there. */
export function mountFixture(...names: string[]): void {
  document.body.innerHTML = names.map((n) => readFileSync(join(FIXTURES, `${n}.html`), "utf8")).join("\n");
}

/** imports a browser script fresh, so it runs again against the current page. */
export async function runScript(load: () => Promise<unknown>): Promise<void> {
  vi.resetModules();
  await load();
  await flush();
}

/** lets pending fetches, json parsing and then-chains finish. */
export async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
}

export function $<T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`no element matches ${selector}`);
  return el;
}
