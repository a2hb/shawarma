// The benchmark's money: every call of every run is added to one file (eval/out/engine/spend.jsonl), and no call starts
// once the cap is reached. The key comes from the project's own key store (the macOS Keychain item the app's Settings
// writes) and is never printed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { defaultKeyStore } from '../../src/ai/keystore';
import { costUsd } from '../../src/ai/usage';
import type { StreamClient } from '../../src/ai/agent';

export const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../out/engine');
const FILE = path.join(OUT, 'spend.jsonl');
export const CAP_USD = Number(process.env.ENGINE_CAP_USD ?? 14.5);

export function spent(): number {
  let t: string;
  try { t = fs.readFileSync(FILE, 'utf8'); } catch { return 0; }
  return t.split('\n').filter(Boolean).reduce((s, l) => s + (JSON.parse(l).usd as number), 0);
}
export function book(what: string, model: string, usage: any): number {
  const usd = costUsd(usage, model);
  fs.mkdirSync(OUT, { recursive: true });
  fs.appendFileSync(FILE, JSON.stringify({ at: new Date().toISOString(), what, model, usd }) + '\n');
  return usd;
}
export class CapReached extends Error {}
export function underCap(): void { if (spent() + inFlight * IN_FLIGHT_USD >= CAP_USD) throw new CapReached(`the benchmark's cap of $${CAP_USD} is reached`); }

// a key given to this process only (ANTHROPIC_API_KEY=... tsx ...): taken out of the environment at once, so the check
// service and the renderer this process starts never see it
const given = process.env.ANTHROPIC_API_KEY?.trim() || null;
delete process.env.ANTHROPIC_API_KEY;

/** Calls that are out and not booked yet, each counted as this much: the cap holds with several at a time. */
const IN_FLIGHT_USD = 0.06;
let inFlight = 0;

let sdk: Promise<Anthropic> | null = null;
export const api = () => (sdk ??= (async () => {
  const key = given ?? await defaultKeyStore().get();
  if (!key) throw new Error('no API key in the key store');
  return new Anthropic({ apiKey: key, baseURL: 'https://api.anthropic.com', maxRetries: 4 });
})());

/** A client whose every call is capped and booked under `what`. */
export async function client(what: string, onCost?: (usd: number, usage: any, model: string) => void): Promise<StreamClient> {
  const a = await api();
  return {
    stream(p: any, o) {
      underCap();
      const s: any = a.beta.messages.stream(p, o);
      inFlight++;
      const out = () => { inFlight--; };
      s.finalMessage().then((m: any) => { out(); return m; }, (e: unknown) => { out(); throw e; }).then((m: any) => { const usd = book(what, m.model && !m.model.startsWith(p.model) ? m.model : p.model, m.usage); onCost?.(usd, m.usage, p.model); }, () => {});
      return s;
    },
  };
}
