// scripts/update-sa-ranges.mjs: the reader of the registry file behind the bundled list of Saudi address ranges
// (billing/saRanges.ts). A small file in the registry's own format; no network.
import { describe, expect, test } from 'vitest';
import { checkFloors, intToV4, merge, parseDelegated, render, v4ToInt, v6ToBig } from '../../../scripts/update-sa-ranges.mjs';

const rows = [
  'ripencc|SA|ipv4|2.88.0.0|131072|20100712|allocated|a1',
  'ripencc|SA|ipv4|2.90.0.0|131072|20100712|allocated|a1',          // touches the row above: one range
  'ripencc|SA|ipv4|5.42.224.0|8192|20120601|allocated|a2',
  'ripencc|SA|ipv4|193.47.100.0|768|19990101|assigned|a3',           // a count that is not a power of two
  'ripencc|SA|ipv6|2a02:cb80::|32|20100101|allocated|a1',
  'ripencc|SA|ipv6|2001:67c:3e8::|48|20110101|assigned|a4',
  'ripencc|SA|ipv6|2001:67c:3e9::|48|20110101|assigned|a4',          // touches the row above: one range
  'ripencc|SA|asn|25019|1|19990101|allocated|a1',                    // not an address
  'ripencc|AE|ipv4|5.30.0.0|65536|20120101|allocated|b1',            // another country
  'ripencc|AE|ipv6|2a02:4780::|32|20120101|allocated|b1',
  'ripencc||ipv4|5.43.0.0|65536||available|',                        // nobody holds it
  'ripencc||ipv6|2a02:cb81::|32||reserved|',
  'ripencc|SA|ipv4|5.44.0.0|256|20120101|reserved|a9',               // held back, not handed out
];
const file = (body: string[], count = body.length) => [
  '# a comment line',
  `2|ripencc|1794265199|${count}|19700101|20261109|+0100`,
  'ripencc|*|ipv4|*|9|summary',
  'ripencc|*|asn|*|1|summary',
  'ripencc|*|ipv6|*|5|summary',
  ...body, '',
].join('\n');

describe('reading the registry file', () => {
  test('the rows for Saudi Arabia that are handed out, merged and sorted; nothing of another country', () => {
    const p = parseDelegated(file(rows));
    expect(p).toMatchObject({ serial: '1794265199', endDate: '20261109', records: rows.length, v4Rows: 4, v6Rows: 3 });
    expect(p.v4.map(([a, b]) => `${intToV4(a)}-${intToV4(b)}`)).toEqual(['2.88.0.0-2.91.255.255', '5.42.224.0-5.42.255.255', '193.47.100.0-193.47.102.255']);
    expect(p.v4Addresses).toBe(262144 + 8192 + 768);
    expect(p.v6.map(([a, b]) => `${a.toString(16)}-${b.toString(16)}`)).toEqual(['2001067c03e80000-2001067c03e9ffff', '2a02cb8000000000-2a02cb80ffffffff']);
  });
  test('Windows line ends read the same', () => {
    expect(parseDelegated(file(rows).replace(/\n/g, '\r\n')).v4).toEqual(parseDelegated(file(rows)).v4);
  });
  test('an HTML page (an error page, a sign-in wall) is refused', () => {
    expect(() => parseDelegated('<!DOCTYPE html><html><body>503</body></html>')).toThrow(/HTML page/);
    expect(() => parseDelegated('\n  <html lang="en">')).toThrow(/HTML page/);
  });
  test('an empty file, a file with no header, and another registry are refused', () => {
    expect(() => parseDelegated('')).toThrow(/empty/);
    expect(() => parseDelegated(rows.join('\n'))).toThrow(/not a RIPE NCC header/);
    expect(() => parseDelegated(file(rows).replace('2|ripencc|', '2|arin|'))).toThrow(/not a RIPE NCC header/);
  });
  test('a file cut short (fewer records than its header says) is refused', () => {
    expect(() => parseDelegated(file(rows.slice(0, 5), rows.length))).toThrow(/header says 13 records, the file has 5/);
  });
  test('a Saudi row that cannot be read is refused, never skipped', () => {
    const bad = (row: string) => () => parseDelegated(file([...rows, row]));
    expect(bad('ripencc|SA|ipv4|2.88.0.999|256|20100712|allocated|a1')).toThrow(/cannot read this IPv4 line/);
    expect(bad('ripencc|SA|ipv4|255.255.255.0|512|20100712|allocated|a1')).toThrow(/cannot read this IPv4 line/);
    expect(bad('ripencc|SA|ipv4|2.88.0.0|0|20100712|allocated|a1')).toThrow(/cannot read this IPv4 line/);
    expect(bad('ripencc|SA|ipv6|2a02:zz::|32|20100101|allocated|a1')).toThrow(/cannot read this IPv6 line/);
    expect(bad('ripencc|SA|ipv6|2a02:cb80::|96|20100101|allocated|a1')).toThrow(/cannot read this IPv6 line/);
    expect(bad('ripencc|SA|ipv6|2a02:cb80:1::|32|20100101|allocated|a1')).toThrow(/bits after its length/);
    expect(bad('ripencc|SA|ipv4')).toThrow(/too few fields/);
  });
  test('too few rows for Saudi Arabia fails loudly (the floors)', () => {
    const p = parseDelegated(file(rows));
    expect(() => checkFloors(p)).toThrow(/only 4 IPv4 rows for SA \(floor 300\)/);
    expect(() => checkFloors(p, { v4Rows: 1, v6Rows: 10, v4Addresses: 1 })).toThrow(/only 3 IPv6 rows/);
    expect(() => checkFloors(p, { v4Rows: 1, v6Rows: 1, v4Addresses: 1_000_000 })).toThrow(/only 271104 IPv4 addresses/);
    expect(checkFloors(p, { v4Rows: 4, v6Rows: 3, v4Addresses: 271104 })).toBe(p);
  });
});

describe('the small parts', () => {
  test('addresses to numbers', () => {
    expect(v4ToInt('0.0.0.0')).toBe(0);
    expect(v4ToInt('255.255.255.255')).toBe(4294967295);
    expect(v4ToInt('2.88.0.0')).toBe(0x02580000);
    for (const bad of ['', '1.2.3', '1.2.3.4.5', '256.1.1.1', 'a.b.c.d', '1.2.3.4/24']) expect(v4ToInt(bad)).toBeNull();
    expect(v6ToBig('2a02:cb80::')).toBe(0x2a02cb80n << 96n);
    expect(v6ToBig('::1')).toBe(1n);
    for (const bad of ['', '2a02::cb80::', '1:2:3', 'g::', '1:2:3:4:5:6:7:8:9']) expect(v6ToBig(bad)).toBeNull();
  });
  test('merge: overlapping and touching ranges become one; a gap of one address stays a gap', () => {
    expect(merge([[10, 20], [0, 5], [21, 30], [15, 18], [32, 40]], 1)).toEqual([[0, 5], [10, 30], [32, 40]]);
    expect(merge([[5n, 9n], [0n, 4n]], 1n)).toEqual([[0n, 9n]]);
  });
});

describe('the module it writes', () => {
  test('names the source, the file date and the counts; the same file gives the same text', () => {
    const p = parseDelegated(file(rows));
    const out = render(p);
    expect(out).toBe(render(parseDelegated(file(rows))));
    expect(out).toContain('// Source: https://ftp.ripe.net/pub/stats/ripencc/delegated-ripencc-extended-latest');
    expect(out).toContain('// File date 2026-11-09 (serial 1794265199)');
    expect(out).toContain('// Rows for SA (allocated or assigned): 4 IPv4, 3 IPv6.');
    expect(out).toContain('// After merging: 3 IPv4 ranges (271104 addresses), 2 IPv6 ranges.');
    expect(out).toContain('  [0x02580000, 0x025bffff], // 2.88.0.0 - 2.91.255.255');
    expect(out).toContain("  ['2a02cb8000000000', '2a02cb80ffffffff'], // 2a02:cb80:0:0:: - 2a02:cb80:ffff:ffff:ffff:ffff:ffff:ffff");
  });
});
