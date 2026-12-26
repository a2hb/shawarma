import fs from 'node:fs/promises';
import path from 'node:path';

/** User settings changed from the app (not secrets: the API key lives in the KeyStore). */
export type Settings = { dailyCapUsd?: number };

export class SettingsFile {
  constructor(private file: string) {}

  async read(): Promise<Settings> {
    const text = await fs.readFile(this.file, 'utf8').catch(() => '');
    try {
      const o = JSON.parse(text);
      return o && typeof o === 'object' && Number.isFinite(o.dailyCapUsd) && o.dailyCapUsd >= 0 ? { dailyCapUsd: o.dailyCapUsd } : {};
    } catch {
      return {};
    }
  }

  async update(patch: Settings): Promise<Settings> {
    const next = { ...(await this.read()), ...patch };
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(next, null, 2) + '\n');
    await fs.rename(tmp, this.file);
    return next;
  }
}
