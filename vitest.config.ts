// tests: npm test (unit + integration), npm run test:live (real third-party apis).
// server code runs in node with `cloudflare:workers` swapped for test/helpers and
// D1 backed by node:sqlite; browser scripts run in happy-dom.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const workersMock = fileURLToPath(new URL("./test/helpers/cloudflare-workers.ts", import.meta.url));

export default defineConfig({
  resolve: {
    alias: { "cloudflare:workers": workersMock },
  },
  define: {
    // replaced at build time by astro.config.ts; any id will do here.
    __D1_DATABASE_ID__: JSON.stringify("00000000-test-d1-id"),
    // no pause between listenbrainz calls; test/server/pacer.test.ts covers the pacing.
    __LB_MIN_GAP_MS__: "0",
  },
  test: {
    // west of utc, so code that reads a calendar date as local time shows the
    // wrong day here too, not only on machines away from utc.
    env: { TZ: "America/Los_Angeles" },
    restoreMocks: true,
    unstubGlobals: true,
    unstubEnvs: true,
    coverage: {
      provider: "v8",
      include: ["src/pages/api/**", "src/server/**", "src/scripts/comments.ts", "src/scripts/heatmap.ts", "src/scripts/music-stats.ts", "src/scripts/now-playing.ts", "src/scripts/tip.ts"],
    },
    projects: [
      // astro components rendered to the fixtures the client tests mount.
      "test/components/vitest.config.ts",
      {
        extends: true,
        test: {
          name: "server",
          environment: "node",
          include: ["test/server/**/*.test.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "client",
          environment: "happy-dom",
          include: ["test/client/**/*.test.ts"],
        },
      },
      {
        extends: true,
        // the real listenbrainz asks for at most one call a second.
        define: { __LB_MIN_GAP_MS__: "1000" },
        test: {
          name: "live",
          environment: "node",
          include: ["test/live/**/*.test.ts"],
          // real networks are slow and occasionally flaky: room for two 12s
          // listenbrainz calls, and a pause so a retry can outlast a blip.
          testTimeout: 30_000,
          retry: { count: 2, delay: 5_000 },
        },
      },
    ],
  },
});
