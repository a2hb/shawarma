# Running Shawarma

Shawarma runs in two modes:

- **Local mode** (default): your own tool on your computer. One owner is signed in on every request, the
  Anthropic key is yours (Settings; kept in the macOS Keychain, or in `~/.shawarma/credentials.json` with mode 0600 elsewhere), no plans, no sign-in.
- **Hosted mode** (`SHAWARMA_MODE=hosted`): people sign in with Google or a code by email, the AI runs on
  your server's Anthropic key, plans and allowances come from Polar, and there are rate and storage limits.

Both use the same Postgres database code and file store. Every setting is listed with a one-line
purpose in [`.env.example`](../.env.example).

## Prerequisites

Node >= 22.15, pnpm (`corepack enable`), Docker (Postgres runs in it), ffmpeg (MP3 export).

```sh
pnpm install
```

## Local mode

```sh
pnpm dev          # Postgres (Docker), the check service on 127.0.0.1:8792, the server on 127.0.0.1:8787 and the app on http://localhost:5173
```

Open http://localhost:5173, then Settings > Shawarma > paste your Anthropic API key.

## The check service

`studio/check-service/` is the only process that loads Strudel: it evaluates song code in a sandboxed child and
answers `POST /inspect`, `/events`, `/precheck` and `GET /sounds`, `/health` on 127.0.0.1 (`CHECK_PORT`,
default 8792). The server reaches it through `server/src/check/client.ts` (`CHECK_SERVICE_URL`, default
`http://127.0.0.1:8792`). Set `CHECK_KEY` on both sides to require an `x-check-key` header. `SOUND_PACKS`
(`all`, the default, or `hosted`) picks the sample packs it knows: hosted mode offers only the cleanly licensed
ones (`studio/shared/src/soundPacks.ts`; the browser learns the mode from `/api/me`), so drum-machine banks,
wavetables and Dirt-Samples names are unknown sounds there and the reference leaves out the entries that use
them. `pnpm dev:hosted`, the hosted e2e and `deploy/docker-compose.yml` set it to `hosted`. `CHECK_HOST`
(default `127.0.0.1`) is the address it listens on; the hosted stack runs it in its own container with
`CHECK_HOST=0.0.0.0` on a network only the server can reach.

Song checks run in a small pool of sandbox children (`CHECK_WORKERS` at once, default about half the cores,
1 to 3; pre-flights have a pool of their own). The server says whom each check is for (`x-check-user`), and
the service takes users in turn: one person never runs more than all workers but one, holds at most 4 waiting
checks, and a check made while typing (`x-check-supersede: typing`) replaces their older waiting one. So a
song that hangs delays someone else by one check at most. A check that cannot answer in time (8 s for a
pre-flight, 30 s otherwise, from being queued) is stopped and answered `503 busy`; a replaced one `409
superseded`. Neither says anything about the song: `/api/precheck` answers 503 then, and Safari does not run
the song. `pnpm dev`,
`pnpm dev:hosted` and the e2e configs start it; server tests start their own.

## The render worker

Server-side renders turn a saved song version into an MP3 or WAV with no browser of the person's (for the agent
API: `server/src/render/index.ts`, `requestRender` and `getRender`). Three parts:

- **The queue.** `requestRender` checks the project and version are the owner's, keeps the version's code and
  adds a row to `renders` plus a job (kind `render`) to the Postgres queue. Its own queue worker runs one render
  at a time. A restart loses nothing: a stopping server puts the render in hand back (its try not counted) and the
  next one starts it again. One retry, 30 s later, for passing trouble (the worker
  restarted, a timeout); none when the song is the problem (its code fails or hangs, a sound is missing, the
  result is silent). At most 3 renders waiting per person.
- **The worker.** `studio/render-service` (container `render`): a headless Chromium that opens a small
  page built apart from the app (`studio/app/render.html`, `vite build -c vite.render.config.ts` into
  `dist-render`) and renders the song with the app's own offline export (the song runtime's `renderRange`,
  chunk by chunk, as Export does). `POST /render` streams the float32 samples back (`src/frames.mjs`). It serves
  the page, the kits and the sound packs itself, on loopback only, and the browser may load nothing else (not
  the internet, not other containers). Chromium starts per render and closes after it. Env: `RENDER_KEY`
  (required, sent as `x-render-key`), `RENDER_PORT` (8793), `RENDER_HOST`, `RENDER_PACKS_DIR`,
  `RENDER_PACKS_PUBLIC_URL`, `RENDER_MAX_MS`.
- **The conversion.** The server writes the samples to `CACHE_DIR/renders`, then the export path makes the file
  (`convertPcm` in `http/exports.ts`: normalised to -1 dBFS, 24-bit WAV, MP3 at 320k). Only the format asked
  for is kept, in the project's exports folder (`<project>-v<version>.mp3`, `-<N>s` added when the song was cut
  at the length cap), so it is listed, counted against storage, downloaded
  (`GET /api/projects/:id/export-files/:file`) and expired like an app export.

Settings (server): `RENDER_SERVICE_URL` (default `http://127.0.0.1:8793`), `RENDER_KEY`,
`SHAWARMA_RENDER_MAX_SECONDS` (the length cap, default 300: a longer song is cut there with a half-second
fade), `SHAWARMA_RENDER_TIMEOUT_MS` (one fixed limit per try; default 2 minutes plus a second per second of
audio), `SHAWARMA_RENDER_MAX_OPEN` (3). Who may render (Pro) is the caller's rule.

Run it here (Chromium from Playwright's cache; the packs from `deploy/fetch-samples.mts`):

```sh
pnpm --filter @shawarma/app exec vite build -c vite.render.config.ts
RENDER_KEY=dev RENDER_PORT=8893 RENDER_PACKS_DIR=/path/to/packs RENDER_PACKS_PUBLIC_URL=https://shawarma.example/packs \
  node studio/render-service/src/server.mjs
# then the server with RENDER_SERVICE_URL=http://127.0.0.1:8893 RENDER_KEY=dev
```

A song with the person's own uploaded samples: for that render only, the server gives the worker a sample token
for that person (the signed, expiring per-user token of `auth/sessions.ts` `sampleTokens`, 30 minutes) and
`SHAWARMA_RENDER_SAMPLES_ORIGIN` (this server as the worker reaches it; compose: `http://server:8787`,
default `http://127.0.0.1:<PORT>`). The worker's own file server proxies `/samples/<token>/<project>/...` (the map
and the sample files, by the server's name rules) to it while the render runs, so the browser still loads from
loopback only; any other path, token or project is refused, and the allowance ends with the render.

Busy songs with piano and reverb render far slower than sparse ones: roughly 2.6 to 17 times real time on one fast
core, about half that on a small cloud CPU, with 450 to 650 MB at the peak. The length cap and the time limit leave
room for that.

Container check: `RENDER_CONTAINER_TEST=1 RENDER_IMAGE=shawarma-render:test RENDER_PACKS=<packs> pnpm --filter
@shawarma/render-service test` renders the Simple beat starter in the real image and checks the MP3 (8 s, -1 dBFS,
not silent); `node studio/render-service/scripts/container-check.mjs --song name=<file>:<cycles>:<maxSeconds>`
measures any song. Build the image:
`docker build -t shawarma-render:test --build-arg APP_IMAGE=<app image> -f deploy/render.Dockerfile .`

## Hosted mode on your computer, with fakes

```sh
pnpm dev:hosted
```

`scripts/dev-hosted.mjs` starts, with prefixed logs, and stops all of them on Ctrl+C:

| What | Where |
| --- | --- |
| Postgres (Docker) with its own database `shawarma_hosted` (kept between runs) | 127.0.0.1:54329 |
| fake Google sign-in (`pnpm --filter @shawarma/server dev:oidc`): a "Sign in as" form, any email and name | http://127.0.0.1:8791 |
| fake Polar (`pnpm --filter @shawarma/server dev:polar`): checkout with the 7-day trial, customer portal, signed webhooks | http://127.0.0.1:8790 |
| the server in hosted mode, fake AI unless `ANTHROPIC_API_KEY` is set | http://127.0.0.1:8787 |
| the app (Vite; proxies `/api` and `/auth` to the server) | http://localhost:5173 (`PUBLIC_URL`) |

Open http://localhost:5173 (use `localhost`, not `127.0.0.1`: the CSRF check compares the page's origin
with `PUBLIC_URL`). Continue with Google signs you in through the fake provider; Continue with email sends
the code to a file instead of an inbox (`$TMPDIR/shawarma-dev-mail/<address>.json`, `SHAWARMA_DEV_MAIL_DIR`,
set when `RESEND_API_KEY` is not). A new account is on Free
(3 projects, 200 MB of files, 5 free replies from the assistant a week, then chat answers with "Start 7-day
free trial").

The fake trial works like Polar's with "Prevent trial abuse" on:

- **Start it:** Start 7-day free trial > Continue to checkout > Start trial (test). The subscription is
  `trialing`, ends 7 days later, nothing is charged; you have Pro's limits with the trial's AI ($1 for the
  whole trial, no Think deeper). Nothing converts on a timer.
- **End it now:** account menu > Manage billing > End trial now (charge). It becomes `active` with a new
  month from now (webhooks `subscription.cycled`, `subscription.active`, `subscription.updated`,
  `order.paid`), as Polar's "End trial" or the trial's natural end does: Pro's $6 allowance and Think deeper.
- **Cancel during it:** Manage billing > Cancel trial. Pro until the trial's end, never charged.
- **One trial per person:** a second checkout by the same account shows Pay (test) and is `active` at once.

The portal can also cancel, fail a payment or end a paid subscription. Files go to
`~/ShawarmaData/hosted-files`.

Useful during testing:

- Use up the allowance (1 for the trial, 6 for Pro): `docker exec shawarma-postgres psql -U shawarma -d shawarma_hosted -c "insert into usage_events (user_id, model, input_tokens, output_tokens, cost_usd) select id, 'claude-opus-5-5', 0, 0, 6 from users where email = 'you@example.com'"`.
- Hit the trial pool: start `pnpm dev:hosted` with `TRIAL_DAILY_CAP_USD=0.01` and send one message on a trial.
- Use up Free's free replies: `docker exec shawarma-postgres psql -U shawarma -d shawarma_hosted -c "update users set free_taste_replies = 5, free_taste_week = date_trunc('week', now() at time zone 'utc')::date where email = 'you@example.com'"`
  (they come back on the next Monday 00:00 UTC; to bring them back now, set `free_taste_replies = 0`);
  hit their daily pool: start with `FREE_TASTE_DAILY_CAP_USD=0.01` and send one message on Free.
- Ports, database and pre-filled identity: `DEV_HOSTED_APP_PORT`, `DEV_HOSTED_SERVER_PORT`, `DEV_HOSTED_DB`,
  `DEV_OIDC_PORT`, `DEV_POLAR_PORT`, `DEV_OIDC_EMAIL`, `DEV_OIDC_NAME` (environment or `.env`).
- The real assistant: put `ANTHROPIC_API_KEY=...` in `.env` (a company or test key). Without it the
  assistant is scripted (`SHAWARMA_FAKE_AI=1`) and costs nothing.
- Example search stays on. Strudel's function reference and docs are served by the check service
  (`GET /reference`, keyword search over `studio/check-service/reference/strudel-reference.json`; rebuild it with
  `pnpm --filter @shawarma/check-service build-reference --strudel <path to a strudel checkout>`). The platform
  only indexes the user's own songs and accepted edits; that index uses the local embedding model in
  `server/models` (git-ignored) when it is there, otherwise words only. Get the model with
  `pnpm --filter @shawarma/server shawarma fetch-model`. Measure the reference search with
  `pnpm --filter @shawarma/server shawarma eval-search` (needs the check service running).

`pnpm dev:hosted` reads `.env` in the repo root (copy `.env.example`). The fakes are used for whatever is
not configured there, so you can switch one service at a time.

## Switching to real Google

1. Google Cloud console > APIs & Services > OAuth consent screen: app name "Shawarma", support email,
   scopes `openid`, `email`, `profile` (no sensitive scopes, so no verification review). While the app is
   in "Testing", add your test users.
2. Credentials > Create credentials > OAuth client ID > Web application. Authorized redirect URIs:
   - `http://localhost:5173/auth/google/callback` (hosted mode on your computer)
   - `<PUBLIC_URL>/auth/google/callback` (production, for example `https://shawarma.example/auth/google/callback`)
3. In `.env`: `GOOGLE_CLIENT_ID=...`, `GOOGLE_CLIENT_SECRET=...`, and no `GOOGLE_ISSUER` (it defaults to
   `https://accounts.google.com`). `pnpm dev:hosted` then skips the fake provider.

Accounts are found by Google's subject id, else linked by email (so a person whose projects were brought
in with `shawarma import --user <email>` gets them on first sign-in), else created. Unverified Google
emails are refused.

## Switching to the real Polar: sandbox, then production

Sandbox first (https://sandbox.polar.sh):

1. Products: "Shawarma Pro" (monthly, recurring, $12) and "Shawarma Pro yearly" (yearly, recurring,
   $120), each with a 7-day trial (`deploy/polar-setup.mjs` makes them). Settings > Subscription:
   "Prevent trial abuse" on. Optional: a feature-flag benefit `shawarma-pro` on both.
2. Settings > Developers: an organization access token with checkout, customer session, customer and
   subscription scopes.
3. Settings > Webhooks > Add endpoint: URL `<PUBLIC_URL>/api/billing/polar/webhook`, format Raw, events
   `customer.state_changed`, `subscription.created`, `subscription.updated`, `subscription.active`,
   `subscription.canceled`, `subscription.uncanceled`, `subscription.revoked`, `subscription.past_due`,
   `subscription.cycled` (also sent when a trial converts), `order.paid`, `order.refunded`. Copy the secret.
   Polar cannot reach `localhost`: expose the server with a tunnel (for example
   `cloudflared tunnel --url http://localhost:5173`) and use the tunnel's URL as `PUBLIC_URL` and in
   the webhook (and add its `/auth/google/callback` to the Google client if you use real Google).
4. Settings > Customer portal: enabled.
5. In `.env`: `POLAR_ACCESS_TOKEN`, `POLAR_WEBHOOK_SECRET`, `POLAR_SERVER=sandbox`,
   `POLAR_PRODUCT_PRO_MONTHLY`, `POLAR_PRODUCT_PRO_YEARLY`, `POLAR_PRODUCT_STUDIO_MONTHLY`,
   `POLAR_PRODUCT_STUDIO_YEARLY`, and no `POLAR_API_URL`. Pay with Polar's
   test card. Run the whole flow once (start the trial, end it from the dashboard's "End trial", portal,
   cancel) before going live.

Production: create the same products, token, webhook and portal settings on https://polar.sh and set
`POLAR_SERVER=production` with the production values. Checkout and portal sessions need write scopes.

A daily `sync_plan` job re-reads Polar's state for anyone whose period just ended, in case a webhook was
missed. Webhooks are verified (Standard Webhooks signature), recorded by id (repeats do nothing) and
always re-read the customer's full state, so order does not matter.

## Production build

```sh
PUBLIC_URL=https://shawarma.example pnpm build     # app + prerendered public pages
SHAWARMA_MODE=hosted PUBLIC_URL=https://shawarma.example ... pnpm start
```

`pnpm start` serves the built app and the API from one process (`SHAWARMA_SERVE_APP=1`). In hosted mode
it answers PUBLIC_URL's host, sends the prerendered landing page at `/` to visitors without a session and
the app to signed-in people, and refuses to start while a required setting is missing (the message lists
them, never their values). Cookies are `Secure` when `PUBLIC_URL` is https. Put it behind a TLS-terminating
proxy; set `HOST=0.0.0.0` if the proxy is on another machine or container, and `TRUST_PROXY=1` so rate
limits see the client's address. Postgres is any Postgres 16 with `pgvector`, `pg_trgm` and `citext`
(`DATABASE_URL`); the file store is a folder (`SHAWARMA_DATA_DIR`) that must be on persistent, backed-up
storage.

Limits (plans in `server/src/billing/plans.ts`, the rest in `server/src/auth/limits.ts`): Free has 5 free
replies from the assistant a week (`FREE_TASTE`, no Think deeper), 3 projects and 200 MB of files; Pro $6 of AI a month, 200 projects, 2 GB and Think deeper; Pro's 7-day
trial $1 of AI for the whole trial and no Think deeper. People over Free's limits keep everything but can't add more. Also 50 MB of samples per project, 25 MB per upload; rate limits
on sign-in (per IP), chat, song checks, uploads and exports (per person). `GLOBAL_DAILY_CAP_USD` (default
$10) pauses the assistant for the rest of the UTC day for everyone but paying Pro (status `active`, whose
monthly allowance bounds it); `TRIAL_DAILY_CAP_USD` (default $3) is the same for everyone on a trial together
("Trial AI is paused for today"), and `FREE_TASTE_DAILY_CAP_USD` (default $3) for everyone's free replies
together ("Free replies are paused for today", with the trial offer).
The allowance and both caps are checked before a reply and again before each of its model rounds (at most
6, 16k output tokens each), so a reply stops between rounds once a limit is reached and hands over its edits
so far; the rounds in flight are reserved against the two daily caps (`server/src/billing/spend.ts`). One
reply at a time per person, across projects. Replies that are stopped or fail mid-stream are recorded too
(from the stream's usage, else estimated). Exports count against the plan's storage while they upload and
again before they are saved, one export is at most half the plan's storage (`maxExportBytes`), one export
per person at a time and `SHAWARMA_EXPORT_CONCURRENCY` (default half the CPUs) on the whole server.

## Tests

```sh
pnpm test                 # unit and route tests (Postgres in Docker); never calls Google, Polar or Anthropic
pnpm typecheck
cd studio/app && pnpm e2e        # local mode, headless Chromium, audio muted
cd studio/app && pnpm e2e:hosted # hosted mode against the fakes (own ports 5373/8987/8989/8990/8995/8996 and databases),
                                 # plus the production build under its CSP with stand-in self-hosted packs
```

Both e2e suites start their own servers on their own ports and databases, so they run next to a dev
server. Port overrides: `E2E_APP_PORT`, `E2E_SERVER_PORT`, `E2E_PROD_PORT`; `E2E_HOSTED_APP_PORT`,
`E2E_HOSTED_SERVER_PORT`, `E2E_HOSTED_CHECK_PORT`, `E2E_HOSTED_OIDC_PORT`, `E2E_HOSTED_POLAR_PORT`, `E2E_HOSTED_PROD_PORT`,
`E2E_HOSTED_PACKS_PORT`.

Self-hosting on a server: [SELF-HOSTING.md](SELF-HOSTING.md).

## Operator tools

Hosted mode only. Each is off while its setting is empty, so none is needed to run.

- **Admin** (`/admin`, also "Admin" in the account menu): for the Google accounts in Admin, Settings, Team
  (until it is saved: `SHAWARMA_ADMIN_EMAILS`, comma-separated), plus the root admin `SHAWARMA_OWNER_EMAIL`, who can
  never be removed. **Settings** (`/admin/settings`) holds every feature switch and limit that was an environment
  variable (`server/src/appSettings/registry.ts`): a saved value wins, else the old variable, else the default; every
  change goes into the audit log. Keys, passwords and tokens stay in the environment. Everyone else gets 403 from every `/api/admin/*` route,
  checked on each request (signed out: 401). Users: search by email; plan, trial end, created, last active,
  AI spend this period and all time, storage. A user's page can comp Pro until a date (a
  `plan_overrides` row the plan check honours on top of Polar), suspend (all sessions end, sign-in shows
  "This account is suspended") or unsuspend, and reset the period's allowance (only later spend counts).
  Every action is written to `admin_audit` with the admin's email. Spend: AI cost today (UTC), 7 and 30
  days, the top 10 spenders, and cap hits (allowance used up, global cap, trial pool). Funnel: below.
- **Funnel**: `funnel_events` gets one row per person and step, written where the step happens: `signup`
  (first sign-in), `first_project`, `first_chat_refused_free` (a chat on Free), and from the plan sync
  behind Polar's webhooks `trial_started`, `trial_converted`, `canceled`, `churned`. Print it with
  `pnpm --filter @shawarma/server shawarma funnel --days 30` (people per step and the conversion rates),
  or see the admin's Funnel tab.
- **Email** (Resend): set `RESEND_API_KEY` and, with a domain verified in Resend, `MAIL_FROM` (default
  `Shawarma <shawarma@example.com>`). Sent: welcome (first sign-in of a new account), trial started (end
  date and price), trial ending (2 days before, from the hourly `operator_hourly` job), AI allowance at
  80% and 100% (once per period, same job), payment failed (Polar's `past_due`), canceled (trial or Pro set
  to end, with the end date). Each is sent at most
  once per person, kind and period (`email_log`, which also records failures; a failure is retried up to
  3 times). Emails with a "Manage billing" link point at `/billing/manage`, which opens Polar's portal.
  No key: nothing is sent and `email_log` says `skipped` (localhost only: with a public `PUBLIC_URL` the
  server refuses to start without the key, and also without `POLAR_SERVER`, or with `SHAWARMA_FAKE_AI`,
  `POLAR_API_URL` or a `GOOGLE_ISSUER` other than Google's).
- **Logs**: one JSON line per event on stdout/stderr (`LOG_FORMAT=text` for plain lines; text is the default
  in local mode), and one `request` line per request with a request id (also sent back as `X-Request-Id`),
  the route pattern, status, duration and the user as `userHash` (the admin's user page shows it). No
  bodies, query strings, emails or song code. `LOG_LEVEL=debug` adds static files and `/health`.
- **Error tracking**: `SENTRY_DSN` (a Sentry or self-hosted GlitchTip project) for the server, and the
  image's build arg `VITE_SENTRY_DSN` for the browser app. Reports have no request bodies, headers,
  cookies, breadcrumbs or emails, and the user only as `userHash`. An unhandled rejection or a crash is
  logged, reported and sent as an alert (at most one alert per 10 minutes); a crash then
  exits so Docker restarts the server.
- **Analytics**: Umami, cookieless, on the public pages and the app when the image is built with
  `VITE_UMAMI_WEBSITE_ID` and `VITE_UMAMI_SRC` (for example `https://analytics.example.com/script.js`).
  Query strings and hashes are not sent, and browsers with Do Not Track are not counted.
