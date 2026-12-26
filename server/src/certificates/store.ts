// The rights certificates (migration 100; the words: shared/certificate.ts). One is given for one version of a track
// when its files are taken: with every game pack and parts pack, or from Downloads. It carries the use of the plan the
// person is on at that moment (billing/entitlements.ts planGate), and keeps it, as the Terms say.
import { giveDefaultName } from '../shares/defaultName';
import { randomInt } from 'node:crypto';
import {
  CERTIFICATE_LETTERS, LEGAL_VERSIONS, soundCreditsNeeded, type Certificate, type CertificateAnswer, type RightsTier, type SoundCredit,
} from '@shawarma/shared';
import { planGate } from '../billing/entitlements';
import type { Db, Queryable } from '../db';

interface Row { id: string; owner_id: string; project_id: string; version_seq: number; track: string; tier: RightsTier; terms: string; credits: SoundCredit[]; show_name: boolean; issued_at: Date; nickname: string | null }

export function newCertificateId(): string {
  const four = () => Array.from({ length: 4 }, () => CERTIFICATE_LETTERS[randomInt(CERTIFICATE_LETTERS.length)]).join('');
  return `SH-${four()}-${four()}-${four()}`;
}

/** The version's number: a version id is "0012-<when>" (projects/store.ts). */
export const versionSeq = (versionId: string | null): number | null => { const n = parseInt(versionId ?? '', 10); return Number.isInteger(n) ? n : null; };

/** Only these fields leave the server: never the owner, the project, or a name nobody chose to show. */
const certificateOf = (r: Row): Certificate => ({
  id: r.id, track: r.track, version: r.version_seq, date: r.issued_at.toISOString().slice(0, 10), tier: r.tier, terms: r.terms,
  credits: r.credits, maker: r.show_name ? r.nickname : null,
});
const SELECT = 'select r.*, u.nickname from rights_certificates r join users u on u.id = r.owner_id';

/** The certificate of this version of the track, on the plan its owner has now. Asked again: the same one. */
export async function issueCertificate(db: Queryable, o: { ownerId: string; projectId: string; versionId: string; track: string; sounds: readonly string[]; now?: Date }): Promise<Certificate> {
  const now = o.now ?? new Date();
  const { use } = await planGate(db, o.ownerId, { projectId: o.projectId, now });
  const seq = versionSeq(o.versionId);
  if (seq === null) throw new Error('a certificate needs a saved version');
  const key = [o.projectId, seq, use, LEGAL_VERSIONS.terms, o.track];
  await db.query(
    `insert into rights_certificates (id, owner_id, project_id, version_seq, tier, terms, track, credits, issued_at) values ($6, $7, $1, $2, $3, $4, $5, $8, $9)
     on conflict (project_id, version_seq, tier, terms, track) do nothing`,
    [...key, newCertificateId(), o.ownerId, JSON.stringify(soundCreditsNeeded(o.sounds, 'hosted')), now]);
  return certificateOf((await db.query<Row>(`${SELECT} where r.project_id = $1 and r.version_seq = $2 and r.tier = $3 and r.terms = $4 and r.track = $5`, key)).rows[0]);
}

/** One payment opened the track (its own, or a game pass) and all of it was given back. */
const WITHDRAWN = `r.tier = 'track' and (
  exists (select 1 from track_purchases p where p.user_id = r.owner_id and p.project_id = r.project_id and p.refunded_at is not null)
  or exists (select 1 from pass_tracks t join pass_purchases p on p.id = t.pass_id where t.project_id = r.project_id and p.refunded_at is not null))
  and not exists (select 1 from track_purchases p where p.user_id = r.owner_id and p.project_id = r.project_id and p.refunded_at is null)
  and not exists (select 1 from pass_tracks t join pass_purchases p on p.id = t.pass_id where t.project_id = r.project_id and p.refunded_at is null)`;

/** What anyone may read by its id; null: no such certificate. `id` as certificateId() writes it. */
export async function readCertificate(db: Queryable, id: string): Promise<CertificateAnswer | null> {
  const r = (await db.query<Row & { withdrawn: boolean }>(`select x.*, u.nickname from (select r.*, (${WITHDRAWN}) as withdrawn from rights_certificates r where r.id = $1) x join users u on u.id = x.owner_id`, [id])).rows[0];
  if (!r) return null;
  return r.withdrawn ? { id: r.id, withdrawn: true } : certificateOf(r);
}

/** The owner's newest certificate of this track, with their own switch; null: none yet. */
export async function trackCertificate(db: Queryable, ownerId: string, projectId: string): Promise<(Certificate & { showName: boolean }) | null> {
  const r = (await db.query<Row>(`${SELECT} where r.owner_id = $1 and r.project_id = $2 order by r.issued_at desc, r.id limit 1`, [ownerId, projectId])).rows[0];
  return r ? { ...certificateOf(r), showName: r.show_name } : null;
}

/** Shows or hides the maker's public name on every certificate of this track. An account with no public name yet gets a made-up one, as at its first share. */
export async function showMaker(db: Db, ownerId: string, projectId: string, show: boolean): Promise<void> {
  if (show) await giveDefaultName(db, ownerId);
  await db.query('update rights_certificates set show_name = $3 where owner_id = $1 and project_id = $2', [ownerId, projectId, show]);
}

/** For "Export my data". */
export const certificatesOf = async (db: Queryable, ownerId: string): Promise<unknown[]> =>
  (await db.query('select id, track, version_seq as version, tier as plan, terms, show_name, issued_at from rights_certificates where owner_id = $1 order by issued_at', [ownerId])).rows;
