# Self-hosting Shawarma

`deploy/` holds a Docker Compose setup for one machine: Caddy (HTTPS), the server, the check service, the render worker
and Postgres 16 with pgvector. It is a starting point, not a supported product: read it before you open it to others.

You need a machine with Docker, about 4 CPUs, 8 GB of memory and 20 GB of disk, and a domain that points at it.

## Start

```sh
cd deploy
cp .env.production.example .env      # chmod 600, then fill it in
mkdir -p packs
docker compose build server
docker compose build render          # needs the server's image
docker compose up -d
```

The server refuses to start on a public address while a required setting is missing, and the message names it. Required:
the domain, the secrets, a Google OAuth client, an Anthropic key, a [Polar](https://polar.sh) token with its webhook and
product ids, and a [Resend](https://resend.com) key for sign-in codes. How to make each one: [RUNNING.md](RUNNING.md).

## Sound packs

The app loads its sounds from `https://<your domain>/packs`, which Caddy serves from `deploy/packs`. Fill it once (about
2.6 GB; running it again skips what is there):

```sh
pnpm install
server/node_modules/.bin/tsx deploy/fetch-samples.mts deploy/packs --url https://<your domain>/packs
server/node_modules/.bin/tsx deploy/light-sounds.mts deploy/packs      # optional: smaller copies, needs ffmpeg
```

## Make it yours

- **Operator and source.** `OPERATOR_NAME` in `.env` is the name in the Terms, the Privacy page and the search data.
  `SOURCE_URL` is the footer's "Source code" link. If you change Shawarma and let others use it over a network, the AGPL
  asks you to offer them the source of your version.
- **Terms and Privacy.** `studio/app/src/landing/legal/` holds templates, not legal advice. Change them to what you do.
- **Domain.** Pages and links use `PUBLIC_URL`. Some fixed texts (credits in files, badges, API examples) say
  `shawarma.example`. To change them all, on Linux:
  `git grep -lz 'shawarma\.example' | xargs -0 sed -i 's/shawarma\.example/your.domain/g'`
- **Limits and prices.** `server/src/billing/plans.ts`, and Admin, Settings (`/admin/settings`).
- **Prices in Saudi riyals.** `SHAWARMA_PRICE_SAR=on` shows them to visitors whose address is in
  `server/src/billing/saRanges.ts`; `node scripts/update-sa-ranges.mjs` refreshes that list.

## Look after it

- **Backups.** Back up Postgres (`docker compose exec postgres pg_dump -U postgres postgres`) and the files under
  `/data/files` in the `shawarma-data` volume.
- **Updates.** Build both images again, then `docker compose up -d`. Migrations run when the server starts.
- **Health.** `GET /health` says whether the server and its database answer. Alerts go to a Discord channel when
  `SHAWARMA_DISCORD_ALERTS_WEBHOOK` is set.
- **Contact form.** Messages go to `SHAWARMA_DISCORD_REPORTS_WEBHOOK`. Without it, people are told the message was not
  sent.
