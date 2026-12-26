// The Web Push protocol with Node's own crypto: the message encryption of RFC 8291 (aes128gcm, RFC 8188) checked
// against the RFC's own worked example, and the VAPID header of RFC 8292 against the RFC's example token.
import { createECDH, createPublicKey, verify } from 'node:crypto';
import { expect, test } from 'vitest';
import { decryptForTest, encryptPayload, generateVapidKeys, parseVapidKeys, vapidAuthorization, vapidJwt, vapidSigningInput } from './webpush';

const b = (s: string) => Buffer.from(s, 'base64url');

// RFC 8291 section 5 / appendix A: "When I grow up, I want to be a watermelon"
const RFC8291 = {
  plaintext: 'When I grow up, I want to be a watermelon',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  body: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

test('RFC 8291: the worked example encrypts to the exact bytes the RFC gives', () => {
  const out = encryptPayload(Buffer.from(RFC8291.plaintext), { p256dh: RFC8291.uaPublic, auth: RFC8291.auth },
    { salt: b(RFC8291.salt), serverPrivate: b(RFC8291.asPrivate) });
  expect(out.toString('base64url')).toBe(RFC8291.body);
});

test('RFC 8291: the header is salt, record size 4096, and the 65-byte server key', () => {
  const out = encryptPayload(Buffer.from('x'), { p256dh: RFC8291.uaPublic, auth: RFC8291.auth });
  expect(out.readUInt32BE(16)).toBe(4096);
  expect(out[20]).toBe(65);
  expect(out[21]).toBe(0x04);
  expect(out.length).toBe(16 + 4 + 1 + 65 + 1 + 1 + 16);   // one byte, the delimiter, the tag
});

test('RFC 8291: a fresh message (random salt and key) is read back by the browser side, and never twice the same', () => {
  const ua = createECDH('prime256v1');
  ua.generateKeys();
  const auth = Buffer.alloc(16, 7);
  const sub = { p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') };
  const a = encryptPayload(Buffer.from('{"title":"hi"}'), sub);
  const c = encryptPayload(Buffer.from('{"title":"hi"}'), sub);
  expect(a.equals(c)).toBe(false);
  expect(decryptForTest(a, ua.getPrivateKey(), auth).toString()).toBe('{"title":"hi"}');
  // the RFC's own message, read with the RFC's browser keys
  expect(decryptForTest(b(RFC8291.body), b(RFC8291.uaPrivate), b(RFC8291.auth)).toString()).toBe(RFC8291.plaintext);
});

test('RFC 8291: keys that are not a P-256 point or a 16-byte secret are refused', () => {
  expect(() => encryptPayload(Buffer.from('x'), { p256dh: 'AAAA', auth: RFC8291.auth })).toThrow();
  expect(() => encryptPayload(Buffer.from('x'), { p256dh: RFC8291.uaPublic, auth: 'AAAA' })).toThrow();
  expect(() => encryptPayload(Buffer.alloc(4000), { p256dh: RFC8291.uaPublic, auth: RFC8291.auth })).toThrow(/too long/);
});

// RFC 8292 section 2.4 / 3.1
const RFC8292 = {
  publicKey: 'BA1Hxzyi1RUM1b5wjxsn7nGxAszw2u61m164i3MrAIxHF6YK5h4SDYic-dRuU_RCPCfA5aq9ojSwk5Y2EmClBPs',
  jwt: 'eyJ0eXAiOiJKV1QiLCJhbGciOiJFUzI1NiJ9.eyJhdWQiOiJodHRwczovL3B1c2guZXhhbXBsZS5uZXQiLCJleHAiOjE0NTM1MjM3NjgsInN1YiI6Im1haWx0bzpwdXNoQGV4YW1wbGUuY29tIn0.i3CYb7t4xfxCDquptFOepC9GAu_HLGkMlMuCGSK2rpiUfnK9ojFwDXb1JrErtmysazNjjvW2L9OkSSHzvoD1oA',
};
const jwkOf = (raw: Buffer) => createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33, 65).toString('base64url') }, format: 'jwk' });

test('RFC 8292: the token\'s first two parts are the RFC\'s, and the RFC\'s signature checks with the same reading (raw r||s)', () => {
  const input = vapidSigningInput('https://push.example.net', 1453523768, 'mailto:push@example.com');
  expect(input).toBe(RFC8292.jwt.split('.').slice(0, 2).join('.'));
  const sig = b(RFC8292.jwt.split('.')[2]);
  expect(verify('sha256', Buffer.from(input), { key: jwkOf(b(RFC8292.publicKey)), dsaEncoding: 'ieee-p1363' }, sig)).toBe(true);
});

test('RFC 8292: our own token verifies with our public key; the header names it as vapid t=…, k=…', () => {
  const keys = parseVapidKeys(generateVapidKeys())!;
  const jwt = vapidJwt('https://fcm.googleapis.com', 1900000000, 'mailto:hello@example.com', keys);
  const [h, c, s] = jwt.split('.');
  expect(JSON.parse(b(h).toString())).toEqual({ typ: 'JWT', alg: 'ES256' });
  expect(JSON.parse(b(c).toString())).toEqual({ aud: 'https://fcm.googleapis.com', exp: 1900000000, sub: 'mailto:hello@example.com' });
  expect(b(s).length).toBe(64);
  expect(verify('sha256', Buffer.from(`${h}.${c}`), { key: jwkOf(keys.publicRaw), dsaEncoding: 'ieee-p1363' }, b(s))).toBe(true);
  const header = vapidAuthorization('https://fcm.googleapis.com/fcm/send/abc', keys, 'mailto:hello@example.com', new Date(1_800_000_000_000));
  expect(header).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/);
  // the token lives 12 hours at most (the RFC allows 24)
  const exp = JSON.parse(b(header.slice(8).split(',')[0].split('.')[1]).toString()).exp;
  expect(exp).toBe(1_800_000_000 + 12 * 3600);
});

test('VAPID keys: a matching pair is read; a missing, short or mismatched pair is none (the feature stays off)', () => {
  const k = generateVapidKeys();
  expect(parseVapidKeys(k)?.publicKey).toBe(k.publicKey);
  expect(parseVapidKeys({ publicKey: '', privateKey: '' })).toBeNull();
  expect(parseVapidKeys({ publicKey: k.publicKey, privateKey: undefined })).toBeNull();
  expect(parseVapidKeys({ publicKey: 'abc', privateKey: k.privateKey })).toBeNull();
  const other = generateVapidKeys();
  expect(parseVapidKeys({ publicKey: k.publicKey, privateKey: other.privateKey })).toBeNull();
  // the RFC 8291 server pair matches
  expect(parseVapidKeys({ publicKey: RFC8291.asPublic, privateKey: RFC8291.asPrivate })).not.toBeNull();
});

// One private key in 256 starts with a zero byte, and the key maker used to write it one byte short: the reader then
// refused the owner's fresh pair.
test('VAPID keys: every made pair is read back, also when the private key starts with a zero byte', () => {
  for (let i = 0; i < 3000; i++) {
    const k = generateVapidKeys();
    expect(Buffer.from(k.privateKey, 'base64url').length).toBe(32);
    expect(parseVapidKeys(k)).not.toBeNull();
  }
});
