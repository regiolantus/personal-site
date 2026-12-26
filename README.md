# personal website

personal site built with [astro](https://astro.build) deployed to cloudflare workers.
pages prerender to static html and `src/pages/api/*` runs on the worker per request.
Comments and private messages use cloudflare D1, are checked by automod (llama guard on workers ai),
and optionally send discord notifications via webhook

## layout

| path | what |
| --- | --- |
| `src/pages/` | one file per page (`about.astro` serves `/about`) |
| `src/pages/rss.xml.ts` | rss feed of the ramblings, at `/rss.xml` |
| `src/pages/api/comments.ts` | comments api (GET list, POST with turnstile check and automod; the signed-in owner skips both) |
| `src/pages/api/messages.ts` | private messages api (POST only, turnstile check; never shown on the site) |
| `src/pages/messages.astro` | the messages page: public comments, or a private message to the owner. `/random-stuff` 301s here (`public/_redirects`) |
| `src/pages/inbox.astro` | the owner's inbox (`OWNER_PASSWORD`): private messages, comments automod held, and hiding live comments |
| `src/pages/api/discord/comments.ts` | keeps ramblings' comments and their discord threads in sync (POST from the [discord bot](https://github.com/regiolantus/nekomata), `DISCORD_SYNC_TOKEN`); the work is in `src/server/discord-sync.ts` |
| `src/pages/api/anki.ts` | anki review heatmap (GET), pushes from the [anki add-on](https://github.com/regiolantus/anki-site-stats) (POST, `ANKI_TOKEN`) |
| `src/pages/api/study.ts` | the numbers, deck progress and most-forgotten words on `/study` (GET), from the same pushes. which decks and words are sent is set in the add-on's config |
| `src/scripts/github-commits.ts` | the projects in the "code i pushed" tooltips, searched in the browser on hover from github's public api (no key); only repos under `regiolantus` |
| `src/scripts/anilist-year.ts` | anilist heatmap and latest update card, loaded in the browser from the public graphql api (no key); anilist blocks requests from cloudflare workers |
| `src/server/` | worker-only code (discord notifications, automod in `moderation.ts`, owner sign-in in `owner.ts`) |
| `src/layouts/`, `src/components/` | page shell, sidebar, socials, comments section |
| `src/data/` | nav links, social links, photo trips |
| `src/scripts/`, `src/styles/` | browser ts and css, bundled by astro |
| `public/` | static files (images, weekly last.fm chart) |
| `scripts/announce-ramblings.ts` | posts new ramblings to discord after each deploy; the `announced_ramblings` table keeps it to once per post |
| `scripts/slice-font.py` | cuts the japanese and chinese fonts into the small woff2 files in `public/assets/fonts/oyatsupokke/` and `lemi-xiaoyu/`, and writes `src/styles/oyatsupokke.css` and `lemi-xiaoyu.css` (python; only needed when a font changes) |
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
add `DISCORD_WEBHOOK_URL` to `.dev.vars` to get notifications locally, and `OWNER_PASSWORD` to sign in at `/inbox`.

automod has no local simulation: `npm run dev` calls the real model on your cloudflare account
(`npx cf auth login` first). if it can't be reached, every visitor comment is held for review in `/inbox`.

## comments, messages and moderation

- **owner comments**: sign in at `/inbox` and your comments on any page skip the captcha and automod,
  and show an "owner" badge. visitors can't comment as `Regi` or `regiolantus` (`reservedNames` in `src/site.ts`).
- **private messages**: the messages page has a public / private switch. private ones go to the
  `messages` table and the inbox, never the page.
- **discord threads**: comments on a rambling are copied into its discord thread, and messages there show up as
  comments, marked "via Discord". deleting or hiding on one side does the same on the other. comments from before
  this existed aren't copied.
- **automod**: visitor comments go through llama guard 3 (`src/server/moderation.ts`). hate, violence,
  sexual content, self-harm and the like are held (`approved = 0`, `flag_reason` set) for you to
  approve or delete in the inbox. if the check fails, the comment is held too. private messages
  are never blocked, only flagged so the inbox folds them away. tune `HELD_CATEGORIES` to change what's held.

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
```

| path | what |
| --- | --- |
| `test/server/` | api routes and `src/server/`, in node. `cloudflare:workers` is swapped for `test/helpers/cloudflare-workers.ts`, and D1 for an in-memory sqlite db with `migrations/` applied (`test/helpers/d1.ts`). third-party apis are faked per test (`test/helpers/fetch.ts`) |
| `test/components/` | renders the real components into `test/client/fixtures/`. after changing a component's markup, run `npm test -- -u` to refresh them |
| `test/client/` | browser scripts (comments, heatmap, now playing) in happy-dom, mounted on those fixtures |
| `test/live/` | contract tests against the real third-party apis; set `LIVE_DISCORD_WEBHOOK_URL` to also post a test message to a webhook |

ci runs `npm test` on every push (`.github/workflows/test.yml`), the live tests weekly, and `deploy.yml` deploys only when `npm test` passes.

## first deploy

1. `npx cf auth login`
2. `npx cf d1 create --name regiolantus-comments`, then put the printed id in `cloudflare.config.ts` (`DB` binding).
3. create a turnstile widget for your custom domain and workers.dev url. site key goes in `TURNSTILE_SITE_KEY` in `src/site.ts`; secret key goes in the `TURNSTILE_SECRET` github secret.
4. create a cloudflare api token with workers scripts and D1 edit permissions, plus workers routes edit on the custom domain's zone (`domains` in `cloudflare.config.ts`; the domain must be active in the same cloudflare account).
5. add github actions secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `TURNSTILE_SECRET`, `OWNER_PASSWORD` (the password for `/inbox`; changing it signs you out), and optionally `DISCORD_WEBHOOK_URL`, `DISCORD_MESSAGES_WEBHOOK_URL` (a second webhook so private messages go to their own channel), `DISCORD_RAMBLINGS_WEBHOOK_URL` (a webhook in a public channel, for announcing new ramblings and copying their comments into the threads), `DISCORD_SYNC_TOKEN` (a long random string, the same as in the [discord bot](https://github.com/regiolantus/nekomata)'s `.env`) and `ANKI_TOKEN` (the token the [anki add-on](https://github.com/regiolantus/anki-site-stats) sends).
6. push to `main`. `.github/workflows/deploy.yml` builds, type-checks, migrates D1 and deploys. it also redeploys after each weekly last.fm chart update.

