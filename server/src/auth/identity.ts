// Which account an email address signs into. The account with exactly that address (any case: users.email is citext)
// comes first; else the oldest live account for the same inbox, by the inbox rule of operator/emailHistory.ts
// personAddress (Gmail's dots, +tags, googlemail.com), through the person_address index of migration 038. Email
// codes, laptop links and Google all use it, so one inbox does not end up with two accounts.
import type { Queryable } from '../db';
import { personAddress } from '../operator/emailHistory';

export interface AccountRow {
  id: string;
  email: string;
  name: string | null;
  avatar_url: string | null;
  google_sub: string | null;
  deleted_at: Date | null;
  suspended_at: Date | null;
}

const COLUMNS = 'id, email, name, avatar_url, google_sub, deleted_at, suspended_at';

/** The account an address belongs to: the exact address, else the same inbox (oldest first); null when none. */
export async function findAccountByEmail(db: Queryable, email: string): Promise<AccountRow | null> {
  const exact = await db.query<AccountRow>(`select ${COLUMNS} from users where email = $1`, [email.trim()]);
  if (exact.rows[0]) return exact.rows[0];
  const inbox = await db.query<AccountRow>(
    `select ${COLUMNS} from users where person_address(email::text) = $1
     order by (deleted_at is not null), created_at, id limit 1`,
    [personAddress(email)],
  );
  return inbox.rows[0] ?? null;
}
