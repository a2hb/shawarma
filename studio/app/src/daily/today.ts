// "Today's track" where people start: a bar on the question screen and a card on the home page, only while the daily
// track machine is on and a passed track is public (GET /api/site/machines says daily, and GET /api/daily answers).
// Play plays it in place; "Make your own from this" puts its request in the box.
import { useEffect, useState } from 'react';
import type { Lang } from '@shawarma/shared';
import { fetchMachinePages, type MachinePages } from '../landing/machinePages';
import { getDaily, type DailyView } from './api';

/** Whether to show today's track: the machine says there is one, it loaded, and the chat can make one from it. */
export function todayShown(machines: MachinePages | null, view: DailyView | null, chatOff = false): boolean {
  return Boolean(machines?.daily && view?.track && view.track.code.trim()) && !chatOff;
}

/** Its name and one line, in the page's language. */
export function todayWords(view: DailyView, l: Lang): { name: string; line: string } {
  return { name: view.track.title[l] || view.track.title.en, line: view.track.request[l] || view.track.request.en };
}

/** Today's track, once per page load; null while it loads, when the machine is off, or on any failure. */
let asked: Promise<DailyView | null> | null = null;
export function loadToday(fetcher: typeof fetch = fetch): Promise<DailyView | null> {
  asked ??= fetchMachinePages(fetcher)
    .then((m) => (m.daily ? getDaily(null) : null))
    .then((v) => (todayShown({ daily: true, library: false }, v) ? v : null))
    .catch(() => null);
  return asked;
}
/** Tests: forget the answer. */
export const resetToday = () => { asked = null; };

/** The hook for the question screen: `on` false (the chat is off) asks nothing. */
export function useToday(on: boolean): DailyView | null {
  const [v, setV] = useState<DailyView | null>(null);
  useEffect(() => {
    if (!on) return undefined;
    let live = true;
    void loadToday().then((x) => { if (live) setV(x); });
    return () => { live = false; };
  }, [on]);
  return v;
}
