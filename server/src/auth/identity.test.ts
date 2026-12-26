// One inbox, one account: the account for an address is the exact one, else the oldest for the same inbox; the SQL
// person_address of migration 038 agrees with personAddress.
import { expect, test } from 'vitest';
import { personAddress } from '../operator/emailHistory';
import { useKit } from '../testkit';
import { findAccountByEmail } from './identity';

const kit = useKit();

test('person_address() in SQL gives the same inbox as personAddress', async () => {
  const samples = ['Sam@Gmail.com', ' s.a.m+tag@googlemail.com ', 'first.last@gmail.com', 'x.y+z@example.com', 'X+Y+Z@Example.COM', 'plain@example.com', 'noat', '+x@gmail.com'];
  for (const s of samples) {
    const r = await kit().db.query<{ p: string }>('select person_address($1) as p', [s]);
    expect(r.rows[0].p, s).toBe(personAddress(s));
  }
});

test('the exact address first, else the oldest account for the same inbox; another inbox finds nothing', async () => {
  const db = kit().db;
  const older = (await db.query(`insert into users (email, created_at) values ('firstlast@gmail.com', now() - interval '2 days') returning id`)).rows[0].id;
  const newer = (await db.query(`insert into users (email) values ('first.last+x@gmail.com') returning id`)).rows[0].id;
  expect((await findAccountByEmail(db, 'First.Last+X@gmail.com'))?.id).toBe(newer);
  expect((await findAccountByEmail(db, 'f.irstlast@googlemail.com'))?.id).toBe(older);
  expect(await findAccountByEmail(db, 'firstlast@example.com')).toBeNull();
  // a live account is preferred to a deleted one of the same inbox
  await db.query('update users set deleted_at = now() where id = $1', [older]);
  expect((await findAccountByEmail(db, 'f.irstlast@googlemail.com'))?.id).toBe(newer);
});
