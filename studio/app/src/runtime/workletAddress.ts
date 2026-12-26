// Which address a worklet module is really loaded from (worklets.ts). Pure, so it is tested in Node.

/** Processors only superdough's effects worklet registers: how its data: URL is recognised. */
const SUPERDOUGH_PROCESSORS = ['supersaw-oscillator', 'ladder-processor', 'wavetable-oscillator-processor'];

/** The code inside a data: URL (base64 or percent-encoded), or null when it is not one. */
export function dataUrlText(url: string): string | null {
  const m = /^\s*data:([^,]*),(.*)$/is.exec(url);
  if (!m) return null;
  try { return /;base64$/i.test(m[1]) ? atob(m[2]) : decodeURIComponent(m[2]); } catch { return null; }
}

/**
 * Where a worklet module is really loaded from: superdough's own data: module -> `own`; a data: URL in `known`
 * (the exact module a package ships, like supradough's) -> its address on this site; another data: URL -> null
 * (refused).
 */
export function workletAddress(url: string, own: string, known: ReadonlyMap<string, string> = new Map()): string | null {
  if (!/^\s*data:/i.test(url)) return url;
  const mapped = known.get(url);
  if (mapped !== undefined) return mapped;
  const text = dataUrlText(url);
  if (text === null) return null;
  return SUPERDOUGH_PROCESSORS.every((p) => text.includes(`registerProcessor("${p}"`) || text.includes(`registerProcessor('${p}'`)) ? own : null;
}
