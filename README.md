# regiolantus.github.io

personal site built with [astro](https://astro.build) deployed to cloudflare workers.
pages prerender to static html and `src/pages/api/*` runs on the worker per request.
Comments use cloudflare D1, and optionally send discord notifications via webhook

## layout

| path | what |
| --- | --- |
| `src/pages/` | one file per page (`about.astro` serves `/about`) |
| `src/pages/api/comments.ts` | comments api (GET list, POST with turnstile check) |
| `src/pages/api/anki.ts` | anki review heatmap (GET), pushes from the add-on (POST, `ANKI_TOKEN`) |
| `src/scripts/anilist-year.ts` | anilist heatmap and latest update card, loaded in the browser from the public graphql api (no key); anilist blocks requests from cloudflare workers |
| `anki-addon/` | anki add-on that pushes daily reviews to the site; setup in its readme |
| `src/server/` | worker-only code (discord notifications) |
| `src/layouts/`, `src/components/` | page shell, sidebar, socials, comments section |
| `src/data/` | nav links, social links, photo trips |
| `src/scripts/`, `src/styles/` | browser ts and css, bundled by astro |
| `public/` | static files (images, weekly last.fm chart) |
| `migrations/` | D1 schema migrations |
| `cloudflare.config.ts` | worker config: name, D1 binding, secrets |

## local dev

needs node 22.23+ or 24.22+.

```sh
npm install
cp .dev.vars.example .dev.vars   # turnstile test secret
npm run dev                      # applies local D1 migrations, then http://localhost:4321
```

local state (incl. the D1 db) lives in `.cloudflare/state`. delete it for an empty db.
add `DISCORD_WEBHOOK_URL` to `.dev.vars` to get notifications locally.

other scripts:

- `npm run check`: generate worker types, type-check site and api
- `npm run build` / `npm run preview`: production build, preview in workers runtime
- `npm run db:migrate:remote`: apply migrations to the production db
- `npm run deploy`: build and deploy by hand

## tests

```sh
npm test               # api routes, server code, components, browser scripts
npm run test:coverage  # same, with a coverage report in coverage/
npm run test:live      # real deezer, listenbrainz, github and turnstile apis
npm run test:addon     # the anki add-on (python 3, stdlib only)
```

| path | what |
| --- | --- |
| `test/server/` | api routes and `src/server/`, in node. `cloudflare:workers` is swapped for `test/helpers/cloudflare-workers.ts`, and D1 for an in-memory sqlite db with `migrations/` applied (`test/helpers/d1.ts`). third-party apis are faked per test (`test/helpers/fetch.ts`) |
| `test/components/` | renders the real components into `test/client/fixtures/`. after changing a component's markup, run `npm test -- -u` to refresh them |
| `test/client/` | browser scripts (comments, heatmap, now playing) in happy-dom, mounted on those fixtures |
| `test/live/` | contract tests against the real third-party apis; set `LIVE_DISCORD_WEBHOOK_URL` to also post a test message to a webhook |
| `anki-addon/tests/` | the add-on's payload, send and hooks, with anki stubbed and a real sqlite revlog |

ci runs `npm test` and the add-on tests on every push (`.github/workflows/test.yml`), the live tests weekly, and `deploy.yml` deploys only when `npm test` passes.

## first deploy

1. `npx cf auth login`
2. `npx cf d1 create --name regiolantus-comments`, then put the printed id in `cloudflare.config.ts` (`DB` binding).
3. create a turnstile widget for your workers.dev or custom domain. site key goes in `TURNSTILE_SITE_KEY` in `src/site.ts`; secret key goes in the `TURNSTILE_SECRET` github secret.
4. create a cloudflare api token with workers scripts and D1 edit permissions.
5. add github actions secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `TURNSTILE_SECRET`, `HIDDEN_PAGE_PASSWORD` (the password for `/howdidyoufindthis`; changing it signs everyone out), and optionally `DISCORD_WEBHOOK_URL` and `ANKI_TOKEN` (see `anki-addon/README.md`).
6. push to `main`. `.github/workflows/deploy.yml` builds, type-checks, migrates D1 and deploys. it also redeploys after each weekly last.fm chart update.

