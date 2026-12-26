#!/usr/bin/env node
// Refreshes assets/disposable-domains.txt from the community list (CC0 1.0):
// github.com/disposable-email-domains/disposable-email-domains. Run it, look at the diff, commit.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const URL_ = 'https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf';
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../assets/disposable-domains.txt');
const res = await fetch(URL_);
if (!res.ok) throw new Error(`could not fetch the list: ${res.status}`);
const domains = [...new Set((await res.text()).split('\n').map((l) => l.trim().toLowerCase()).filter(Boolean))].sort();
// never refuse the big everyday providers, whatever the list says
const EVERYDAY = ['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'icloud.com', 'me.com', 'proton.me', 'protonmail.com'];
const kept = domains.filter((d) => !EVERYDAY.includes(d));
writeFileSync(out, [
  '# Temporary-inbox domains refused by email sign-in (server/src/auth/disposable.ts).',
  '# Source: github.com/disposable-email-domains/disposable-email-domains (CC0 1.0), refreshed with',
  '# server/scripts/update-disposable-domains.mjs. One domain per line; a subdomain of one is refused too.',
  ...kept, '',
].join('\n'));
console.log(`${kept.length} domains written to ${out}`);
