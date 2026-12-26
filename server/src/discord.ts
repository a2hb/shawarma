// Posts to a Discord channel through its webhook. Two channels: SHAWARMA_DISCORD_ALERTS_WEBHOOK (#uptime: broken,
// down, urgent; server/src/alerts.ts) and SHAWARMA_DISCORD_REPORTS_WEBHOOK (reports: new accounts, new emails to
// hello@). One embed per message; a long text is split on line ends under Discord's limits (embed title 256,
// description 4096, 6000 a message). Mentions are off: the text can carry what users wrote. A 429 waits Discord's
// retry_after (at most 30 s, 4 tries). Throws on anything else that is not 2xx. The webhook URL is a secret: it is
// never logged.

export const RED = 0xe5484d;
export const GREEN = 0x30a46c;
export const ORANGE = 0xf76b15;
export const BLUE = 0x3e63dd;
export const TITLE_MAX = 250;
export const DESC_MAX = 3900;
export const TRIES = 4;

export interface DiscordEmbed { title: string; description: string; color?: number; url?: string }

const oneLine = (s: string, n: number) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, n);

/** Splits a text into pieces of at most `limit` characters, at a line end where one is near. */
export function chunks(text: string, limit = DESC_MAX): string[] {
  let t = text.trim() || '-';
  const out: string[] = [];
  while (t.length > limit) {
    let cut = t.lastIndexOf('\n', limit);
    if (cut < limit / 2) cut = limit;
    out.push(t.slice(0, cut).trimEnd());
    t = t.slice(cut).replace(/^\n+/, '');
  }
  out.push(t);
  return out;
}

export interface DiscordOptions {
  doFetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  username?: string;
  now?: () => number;
}

async function postOne(url: string, payload: unknown, o: DiscordOptions): Promise<void> {
  const doFetch = o.doFetch ?? fetch;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let i = 0; i < TRIES; i++) {
    const res = await doFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': 'shawarma-alerts/2' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 429) {
      let wait = 1;
      try {
        const b = (await res.json()) as { retry_after?: number };
        if (typeof b.retry_after === 'number') wait = b.retry_after;
      } catch {
        const h = Number(res.headers.get('retry-after'));
        if (Number.isFinite(h) && h > 0) wait = h;
      }
      await sleep(Math.min(Math.max(wait, 0.1), 30) * 1000);
      continue;
    }
    if (!res.ok) throw new Error(`Discord answered ${res.status}`);
    return;
  }
  throw new Error('Discord rate limit: gave up');
}

/** Posts one embed (several when the text is long). Throws when Discord does not take it. */
export async function discordPost(webhook: string, e: DiscordEmbed, o: DiscordOptions = {}): Promise<void> {
  if (!webhook) throw new Error('no Discord webhook');
  const parts = chunks(e.description);
  const now = o.now ?? Date.now;
  for (const [i, part] of parts.entries()) {
    const title = parts.length === 1 ? e.title : `${e.title} (${i + 1}/${parts.length})`;
    await postOne(webhook, {
      username: o.username ?? 'Shawarma',
      allowed_mentions: { parse: [] },
      embeds: [{ title: oneLine(title, TITLE_MAX) || '-', description: part, color: e.color ?? BLUE,
        ...(e.url ? { url: e.url } : {}), timestamp: new Date(now()).toISOString() }],
    }, o);
  }
}
