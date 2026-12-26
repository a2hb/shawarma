// `pnpm --filter @shawarma/server shawarma <command> ...`: maintenance commands. Each command is one
// entry in COMMANDS; add new ones there. Commands get a lazily opened (and migrated) database.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { FILES_ROOT } from './config';
import { createDb, migrate, type Db } from './db';
import { LocalFileStore } from './files';
import { importFolder } from './projects/importer';
import { deleteAccount, deleteAccountById, exportAccount } from './accounts';
import { createSession } from './auth/sessions';
import { loadBillingEnv, polarFromEnv } from './billing/config';
import { searchCommands } from './search/commands';
import { formatFunnel, funnelReport } from './operator/funnel';
import { sourceReport, splitSources } from './operator/sources';
import { FREE_TASTE, freeWeekOf } from './billing/plans';
import { generateVapidKeys } from './push/webpush';
import { clearTrackOfferStop } from './billing/trackPurchase';
import { clearPassOfferStop } from './billing/passes';

export interface CliContext {
  /** The database, opened and migrated on first use. */
  db(): Promise<Db>;
  files: LocalFileStore;
  /** Where relative paths given by the user are resolved from (the shell's folder, not server/). */
  cwd: string;
  out(line: string): void;
}

export interface Command {
  usage: string;
  summary: string;
  /** Returns the process exit code (default 0). Throw for errors the user should read. */
  run(args: string[], ctx: CliContext): Promise<number | void>;
}

export class UsageError extends Error {}


export const COMMANDS: Record<string, Command> = {
  'track-offer': {
    usage: 'track-offer on',
    summary: 'Offer "Take this track" again after it stopped (a checkout did not charge the price shown): fix the price in Polar first.',
    async run(args, ctx) {
      if (args[0] !== 'on') throw new UsageError('usage: track-offer on');
      ctx.out((await clearTrackOfferStop(await ctx.db())) ? '"Take this track" is offered again on every server.' : '"Take this track" was not stopped.');
    },
  },
  'pass-offer': {
    usage: 'pass-offer on',
    summary: 'Offer the passes again after they stopped (a checkout did not charge the price shown): fix the price in Polar first.',
    async run(args, ctx) {
      if (args[0] !== 'on') throw new UsageError('usage: pass-offer on');
      ctx.out((await clearPassOfferStop(await ctx.db())) ? 'The passes are offered again on every server.' : 'The passes were not stopped.');
    },
  },
  'push-keys': {
    usage: 'push-keys',
    summary: 'Make a new VAPID key pair for push messages: two lines to put into SHAWARMA_PUSH_PUBLIC_KEY and SHAWARMA_PUSH_PRIVATE_KEY (keep the private one secret).',
    async run(_args, ctx) {
      const k = generateVapidKeys();
      ctx.out(`SHAWARMA_PUSH_PUBLIC_KEY=${k.publicKey}`);
      ctx.out(`SHAWARMA_PUSH_PRIVATE_KEY=${k.privateKey}`);
    },
  },
  import: {
    usage: 'import <folder> --user <email>',
    summary: 'Copy every project in a ~/ShawarmaProjects-style folder into the database for one user (skips projects already there).',
    async run(args, ctx) {
      const { values, positionals } = parseArgs({ args, options: { user: { type: 'string' } }, allowPositionals: true });
      if (positionals.length !== 1 || !values.user) throw new UsageError('import needs a folder and --user <email>');
      const folder = path.resolve(ctx.cwd, positionals[0].replace(/^~(?=$|\/)/, process.env.HOME ?? '~'));
      const s = await importFolder(await ctx.db(), ctx.files, folder, values.user, ctx.out);
      for (const k of s.skipped) ctx.out(`skipped ${k.folder}: ${k.reason}`);
      ctx.out(`Imported ${s.imported.length} project(s) for ${s.user}; skipped ${s.skipped.length}.`);
    },
  },
  'export-user': {
    usage: 'export-user <email> --out <new folder>',
    summary: "Write a copy of one person's account, projects (with versions and chat) and files into a new folder (privacy requests).",
    async run(args, ctx) {
      const { values, positionals } = parseArgs({ args, options: { out: { type: 'string' } }, allowPositionals: true });
      if (positionals.length !== 1 || !values.out) throw new UsageError('export-user needs an email and --out <folder>');
      const s = await exportAccount(await ctx.db(), ctx.files, positionals[0], path.resolve(ctx.cwd, values.out));
      ctx.out(`Exported ${s.projects} project(s) and ${s.files} file(s) to ${values.out}.`);
    },
  },
  'delete-user': {
    usage: 'delete-user <email> --yes [--force]',
    summary: 'Delete one person\'s account with all their projects, chats, usage and files, for good. Refused while they are on Pro unless --force.',
    async run(args, ctx) {
      const { values, positionals } = parseArgs({ args, options: { yes: { type: 'boolean' }, force: { type: 'boolean' } }, allowPositionals: true });
      if (positionals.length !== 1) throw new UsageError('delete-user needs an email');
      if (!values.yes) throw new UsageError('delete-user cannot be undone; add --yes to go ahead');
      // hosted (Polar configured): their Polar customer goes too, so the email can check out again later
      const polar = process.env.POLAR_ACCESS_TOKEN?.trim() ? polarFromEnv(loadBillingEnv()) : undefined;
      const r = await deleteAccount(await ctx.db(), ctx.files, positionals[0], { force: values.force, polar });
      ctx.out(`Deleted account ${r.userId} (${positionals[0]}) and its files${polar ? ', and its Polar customer' : ''}.`);
    },
  },
  funnel: {
    usage: 'funnel [--days 30]',
    summary: 'Print the sign-up funnel (people per step over the last N days) and the step-to-step conversion rates.',
    async run(args, ctx) {
      const { values } = parseArgs({ args, options: { days: { type: 'string', default: '30' } } });
      const days = Number(values.days);
      if (!Number.isInteger(days) || days < 1 || days > 3650) throw new UsageError('--days must be a whole number of days (1 to 3650)');
      for (const line of formatFunnel(await funnelReport(await ctx.db(), days))) ctx.out(line);
      const { links, steps } = splitSources(await sourceReport(await ctx.db(), days));
      ctx.out('');
      ctx.out(links.length ? 'Links (/go): visits, sign-ups' : `Links (/go): no visits in the last ${days} days.`);
      for (const s of links) ctx.out(`  ${s.source}: ${s.visits} visit${s.visits === 1 ? '' : 's'}, ${s.signups} sign-up${s.signups === 1 ? '' : 's'}`);
      if (steps.length) {
        ctx.out('');
        ctx.out('Home page steps (taps and loads, not people)');
        for (const s of steps) ctx.out(`  ${s.source}: ${s.visits}`);
      }
    },
  },
  'free-replies': {
    usage: 'free-replies',
    summary: "Print how Free's free assistant replies are used (the weekly report's line; the number each comes from the plan).",
    async run(_args, ctx) {
      const r = await (await ctx.db()).query<{ used: string; people: string; accounts: string }>(
        // this week's (they renew every Monday 00:00 UTC, migration 060): a count from an earlier week is not this week's use
        `select coalesce(sum(free_taste_replies) filter (where free_taste_week = $1::date), 0) as used,
           count(*) filter (where free_taste_week = $1::date and free_taste_replies > 0) as people, count(*) as accounts from users`,
        [freeWeekOf(new Date()).key],
      );
      const { used, people, accounts } = r.rows[0];
      ctx.out(`Free replies this week: ${used} used by ${people} people (${FREE_TASTE.replies} each a week); ${accounts} accounts in total`);
    },
  },
  // example search: these manage their own database connection and resolve paths from the shell's folder
  'fetch-model': {
    usage: 'fetch-model [--models=nomic-text,jina-code]',
    summary: 'Download the local embedding models (pinned revisions, SHA-256 checked) into server/models.',
    run: (args) => withShellCwd(searchCommands['fetch-model'], args),
  },
  'eval-search': {
    usage: 'eval-search [--queries <file>] [--verbose]',
    summary: 'Measure the check service /reference recall@5 and MRR on server/eval/search-queries.json (function and doc queries).',
    run: (args) => withShellCwd(searchCommands['eval-search'], args),
  },
};

/**
 * pnpm runs scripts in server/; a path typed by the user is relative to the folder they ran pnpm from,
 * so --strudel is made absolute here (the process itself stays in server/, which its workers rely on).
 */
async function withShellCwd(fn: (args: string[]) => Promise<number>, args: string[]): Promise<number> {
  const base = process.env.INIT_CWD ?? process.cwd();
  const abs = (v: string) => path.resolve(base, v.replace(/^~(?=$|\/)/, process.env.HOME ?? '~'));
  const out = args.map((a, i) => {
    if (a.startsWith('--strudel=')) return `--strudel=${abs(a.slice('--strudel='.length))}`;
    if (args[i - 1] === '--strudel') return abs(a);
    return a;
  });
  return fn(out);
}

function help(out: (l: string) => void) {
  out('Usage: shawarma <command> [options]\n');
  for (const c of Object.values(COMMANDS)) out(`  ${c.usage}\n      ${c.summary}`);
}

/** Runs one command line; returns the exit code. */
export async function main(argv: string[], ctx: Partial<CliContext> = {}): Promise<number> {
  const out = ctx.out ?? ((l: string) => console.log(l));
  const [name, ...rest] = argv;
  if (!name || name === 'help' || name === '--help' || name === '-h') { help(out); return name ? 0 : 1; }
  const cmd = COMMANDS[name];
  if (!cmd) { out(`Unknown command "${name}".\n`); help(out); return 1; }
  let opened: Promise<Db> | null = null;
  const full: CliContext = {
    db: ctx.db ?? (() => (opened ??= (async () => { const db = createDb(); await migrate(db); return db; })())),
    files: ctx.files ?? new LocalFileStore(FILES_ROOT),
    cwd: ctx.cwd ?? process.env.INIT_CWD ?? process.cwd(),
    out,
  };
  try {
    return (await cmd.run(rest, full)) ?? 0;
  } catch (e) {
    if (e instanceof UsageError) { out(`${e.message}\nUsage: shawarma ${cmd.usage}`); return 2; }
    out(`Error: ${(e as Error).message}`);
    return 1;
  } finally {
    if (opened) await (await (opened as Promise<Db>).catch(() => null))?.end().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
