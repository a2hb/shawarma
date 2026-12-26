// Audio bytes (project samples and exports) live in a file store, addressed by a key such as
// `users/<ownerId>/projects/<projectId>/exports/song.wav`; their metadata lives in Postgres. Locally the
// store is a folder (SHAWARMA_DATA_DIR, default ~/ShawarmaData/files). A hosted bucket would implement
// the same interface; code that needs a real path (ffmpeg, streaming with ranges) uses `path(key)`.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface FileStat { size: number; mtimeMs: number }

export interface FileStore {
  /** Absolute path of a key on this machine. Throws for keys with empty, `.` or `..` segments. */
  path(key: string): string;
  put(key: string, data: Uint8Array | string): Promise<void>;
  read(key: string): Promise<Buffer>;
  stat(key: string): Promise<FileStat | null>;
  remove(key: string): Promise<void>;
  /** Removes everything under a key prefix (a "folder"). */
  removePrefix(prefix: string): Promise<void>;
}

/** Default root: SHAWARMA_DATA_DIR, else ~/ShawarmaData/files. */
export function resolveFilesRoot(env: NodeJS.ProcessEnv = process.env): string {
  return env.SHAWARMA_DATA_DIR?.trim() ? path.resolve(env.SHAWARMA_DATA_DIR) : path.join(os.homedir(), 'ShawarmaData', 'files');
}

export class InvalidKeyError extends Error {}

/** Key prefix of one project's files (samples/, exports/). */
export const projectKey = (ownerId: string, projectId: string) => `users/${ownerId}/projects/${projectId}`;

export class LocalFileStore implements FileStore {
  readonly root: string;
  constructor(root: string) { this.root = path.resolve(root); }

  path(key: string): string {
    const parts = key.split('/');
    if (!key || parts.some((p) => !p || p === '.' || p === '..' || p.includes('\\') || p.includes('\0'))) throw new InvalidKeyError(`invalid file key: ${key}`);
    return path.join(this.root, ...parts);
  }

  /** Written to a temp file next to the target and renamed, so readers never see half a file. */
  async put(key: string, data: Uint8Array | string): Promise<void> {
    const file = this.path(key);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = path.join(path.dirname(file), `.put-${randomBytes(6).toString('hex')}`);
    try {
      await fs.writeFile(tmp, data);
      await fs.rename(tmp, file);
    } catch (e) {
      await fs.rm(tmp, { force: true }).catch(() => {});
      throw e;
    }
  }

  read(key: string): Promise<Buffer> { return fs.readFile(this.path(key)); }

  async stat(key: string): Promise<FileStat | null> {
    const st = await fs.stat(this.path(key)).catch(() => null);
    return st?.isFile() ? { size: st.size, mtimeMs: st.mtimeMs } : null;
  }

  async remove(key: string): Promise<void> { await fs.rm(this.path(key), { force: true }); }

  async removePrefix(prefix: string): Promise<void> { await fs.rm(this.path(prefix), { recursive: true, force: true }); }
}
