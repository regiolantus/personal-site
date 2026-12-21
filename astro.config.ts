import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import cloudflareConfig from "./cloudflare.config.ts";

// pages prerender to static html by default. anything with `export const prerender = false`
// (e.g. src/pages/api/comments.ts) runs on the worker per request
export default defineConfig({
  // production url: absolute links in <head> (canonical, link preview image) need it
  site: "https://site.regiolantus.workers.dev",
  adapter: cloudflare({
    // build-time images only, so no cloudflare images binding
    imageService: "compile",
    // the AI binding (cloudflare.config.ts) has no local simulation, so it runs on
    // your cloudflare account through a remote session that needs a login. only
    // `astro dev` and `astro preview` call it; build and the component tests
    // (vitest) load this config too, and in ci they have no login to give.
    remoteBindings: process.argv.includes("dev") || process.argv.includes("preview"),
  }),
  // markdown (src/content/ramblings):
  // - code blocks stay plain ink on the paper sheet instead of shiki's dark
  //   theme boxes. styled in src/styles/ramblings.css
  // - quotes stay as typed: the self-hosted gaegu subset has no curly quotes,
  //   so smartypants' ’ fell back to another font and left a gap ("I’ m")
  markdown: { syntaxHighlight: false, smartypants: false },
  // sessions unused; stops adapter provisioning a SESSION KV namespace
  session: false,
  // emit about.html not about/index.html; cloudflare serves it at /about
  build: { format: "file" },
  vite: {
    define: {
      // D1 id from cloudflare.config.ts, for `cf d1` commands in src/server/discord.ts
      __D1_DATABASE_ID__: JSON.stringify(cloudflareConfig.worker.env.DB.id),
      // listenbrainz asks for at most one call a second (src/server/listenbrainz.ts).
      __LB_MIN_GAP_MS__: "1000",
    },
  },
});
