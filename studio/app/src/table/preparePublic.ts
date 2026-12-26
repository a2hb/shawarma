// What /table needs before its first tap.
import { getRuntime, setSoundPacks } from '../runtime/client';
import { tableChecks } from './checks';
import { readyView } from './doc';
import { setSharing } from './night/share';
import { loadNights } from './night/store';
import { READY } from './ready';
import { savesData } from './store';

/** Asks where the instrument sounds are served, and gets the player and the first scene ready before the first tap. */
export async function preparePublic(): Promise<void> {
  const x = await fetch('/api/table').then((r) => (r.ok ? r.json() : null)).then((v: { packsUrl?: string; signedIn?: boolean; boards?: boolean } | null) => v, () => null);
  setSoundPacks('hosted', x?.packsUrl ?? null);
  setSharing(x?.boards ?? false);
  void loadNights(x?.signedIn ?? false);
  const rt = getRuntime();
  rt.setPrecheck(tableChecks(null));
  const id = window.location.hash.slice(1);
  const first = readyView((READY.find((r) => r.id === id) ?? READY[0]).id).scenes[0];
  if (!savesData()) void rt.request({ type: 'deckLoad', code: first.code, cpm: first.cpm, opens: first.opens }).catch(() => {});
}
