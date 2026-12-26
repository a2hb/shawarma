// Which country an internet address is registered to, from a list the server carries. Only one country is
// known: Saudi Arabia (billing/saRanges.ts, written by scripts/update-sa-ranges.mjs from the public file of the
// RIPE NCC registry). Used for one thing: who is offered the riyal prices (billing/localPrice.ts).
//
// What it is not: a location. The list says where the holder of a block of addresses is registered. Someone in Saudi
// Arabia on a VPN, on a foreign SIM, or on a network whose addresses are registered elsewhere gets null (dollars).
import { isIP } from 'node:net';
import { SA_V4, SA_V6 } from './saRanges';

/** The index of the range that holds x, by binary search over sorted ranges that do not overlap; -1: none. */
function find<T extends number | bigint>(starts: readonly T[], ends: readonly T[], x: T): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (x < starts[mid]) hi = mid - 1;
    else if (x > ends[mid]) lo = mid + 1;
    else return mid;
  }
  return -1;
}

const v4Number = (s: string): number => s.split('.').reduce((n, part) => n * 256 + Number(part), 0);

/** The 8 groups of an IPv6 address that node:net already accepted (no zone). */
function v6Groups(addr: string): number[] | null {
  let s = addr.toLowerCase();
  const tail = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (tail) {
    const b = tail.slice(1).map(Number);
    s = `${s.slice(0, tail.index)}${((b[0] << 8) | b[1]).toString(16)}:${((b[2] << 8) | b[3]).toString(16)}`;
  }
  const halves = s.split('::');
  const part = (h: string | undefined) => (h ? h.split(':') : []);
  const head = part(halves[0]);
  const end = part(halves[1]);
  const groups = [...head, ...Array<string>(Math.max(0, 8 - head.length - end.length)).fill('0'), ...end].map((g) => parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => g >= 0 && g <= 0xffff) ? groups : null;
}

/**
 * A lookup over a list: 'SA' when the address is inside a range, else null. IPv4 ranges are [first, last]
 * numbers; IPv6 ranges are [first, last] of the upper 64 bits as 16 hex digits. Both sorted, with no overlap.
 * An IPv4 address written as IPv6 (::ffff:1.2.3.4, how a dual-stack socket reports it) is looked up as IPv4.
 * Anything that is not exactly one address is null: never an error, never a guess.
 */
export function makeCountryLookup(v4: readonly (readonly [number, number])[], v6: readonly (readonly [string, string])[]): (ip: string) => 'SA' | null {
  const v4Starts = v4.map((r) => r[0]);
  const v4Ends = v4.map((r) => r[1]);
  const v6Starts = v6.map((r) => BigInt(`0x${r[0]}`));
  const v6Ends = v6.map((r) => BigInt(`0x${r[1]}`));
  const inV4 = (n: number) => (find(v4Starts, v4Ends, n) >= 0 ? 'SA' as const : null);
  return (ip) => {
    if (typeof ip !== 'string' || ip.length > 64) return null;
    const addr = ip.trim();
    if (isIP(addr) === 4) return inV4(v4Number(addr));
    // a zone ("%eth0") names the interface of a link-local address; it is not part of the address
    const bare = addr.split('%')[0];
    if (isIP(bare) !== 6) return null;
    const g = v6Groups(bare);
    if (!g) return null;
    if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) return inV4(g[6] * 65536 + g[7]);
    const upper = (BigInt(g[0]) << 48n) | (BigInt(g[1]) << 32n) | (BigInt(g[2]) << 16n) | BigInt(g[3]);
    return find(v6Starts, v6Ends, upper) >= 0 ? 'SA' : null;
  };
}

/** 'SA' when the address is in a range registered to Saudi Arabia (the bundled list), else null. */
export const countryOf = makeCountryLookup(SA_V4, SA_V6);
