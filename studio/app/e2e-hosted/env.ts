import os from 'node:os';
import path from 'node:path';

// Hosted-mode e2e: its own ports, database and dirs, so it runs next to the local-mode suite and a dev server.
export const appPort = Number(process.env.E2E_HOSTED_APP_PORT ?? 5373);
export const serverPort = Number(process.env.E2E_HOSTED_SERVER_PORT ?? 8987);
export const checkPort = Number(process.env.E2E_HOSTED_CHECK_PORT ?? serverPort + 100);
export const oidcPort = Number(process.env.E2E_HOSTED_OIDC_PORT ?? 8995);
export const polarPort = Number(process.env.E2E_HOSTED_POLAR_PORT ?? 8996);
export const publicUrl = `http://localhost:${appPort}`;
/** The production build served by the hosted server itself (security headers), and the stand-in for the self-hosted sound packs. */
export const prodPort = Number(process.env.E2E_HOSTED_PROD_PORT ?? serverPort + 2);
export const packsPort = Number(process.env.E2E_HOSTED_PACKS_PORT ?? serverPort + 3);
/** The render worker (studio/render-service) both hosted servers use for export_audio, with empty sound-pack maps (the songs use the kits and synths). */
export const renderPort = Number(process.env.E2E_HOSTED_RENDER_PORT ?? serverPort + 5);
export const renderPacksDir = path.join(os.tmpdir(), `shawarma-e2e-render-packs-${serverPort}`);
export const prodUrl = `http://localhost:${prodPort}`;
export const prodDbName = `shawarma_e2e_hosted_${prodPort}`;
export const prodDist = path.join(os.tmpdir(), `shawarma-e2e-hosted-dist-${prodPort}`);
export const prodDataDir = path.join(os.tmpdir(), `shawarma-e2e-hosted-prod-files-${prodPort}`);
export const dbName = `shawarma_e2e_hosted_${serverPort}`;
export const databaseUrl = `postgres://shawarma:shawarma@127.0.0.1:54329/${dbName}`;
export const dataDir = path.join(os.tmpdir(), `shawarma-e2e-hosted-files-${serverPort}`);
export const cacheDir = path.join(os.tmpdir(), 'shawarma-e2e-cache');
/** Where both hosted servers write their emails instead of sending them (SHAWARMA_DEV_MAIL_DIR): sign-in codes. */
export const mailDir = path.join(os.tmpdir(), `shawarma-e2e-hosted-mail-${serverPort}`);
/** IndexNow's key on the production server (SHAWARMA_INDEXNOW_KEY; not a secret: e2e only, and a local address never pings). */
export const indexNowKey = 'e2e-indexnow-key-0001';
/** Google Connected Console's domain token on the production server (SHAWARMA_GOOGLE_CONNECTED_APPS_TOKENS; public by design). */
export const googleConnectedAppsToken = 'e2e-google-connected-apps-0001';
/**
 * Push messages on the production server only (server/src/push; e2e-hosted/installApp.spec.ts): a VAPID pair made for the
 * e2e (not a secret: nothing is ever sent from here, the push services are never called). The dev server has none, so its
 * specs see no ask for messages.
 */
export const pushKeys = { publicKey: 'BAhrk2TKKMaUBLL57QfJNqffWM3OfY8apW5SqrpK4gy18aD4l7m28UBM_ps4kRFeaDMC_BcHJQvh1DT0AICxI8I', privateKey: 'EdxutSuGbDd7l3cp-6EEcz4gbCHmNnPXgBclsr0pLqc' };
/** The fakes' fixed local credentials (server/src/auth/devOidc.ts, server/src/billing/devPolar.ts). */
export const devClient = { id: 'shawarma-dev-client', secret: 'shawarma-dev-client-secret' };
export const devWebhookSecret = 'whsec_' + Buffer.from('shawarma-dev-polar-webhook-secret').toString('base64');

/**
 * Past the first screen (a new account has no projects: it asks what to hear, e2e-hosted/ask.spec.ts): opens the
 * ready tracks behind its link and picks `song` (a ready track's name, or "Start with a beat"), which opens it in the
 * editor with no reply from the chat. Does nothing when the editor is already there (a returning account).
 */
export async function firstSong(page: import('@playwright/test').Page, song = 'Start with a beat') {
  const chooser = page.getByRole('heading', { name: 'What do you want to hear?', level: 1 });
  await chooser.or(page.locator('.app')).first().waitFor();
  if (!(await chooser.isVisible())) return;
  await page.getByRole('link', { name: 'Start from a ready track' }).click();
  // the ready tracks are the styles wall: a card plays, "Make it mine" copies it; the beat is its own button
  if (song === 'Start with a beat') await page.getByRole('button', { name: /^Start with a beat/ }).click();
  else {
    await page.getByRole('button', { name: `Play: ${song}`, exact: true }).click();
    await page.getByRole('button', { name: 'Make it mine', exact: true }).click();
  }
  await page.locator('.start-page').waitFor({ state: 'detached' });   // on a phone the chat shows first, the code is a tab away
}
