// The server's logger: one line per event, JSON in hosted mode (or LOG_FORMAT=json), short text otherwise.
// Fields are flat; an `err` field becomes { name, message, stack }. Email addresses in any string are
// replaced with [email] before the line is written, and user ids are logged only as `userHash` (never
// emails, request bodies, song code or chat text).
import { createHash } from 'node:crypto';

export type Level = 'debug' | 'info' | 'warn' | 'error';
export type Fields = Record<string, unknown>;

const RANK: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface Logger {
  debug(msg: string, fields?: Fields): void;
  info(msg: string, fields?: Fields): void;
  warn(msg: string, fields?: Fields): void;
  error(msg: string, fields?: Fields): void;
  /** A logger that adds `fields` to every line. */
  child(fields: Fields): Logger;
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
/** Replaces email addresses in `s` with [email]. */
export const redact = (s: string) => s.replace(EMAIL, '[email]');

/** A stable, non-reversible tag for a user id in logs and error reports (16 hex characters). */
export const hashUserId = (id: string) => createHash('sha256').update(`shawarma-user:${id}`).digest('hex').slice(0, 16);

export function errorFields(e: unknown): { name: string; message: string; stack?: string } {
  if (e instanceof Error) return { name: e.name, message: redact(e.message), ...(e.stack ? { stack: redact(e.stack) } : {}) };
  return { name: 'NonError', message: redact(String(e)) };
}

function clean(v: unknown): unknown {
  if (typeof v === 'string') return redact(v);
  if (v instanceof Date) return v.toISOString();
  if (v instanceof Error) return errorFields(v);
  return v;
}

export interface LoggerOptions {
  level?: Level;
  format?: 'json' | 'text';
  /** Where lines go (default: stdout for debug/info, stderr for warn/error). */
  write?: (line: string, level: Level) => void;
  now?: () => Date;
}

export function resolveLogOptions(env: NodeJS.ProcessEnv = process.env): { level: Level; format: 'json' | 'text' } {
  const level = (env.LOG_LEVEL ?? '').trim().toLowerCase();
  const format = (env.LOG_FORMAT ?? '').trim().toLowerCase();
  return {
    level: level in RANK ? level as Level : 'info',
    format: format === 'json' || format === 'text' ? format : env.SHAWARMA_MODE === 'hosted' ? 'json' : 'text',
  };
}

const defaultWrite = (line: string, level: Level) => (level === 'warn' || level === 'error' ? process.stderr : process.stdout).write(`${line}\n`);

export function createLogger(opts: LoggerOptions = {}, base: Fields = {}): Logger {
  const env = resolveLogOptions();
  const min = RANK[opts.level ?? env.level];
  const format = opts.format ?? env.format;
  const write = opts.write ?? defaultWrite;
  const now = opts.now ?? (() => new Date());
  const emit = (level: Level, msg: string, fields: Fields = {}) => {
    if (RANK[level] < min) return;
    const all: Fields = {};
    for (const [k, v] of Object.entries({ ...base, ...fields })) if (v !== undefined) all[k] = clean(v);
    let line: string;
    if (format === 'json') {
      line = JSON.stringify({ time: now().toISOString(), level, msg: redact(msg), ...all });
    } else {
      const { err, ...rest } = all as Fields & { err?: { stack?: string; message?: string } };
      const kv = Object.entries(rest).map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`).join(' ');
      line = `${level === 'info' ? '' : `${level}: `}${redact(msg)}${kv ? ` ${kv}` : ''}${err ? `\n${err.stack ?? err.message}` : ''}`;
    }
    write(line, level);
  };
  return {
    debug: (m, f) => emit('debug', m, f),
    info: (m, f) => emit('info', m, f),
    warn: (m, f) => emit('warn', m, f),
    error: (m, f) => emit('error', m, f),
    child: (f) => createLogger(opts, { ...base, ...f }),
  };
}

/** The process-wide logger (LOG_LEVEL, LOG_FORMAT; JSON by default in hosted mode). */
export let log: Logger = createLogger();
/** Tests: send the process-wide logger's lines elsewhere. Returns a function that restores it. */
export function setLogger(l: Logger): () => void {
  const prev = log;
  log = l;
  return () => { log = prev; };
}
