// The app's page as the build made it, for the pages whose head the server writes itself (a shared board: table/boards.ts).
import fs from 'node:fs/promises';
import path from 'node:path';
import { pageSecurityHeaders, type PolicyOptions } from './securityHeaders';

export interface Shell { html: string; headers: Record<string, string> | null }

/** Reads the shell and its security headers again only when the file changes (a deploy). */
export function shellReader(appDist: string, security?: PolicyOptions): () => Promise<Shell> {
  const file = path.join(path.resolve(appDist), 'index.html');
  let kept: (Shell & { mtimeMs: number }) | null = null;
  return async () => {
    const { mtimeMs } = await fs.stat(file);
    if (kept?.mtimeMs !== mtimeMs) {
      const html = await fs.readFile(file, 'utf8');
      kept = { mtimeMs, html, headers: security ? pageSecurityHeaders(security, html, false) : null };
    }
    return kept;
  };
}
