import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "site",
    compatibilityDate: "2026-12-01",
    observability: { enabled: true },
    // the deploy attaches this and makes its dns record and certificate.
    domains: ["regiolantus.com"],
    // the old url (site.regiolantus.workers.dev) stays up for links and tools that
    // still use it. without this, setting domains turns it off.
    workersDev: true,
    assets: {
      // unknown paths get src/pages/404.astro
      notFoundHandling: "404-page",
      // every route rendered per request (prerender = false) must be listed here.
      // with 404-page handling, a browser navigation (Sec-Fetch-Mode: navigate) to a
      // path with no asset gets 404.html without the worker running, so /inbox needs
      // it. and once this list exists, any path left off it never reaches the worker
      // at all: dropping /api/* took every api route (and every card) down.
      runWorkerFirst: ["/api/*", "/inbox"],
    },
    env: {
      DB: bindings.d1({
        name: "regiolantus-comments",
        // from npx cf d1 create
        id: "39967ed9-a566-4ff9-8925-ee3db562fb3d",
      }),
      // prod: npx cf deploy --secrets-file .secrets. local: .dev.vars.
      TURNSTILE_SECRET: bindings.secret(),
      // discord webhook pinged per new comment (src/server/discord.ts)
      // set TURNSTILE_SECRET; omit from .dev.vars to skip notificatoins
      DISCORD_WEBHOOK_URL: bindings.secret(),
      // discord webhook for private messages, so they land in their own channel.
      // unset: they go to DISCORD_WEBHOOK_URL with the comments.
      DISCORD_MESSAGES_WEBHOOK_URL: bindings.secret(),
      // discord webhook in the channel ramblings are announced in: copies site comments into
      // their threads (src/server/discord-sync.ts). unset: they stay on the site.
      DISCORD_RAMBLINGS_WEBHOOK_URL: bindings.secret(),
      // bearer token the discord bot (https://github.com/regiolantus/nekomata) sends to
      // POST /api/discord/comments. unset: the route refuses everything.
      DISCORD_SYNC_TOKEN: bindings.secret(),
      // bearer token the anki add-on (https://github.com/regiolantus/anki-site-stats) sends to POST /api/anki.
      // unset: the route refuses every push.
      ANKI_TOKEN: bindings.secret(),
      // password the owner signs in with at /inbox (src/server/owner.ts): reads private
      // messages, reviews held comments, and marks their own comments as the owner's.
      // unset: the inbox refuses every password. changing it signs the owner out.
      OWNER_PASSWORD: bindings.secret(),
      // workers ai, for automod on comments and messages (src/server/moderation.ts).
      // no local simulation exists: in dev it calls the real model on your account,
      // so `npx cf auth login` first, or every comment is held for review.
      AI: bindings.ai({ dev: { remote: true } }),
    },
  },
});
