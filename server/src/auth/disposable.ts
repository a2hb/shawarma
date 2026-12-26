// Temporary inboxes (mailinator.com, 10minutemail.com and about 9,900 more) can't sign in with an emailed code:
// one person could otherwise make account after account for the free replies. The list is the community's
// public-domain one (assets/disposable-domains.txt, refreshed by scripts/update-disposable-domains.mjs); an
// address on a subdomain of a listed domain is refused too. Google sign-in needs no check: Google accounts
// are not throwaway inboxes.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DISPOSABLE_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../assets/disposable-domains.txt');

/** The listed domains, from the file's lines (comments and blank lines skipped). */
export function parseDomains(text: string): Set<string> {
  return new Set(text.split('\n').map((l) => l.trim().toLowerCase()).filter((l) => l && !l.startsWith('#')));
}

let cached: Set<string> | null = null;
const domains = () => (cached ??= parseDomains(readFileSync(DISPOSABLE_FILE, 'utf8')));

/** Whether `email` is at a temporary-inbox domain (or a subdomain of one). */
export function isDisposable(email: string, list: Set<string> = domains()): boolean {
  const at = email.lastIndexOf('@');
  if (at < 0) return false;
  const parts = email.slice(at + 1).trim().toLowerCase().replace(/\.$/, '').split('.');
  for (let i = 0; i < parts.length - 1; i++) if (list.has(parts.slice(i).join('.'))) return true;
  return false;
}
