# The studio

The parts of Shawarma that play and check songs. Nothing here imports the platform in `../server`; the editor talks to
it over HTTP only.

- `app/`: the browser editor for [Strudel](https://strudel.cc) songs (code editor, section map, run-selection, version
  history, offline render, WAV and MP3 export) and the public pages. Song code runs in a sandboxed runtime iframe.
- `check-service/`: a small HTTP service that evaluates song code in a sandboxed child process and reports errors,
  notes and structure. It also serves the Strudel reference.
- `render-service/`: a headless Chromium that renders a song with the app's own offline export.
- `shared/`: types and helpers used by all of them and by the server.

Licence: AGPL-3.0-or-later (`../LICENSE`), except `shared/`, which is MIT (`shared/LICENSE`). Sounds, fonts and
packages keep their own licences: see [`../THIRD-PARTY.md`](../THIRD-PARTY.md).

## Sounds

The sample packs are listed with their licences in `shared/src/soundPacks.ts`. In local mode the editor plays them from
Strudel's sample CDN (`strudel.b-cdn.net`) and the General MIDI instruments from `felixroos.github.io`, and loads all of
them, as strudel.cc does. A host can serve the packs itself: `/api/me` then names their URL (`packsUrl`), and the song
runtime loads every sample map, sample and soundfont from there. Hosted mode offers only the packs with a clear licence;
the check service reads `SOUND_PACKS=hosted|all` (default `all`) and treats the other packs' sounds as unknown.

## Commands

```sh
pnpm --filter @shawarma/check-service start   # the check service
pnpm --filter @shawarma/app dev               # the editor (expects the server for AI, accounts and storage)
pnpm --filter @shawarma/app build             # app -> app/dist
```

The end-to-end tests (`app/e2e`, `app/e2e-hosted`) start the server and its database too: run them from the repository
root (`pnpm --filter @shawarma/app e2e`, `pnpm e2e:hosted`).
