// The rights certificates: one for a version and a plan, what anyone may read by its number, and that nothing private is
// in it. The page and its JSON are asked through the real server (hosted mode).
import { expect, test } from 'vitest';
import { RIGHTS_TERMS } from '@shawarma/shared';
import { accountData } from '../accounts';
import { createUser, setSubscription } from '../billing/testing';
import { DEFAULT_NAME } from '../shares/defaultName';
import { useKit } from '../testkit';
import { certificatesOf, issueCertificate, readCertificate, showMaker, trackCertificate } from './store';

const kit = useKit();
async function trackOf(email: string, name = 'Tavern night') {
  const id = await createUser(kit().db, email);
  const slug = (await kit().store.create(id, name, 's("bd")')).id;
  const project = (await kit().store.info(id, slug)).id;
  const give = async (track = name) => issueCertificate(kit().db, { ownerId: id, projectId: project, versionId: (await kit().store.headVersionId(id, slug))!, track, sounds: ['bd'] });
  return { id, slug, project, give };
}

test('one version on one plan is one certificate; a new plan or a new version is a new one, and the old one stays', async () => {
  const { id, slug, project, give } = await trackOf('cert-a@example.test');
  const free = await give();
  expect(free).toMatchObject({ tier: 'free', track: 'Tavern night', version: 1, maker: null });
  expect((await give()).id).toBe(free.id);
  await setSubscription(kit().db, id, { plan: 'pro', status: 'active', end: new Date(Date.now() + 1e9) });
  const pro = await give();
  expect(pro.tier).toBe('pro');
  expect(pro.id).not.toBe(free.id);
  // the plan ends: a track taken on Pro keeps its use (the Terms), a new certificate says Free
  await setSubscription(kit().db, id, { plan: 'pro', status: 'canceled', end: new Date(Date.now() - 1e9) });
  expect(await readCertificate(kit().db, pro.id)).toMatchObject({ tier: 'pro' });
  expect((await give()).id).toBe(free.id);
  // the track is deleted: a game may be out with it
  await kit().db.query('delete from projects where id = $1', [project]);
  expect(await readCertificate(kit().db, pro.id)).toMatchObject({ track: 'Tavern night' });
  expect(await certificatesOf(kit().db, id)).toHaveLength(2);
  expect((await accountData(kit().db, id)).certificates).toHaveLength(2);
  expect(slug).toBeTruthy();
});

test('nothing private is in it: no email, no account, and the public name only when its maker shows it', async () => {
  const { id, project, give } = await trackOf('cert-private@example.test');
  await kit().db.query(`update users set nickname = 'Nora Beats', name = 'Real Name' where id = $1`, [id]);
  const c = await give();
  const seen = JSON.stringify(await readCertificate(kit().db, c.id));
  for (const s of ['cert-private', 'Real Name', 'Nora Beats', id, project]) expect(seen).not.toContain(s);
  expect(Object.keys((await readCertificate(kit().db, c.id))!).sort()).toEqual(['credits', 'date', 'id', 'maker', 'terms', 'tier', 'track', 'version']);
  await showMaker(kit().db, id, project, true);
  expect(await readCertificate(kit().db, c.id)).toMatchObject({ maker: 'Nora Beats' });
  expect(await trackCertificate(kit().db, id, project)).toMatchObject({ id: c.id, showName: true });
  // somebody else cannot turn it, or see the card
  const other = await createUser(kit().db, 'cert-other@example.test');
  await showMaker(kit().db, other, project, false);
  expect(await trackCertificate(kit().db, other, project)).toBeNull();
  expect(await trackCertificate(kit().db, id, project)).toMatchObject({ showName: true });
});

test('a track paid for once: its own rule; the money given back withdraws the certificate and tells nothing else', async () => {
  const { id, project, give } = await trackOf('cert-paid@example.test', 'Paid');
  await kit().db.query(`insert into track_purchases (user_id, project_id, polar_order_id, currency, amount) values ($1, $2, 'cert-o1', 'usd', 500)`, [id, project]);
  const c = await give();
  expect(c.tier).toBe('track');
  await kit().db.query('update track_purchases set refunded_at = now() where user_id = $1', [id]);
  expect(await readCertificate(kit().db, c.id)).toEqual({ id: c.id, withdrawn: true });
  // bought again: it counts again
  await kit().db.query(`insert into track_purchases (user_id, project_id, polar_order_id, currency, amount) values ($1, $2, 'cert-o2', 'usd', 500)`, [id, project]);
  expect(await readCertificate(kit().db, c.id)).toMatchObject({ tier: 'track' });
  // the account is deleted: its certificates go too
  await kit().db.query('delete from users where id = $1', [id]);
  expect(await readCertificate(kit().db, c.id)).toBeNull();
  expect(RIGHTS_TERMS.track.en.text).toContain('one project');
});

test('a maker with no public name yet gets a made-up one when it is turned on, never their own', async () => {
  const { id, project, give } = await trackOf('cert-no-name@example.test');
  await kit().db.query('update users set nickname = null where id = $1', [id]);
  const c = await give();
  await showMaker(kit().db, id, project, true);
  expect(await readCertificate(kit().db, c.id)).toMatchObject({ maker: expect.stringMatching(DEFAULT_NAME) });
});
