# Third-party work

Shawarma is licensed under the AGPL-3.0-or-later (`LICENSE`); `studio/shared` is MIT (`studio/shared/LICENSE`). It
builds on the work below, which keeps its own licences. Packages installed by pnpm carry their licences in
`node_modules`.

## Strudel

The music engine is [Strudel](https://strudel.cc) (https://codeberg.org/uzu/strudel), copyright the Strudel authors,
AGPL-3.0-or-later. Shawarma uses its packages, unchanged, and is under the same licence for that reason. Also from
Strudel:

- `studio/check-service/reference/strudel-reference.json`: its function reference and documentation, each entry with a
  link to its source at the pinned commit;
- `studio/check-service/fixtures/strudel/`: short excerpts of its source and docs, used by the reference builder's tests.

## Sounds in this repository

`studio/app/public/kits/` (with smaller copies in `light/`):

| Folder | What | Licence |
|---|---|---|
| `808`, `909`, `darbuka`, `riq` | synthesised by this project (`studio/app/scripts/make-kits.mjs`) | CC0 1.0 |
| `bongo`, `conga` | from the [Versilian Community Sample Library](https://github.com/sgossner/VCSL), Versilian Studios and contributors | CC0 1.0 |
| `oud` | built by `studio/app/scripts/make-oud.py` from three notes recorded by [hammondman](https://freesound.org/people/hammondman/) (Freesound 172682, 172683, 172684) | CC0 1.0 |
| `ney` | "[Scale of Huzzam Makam](https://freesound.org/people/ajaysm/sounds/194637/)" by [ajaysm](https://freesound.org/people/ajaysm/) (Freesound 194637), **trimmed, retuned and faded** into single notes | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `voice` | sung vowels by antoinevg and a voice by owstu (Freesound) | CC0 1.0 |
| `words` | "Female Vocal Words" by owstu (Freesound) | CC0 1.0 |
| `rain` | "Rain heavy 2 (rural)" by jmbphilmes (Freesound 200272) and "Light Rain" by soundrecorder7 (Freesound 167034) | CC0 1.0 |

`studio/app/public/learn-audio/` and `studio/app/public/game/` are recordings of this project's own example songs,
rendered by the app. Songs that use the ney or a remote pack below carry that pack's credit.

## Sounds loaded over the network

Not in this repository. The list the app shows is `studio/shared/src/soundPacks.ts`.

| Pack | By | Licence |
|---|---|---|
| [Salamander Grand Piano V3](https://archive.org/details/SalamanderGrandPianoV3) | Alexander Holm | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) |
| [Versilian Community Sample Library (VCSL)](https://github.com/sgossner/VCSL) | Versilian Studios and contributors | CC0 1.0 |
| [uzu-drumkit](https://github.com/tidalcycles/uzu-drumkit) | TidalCycles | Unlicense |
| [Mridangam samples](https://github.com/yaxu/mrid) | Arthur Carabott (2022), performed by Harishankar V Menon | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| [General MIDI instruments (WebAudioFont)](https://github.com/surikov/webaudiofontdata) | Sergey Surikov, from GeneralUser GS (S. Christian Collins), FluidR3 (Frank Wen) and other free SoundFonts | MIT, as published |
| [tidal-drum-machines](https://github.com/ritchse/tidal-drum-machines) | ritchse | none stated: local mode only |
| [uzu-wavetables](https://github.com/tidalcycles/uzu-wavetables) | Glossing; Adventure Kid (AKWF) | none stated: local mode only |

## Fonts

In `studio/app/src/assets/fonts/`, each with its licence text beside it, all SIL Open Font License 1.1: Geist, IBM Plex
Sans Arabic, Big Shoulders Display, Chakra Petch, Creepster, Fredoka, Press Start 2P and Uncial Antiqua. Geist Mono
(SIL Open Font License 1.1) comes from the `@fontsource-variable/geist-mono` package.

## Data

- `server/assets/disposable-domains.txt`: [disposable-email-domains](https://github.com/disposable-email-domains/disposable-email-domains), CC0 1.0.
- The embedding models (`server/src/search/models.ts`), downloaded on request and not part of this repository:
  jina-embeddings-v2-base-code and nomic-embed-text-v1.5, both Apache-2.0.
- `server/src/billing/saRanges.ts`: address ranges from the regional registries' public delegation files.
