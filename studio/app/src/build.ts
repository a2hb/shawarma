// Which build of the editor this is (vite.config.ts sets these at build time); Help & feedback mentions it.
import { releaseVersion } from './releaseVersion';

const commit: string = (import.meta.env.VITE_STUDIO_COMMIT ?? '').trim();
const dirty = import.meta.env.VITE_STUDIO_DIRTY === '1';

const version = releaseVersion(import.meta.env.VITE_APP_VERSION);

export const BUILD = {
  /** The release, "1.0.0" (the newest vX.Y.Z git tag), shown under the account name; '' outside a release. */
  version,
  /** Full commit hash, or '' when unknown. */
  commit: /^[0-9a-f]{7,40}$/i.test(commit) ? commit : '',
  dirty,
  /** "1.0.0+a1b2c3d" (plus "-dirty"), for support mails. */
  get id(): string { return `${version || '0.0.0'}${this.commit ? `+${this.commit.slice(0, 7)}${dirty ? '-dirty' : ''}` : ''}`; },
  /** The source of this build on GitHub: the commit's tree, else the repo's front page. */
};
