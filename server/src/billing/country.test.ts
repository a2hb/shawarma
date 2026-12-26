// countryOf: is this address inside a range registered to Saudi Arabia (billing/country.ts, the list in
// billing/saRanges.ts). The search is tested on a small table; the bundled list is checked for its shape.
import { describe, expect, test } from 'vitest';
import { countryOf, makeCountryLookup } from './country';
import { SA_RANGES_META, SA_V4, SA_V6 } from './saRanges';

const n = (a: number, b: number, c: number, d: number) => ((a * 256 + b) * 256 + c) * 256 + d;
// 10.0.1.0-10.0.1.255, 10.0.3.0-10.0.3.0 (one address), 200.0.0.0-200.255.255.255, and the very first and last address
const look = makeCountryLookup(
  [[0, 0], [n(10, 0, 1, 0), n(10, 0, 1, 255)], [n(10, 0, 3, 0), n(10, 0, 3, 0)], [n(200, 0, 0, 0), n(200, 255, 255, 255)], [4294967295, 4294967295]],
  [['2001067c03e80000', '2001067c03e9ffff'], ['2a02cb8000000000', '2a02cb80ffffffff']],
);

describe('the range search', () => {
  test('IPv4: the first and last address of a range are in; one before and one after are out', () => {
    expect(look('10.0.1.0')).toBe('SA');
    expect(look('10.0.1.255')).toBe('SA');
    expect(look('10.0.1.77')).toBe('SA');
    expect(look('10.0.0.255')).toBeNull();
    expect(look('10.0.2.0')).toBeNull();
    expect(look('10.0.3.0')).toBe('SA');
    expect(look('10.0.2.255')).toBeNull();
    expect(look('10.0.3.1')).toBeNull();
    expect(look('200.0.0.0')).toBe('SA');
    expect(look('200.255.255.255')).toBe('SA');
    expect(look('199.255.255.255')).toBeNull();
    expect(look('201.0.0.0')).toBeNull();
  });
  test('IPv4: the ends of the address space', () => {
    expect(look('0.0.0.0')).toBe('SA');
    expect(look('0.0.0.1')).toBeNull();
    expect(look('255.255.255.255')).toBe('SA');
    expect(look('255.255.255.254')).toBeNull();
    expect(look('128.0.0.0')).toBeNull();
  });
  test('IPv6: the first and last address of a range are in; one before and one after are out', () => {
    expect(look('2a02:cb80::')).toBe('SA');
    expect(look('2a02:cb80::1')).toBe('SA');
    expect(look('2a02:cb80:ffff:ffff:ffff:ffff:ffff:ffff')).toBe('SA');
    expect(look('2A02:CB80:1234:5678:9abc:def0:1:2')).toBe('SA');
    expect(look('2a02:cb7f:ffff:ffff:ffff:ffff:ffff:ffff')).toBeNull();
    expect(look('2a02:cb81::')).toBeNull();
    expect(look('2001:67c:3e8::')).toBe('SA');
    expect(look('2001:67c:3e9:ffff:ffff:ffff:ffff:ffff')).toBe('SA');
    expect(look('2001:67c:3e7:ffff:ffff:ffff:ffff:ffff')).toBeNull();
    expect(look('2001:67c:3ea::')).toBeNull();
    expect(look('2a02:cb80::1%eth0'), 'a zone name is not part of the address').toBe('SA');
  });
  test('an IPv4 address written as IPv6 (how a dual-stack socket reports it) is looked up as IPv4', () => {
    expect(look('::ffff:10.0.1.5')).toBe('SA');
    expect(look('::FFFF:10.0.1.5')).toBe('SA');
    expect(look('::ffff:a00:105'), 'the same address in hex groups').toBe('SA');
    expect(look('0:0:0:0:0:ffff:10.0.1.5')).toBe('SA');
    expect(look('::ffff:10.0.2.5')).toBeNull();
    // only the mapped form: other IPv6 addresses that end in the same bits are IPv6 addresses
    expect(look('::10.0.1.5')).toBeNull();
    expect(look('64:ff9b::10.0.1.5')).toBeNull();
  });
  test('anything that is not one address: null, never an error', () => {
    for (const bad of ['', ' ', 'unknown', 'SA', 'localhost', '10.0.1', '10.0.1.5.6', '10.0.1.256', '10.0.1.5/24', '010.0.1.5', '10.0.1.5, 10.0.1.6', '10.0.1.5:443',
      '[2a02:cb80::1]', '2a02:cb80::/32', '2a02:cb80:::1', '2a02:cb80::1::2', 'gggg::1', '::ffff:999.0.1.5', '2a02:cb80:0:0::/64', '-1', '167772421', '0x0a000105', '１０.0.1.5',
      '10.0.1.5\n10.0.1.6', 'a'.repeat(5000)]) {
      expect(look(bad), JSON.stringify(bad.slice(0, 40))).toBeNull();
    }
    for (const bad of [undefined, null, 42, {}, ['10.0.1.5']]) expect(look(bad as never)).toBeNull();
  });
  test('spaces around an address are not part of it', () => {
    expect(look(' 10.0.1.5 ')).toBe('SA');
  });
  test('an empty list answers null for everything', () => {
    const none = makeCountryLookup([], []);
    expect(none('10.0.1.5')).toBeNull();
    expect(none('2a02:cb80::1')).toBeNull();
  });
});

describe('the bundled list (billing/saRanges.ts)', () => {
  test('is sorted, with no two ranges that overlap or touch, and the counts its header says', () => {
    expect(SA_V4).toHaveLength(SA_RANGES_META.v4Ranges);
    expect(SA_V6).toHaveLength(SA_RANGES_META.v6Ranges);
    let addresses = 0;
    SA_V4.forEach(([a, b], i) => {
      expect(Number.isInteger(a) && Number.isInteger(b) && a >= 0 && b <= 4294967295 && a <= b, `row ${i}`).toBe(true);
      if (i) expect(a, `row ${i} starts after row ${i - 1} ends, with a gap`).toBeGreaterThan(SA_V4[i - 1][1] + 1);
      addresses += b - a + 1;
    });
    expect(addresses).toBe(SA_RANGES_META.v4Addresses);
    SA_V6.forEach(([a, b], i) => {
      expect(/^[0-9a-f]{16}$/.test(a) && /^[0-9a-f]{16}$/.test(b) && a <= b, `row ${i}`).toBe(true);
      if (i) expect(BigInt(`0x${a}`) > BigInt(`0x${SA_V6[i - 1][1]}`) + 1n, `row ${i}`).toBe(true);
    });
  });
  test('is big enough to be the real list, and comes from the registry', () => {
    expect(SA_RANGES_META.source).toBe('https://ftp.ripe.net/pub/stats/ripencc/delegated-ripencc-extended-latest');
    expect(SA_RANGES_META.endDate).toMatch(/^20\d{6}$/);
    expect(SA_RANGES_META.v4Rows).toBeGreaterThanOrEqual(300);
    expect(SA_RANGES_META.v6Rows).toBeGreaterThanOrEqual(60);
    expect(SA_RANGES_META.v4Addresses).toBeGreaterThanOrEqual(5_000_000);
  });
  test('addresses of Saudi networks are in; private, loopback, test and well-known foreign addresses are not', () => {
    // 2.88.0.0/14 (registered 2010) is the address the hosted e2e uses for "a visitor in Saudi Arabia"
    for (const sa of ['2.88.0.1', '2.91.255.255', '::ffff:2.88.0.1']) expect(countryOf(sa), sa).toBe('SA');
    for (const other of ['127.0.0.1', '::1', '::', '0.0.0.0', '10.1.2.3', '172.16.0.1', '192.168.1.10', '169.254.1.1', '100.64.0.1', '192.0.2.1', '198.51.100.7', '203.0.113.9',
      '224.0.0.1', '255.255.255.255', 'fe80::1', 'fc00::1', 'fd12:3456::1', '2001:db8::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:192.168.1.10',
      '8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '2001:4860:4860::8888', 'unknown', '']) {
      expect(countryOf(other), other).toBeNull();
    }
  });
  test('a lookup is a search, not a walk: a list 64 times longer costs about the same', () => {
    // measured against itself on the same machine, not against a clock. A search over 64x the ranges takes ~6 more
    // steps; a walk would take 64x as long.
    const run = (lookup: (ip: string) => 'SA' | null, n: number) => {
      const t0 = performance.now();
      let hits = 0;
      for (let i = 0; i < n; i++) {
        if (lookup(`${i % 223 + 1}.${(i >> 4) % 256}.${i % 256}.7`)) hits++;
        if (lookup(`2a02:${(i % 65536).toString(16)}:${(i % 4096).toString(16)}::1`)) hits++;
      }
      return { ms: performance.now() - t0, hits };
    };
    const many = 64 * SA_V4.length;
    const hex = (n: number) => n.toString(16).padStart(16, '0');
    const long = makeCountryLookup(
      Array.from({ length: many }, (_, k) => [k * 100, k * 100 + 9] as const),
      Array.from({ length: many }, (_, k) => [hex(k * 100), hex(k * 100 + 9)] as const),
    );
    run(countryOf, 5_000);
    run(long, 5_000);   // both warmed up first
    const real = run(countryOf, 100_000);
    const longer = run(long, 100_000);
    expect(real.hits).toBeGreaterThan(0);
    expect(longer.ms).toBeLessThan(4 * real.ms + 50);
  });
});
