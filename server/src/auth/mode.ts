// Which mode the server runs in, from the environment.
//  - local (default): one owner signed in on every request, the owner's own Anthropic key from the
//    Keychain, no plans, no sign-in;
//  - hosted: Google sign-in, sessions, the company Anthropic key, plans and limits. Refuses to start when
//    a required setting is missing (the error names the variables, never their values).
import { BillingConfigError, loadBillingEnv, type BillingEnv } from '../billing/config';

export type Mode = 'local' | 'hosted';

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
  /** GOOGLE_ISSUER, default https://accounts.google.com (the local fake provider stands in for it). */
  issuer: string;
}

export interface HostedConfig {
  mode: 'hosted';
  /** PUBLIC_URL without a trailing slash, e.g. https://shawarma.example or http://localhost:5173. */
  publicUrl: string;
  /** Its origin (scheme://host[:port]): what the Origin header of the app's own requests is. */
  publicOrigin: string;
  google: GoogleConfig;
  /** SESSION_SECRET: signs the short-lived sign-in cookie and the song runtime's sample links. */
  sessionSecret: string;
  /** ANTHROPIC_API_KEY (the company key); null when SHAWARMA_FAKE_AI=1 and no key is set. */
  anthropicKey: string | null;
  fakeAi: boolean;
  billing: BillingEnv;
  /** Cookies get `Secure` unless PUBLIC_URL is plain http on localhost / 127.0.0.1. */
  secureCookies: boolean;
}

export type ModeConfig = { mode: 'local'; fakeAi: boolean } | HostedConfig;

export class ModeConfigError extends Error {}

export const DEFAULT_GOOGLE_ISSUER = 'https://accounts.google.com';
const MIN_SECRET = 32;

const set = (env: NodeJS.ProcessEnv, k: string) => Boolean(env[k]?.trim());

/** True for http(s)://localhost or 127.0.0.1 (any port). */
export function isLocalUrl(u: URL): boolean {
  return u.hostname === 'localhost' || u.hostname === '127.0.0.1';
}

export function loadModeConfig(env: NodeJS.ProcessEnv = process.env): ModeConfig {
  const raw = (env.SHAWARMA_MODE ?? '').trim().toLowerCase() || 'local';
  const fakeAi = Boolean(env.SHAWARMA_FAKE_AI);
  if (raw === 'local') return { mode: 'local', fakeAi };
  if (raw !== 'hosted') throw new ModeConfigError(`SHAWARMA_MODE must be local or hosted, got ${JSON.stringify(env.SHAWARMA_MODE)}`);

  const missing: string[] = [];
  for (const k of ['PUBLIC_URL', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'SESSION_SECRET']) if (!set(env, k)) missing.push(k);
  if (!fakeAi && !set(env, 'ANTHROPIC_API_KEY')) missing.push('ANTHROPIC_API_KEY (or SHAWARMA_FAKE_AI=1)');
  for (const k of ['POLAR_ACCESS_TOKEN', 'POLAR_WEBHOOK_SECRET', 'POLAR_PRODUCT_PRO_MONTHLY', 'POLAR_PRODUCT_PRO_YEARLY']) if (!set(env, k)) missing.push(k);
  if (missing.length) {
    throw new ModeConfigError(`Hosted mode (SHAWARMA_MODE=hosted) needs these settings, which are missing: ${missing.join(', ')}. See .env.example and docs/RUNNING.md.`);
  }

  let url: URL;
  try { url = new URL(env.PUBLIC_URL!.trim()); } catch { throw new ModeConfigError('PUBLIC_URL must be a full URL such as https://shawarma.example'); }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocalUrl(url))) {
    throw new ModeConfigError('PUBLIC_URL must use https (plain http is only allowed for localhost)');
  }
  if (url.pathname !== '/' || url.search || url.hash) throw new ModeConfigError('PUBLIC_URL must be an origin without a path, e.g. https://shawarma.example');
  const secret = env.SESSION_SECRET!.trim();
  if (secret.length < MIN_SECRET) throw new ModeConfigError(`SESSION_SECRET must be at least ${MIN_SECRET} characters (for example: openssl rand -base64 48)`);
  let issuer: string;
  try { issuer = new URL(env.GOOGLE_ISSUER?.trim() || DEFAULT_GOOGLE_ISSUER).href.replace(/\/$/, ''); } catch { throw new ModeConfigError('GOOGLE_ISSUER must be a URL'); }

  let billing: BillingEnv;
  try { billing = loadBillingEnv(env); } catch (e) {
    if (e instanceof BillingConfigError) throw new ModeConfigError(e.message);
    throw e;
  }

  // a real deployment (PUBLIC_URL not on this machine) never runs with the local fakes, never falls
  // back to the sandbox without saying so, and sends its email (the trial-ending reminder)
  if (!isLocalUrl(url)) {
    const unsafe: string[] = [];
    if (fakeAi) unsafe.push('SHAWARMA_FAKE_AI must be unset (real people would get the scripted assistant)');
    if (set(env, 'POLAR_API_URL')) unsafe.push('POLAR_API_URL must be unset (it points billing at the local fake Polar)');
    if (issuer !== DEFAULT_GOOGLE_ISSUER) unsafe.push(`GOOGLE_ISSUER must be unset or ${DEFAULT_GOOGLE_ISSUER} (it points sign-in at another provider)`);
    if (!set(env, 'POLAR_SERVER')) unsafe.push('POLAR_SERVER must be set to sandbox or production');
    if (!set(env, 'RESEND_API_KEY')) unsafe.push('RESEND_API_KEY must be set (without it no email is sent, including sign-in codes and the trial-ending reminder)');
    if (set(env, 'SHAWARMA_DEV_MAIL_DIR')) unsafe.push('SHAWARMA_DEV_MAIL_DIR must be unset (it writes emails, sign-in codes included, to files instead of sending them)');
    if (unsafe.length) throw new ModeConfigError(`PUBLIC_URL is a public address, so: ${unsafe.join('; ')}.`);
  }

  return {
    mode: 'hosted',
    publicUrl: url.origin,
    publicOrigin: url.origin,
    google: { clientId: env.GOOGLE_CLIENT_ID!.trim(), clientSecret: env.GOOGLE_CLIENT_SECRET!.trim(), issuer },
    sessionSecret: secret,
    anthropicKey: env.ANTHROPIC_API_KEY?.trim() || null,
    fakeAi,
    billing,
    secureCookies: url.protocol === 'https:',
  };
}
