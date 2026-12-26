// The fingerprint kept for an address after its account is gone: the same in JS and in SQL (the
// migration's backfill and noteTrial compute it in Postgres), and what it remembers.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from 'vitest';
import { MIGRATIONS_DIR } from '../db';
import { useKit } from '../testkit';
import { claimWelcome, emailFingerprint, fingerprintSql, noteTrial, personAddress, personFingerprint, trialUsed } from './emailHistory';

const kit = useKit();

test('the fingerprint is SHA-256 of the trimmed, lower-cased address, in JS and SQL samke', async () => {
  const email = '  Zoë.Ünïcode+tag@Example.COM ';
  const sql = (await kit().db.query(`select encode(sha256(convert_to(lower(trim($1::text)), 'UTF8')), 'hex') as h`, [email])).rows[0].h;
  expect(emailFingerprint(email)).toBe(sql);
  expect(emailFingerprint(email)).toMatch(/^[0-9a-f]{64}$/);
});

test('claimWelcome is true once per address; a trial is remembered past the account', async () => {
  const at = new Date();
  expect(await claimWelcome(kit().db, 'once@example.com', at)).toBe(true);
  expect(await claimWelcome(kit().db, 'ONCE@example.com', at)).toBe(false);
  const first = (await kit().db.query(`insert into users (email) values ('trial@example.com') returning id`)).rows[0].id as string;
  expect(await trialUsed(kit().db, first)).toBe(false);
  await noteTrial(kit().db, first, at);
  expect(await trialUsed(kit().db, first)).toBe(true);
  await kit().db.query('delete from users where id = $1', [first]);
  const again = (await kit().db.query(`insert into users (email) values ('Trial@example.com') returning id`)).rows[0].id as string;
  expect(await trialUsed(kit().db, again)).toBe(true);
  // a trial does not count as a welcome, and the welcome still goes out once
  expect(await claimWelcome(kit().db, 'trial@example.com', at)).toBe(true);
});

test("migration 010's backfill: each address keeps the most free replies its accounts used, and only its fingerprint", async () => {
  const db = kit().db;
  await db.query(`insert into users (email, free_taste_replies) values ('used2@example.com', 2), ('none@example.com', 0)`);
  // an address already in the history (welcomed) keeps that, and gains the count
  await claimWelcome(db, 'Used2@example.com', new Date());
  await db.query(`insert into email_history (email_hash, taste_replies) values ($1, 3)`, [emailFingerprint('gone@example.com')]);
  await db.query(await readFile(path.join(MIGRATIONS_DIR, '010_free_taste_by_email.sql'), 'utf8'));
  const rows = (await db.query('select email_hash, welcomed_at is not null as welcomed, taste_replies from email_history order by taste_replies')).rows;
  expect(rows).toEqual([
    { email_hash: emailFingerprint('used2@example.com'), welcomed: true, taste_replies: 2 },
    { email_hash: emailFingerprint('gone@example.com'), welcomed: false, taste_replies: 3 },
  ]);
});

test('the history is per inbox: a +tag, and Gmail dots and googlemail.com, make no new one', () => {
  expect(personAddress(' S.Am+2@Gmail.com ')).toBe('sam@gmail.com');
  expect(personAddress('s.a.m@googlemail.com')).toBe('sam@gmail.com');
  expect(personAddress('first.last+news@example.com')).toBe('first.last@example.com');
  expect(personAddress('+only@example.com')).toBe('+only@example.com');
  expect(personAddress('plain@example.com')).toBe('plain@example.com');
  expect(personFingerprint('Plain@Example.com')).toBe(emailFingerprint('plain@example.com'));
});

test('personFingerprint is the same in JS and SQL', async () => {
  for (const email of ['  S.Am+2@Gmail.com ', 'x.y@googlemail.com', 'Zoë.Ünïcode+tag@Example.COM', '+only@example.com', 'a+b+c@example.com', 'plain@example.com']) {
    const sql = (await kit().db.query(`select ${fingerprintSql('$1::text')} as h`, [email])).rows[0].h;
    expect(sql, email).toBe(personFingerprint(email));
  }
});

test('a new account on a variant of an address gets no second trial and no new free replies', async () => {
  const db = kit().db;
  const first = (await db.query(`insert into users (email) values ('sam@gmail.com') returning id`)).rows[0].id as string;
  await noteTrial(db, first, new Date());
  const samas = (await db.query(`insert into users (email) values ('s.am+2@gmail.com') returning id`)).rows[0].id as string;
  expect(await trialUsed(db, samas)).toBe(true);
  const other = (await db.query(`insert into users (email) values ('sam2@gmail.com') returning id`)).rows[0].id as string;
  expect(await trialUsed(db, other)).toBe(false);
});

test("migration 023 moves today's accounts' history onto the inbox key, merging accounts that share one", async () => {
  const db = kit().db;
  await db.query(`insert into users (email) values ('s.am@gmail.com'), ('sam+x@gmail.com'), ('plain@example.com')`);
  const old = (e: string) => emailFingerprint(e);
  await db.query(`insert into email_history (email_hash, welcomed_at, trial_at, taste_replies) values
    ($1, '2026-10-01', null, 2), ($2, '2026-10-05', '2026-10-06', 4), ($3, '2026-10-02', null, 1)`,
  [old('s.am@gmail.com'), old('sam+x@gmail.com'), old('plain@example.com')]);
  await db.query(await readFile(path.join(MIGRATIONS_DIR, '023_email_history_by_inbox.sql'), 'utf8'));
  const row = (await db.query(`select welcomed_at, trial_at, taste_replies from email_history where email_hash = $1`, [personFingerprint('sam@gmail.com')])).rows[0];
  expect(row).toEqual({ welcomed_at: new Date('2026-10-01'), trial_at: new Date('2026-10-06'), taste_replies: 4 });
  const plain = (await db.query(`select taste_replies from email_history where email_hash = $1`, [personFingerprint('plain@example.com')])).rows;
  expect(plain).toEqual([{ taste_replies: 1 }]);
});
