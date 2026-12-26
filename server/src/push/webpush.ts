// The Web Push protocol, with Node's own crypto: no library. Two parts, each from its RFC, each checked against the
// RFC's worked example (webpush.test.ts):
//  - the message is encrypted for the one browser that subscribed (RFC 8291, "aes128gcm" content coding of RFC 8188):
//    the push service in between (Google, Apple, Mozilla, Microsoft) carries bytes it cannot read;
//  - the request is signed with our VAPID key (RFC 8292): the push service knows it comes from the server whose public
//    key the browser was given when it subscribed, and refuses anyone else.
// The keys come from SHAWARMA_PUSH_PUBLIC_KEY / SHAWARMA_PUSH_PRIVATE_KEY (push/config.ts): base64url, the public key
// the 65-byte uncompressed P-256 point, the private key its 32-byte scalar. `generateVapidKeys` makes a pair (the CLI's
// `push-keys`).
import { createCipheriv, createDecipheriv, createECDH, createHmac, createPrivateKey, randomBytes, sign, type KeyObject } from 'node:crypto';

/** The record size we write: one record holds the whole message. */
export const RECORD_SIZE = 4096;
/** The longest message we encrypt (bytes): it must fit one record with its delimiter and tag. */
export const MAX_PAYLOAD = 3000;
/** How long a VAPID token lives (RFC 8292 allows up to 24 hours). */
export const VAPID_TTL_SEC = 12 * 3600;

const hmac = (key: Buffer, data: Buffer) => createHmac('sha256', key).update(data).digest();
const b64u = (s: string) => Buffer.from(s, 'base64url');
const ONE = Buffer.from([1]);
const ZERO = Buffer.from([0]);

/** A browser's subscription keys, as PushSubscription.toJSON() gives them (base64url). */
export interface SubscriptionKeys { p256dh: string; auth: string }

function uaKeys(keys: SubscriptionKeys): { uaPublic: Buffer; auth: Buffer } {
  const uaPublic = b64u(keys.p256dh);
  const auth = b64u(keys.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) throw new Error('p256dh is not an uncompressed P-256 point');
  if (auth.length !== 16) throw new Error('auth is not a 16-byte secret');
  return { uaPublic, auth };
}

/** The content key and nonce of RFC 8291 section 3.4 (the key schedule), from the shared secret and the salt. */
function keySchedule(ecdhSecret: Buffer, auth: Buffer, uaPublic: Buffer, asPublic: Buffer, salt: Buffer): { cek: Buffer; nonce: Buffer } {
  const prkKey = hmac(auth, ecdhSecret);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info'), ZERO, uaPublic, asPublic]);
  const ikm = hmac(prkKey, Buffer.concat([keyInfo, ONE]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm'), ZERO, ONE])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce'), ZERO, ONE])).subarray(0, 12);
  return { cek, nonce };
}

/**
 * The request body for one push message to one browser: salt, record size, our one-time public key, then the one
 * record (the message, the last-record delimiter 0x02, AES-128-GCM with its tag). `fixed` is for the RFC's test vector
 * only: a real message always gets a fresh salt and a fresh one-time key pair.
 */
export function encryptPayload(plaintext: Buffer, keys: SubscriptionKeys, fixed: { salt?: Buffer; serverPrivate?: Buffer } = {}): Buffer {
  if (plaintext.length > MAX_PAYLOAD) throw new Error('push message too long');
  const { uaPublic, auth } = uaKeys(keys);
  const ecdh = createECDH('prime256v1');
  if (fixed.serverPrivate) ecdh.setPrivateKey(fixed.serverPrivate); else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(uaPublic);
  const salt = fixed.salt ?? randomBytes(16);
  const { cek, nonce } = keySchedule(secret, auth, uaPublic, asPublic, salt);
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header[20] = asPublic.length;
  return Buffer.concat([header, asPublic, body]);
}

/** The browser's side of encryptPayload, for tests (a browser does this itself). */
export function decryptForTest(body: Buffer, uaPrivate: Buffer, auth: Buffer): Buffer {
  const salt = body.subarray(0, 16);
  const idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(uaPrivate);
  const { cek, nonce } = keySchedule(ecdh.computeSecret(asPublic), auth, ecdh.getPublicKey(), asPublic, salt);
  const rec = body.subarray(21 + idlen);
  const d = createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(rec.subarray(rec.length - 16));
  const padded = Buffer.concat([d.update(rec.subarray(0, rec.length - 16)), d.final()]);
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end -= 1;
  if (padded[end] !== 2) throw new Error('not a last record');
  return padded.subarray(0, end);
}

/** Our VAPID key pair, read and checked. */
export interface VapidKeys { publicKey: string; publicRaw: Buffer; key: KeyObject }

/** A new VAPID key pair (base64url), for SHAWARMA_PUSH_PUBLIC_KEY and SHAWARMA_PUSH_PRIVATE_KEY. */
export function generateVapidKeys(): { publicKey: string; privateKey: string } {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  // the scalar comes without its leading zero bytes; the key is always written as 32 bytes
  const d = ecdh.getPrivateKey();
  const d32 = Buffer.concat([Buffer.alloc(32 - d.length), d]);
  return { publicKey: ecdh.getPublicKey().toString('base64url'), privateKey: d32.toString('base64url') };
}

/** The key pair from its two base64url strings; null when either is missing, malformed, or they do not belong together. */
export function parseVapidKeys(raw: { publicKey?: string | undefined; privateKey?: string | undefined }): VapidKeys | null {
  const pub = raw.publicKey?.trim() ?? '';
  const priv = raw.privateKey?.trim() ?? '';
  if (!/^[\w-]+$/.test(pub) || !/^[\w-]+$/.test(priv)) return null;
  const publicRaw = b64u(pub);
  const d = b64u(priv);
  if (publicRaw.length !== 65 || publicRaw[0] !== 0x04 || d.length !== 32) return null;
  try {
    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(d);
    if (!ecdh.getPublicKey().equals(publicRaw)) return null;
    const key = createPrivateKey({
      key: { kty: 'EC', crv: 'P-256', d: d.toString('base64url'), x: publicRaw.subarray(1, 33).toString('base64url'), y: publicRaw.subarray(33).toString('base64url') },
      format: 'jwk',
    });
    return { publicKey: publicRaw.toString('base64url'), publicRaw, key };
  } catch {
    return null;
  }
}

const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');

/** The token's signed part: header and claims, in the order RFC 8292's example writes them. */
export function vapidSigningInput(aud: string, exp: number, sub: string): string {
  return `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud, exp, sub })}`;
}

/** An ES256 JWT for one push service (`aud`: its origin), valid until `exp` (seconds). */
export function vapidJwt(aud: string, exp: number, sub: string, keys: VapidKeys): string {
  const input = vapidSigningInput(aud, exp, sub);
  const sig = sign('sha256', Buffer.from(input), { key: keys.key, dsaEncoding: 'ieee-p1363' });
  return `${input}.${sig.toString('base64url')}`;
}

/** The Authorization header of a push request to `endpoint` (RFC 8292 section 3). */
export function vapidAuthorization(endpoint: string, keys: VapidKeys, sub: string, now = new Date()): string {
  const exp = Math.floor(now.getTime() / 1000) + VAPID_TTL_SEC;
  return `vapid t=${vapidJwt(new URL(endpoint).origin, exp, sub, keys)}, k=${keys.publicKey}`;
}
