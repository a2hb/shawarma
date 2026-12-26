# Shawarma

Shawarma is a browser studio for making music with code. You describe a track in plain words, an AI assistant writes it as
[Strudel](https://strudel.cc) code, and you hear it, change it by chat or by hand, and download it. It runs on your own
computer.

> **Not hosted, not maintained.** There is no live site. This is the complete source, published as it is, for
> anyone who wants to run it, learn from it or build on it. There is no support, and issues may get no answer.

![The studio: the chat on the left, the track's code on the right with the notes that sound right now marked](docs/images/studio.png)

## What it does

- **Chat that edits the track.** The assistant reads the code, looks functions up in the Strudel reference, checks its own
  work in a sandbox and proposes an edit. Every version is kept, and Undo is one click.
- **A real editor.** Live playback with the sounding notes marked, a play button on each section, run-selection, mute and
  solo per part, sliders for numbers in the code, and a check for errors, clipping and clashing notes.
- **Export.** WAV, MP3 and video. With the render worker (hosted mode) also separate parts, MIDI, and packs with loop
  points for Godot, Unity and other engines.
- **65 ready tracks** to start from, in many styles.
- **Arabic music as a first-class citizen.** Maqam quarter tones, iqa'at rhythms, oud, ney, darbuka and riq, and the
  whole interface in English and Arabic, right to left.
- **Game night.** A board with a button for each scene and a table link that follows it for the players.
- **For agents.** A web API and an MCP server, so other AI tools can make, change and export tracks.

![Ready tracks: pick one, hear it, make it yours](docs/images/ready-tracks.png)

## Quick start

You need [Node](https://nodejs.org) 22.15 or later, pnpm (`corepack enable`), Docker (Postgres runs in it) and `ffmpeg`
on your `PATH` for MP3 files.

```sh
pnpm install
pnpm dev
```

Open http://localhost:5173. Playing, editing and exporting work at once. For the assistant, open **Settings** and paste
an [Anthropic API key](https://console.anthropic.com). It stays on your computer (in the macOS Keychain, or in
`~/.shawarma/credentials.json`) and the page never gets it back. Settings also has a
daily limit for the assistant.

No key? `SHAWARMA_FAKE_AI=1 pnpm dev` answers from a script.

To run hosted mode (accounts, sharing, admin pages) with local stand-ins for the outside services:

```sh
pnpm dev:hosted
```

More in [docs/RUNNING.md](docs/RUNNING.md).

## How it works

```mermaid
flowchart LR
  subgraph Browser
    A[Studio app<br/>React, CodeMirror] <-->|MessagePort| R[Song runtime<br/>sandboxed iframe, Strudel]
  end
  A -->|HTTP| S[Server<br/>Hono]
  S --> P[(Postgres<br/>pgvector)]
  S --> C[Check service<br/>one process per check]
  S --> W[Render worker<br/>headless Chromium]
  S --> AI[Anthropic API]
```

| Folder | What it is |
|---|---|
| `studio/app` | the editor, the player and the public pages (React, Vite) |
| `studio/check-service` | evaluates song code in a sandboxed process: errors, notes, structure; also the Strudel reference |
| `studio/render-service` | renders songs with no browser open, for the API |
| `studio/shared` | types and helpers for all of them |
| `server` | projects, versions, the assistant, exports; in hosted mode also accounts, sharing, API and admin |
| `deploy` | Docker Compose for one machine |

A song is JavaScript that a person or a model wrote, so nothing trusts it:

- In the browser it runs in an iframe with an opaque origin. It cannot reach the page, the storage or the API, and it
  talks to the app only through a private port whose messages are validated.
- On the server it runs in a fresh child process under Node's permission model, with no network, no file writes, no
  environment, a memory limit and a hard timeout.
- Endless loops are stopped by guards in the runtime, by a pre-flight check, and by process isolation.

Exports are rendered offline in chunks cut where nothing is still sounding, so a long song needs little memory and the
file is the same as one made in a single pass.

## Sounds and credits

The drum kits, the darbuka and the riq are synthesised by this project. The oud, ney, voices, rain and hand drums come
from recordings under CC0 and CC BY licences. Other instruments load over the network from their own packs. Every sound,
font and data file is credited in [THIRD-PARTY.md](THIRD-PARTY.md); if you share music or a site made with Shawarma,
keep the credits that CC BY asks for.

Shawarma stands on [Strudel](https://strudel.cc), by the Strudel authors and the live coding community. Please support
them.

## Host it yourself

`deploy/` has a Docker Compose setup with HTTPS, sign-in and the render worker. See
[docs/SELF-HOSTING.md](docs/SELF-HOSTING.md). The Terms and Privacy pages are templates: read and change them first.

## Tests

```sh
pnpm typecheck
pnpm test                          # unit tests; starts the local Postgres in Docker
pnpm --filter @shawarma/app e2e    # local mode in headless Chromium, with a scripted assistant
pnpm e2e:hosted                    # hosted mode against the local stand-ins
```

The browser tests need Playwright's browsers once: `pnpm --filter @shawarma/app exec playwright install chromium webkit`.

## Documentation

- [Running it](docs/RUNNING.md): local mode, hosted mode with stand-ins, settings, operator tools
- [Self-hosting](docs/SELF-HOSTING.md)
- [API and MCP server](docs/API.md)
- [Game files](docs/GAME-FILES.md): loop points, engines and the web player
- [Glossary of the Arabic interface](studio/app/src/i18n/ar/GLOSSARY.md)

## Licence

[AGPL-3.0-or-later](LICENSE), because Strudel is. If you let others use a changed version over a network, you must offer
them its source. `studio/shared` is [MIT](studio/shared/LICENSE). Sounds, fonts and data keep the licences in
[THIRD-PARTY.md](THIRD-PARTY.md).
