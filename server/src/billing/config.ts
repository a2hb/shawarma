// Billing settings from the environment. Values are never logged; errors name variables only.
import { createPolarApi, type PolarApi, type PolarServer } from './polar';

/**
 * Pro's two products, Studio's two (optional: without both, Studio is not offered), and the two top-up
 * packs, $10 and $20 (optional: without both, top-ups are off). topup5 is the old $5 pack, no longer sold:
 * set only so an order for it still counts. track (POLAR_PRODUCT_TRACK) is the one-time product behind "Take this
 * track with you" (billing/trackPurchase.ts): without it the download wall offers only Pro, as before.
 */
export interface ProProducts { month: string; year: string; studioMonth?: string; studioYear?: string; topup5?: string; topup10?: string; topup20?: string; track?: string; /** The one-time passes (billing/passes.ts), offered only with the Passes setting on. */ gamePass?: string; seasonPass?: string }

export interface BillingEnv {
  accessToken: string;
  webhookSecret: string;
  server: PolarServer;
  /** POLAR_API_URL: points the real SDK at another base URL (the local fake Polar). */
  apiUrl?: string;
  products: ProProducts;
  /** PUBLIC_URL: where people reach Shawarma (checkout success and portal return links). */
  publicUrl: string;
}

export class BillingConfigError extends Error {}

export function loadBillingEnv(env: NodeJS.ProcessEnv = process.env): BillingEnv {
  const need = ['POLAR_ACCESS_TOKEN', 'POLAR_WEBHOOK_SECRET', 'POLAR_PRODUCT_PRO_MONTHLY', 'POLAR_PRODUCT_PRO_YEARLY', 'PUBLIC_URL'] as const;
  const missing = need.filter((k) => !env[k]?.trim());
  if (missing.length) throw new BillingConfigError(`Billing needs these settings: ${missing.join(', ')}`);
  const server = (env.POLAR_SERVER?.trim() || 'sandbox') as PolarServer;
  if (server !== 'sandbox' && server !== 'production') throw new BillingConfigError(`POLAR_SERVER must be sandbox or production, got ${JSON.stringify(env.POLAR_SERVER)}`);
  return {
    accessToken: env.POLAR_ACCESS_TOKEN!.trim(),
    webhookSecret: env.POLAR_WEBHOOK_SECRET!.trim(),
    server,
    apiUrl: env.POLAR_API_URL?.trim() || undefined,
    products: {
      month: env.POLAR_PRODUCT_PRO_MONTHLY!.trim(), year: env.POLAR_PRODUCT_PRO_YEARLY!.trim(),
      ...(env.POLAR_PRODUCT_STUDIO_MONTHLY?.trim() ? { studioMonth: env.POLAR_PRODUCT_STUDIO_MONTHLY.trim() } : {}),
      ...(env.POLAR_PRODUCT_STUDIO_YEARLY?.trim() ? { studioYear: env.POLAR_PRODUCT_STUDIO_YEARLY.trim() } : {}),
      ...(env.POLAR_PRODUCT_TOPUP_5?.trim() ? { topup5: env.POLAR_PRODUCT_TOPUP_5.trim() } : {}),
      ...(env.POLAR_PRODUCT_TOPUP_10?.trim() ? { topup10: env.POLAR_PRODUCT_TOPUP_10.trim() } : {}),
      ...(env.POLAR_PRODUCT_TOPUP_20?.trim() ? { topup20: env.POLAR_PRODUCT_TOPUP_20.trim() } : {}),
      ...(env.POLAR_PRODUCT_TRACK?.trim() ? { track: env.POLAR_PRODUCT_TRACK.trim() } : {}),
      ...(env.POLAR_PRODUCT_GAME_PASS?.trim() ? { gamePass: env.POLAR_PRODUCT_GAME_PASS.trim() } : {}),
      ...(env.POLAR_PRODUCT_SEASON_PASS?.trim() ? { seasonPass: env.POLAR_PRODUCT_SEASON_PASS.trim() } : {}),
    },
    publicUrl: env.PUBLIC_URL!.trim().replace(/\/+$/, ''),
  };
}

/** The real Polar client for these settings. */
export function polarFromEnv(b: BillingEnv): PolarApi {
  return createPolarApi({ accessToken: b.accessToken, server: b.server, baseUrl: b.apiUrl });
}

/** Whether Studio can be bought: both of its products are set. */
export const studioReady = (p: ProProducts): p is ProProducts & { studioMonth: string; studioYear: string } => Boolean(p.studioMonth && p.studioYear);
