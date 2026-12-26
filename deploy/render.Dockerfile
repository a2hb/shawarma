# The render worker (deploy/docker-compose.yml, render): the pinned Playwright image (Chromium and its system libraries,
# Node) plus the worker's files from the app image (deploy/Dockerfile puts them in /app/render-out: studio/render-service,
# the render page, the drum kits). Build the app image first, so the page matches the app it renders for:
#
#   docker build -f deploy/render.Dockerfile -t shawarma-render:local --build-arg APP_IMAGE=shawarma:local .
#
# The Playwright version must match playwright-core in studio/render-service/package.json (1.64.0). The image is
# pinned by digest (about 2 GB).
ARG APP_IMAGE=shawarma:local
ARG PLAYWRIGHT_IMAGE=mcr.microsoft.com/playwright:v1.64.0-noble@sha256:06a9939e57531807f8d5fd76ce44b53165ffb7d7501d87ab10e285c20b1e971f

FROM ${APP_IMAGE} AS app

FROM ${PLAYWRIGHT_IMAGE}
COPY --from=app --chown=root:root /app/render-out /app
# Ubuntu security fixes newer than the pinned image; the image's global npm goes (the worker never runs it).
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y \
 && rm -rf /var/lib/apt/lists/* /usr/lib/node_modules/npm /usr/bin/npm /usr/bin/npx /usr/lib/node_modules/corepack /usr/bin/corepack
ENV NODE_ENV=production \
    RENDER_HOST=0.0.0.0 \
    RENDER_PORT=8793 \
    RENDER_DIST=/app/dist-render \
    RENDER_KITS_DIR=/app/kits
WORKDIR /app
# Playwright's unprivileged user (the image makes it); Chromium runs without its own sandbox (see browser.mjs)
USER pwuser
EXPOSE 8793
CMD ["node", "src/server.mjs"]
