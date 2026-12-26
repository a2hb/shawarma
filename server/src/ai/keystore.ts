import { spawn as nodeSpawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/**
 * Where the Anthropic API key lives. The key is entered in the app's Settings, never read from the
 * environment. Implementations cache the key in memory after the first read and never log it.
 */
export interface KeyStore {
  get(): Promise<string | null>;
  set(key: string): Promise<void>;
  clear(): Promise<void>;
}

export const KEYCHAIN_SERVICE = 'shawarma-repl';
export const KEYCHAIN_ACCOUNT = 'anthropic-api-key';
const SECURITY_TIMEOUT_MS = 30_000;
const ITEM_NOT_FOUND = 44; // `security` exit code for errSecItemNotFound

/** Anthropic keys are `sk-ant-` followed by URL-safe characters; anything else is rejected before it is stored. */
export const KEY_PATTERN = /^sk-ant-[A-Za-z0-9_-]{16,256}$/;
export const keyHint = (key: string) => `…${key.slice(-4)}`;

export class MemoryKeyStore implements KeyStore {
  constructor(private key: string | null = null) {}
  async get() { return this.key; }
  async set(key: string) { this.key = key; }
  async clear() { this.key = null; }
}

type SpawnFn = typeof nodeSpawn;
type Result = { code: number | null; stdout: string };

/**
 * macOS Keychain via the `security` CLI. Writes go through `security -i` with the command on STDIN,
 * so the key never appears in any process's argv (visible to `ps`). Error messages never include
 * `security`'s output for writes, in case it echoes the command line.
 */
export class KeychainKeyStore implements KeyStore {
  private cache: string | null | undefined;

  constructor(private spawn: SpawnFn = nodeSpawn) {}

  private run(args: string[], stdin?: string): Promise<Result> {
    return new Promise((resolve, reject) => {
      const p = this.spawn('security', args, { stdio: ['pipe', 'pipe', 'pipe'] });
      let stdout = '';
      p.stdout?.on('data', (d) => { stdout += d; });
      p.stderr?.on('data', () => {}); // drain; never surfaced
      const timer = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('macOS Keychain did not answer (is it locked?)')); }, SECURITY_TIMEOUT_MS);
      p.on('error', (e) => { clearTimeout(timer); reject(new Error(`could not run the macOS security tool: ${e.message}`)); });
      p.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout }); });
      p.stdin?.on('error', () => {}); // the child may exit before reading
      p.stdin?.end(stdin ?? '');
    });
  }

  private async read(): Promise<string | null> {
    const r = await this.run(['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', KEYCHAIN_ACCOUNT, '-w']);
    if (r.code === ITEM_NOT_FOUND) return null;
    if (r.code !== 0) throw new Error(`could not read the API key from the macOS Keychain (security exited ${r.code})`);
    return r.stdout.trim() || null;
  }

  async get(): Promise<string | null> {
    if (this.cache === undefined) this.cache = await this.read();
    return this.cache;
  }

  async set(key: string): Promise<void> {
    // the key is interpolated into a `security -i` command line, so only a safe charset is allowed
    if (!KEY_PATTERN.test(key)) throw new Error('refusing to store a malformed API key');
    this.cache = undefined;
    const r = await this.run(['-i'], `add-generic-password -U -s ${KEYCHAIN_SERVICE} -a ${KEYCHAIN_ACCOUNT} -w ${key}\n`);
    // `security -i` can exit 0 when the inner command failed, so read the item back to confirm
    const stored = r.code === 0 ? await this.read().catch(() => null) : null;
    if (stored !== key) throw new Error('could not save the API key to the macOS Keychain');
    this.cache = key;
  }

  async clear(): Promise<void> {
    const r = await this.run(['delete-generic-password', '-s', KEYCHAIN_SERVICE, '-a', KEYCHAIN_ACCOUNT]);
    if (r.code !== 0 && r.code !== ITEM_NOT_FOUND) throw new Error(`could not remove the API key from the macOS Keychain (security exited ${r.code})`);
    this.cache = null;
  }
}

/** Non-macOS fallback: ~/.shawarma/credentials.json, directory 0700, file 0600. */
export class FileKeyStore implements KeyStore {
  private cache: string | null | undefined;
  private file: string;

  constructor(private dir = path.join(os.homedir(), '.shawarma')) {
    this.file = path.join(dir, 'credentials.json');
  }

  async get(): Promise<string | null> {
    if (this.cache === undefined) {
      const text = await fs.readFile(this.file, 'utf8').catch((e: NodeJS.ErrnoException) => {
        if (e.code === 'ENOENT') return null;
        throw new Error(`could not read ${this.file}: ${e.code ?? e.message}`, { cause: e });
      });
      let key: unknown = null;
      if (text) { try { key = JSON.parse(text)?.anthropicApiKey; } catch { /* corrupt: treat as unset */ } }
      this.cache = typeof key === 'string' && key ? key : null;
    }
    return this.cache;
  }

  async set(key: string): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    await fs.chmod(this.dir, 0o700);
    const tmp = `${this.file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ anthropicApiKey: key }) + '\n', { mode: 0o600 });
    await fs.chmod(tmp, 0o600);
    await fs.rename(tmp, this.file);
    this.cache = key;
  }

  async clear(): Promise<void> {
    await fs.rm(this.file, { force: true });
    this.cache = null;
  }
}

export function defaultKeyStore(platform: NodeJS.Platform = process.platform): KeyStore {
  return platform === 'darwin' ? new KeychainKeyStore() : new FileKeyStore();
}
