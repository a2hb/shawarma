# Shawarma, hosted: one image for both containers (the server and the check service; see
# deploy/docker-compose.yml). It also carries the render worker's files, which deploy/render.Dockerfile puts on
# a pinned Playwright image. Build from the repo root:
#
#   docker build -f deploy/Dockerfile --build-arg PUBLIC_URL=https://shawarma.example -t shawarma:dev .
#
# PUBLIC_URL is baked into the prerendered public pages (canonical links, sitemap), so an image is
# built for one domain.

# pinned by tag AND digest (no floating tags; bump both together)
ARG NODE_IMAGE=node:22.23.5-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb

# ---- build: dependencies, the app, the embedding model, the sample maps ----
FROM ${NODE_IMAGE} AS build
ENV PNPM_HOME=/pnpm CI=1
RUN corepack enable
WORKDIR /src

# dependencies first, so source edits do not reinstall them
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY server/package.json server/
COPY studio/app/package.json studio/app/
COPY studio/check-service/package.json studio/check-service/
COPY studio/shared/package.json studio/shared/
COPY studio/render-service/package.json studio/render-service/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

COPY . .

ARG PUBLIC_URL
# who runs this copy (Terms, Privacy) and where its source code is (the footer; AGPL-3.0, section 13)
ARG VITE_OPERATOR_NAME=
ARG VITE_SOURCE_URL=
# optional: browser error reports and Umami analytics (off when empty)
ARG VITE_SENTRY_DSN=
ARG VITE_UMAMI_WEBSITE_ID=
ARG VITE_UMAMI_SRC=
# the commit the editor is built from; empty: unknown
ARG VITE_STUDIO_COMMIT=
# the release (vX.Y.Z), shown under the account name; empty: no version shown
ARG VITE_APP_VERSION=
RUN test -n "$PUBLIC_URL" || { echo 'build with --build-arg PUBLIC_URL=https://...'; exit 1; }
RUN PUBLIC_URL="$PUBLIC_URL" VITE_OPERATOR_NAME="$VITE_OPERATOR_NAME" VITE_SOURCE_URL="$VITE_SOURCE_URL" VITE_SENTRY_DSN="$VITE_SENTRY_DSN" \
    VITE_UMAMI_WEBSITE_ID="$VITE_UMAMI_WEBSITE_ID" VITE_UMAMI_SRC="$VITE_UMAMI_SRC" \
    VITE_STUDIO_COMMIT="$VITE_STUDIO_COMMIT" VITE_APP_VERSION="$VITE_APP_VERSION" pnpm build

# the render worker's files (deploy/render.Dockerfile copies /app/render-out from this image): its page and the
# song runtime (dist-render), our drum kits, and the service with its one dependency (playwright-core)
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm --filter @shawarma/app exec vite build -c vite.render.config.ts \
 && pnpm --filter @shawarma/render-service deploy --prod --legacy /src/render-out \
 && cp -r studio/app/dist-render /src/render-out/dist-render \
 && cp -r studio/app/public/kits /src/render-out/kits

# the embedding model (baked into the hosted image), pinned and SHA-256 checked
RUN pnpm --filter @shawarma/server shawarma fetch-model
# the check service's sample maps, so it needs no internet at run time
RUN server/node_modules/.bin/tsx deploy/fetch-sample-maps.mts /src/check-cache
# production packages only from here on: the build and test tools (vite, vitest, esbuild for vite, playwright)
# never reach the run image. tsx stays: the server and the check service run with it.
# (a fresh install: `pnpm install --prod` over the full one leaves the dev packages in node_modules/.pnpm)
# --prefer-offline, not --offline: the full install's layer can come from the build cache while the pnpm store mount
# was pruned, and --offline would then stop on a missing package. The lockfile's
# hashes still check every package.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    rm -rf node_modules server/node_modules studio/*/node_modules \
 && pnpm install --prod --frozen-lockfile --prefer-offline

# ---- run ----
FROM ${NODE_IMAGE}
# the deployed commit, the release name on error reports
ARG SENTRY_RELEASE=
# the release (vX.Y.Z), kept with each error in the database (operator/errors.ts)
ARG VITE_APP_VERSION=
# fonts-dejavu-core: ffmpeg's SVG reader needs a font for the words on shared songs' preview pictures
# apt-get upgrade: Debian security fixes newer than the base image. npm, npx and corepack are removed: nothing
# runs them here, and npm carries its own dependencies.
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates tini fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
ENV NODE_ENV=production \
    SHAWARMA_MODE=hosted \
    SHAWARMA_SERVE_APP=1 \
    HOST=0.0.0.0 \
    PORT=8787 \
    SHAWARMA_DATA_DIR=/data/files \
    SHAWARMA_CACHE_DIR=/data/cache \
    SENTRY_RELEASE=${SENTRY_RELEASE} \
    SHAWARMA_VERSION=${VITE_APP_VERSION}
WORKDIR /app/server
COPY --from=build --chown=root:root /src /app
# the check service reads its sample maps from here (SHAWARMA_CACHE_DIR in its container)
RUN mv /app/check-cache /opt/check-cache \
 && mkdir -p /data/files /data/cache \
 && chown -R node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8787
ENTRYPOINT ["/usr/bin/tini", "--"]
# the server (what `pnpm start` runs); the check-service container overrides this (docker-compose.yml)
CMD ["node_modules/.bin/tsx", "src/index.ts"]
