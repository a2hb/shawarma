// Rate keys by network: one IPv6 host usually holds a whole /64, so per-IP limits count the /64, not each address in
// it; IPv4 and IPv4-mapped IPv6 stay one address. clientAddress keeps the exact address.
import { Hono } from 'hono';
import { expect, test } from 'vitest';
import { clientAddress, clientIp, rateNetwork } from './limits';

test('an IPv6 address counts as its /64; IPv4 and IPv4-mapped addresses as themselves', () => {
  expect(rateNetwork('2001:db8:c016:ae01::1')).toBe('2001:db8:c016:ae01::/64');
  expect(rateNetwork('2001:db8:c016:ae01:dead:beef:1:2')).toBe('2001:db8:c016:ae01::/64');
  expect(rateNetwork('2001:0DB8:C016:AE01:0:0:0:9')).toBe('2001:db8:c016:ae01::/64');
  expect(rateNetwork('2001:db8::1')).toBe('2001:db8:0:0::/64');
  expect(rateNetwork('::1')).toBe('0:0:0:0::/64');
  expect(rateNetwork('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
  expect(rateNetwork('2001:db8:1:2:3:4:192.0.2.1')).toBe('2001:db8:1:2::/64');
  expect(rateNetwork('203.0.113.7')).toBe('203.0.113.7');
  expect(rateNetwork('::ffff:203.0.113.7')).toBe('203.0.113.7');
  expect(rateNetwork('unknown')).toBe('unknown');
  expect(rateNetwork('not:an:address:zz')).toBe('not:an:address:zz');
});

test('clientIp (the rate key) gives the /64; clientAddress the exact address', async () => {
  const app = new Hono();
  app.get('/', (c) => c.json({ ip: clientIp(c, { TRUST_PROXY: '1' }), addr: clientAddress(c, { TRUST_PROXY: '1' }) }));
  const r = await app.request('/', { headers: { 'x-forwarded-for': '2001:db8:c016:ae01::77, 10.0.0.1' } });
  expect(await r.json()).toEqual({ ip: '2001:db8:c016:ae01::/64', addr: '2001:db8:c016:ae01::77' });
});
