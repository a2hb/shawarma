// Per-language words laid over English content (the "Made for" pages, the use cases, the templates, the cheat
// sheet). The English content is the source: it holds the code, ids, paths and sound names. A language's content
// file holds only its words, in the same shape (objects by key, lists by place), and layOver puts them on top.
// Anything the words leave out stays English, so a half-translated page still works.

/** The words of `T`: the same shape, every part optional (lists by place). */
export type Words<T> = T extends string ? string
  : T extends readonly (infer E)[] ? readonly (Words<E> | undefined)[]
  : T extends (...args: never[]) => unknown ? never
  : T extends object ? { readonly [K in keyof T]?: Words<T[K]> }
  : never;

/** `base` with `top`'s words on it. Strings are replaced, objects and lists are merged part by part. */
export function layOver<T>(base: T, top: Words<T> | undefined): T {
  if (top === undefined || top === null) return base;
  if (typeof base === 'string') return (typeof top === 'string' ? top : base) as T;
  if (Array.isArray(base)) {
    const list = top as readonly unknown[];
    return base.map((b, i) => layOver(b, list[i] as never)) as T;
  }
  if (base && typeof base === 'object') {
    const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
    for (const [k, v] of Object.entries(top as Record<string, unknown>)) {
      if (k in out) out[k] = layOver(out[k], v as never);
    }
    return out as T;
  }
  return base;
}
