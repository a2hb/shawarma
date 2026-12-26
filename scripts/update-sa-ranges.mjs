#!/usr/bin/env node
// Refreshes the list of internet address ranges registered to Saudi Arabia that the server carries
// (server/src/billing/saRanges.ts; used by server/src/billing/country.ts to decide who is offered riyal prices).
//
//   node scripts/update-sa-ranges.mjs            download the registry file, check it, write the list
//   node scripts/update-sa-ranges.mjs <file>     the same from a file already on disk (no network)
//
// The source is the public "delegated-extended" file of the RIPE NCC, the registry for Europe and the Middle East:
// plain text, one line for each block of addresses it handed out, with the country of the holder. Run it with a
// release, a few times a year ("Prices in Saudi riyals"). No dependency.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SOURCE_URL = 'https://ftp.ripe.net/pub/stats/ripencc/delegated-ripencc-extended-latest';
export const COUNTRY = 'SA';
/** Less than this for Saudi Arabia means the file is not the real one (126 IPv6 rows, 11.2 million addresses). */
export const FLOORS = { v4Rows: 300, v6Rows: 60, v4Addresses: 5_000_000 };
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server', 'src', 'billing', 'saRanges.ts');

const fail = (why) => { throw new Error(`update-sa-ranges: ${why}`); };

/** "2.88.0.0" as an unsigned 32-bit number, or null. */
export function v4ToInt(s) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const b = m.slice(1).map(Number);
  if (b.some((x) => x > 255)) return null;
  return ((b[0] * 256 + b[1]) * 256 + b[2]) * 256 + b[3];
}
export const intToV4 = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');

/** An IPv6 address (no zone, no dotted tail: the registry writes neither) as a 128-bit BigInt, or null. */
export function v6ToBig(s) {
  const halves = s.toLowerCase().split('::');
  if (halves.length > 2) return null;
  const part = (h) => (h ? h.split(':') : []);
  const head = part(halves[0]);
  const tail = halves.length === 2 ? part(halves[1]) : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 2 ? fill < 1 : fill !== 0) return null;
  const all = [...head, ...Array(fill).fill('0'), ...tail];
  if (!all.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  return all.reduce((n, g) => (n << 16n) | BigInt(parseInt(g, 16)), 0n);
}

/** Sorted, with ranges that overlap or touch made one. `one` is 1 or 1n. */
export function merge(ranges, one) {
  const sorted = [...ranges].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const out = [];
  for (const [start, end] of sorted) {
    const last = out[out.length - 1];
    if (last && start <= last[1] + one) { if (end > last[1]) last[1] = end; } else out.push([start, end]);
  }
  return out;
}

/**
 * Reads a delegated-extended file. Throws (never guesses) when it is not one: an HTML page, no header line, a
 * record count that does not match the header (a file cut short), or a line for the country that cannot be read.
 * IPv4 ranges are [first, last] numbers; IPv6 ranges are [first, last] of the upper 64 bits (BigInt).
 */
export function parseDelegated(text, country = COUNTRY) {
  if (typeof text !== 'string' || !text.trim()) fail('the file is empty');
  if (/^\s*</.test(text) || /<html[\s>]/i.test(text.slice(0, 2000))) fail('the file is an HTML page, not the registry file');
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const head = lines[0]?.split('|') ?? [];
  // version|registry|serial|records|startdate|enddate|UTCoffset
  if (!/^2(\.\d+)?$/.test(head[0] ?? '') || head[1] !== 'ripencc' || !/^\d{6,12}$/.test(head[2] ?? '') || !/^\d+$/.test(head[3] ?? '') || !/^\d{8}$/.test(head[5] ?? '')) {
    fail(`the first line is not a RIPE NCC header: "${(lines[0] ?? '').slice(0, 80)}"`);
  }
  const v4 = [];
  const v6 = [];
  let records = 0;
  let v4Rows = 0;
  let v6Rows = 0;
  for (const line of lines.slice(1)) {
    const f = line.split('|');
    if (f[5] === 'summary') continue;
    if (f.length < 7) fail(`a line has too few fields: "${line.slice(0, 80)}"`);
    records++;
    if (f[0] !== 'ripencc' || f[1] !== country) continue;
    if (f[6] !== 'allocated' && f[6] !== 'assigned') continue;
    if (f[2] === 'ipv4') {
      const start = v4ToInt(f[3]);
      const count = /^\d+$/.test(f[4]) ? Number(f[4]) : 0;
      if (start === null || count < 1 || start + count > 2 ** 32) fail(`cannot read this IPv4 line: "${line}"`);
      v4.push([start, start + count - 1]);
      v4Rows++;
    } else if (f[2] === 'ipv6') {
      const prefix = v6ToBig(f[3]);
      const len = /^\d+$/.test(f[4]) ? Number(f[4]) : 0;
      // the registries hand out /48 and shorter; a longer prefix than /64 would not fit the upper-64-bit list
      if (prefix === null || len < 8 || len > 64) fail(`cannot read this IPv6 line: "${line}"`);
      const start = prefix >> 64n;
      const size = 1n << BigInt(64 - len);
      if ((prefix & ((1n << BigInt(128 - len)) - 1n)) !== 0n) fail(`this IPv6 prefix has bits after its length: "${line}"`);
      v6.push([start, start + size - 1n]);
      v6Rows++;
    }
  }
  if (records !== Number(head[3])) fail(`the header says ${head[3]} records, the file has ${records}: cut short?`);
  const mergedV4 = merge(v4, 1);
  return {
    serial: head[2], endDate: head[5], records, v4Rows, v6Rows,
    v4: mergedV4, v6: merge(v6, 1n),
    v4Addresses: mergedV4.reduce((n, [a, b]) => n + (b - a + 1), 0),
  };
}

/** Throws when the parsed file has too little for the country to be the real list. */
export function checkFloors(p, floors = FLOORS) {
  if (p.v4Rows < floors.v4Rows) fail(`only ${p.v4Rows} IPv4 rows for ${COUNTRY} (floor ${floors.v4Rows})`);
  if (p.v6Rows < floors.v6Rows) fail(`only ${p.v6Rows} IPv6 rows for ${COUNTRY} (floor ${floors.v6Rows})`);
  if (p.v4Addresses < floors.v4Addresses) fail(`only ${p.v4Addresses} IPv4 addresses for ${COUNTRY} (floor ${floors.v4Addresses})`);
  return p;
}

const hex8 = (n) => `0x${n.toString(16).padStart(8, '0')}`;
const hex16 = (n) => n.toString(16).padStart(16, '0');
const groups = (n) => [48n, 32n, 16n, 0n].map((s) => ((n >> s) & 0xffffn).toString(16)).join(':');

/** The TypeScript module the server carries. The same file in gives the same text out. */
export function render(p, source = SOURCE_URL) {
  const day = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  return `// GENERATED by scripts/update-sa-ranges.mjs. Do not edit by hand: run the script (docs/SELF-HOSTING.md, "Prices in Saudi riyals").
// Source: ${source}
// File date ${day(p.endDate)} (serial ${p.serial}), ${p.records} records in the file.
// Rows for ${COUNTRY} (allocated or assigned): ${p.v4Rows} IPv4, ${p.v6Rows} IPv6.
// After merging: ${p.v4.length} IPv4 ranges (${p.v4Addresses} addresses), ${p.v6.length} IPv6 ranges.

export const SA_RANGES_META = {
  source: '${source}',
  serial: '${p.serial}',
  endDate: '${p.endDate}',
  v4Rows: ${p.v4Rows},
  v6Rows: ${p.v6Rows},
  v4Ranges: ${p.v4.length},
  v6Ranges: ${p.v6.length},
  v4Addresses: ${p.v4Addresses},
} as const;

/** IPv4: [first, last] address as unsigned 32-bit numbers. Sorted; no two overlap or touch. */
export const SA_V4: readonly (readonly [number, number])[] = [
${p.v4.map(([a, b]) => `  [${hex8(a)}, ${hex8(b)}], // ${intToV4(a)} - ${intToV4(b)}`).join('\n')}
];

/** IPv6: [first, last] of the address's upper 64 bits, 16 hex digits each. Sorted; no two overlap or touch. */
export const SA_V6: readonly (readonly [string, string])[] = [
${p.v6.map(([a, b]) => `  ['${hex16(a)}', '${hex16(b)}'], // ${groups(a)}:: - ${groups(b)}:ffff:ffff:ffff:ffff`).join('\n')}
];
`;
}

async function download(url) {
  if (!url.startsWith('https://')) fail('the source must be https');
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000), redirect: 'error' });
  if (!res.ok) fail(`the registry answered ${res.status}`);
  const type = res.headers.get('content-type') ?? '';
  if (/html/i.test(type)) fail(`the registry answered with ${type}, not plain text`);
  return res.text();
}

async function main() {
  const file = process.argv[2];
  const text = file ? await readFile(file, 'utf8') : await download(SOURCE_URL);
  const parsed = checkFloors(parseDelegated(text));
  await writeFile(OUT, render(parsed));
  console.log(`wrote ${path.relative(process.cwd(), OUT)}: serial ${parsed.serial}; ${parsed.v4Rows} IPv4 rows -> ${parsed.v4.length} ranges (${parsed.v4Addresses} addresses); ${parsed.v6Rows} IPv6 rows -> ${parsed.v6.length} ranges`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
