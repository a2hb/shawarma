// What the machines have on the public site (server/src/machines/presence.ts, GET /api/site/machines): the daily track
// (a passed track of today or before) and the library (a public page or a published loop pack). The site links to
// them only when they exist, so a machine that is off, or has nothing published yet, leaves no dead link. Nothing is
// linked before the answer comes (and nothing in the prerendered pages): the sitemaps list them for crawlers.
import { useEffect, useState } from 'react';

export interface MachinePages { daily: boolean; library: boolean }
export const NO_MACHINE_PAGES: MachinePages = { daily: false, library: false };

let asked: Promise<MachinePages> | null = null;

/** The answer, asked once per page load; none on a failure (nothing linked). */
export function fetchMachinePages(fetcher: typeof fetch = fetch): Promise<MachinePages> {
  asked ??= fetcher('/api/site/machines')
    .then((r) => (r.ok ? r.json() : NO_MACHINE_PAGES))
    .then((v: Partial<MachinePages>) => ({ daily: v.daily === true, library: v.library === true }))
    .catch(() => NO_MACHINE_PAGES);
  return asked;
}
/** Tests: forget the answer. */
export const resetMachinePages = () => { asked = null; };

export function useMachinePages(): MachinePages {
  const [v, setV] = useState<MachinePages>(NO_MACHINE_PAGES);
  useEffect(() => {
    let live = true;
    void fetchMachinePages().then((x) => { if (live) setV(x); });
    return () => { live = false; };
  }, []);
  return v;
}
