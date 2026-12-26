// The default public name ("Share after Keep"): the first time an account shares a track, the server gives it a
// made-up name, two plain words and a number ("Quiet Fox 27"), so nobody is stopped at a nickname box.
//  - Made by chance from the two lists below: nothing of the person (email, real name, sign-in picture) goes in.
//  - Kept in users.nickname like a nickname the person typed: stable, shown as "by ..." on their track pages, and
//    theirs to change ("Change the name": setNickname, with its uniqueness rule).
//  - Unique like every nickname (without case): the name's lock is the one setNickname takes.
//  - An account that already has a nickname keeps it.
// The words: short, plain English, each read for decency in English and in Arabic settings. Left out on purpose:
// animals used as insults (pig, dog, donkey, monkey, snake, owl, crow), drink, faith, the body, colours of skin, and
// any word that turns rude beside another. A new word needs the same reading (defaultName.test.ts keeps a list of
// the ones that must never come in).
import { randomInt } from 'node:crypto';
import { tx, type Db, type Queryable } from '../db';

export const NAME_FIRST = [
  'Quiet', 'Calm', 'Bright', 'Gentle', 'Brave', 'Swift', 'Kind', 'Warm', 'Clever', 'Golden',
  'Silver', 'Sunny', 'Misty', 'Steady', 'Mellow', 'Bold', 'Merry', 'Nimble', 'Amber', 'Coral',
  'Jade', 'Velvet', 'Cosmic', 'Lunar', 'Solar', 'Rapid', 'Humble', 'Noble', 'Patient', 'Cheerful',
  'Curious', 'Keen', 'Breezy', 'Crisp', 'Lively', 'Polite', 'Proud', 'Tidy', 'Witty', 'Royal',
] as const;
export const NAME_SECOND = [
  'Fox', 'Falcon', 'Oryx', 'Gazelle', 'Heron', 'Otter', 'Lynx', 'Dolphin', 'Sparrow', 'Robin',
  'Swan', 'Finch', 'Crane', 'Panda', 'Tiger', 'Lion', 'Horse', 'Deer', 'Whale', 'Turtle',
  'Koala', 'Hawk', 'Eagle', 'Cedar', 'Palm', 'River', 'Comet', 'Lantern', 'Pearl', 'Dune',
  'Harbor', 'Meadow', 'Maple', 'Willow', 'Canyon', 'Pebble', 'Lagoon', 'Orchard', 'Summit', 'Lemon',
] as const;
/** A default name as the server makes it: the two words and the number. */
export const DEFAULT_NAME = /^([A-Z][a-z]+) ([A-Z][a-z]+) (\d{2,4})$/;

/** A whole number from 0 to n - 1, by chance. */
export type Dice = (n: number) => number;
const dice: Dice = (n) => randomInt(n);

/** "Quiet Fox 27": two words and a number from 10 to 99; `wide`: to 9999 (when the short ones are taken). */
export function makeDefaultName(roll: Dice = dice, wide = false): string {
  return `${NAME_FIRST[roll(NAME_FIRST.length)]} ${NAME_SECOND[roll(NAME_SECOND.length)]} ${wide ? 100 + roll(9900) : 10 + roll(90)}`;
}

const SHORT_TRIES = 6;
const TRIES = 40;

/**
 * The account's public name: the one it has, else a new default name, saved. Two calls for one account at the same
 * moment give one name (the account's lock); two accounts never get the same name (the name's lock, shared with
 * setNickname). In a transaction of the caller's (a client), the locks and the name are part of it.
 */
export async function giveDefaultName(db: Queryable, userId: string, roll: Dice = dice): Promise<string> {
  const give = async (q: Queryable): Promise<string> => {
    await q.query(`select pg_advisory_xact_lock(hashtext('default-name:' || $1::text))`, [userId]);
    const has = await q.query<{ nickname: string | null }>('select nickname from users where id = $1', [userId]);
    if (has.rows[0]?.nickname) return has.rows[0].nickname;
    for (let attempt = 0; attempt < TRIES; attempt++) {
      // the dice may be fixed (tests) or unlucky: after a few short names, the long numbers; the last tries are the server's own dice
      const name = makeDefaultName(attempt < TRIES / 2 ? roll : dice, attempt >= SHORT_TRIES);
      const key = name.normalize('NFKC').toLowerCase();
      // the name's lock, tried and never waited for: a name somebody is taking at this moment is passed over, so two
      // accounts that each hold one name can never wait for the other's
      const free = await q.query<{ ok: boolean }>(`select pg_try_advisory_xact_lock(hashtext('nickname:' || $1::text)) as ok`, [key]);
      if (!free.rows[0]?.ok) continue;
      const taken = await q.query('select 1 from users where id <> $1 and lower(normalize(nickname, NFKC)) = $2 limit 1', [userId, key]);
      if (taken.rowCount) continue;
      const saved = await q.query('update users set nickname = $2 where id = $1 and nickname is null', [userId, name]);
      if (saved.rowCount) return name;
    }
    throw new Error('could not find a free default name');
  };
  // a pool: one transaction, so the locks cover the check and the write; a client is already in one
  return 'release' in db ? give(db) : tx(db as Db, give);
}
