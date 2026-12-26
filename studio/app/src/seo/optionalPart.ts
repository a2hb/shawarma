// An extra part of a public page, loaded after the page shows. If it fails to load (a phone's network drops, a
// stored copy names a chunk that is gone: staleBuild.ts reloads those), the page stays as it was prerendered and
// nothing is reported. An error inside the loaded part still surfaces (errorReports.ts).
export function loadOptional<T>(load: () => Promise<T>, use: (m: T) => unknown): Promise<void> {
  return load().then(async (m) => { await use(m); }, () => {});
}
