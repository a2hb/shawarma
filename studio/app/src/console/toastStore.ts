// One transient notice at a time, shown over the song panel whatever tab is open (Toast.tsx).
import { useSyncExternalStore } from 'react';

/** `action`: one button next to the message ("Share" after a kept song), which also dismisses it. */
export interface Toast { id: number; message: string; kind: 'notice' | 'error'; action?: { label: string; run(): void } }

export function createToastStore() {
  let current: Toast | null = null;
  let nextId = 1;
  const subs = new Set<() => void>();
  const emit = () => subs.forEach((fn) => fn());
  return {
    get: () => current,
    subscribe(fn: () => void) { subs.add(fn); return () => { subs.delete(fn); }; },
    show(message: string, kind: Toast['kind'] = 'notice', action?: Toast['action']) {
      if (!message.trim()) return;
      current = { id: nextId++, message, kind, ...(action ? { action } : {}) };
      emit();
    },
    /** Hides the toast `id` (a newer one stays). */
    dismiss(id: number) { if (current?.id === id) { current = null; emit(); } },
  };
}

export const toasts = createToastStore();
export const useToast = () => useSyncExternalStore(toasts.subscribe, toasts.get, toasts.get);

/**
 * How long a toast stays: long enough to read it (errors a bit longer); null: one with an action stays until it is
 * dismissed, so its button never disappears under a finger or a screen reader.
 */
export const toastMs = (t: Toast): number | null => (t.action ? null : Math.min(12_000, Math.max(t.kind === 'error' ? 7000 : 4000, t.message.length * 60)));
