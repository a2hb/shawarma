import { defineConfig } from '@playwright/test';
import { googleConnectedAppsToken, indexNowKey, renderPacksDir, renderPort, appPort, cacheDir, checkPort, databaseUrl, dataDir, dbName, devClient, devWebhookSecret, mailDir, oidcPort, packsPort, polarPort, prodDataDir, prodDbName, prodDist, prodPort, prodUrl, publicUrl, pushKeys, serverPort } from './e2e-hosted/env';

// Hosted mode end to end (`pnpm e2e:hosted`): the fake Google and fake Polar, the server in hosted mode
// with fake AI on a fresh database, and the app (Vite). Also the production build served by a second
// hosted server, with the sound packs from a local stand-in (security headers, self-hosted sounds).
// Never touches Google, Polar or Anthropic.
const freshDb = (name: string) => `node ../../scripts/db-up.mjs && node ../../server/scripts/e2e-db.mjs ${name}`;
const shared = [
  // emails (sign-in codes) go to files the specs read (e2e-hosted/mail.ts)
  `SHAWARMA_DEV_MAIL_DIR=${mailDir}`,
  // the come-back mails (server/src/email/comeback.ts) are on here, for every account whatever its age: comebackMail.spec.ts
  // moves an account's clock back a day and reads its mail. No other spec has an account a day old that ticked yes
  'SHAWARMA_COMEBACK_MAIL=on', 'SHAWARMA_COMEBACK_MAIL_SINCE=2020-01-01T00:00:00Z',
  // (the machine is held off without the mail provider's signing value for bounces and complaints: any value here)
  `RESEND_WEBHOOK_SECRET=${devWebhookSecret}`,
  'SHAWARMA_MODE=hosted', `CHECK_SERVICE_URL=http://127.0.0.1:${checkPort}`, 'SHAWARMA_FAKE_AI=1', `RENDER_SERVICE_URL=http://127.0.0.1:${renderPort}`, 'RENDER_KEY=e2e-render-key', 'SHAWARMA_SEARCH=off', `SHAWARMA_CACHE_DIR=${cacheDir}`,
  'SESSION_SECRET=e2e-hosted-session-secret-0123456789abcdef', 'SHAWARMA_ADMIN_EMAILS=e2e-admin@example.com',
  `GOOGLE_ISSUER=http://127.0.0.1:${oidcPort}`, `GOOGLE_CLIENT_ID=${devClient.id}`, `GOOGLE_CLIENT_SECRET=${devClient.secret}`,
  `POLAR_API_URL=http://127.0.0.1:${polarPort}`, 'POLAR_ACCESS_TOKEN=dev', 'POLAR_SERVER=sandbox', `POLAR_WEBHOOK_SECRET=${devWebhookSecret}`,
  // riyal prices for visitors in Saudi Arabia are on (billing/localPrice.ts); the fake Polar has SAR 49 on Pro
  // monthly. TRUST_PROXY=1 as live, where Caddy writes X-Forwarded-For itself; here no proxy is in front, so a spec
  // says where its visitor is with that header (priceSar.spec.ts). Without it the address is 127.0.0.1 and everything
  // is in dollars, as before.
  'SHAWARMA_PRICE_SAR=on', 'TRUST_PROXY=1',
  'POLAR_PRODUCT_PRO_MONTHLY=dev_pro_monthly', 'POLAR_PRODUCT_PRO_YEARLY=dev_pro_yearly', 'POLAR_PRODUCT_STUDIO_MONTHLY=dev_studio_monthly', 'POLAR_PRODUCT_STUDIO_YEARLY=dev_studio_yearly', 'POLAR_PRODUCT_TOPUP_10=dev_topup_10', 'POLAR_PRODUCT_TOPUP_20=dev_topup_20',
  // "Take this track with you" (billing/trackPurchase.ts): the one-time product, $5 or SAR 19 (the fake Polar's riyal price below)
  'POLAR_PRODUCT_TRACK=dev_track',
];
const serverEnv = [...shared, `PORT=${serverPort}`, `SHAWARMA_APP_PORT=${appPort}`, `PUBLIC_URL=${publicUrl}`, `DATABASE_URL=${databaseUrl}`, `SHAWARMA_DATA_DIR=${dataDir}`].join(' ');
// production: the built app served by the hosted server (its security headers), sound packs self-hosted
const prodEnv = [
  // the daily track machine (server/src/daily/machine.ts) on the production build only: e2e-hosted/dailyTrack.spec.ts
  // wakes its run and passes a candidate; it runs once a day, on the fake AI, inside its own small day's money
  'SHAWARMA_DAILY_TRACK=on',
  // the library and loop pack machines (server/src/library/machine.ts), production build only: e2e-hosted/libraryPages.spec.ts
  // wakes their run, passes a page's tracks and a month's 8 loops, and publishes both; on the fake AI, small day's money
  'SHAWARMA_LIBRARY=on', 'SHAWARMA_LIBRARY_PER_DAY=4', 'SHAWARMA_LOOP_PACK=on', 'SHAWARMA_LOOP_PACK_PER_DAY=8',
  // the by-hand offer's page (/made-for-you) is on here, off (the default) on the other server: takeTrack.spec.ts
  ...shared, 'SHAWARMA_MADE_FOR_YOU=on', `PORT=${prodPort}`, `PUBLIC_URL=${prodUrl}`,
  // push messages on (installApp.spec.ts): the real /sw.js path of the built app
  `SHAWARMA_PUSH_PUBLIC_KEY=${pushKeys.publicKey}`, `SHAWARMA_PUSH_PRIVATE_KEY=${pushKeys.privateKey}`, `SHAWARMA_APP_DIST=${prodDist}`, `SHAWARMA_INDEXNOW_KEY=${indexNowKey}`, `SHAWARMA_GOOGLE_CONNECTED_APPS_TOKENS=${googleConnectedAppsToken}`, `SHAWARMA_PACKS_URL=http://127.0.0.1:${packsPort}/packs`,
  `DATABASE_URL=postgres://shawarma:shawarma@127.0.0.1:54329/${prodDbName}`, `SHAWARMA_DATA_DIR=${prodDataDir}`,
].join(' ');

export default defineConfig({
  testDir: 'e2e-hosted',
  globalSetup: './e2e/browsers.ts',   // the one WebKit, with E2E_WEBKIT=1
  timeout: 120_000,
  workers: 1,
  use: {
    baseURL: publicUrl,
    // never audible: headless, muted
    headless: true,
    launchOptions: { args: ['--mute-audio', '--disable-audio-output', '--site-per-process', '--autoplay-policy=document-user-activation-required'] },
  },
  webServer: [
    { command: `CHECK_PORT=${checkPort} SHAWARMA_CACHE_DIR=${cacheDir} SOUND_PACKS=hosted pnpm -C ../.. --filter @shawarma/check-service start`, port: checkPort, reuseExistingServer: false },
    { command: `DEV_OIDC_PORT=${oidcPort} pnpm -C ../.. --filter @shawarma/server dev:oidc`, port: oidcPort, reuseExistingServer: false },
    {
      command: `DEV_POLAR_SAR=dev_pro_monthly=49,dev_track=19 DEV_POLAR_PORT=${polarPort} DEV_POLAR_WEBHOOK_URL=http://127.0.0.1:${serverPort}/api/billing/polar/webhook POLAR_WEBHOOK_SECRET=${devWebhookSecret} pnpm -C ../.. --filter @shawarma/server dev:polar`,
      port: polarPort,
      reuseExistingServer: false,
    },
    {
      command: `${freshDb(dbName)} && rm -rf ${dataDir} && ${serverEnv} pnpm -C ../.. --filter @shawarma/server dev`,
      port: serverPort,
      timeout: 120_000,
      reuseExistingServer: false,
    },
    {
      command: `SHAWARMA_SERVER_PORT=${serverPort} pnpm -C ../.. --filter @shawarma/app dev --port ${appPort} --strictPort`,
      port: appPort,
      reuseExistingServer: false,
    },
    { command: `PACKS_PORT=${packsPort} node e2e-hosted/packs-server.mjs`, port: packsPort, reuseExistingServer: false },
    // the real render worker (export_audio): its page built apart from the app, a headless Chromium from Playwright's cache
    {
      command: `pnpm exec vite build -c vite.render.config.ts --logLevel error && mkdir -p ${renderPacksDir} && for f in piano vcsl uzu-drumkit mridangam; do echo '{}' > ${renderPacksDir}/$f.json; done && RENDER_SHARED_BROWSER=1 RENDER_KEY=e2e-render-key RENDER_PORT=${renderPort} RENDER_PACKS_DIR=${renderPacksDir} node ../render-service/src/server.mjs`,
      url: `http://127.0.0.1:${renderPort}/health`,
      timeout: 180_000,
      reuseExistingServer: false,
    },
    {
      command: `${freshDb(prodDbName)} && rm -rf ${prodDataDir} && PUBLIC_URL=${prodUrl} pnpm exec vite build --logLevel warn --outDir ${prodDist} --emptyOutDir && ${prodEnv} pnpm -C ../.. --filter @shawarma/server start`,
      port: prodPort,
      timeout: 180_000,
      reuseExistingServer: false,
    },
  ],
});
