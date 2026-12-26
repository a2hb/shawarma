// The e2e's inbox: both hosted servers run with SHAWARMA_DEV_MAIL_DIR, so every email lands in a file named
// after its address (server/src/email/mailer.ts devMailFile: lower case, anything unusual as "_").
import fs from 'node:fs/promises';
import path from 'node:path';
import { mailDir } from './env';

const mailFile = (to: string) => path.join(mailDir, `${to.trim().toLowerCase().replace(/[^a-z0-9@._+-]/g, '_')}.json`);

interface Mail { to: string; subject: string; text: string; at: string }

/** The newest email to `to` written after `since`, waiting for it up to `timeoutMs`. */
export async function newestMail(to: string, since: Date, timeoutMs = 10_000): Promise<Mail> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    try {
      const mail = JSON.parse(await fs.readFile(mailFile(to), 'utf8')) as Mail;
      if (new Date(mail.at) >= since) return mail;
    } catch { /* not there yet */ }
    if (Date.now() > until) throw new Error(`no email to ${to} since ${since.toISOString()}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** The sign-in code in the newest code email to `to` since `since`. */
export async function signInCode(to: string, since: Date): Promise<string> {
  const mail = await newestMail(to, since);
  const code = /^Your Shawarma code: (\d{6})$/.exec(mail.subject)?.[1];
  if (!code) throw new Error(`not a code email: ${mail.subject}`);
  return code;
}
