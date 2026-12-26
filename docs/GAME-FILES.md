# Game files: scenes, layers, crossfade

What a game (or a board) needs to play a track that changes. Two shared modules, used by the game files' zip, its
player script, and the board. Both are in `@shawarma/shared`.

## 1. Layers: `studio/shared/src/layers.ts` (plain rules, no sound)

A track has three layers: `calm`, `tense`, `fight`. They ADD UP: tense plays on top of calm, fight on top of both.

| Name | What it does |
|---|---|
| `LAYERS` | `['calm', 'tense', 'fight']` |
| `partFacts(part, rows, bars)` | What one part does in the loop, from its notes (`NoteRow[]`, the check service's `/notes`). Null: silent there |
| `planLayers(facts)` | `{ calm, tense, fight }`, each a list of `{ id, only? }`. Null: too few parts for three levels |
| `layerCode(code, plan, layer)` | The track with that layer alone (what its file holds) |
| `levelCode(code, plan, layer)` | The track at that level: the layer and those under it. For a board that plays code live |
| `levelAt(intensity)` | The highest layer heard at 0..1 |

The code these return is for playing or rendering. Never save it.

## 2. Stage: `studio/shared/src/stage.mjs` (plays files, Web Audio, no imports)

```ts
const stage = createStage('track.json' /* or the object */, { context?, output?, volume?, base? });
await stage.play(name?, { intro? });         // call it inside a tap or key press
stage.setIntensity(0..1, { now? });          // layers move at the next bar line; returns { at } or null
await stage.crossfadeTo(name, { now?, fade? }); // a track of the list, or another track.json, at the next bar line
await stage.stinger(name, { at?, stop? });   // 'win' | 'lose' | 'pickup' | 'levelup'; at: 'now' | 'beat' | 'bar'
stage.stop(seconds?); stage.setVolume(0..1); await stage.preload(name?);
stage.playing; stage.next; stage.intensity; stage.context;
```

- A scene of a board is one entry of `tracks`. A change of scene is `crossfadeTo(sceneName)`.
- `at` in every result is the exact time of the change on `stage.context`'s clock. Use it to move the picture.
- The last request wins: a second `crossfadeTo` before the bar line replaces the first.
- Nothing clips: the files leave room for all layers together, two tracks in a crossfade share one level, and the
  music goes to half under a stinger.
- `context` and `output` let a page put the stage behind its own volume or effects.

The list (`track.json`):

```json
{
  "tracks": {
    "level": { "title": "Level", "layers": ["calm.mp3", "tense.mp3", "fight.mp3"], "frames": 768000, "pad": 4800, "bars": 8, "beats": 4,
      "intro": { "file": "intro.mp3", "frames": 384000 } }
  },
  "stingers": { "win": { "file": "stinger-win.mp3", "frames": 144000, "at": "beat", "stop": true } }
}
```

`frames` are samples at 48000 a second. `pad` is how much of the loop's own sound sits before and after it in the file,
so a loop has no gap whatever the browser does with an MP3's edges.

Smaller pieces for a page with its own engine: `nextBar(now, origin, bar)`, `layerGains(intensity, layers)`,
`fadeFor(bar)`.

## 3. Code or files on a board

A board that plays live code can keep doing so: `levelCode()` gives the code of each level, and the board's own bar
swap (`studio/app/src/runtime/barSwap.ts`) changes to it on a bar line. Use the stage when the board plays files
(no engine to load, works offline, layers move with no new code).

## 4. The zip, and where it is asked for

One pack per track version, on the parts pack's rails (`part_packs.kind = 'game'`). No model is called.

Every sound's name starts with the track's (`tavern_night_boss.wav`), in a-z, 0-9 and `_` only (`gameKit.ts engineStem`).
The table leaves that out.

| Folder | What |
|---|---|
| `music/` | `menu`, `level`, `boss` (the layers added up), or `loop` when there are too few parts, or one file per scene. WAV with a `smpl` chunk, OGG with `LOOPSTART` / `LOOPLENGTH`; `intro`, and `intro_and_loop.ogg` |
| `layers/` | `calm`, `tense`, `fight`: the same number of samples, one gain |
| `stingers/` | `win`, `lose`, `pickup`, `levelup` in the track's key |
| `web/` | `shawarma-player.js` (under 15 KB), `track.json`, the MP3s, `example.html` |
| `godot/`, `unity/` | `shawarma_music.gd`, `ShawarmaMusic.cs` (`studio/shared/src/game`): both read the top `track.json` |
| `badge/` | "Music made with Shawarma", light and dark, SVG and PNG, and the snippet (`studio/shared/src/badge.ts`). Optional for the maker |
| top | `track.json` (for the engines: `gameKit.ts EngineList`), `tempo-sheet.csv` (FMOD, Wwise), `read-me.txt` (English and Arabic), `credits.txt`, `certificate.txt`, `ai-disclosure.txt` |

A change to what is in the zip: raise `GAME_FORMAT` (`gamePack.ts`), so an older zip can be made again.

The rights certificate (`studio/shared/src/certificate.ts`, `server/src/certificates/`): one for a version of a track on
the plan its maker had when the files were made. `/certificate/<id>` shows it to anyone. Its rules are the Terms' own
lines (`rights.ts`), and nothing else. It is also in the parts pack, and in Downloads.

| Where | Code |
|---|---|
| Makes it | `server/src/render/gamePack.ts`, `gameAudio.ts`, `gamePlayer.ts`; rules in `studio/shared/src/gameFiles.ts`, `stingers.ts` |
| Who may | `server/src/http/gameGate.ts` (`gameFilesLimit`), the only place |
| App | `studio/app/src/export/GameFiles.tsx`: Downloads' card, the download options, the phone's list; a shared page's link (`/open?…&for=game`) |
| One theme for a set | `shared/src/themeSet.ts` (the rule), `shared/src/likeness.ts` (the measure), `app/src/export/themeSet.ts`; the ready Arabic sets are `app/src/projects/sets` |
| Agents | `server/src/agentApi/game.ts`: `get_loop`, `get_parts`, `make_set` (`docs/API.md`) |
| Example page | `/game/example.html` (`studio/app/public/game`) |

Real-sound proof: `server/src/render/gameProof.dev.ts <folder> [track]`. `site` makes the example page's files again.
Player in both browsers: `npx playwright test -c playwright.game.config.ts` in `studio/app`.
