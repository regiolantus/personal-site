import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "site",
    compatibilityDate: "2026-12-01",
    observability: { enabled: true },
    assets: {
      // unknown paths get src/pages/404.astro
      notFoundHandling: "404-page",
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
      // bearer token the anki add-on (anki-addon/) sends to POST /api/anki.
      // unset: the route refuses every push.
      ANKI_TOKEN: bindings.secret(),
      // password for the unlisted page at /howdidyoufindthis (src/server/hidden-page.ts).
      // unset: the page refuses every password. changing it signs everyone out.
      HIDDEN_PAGE_PASSWORD: bindings.secret(),
    },
  },
});
