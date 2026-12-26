import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { expect, test } from 'vitest';
import { defaultKeyStore, FileKeyStore, KeychainKeyStore, MemoryKeyStore } from './keystore';
import { tempDir } from '../testing/tmp';

const KEY = 'sk-ant-api03-fake-test-key-0000-abcd';

/** A stand-in for child_process.spawn backed by an in-memory keychain item. Never runs `security`. */
function fakeSecurity(initial: string | null = null, opts: { failAdd?: boolean } = {}) {
  let item = initial;
  const calls: { cmd: string; args: string[]; stdin: string }[] = [];
  const spawn = (cmd: string, args: string[]) => {
    const p = new EventEmitter() as any;
    p.stdout = new PassThrough();
    p.stderr = new PassThrough();
    p.stdin = new PassThrough();
    p.kill = () => true;
    const call = { cmd, args, stdin: '' };
    calls.push(call);
    p.stdin.on('data', (d: Buffer) => { call.stdin += d; });
    p.stdin.on('finish', () => {
      let code = 0;
      if (args[0] === 'find-generic-password') {
        if (item === null) code = 44; else p.stdout.write(`${item}\n`);
      } else if (args[0] === 'delete-generic-password') {
        if (item === null) code = 44; else item = null;
      } else if (args[0] === '-i') {
        const m = /^add-generic-password -U -s shawarma-repl -a anthropic-api-key -w (\S+)\n$/.exec(call.stdin);
        if (m && !opts.failAdd) item = m[1]; // like the real tool, -i exits 0 even if the command failed
        p.stderr.write(`security> ${call.stdin}`); // the real tool may echo; must never surface
      } else code = 1;
      p.stdout.end(); p.stderr.end();
      setImmediate(() => p.emit('close', code));
    });
    return p;
  };
  return { spawn: spawn as any, calls, item: () => item };
}

test('keychain: set sends the key on stdin to `security -i`, never in argv', async () => {
  const sec = fakeSecurity();
  const store = new KeychainKeyStore(sec.spawn);
  await store.set(KEY);
  expect(sec.item()).toBe(KEY);
  const add = sec.calls.find((c) => c.args[0] === '-i')!;
  expect(add.cmd).toBe('security');
  expect(add.args).toEqual(['-i']);
  expect(add.stdin).toContain(KEY);
  for (const c of sec.calls) expect(c.args.join(' ')).not.toContain(KEY);
});

test('keychain: reads with find-generic-password -w and caches after the first read', async () => {
  const sec = fakeSecurity(KEY);
  const store = new KeychainKeyStore(sec.spawn);
  expect(await store.get()).toBe(KEY);
  expect(await store.get()).toBe(KEY);
  const finds = sec.calls.filter((c) => c.args[0] === 'find-generic-password');
  expect(finds).toHaveLength(1);
  expect(finds[0].args).toEqual(['find-generic-password', '-s', 'shawarma-repl', '-a', 'anthropic-api-key', '-w']);
});

test('keychain: a missing item is null; clear deletes only our service/account', async () => {
  const sec = fakeSecurity();
  const store = new KeychainKeyStore(sec.spawn);
  expect(await store.get()).toBeNull();
  await store.set(KEY);
  expect(await store.get()).toBe(KEY);
  await store.clear();
  expect(await store.get()).toBeNull();
  expect(sec.calls.find((c) => c.args[0] === 'delete-generic-password')!.args)
    .toEqual(['delete-generic-password', '-s', 'shawarma-repl', '-a', 'anthropic-api-key']);
  await store.clear(); // already gone: not an error
});

test('keychain: a failed write is reported without echoing the key', async () => {
  const store = new KeychainKeyStore(fakeSecurity(null, { failAdd: true }).spawn);
  const err = await store.set(KEY).catch((e: Error) => e);
  expect(err).toBeInstanceOf(Error);
  expect((err as Error).message).not.toContain(KEY);
  expect(await store.get()).toBeNull();
});

test('keychain: refuses keys that could break out of the stdin command line', async () => {
  const sec = fakeSecurity();
  const store = new KeychainKeyStore(sec.spawn);
  await expect(store.set(`${KEY}\ndelete-generic-password -s other`)).rejects.toThrow('malformed');
  await expect(store.set(`${KEY} -s other`)).rejects.toThrow('malformed');
  expect(sec.calls).toHaveLength(0);
});

test('keychain: a missing security binary is a clear error', async () => {
  const spawn = () => {
    const p = new EventEmitter() as any;
    p.stdout = new PassThrough(); p.stderr = new PassThrough(); p.stdin = new PassThrough();
    setImmediate(() => p.emit('error', Object.assign(new Error('spawn security ENOENT'), { code: 'ENOENT' })));
    return p;
  };
  await expect(new KeychainKeyStore(spawn as any).get()).rejects.toThrow('could not run the macOS security tool');
});

test('file store: dir 0700, file 0600, round trip and clear', async () => {
  const dir = path.join(await tempDir('k-'), '.shawarma');
  const store = new FileKeyStore(dir);
  expect(await store.get()).toBeNull();
  await store.set(KEY);
  expect((await fs.stat(dir)).mode & 0o777).toBe(0o700);
  expect((await fs.stat(path.join(dir, 'credentials.json'))).mode & 0o777).toBe(0o600);
  expect(await new FileKeyStore(dir).get()).toBe(KEY);
  await store.clear();
  expect(await new FileKeyStore(dir).get()).toBeNull();
});

test('memory store and platform default', async () => {
  const m = new MemoryKeyStore();
  await m.set(KEY);
  expect(await m.get()).toBe(KEY);
  await m.clear();
  expect(await m.get()).toBeNull();
  expect(defaultKeyStore('darwin')).toBeInstanceOf(KeychainKeyStore);
  expect(defaultKeyStore('linux')).toBeInstanceOf(FileKeyStore);
});
