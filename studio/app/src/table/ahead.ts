// The first bars of the scenes a game master may tap next, loaded quietly while one plays. Without it the first tap
// on a fight waited for its sounds and came in more than a bar late.
/** `load` says whether everything came. Each scene is asked for once; a newer call takes over from the one before. */
export function createAhead<S extends { code: string }>(load: (s: S) => Promise<boolean>): (scenes: readonly S[], playing: S) => Promise<void> {
  const here = new Set<string>();
  let turn = 0;
  return async (scenes, playing) => {
    const mine = ++turn;
    here.add(playing.code);
    const at = Math.max(0, scenes.findIndex((s) => s.code === playing.code));
    for (const s of [...scenes.slice(at + 1), ...scenes.slice(0, at)]) {
      if (mine !== turn) return;
      if (!here.has(s.code) && await load(s)) here.add(s.code);
    }
  };
}
