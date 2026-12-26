/** The bundle (build.ts) and build.json (vite.config.ts) agree through this. */
export function releaseVersion(tag: string | undefined): string {
  const t = (tag ?? '').trim().replace(/^v/, '');
  return /^\d+\.\d+\.\d+$/.test(t) ? t : '';
}
