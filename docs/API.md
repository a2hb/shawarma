# Shawarma for agents: API keys, the web API and the MCP server

`https://shawarma.example` stands for the address you run Shawarma at.

People ask an agent (Claude Code, Codex, Cursor, Claude.ai, ChatGPT) for a track, and get a real Shawarma track
back: a link that plays, an audio file, and a track the agent can keep changing. The code is in `server/src/agentApi/`; the pages in `studio/app/src/developer/` and
`studio/app/src/landing/Developers.tsx` (`/developers`, public). Hosted mode only: local mode has no keys and no `/v1`.

There is one service (`service.ts`) and two doors to it:

| Door | Address | For |
|---|---|---|
| MCP server | `POST /mcp` (Streamable HTTP, stateless) | Agents. Claude Code: `claude mcp add --transport http shawarma https://shawarma.example/mcp --header "Authorization: Bearer shk_…"`. Claude.ai and ChatGPT: "Add connector" with the same address, then sign in (OAuth). Gemini and AI Mode in Search: Google's Connected Apps, registered in the Google Connected Console. |
| Web API | `/v1/…` (JSON) | People who write their own code. |

## Who can call

- `/mcp` answers a few messages with no `Authorization` header at all (`openDoor.ts`): `initialize`, `ping`,
  `notifications/initialized`, `tools/list`, and `tools/call` for `guide`, `list_sounds` and `check_code`. No model, nothing
  saved; 60 messages a minute per network, 10 of them code checks, and 60 code checks a minute from everyone together.
  A second lock is in `mcpServer`: a private tool with no caller throws. A batch with one private message is refused whole.
  `GET /mcp` without a token is 405 (a 401 there would open an app's sign-in). `server/discover` gets "method not found",
  not 401, or Claude Code would ask for a sign-in before it looks.
  Cursor and ChatGPT still get the 401 on their first message (by name): they do not start a sign-in from a later one.
- Every other request to `/v1` and `/mcp` needs `Authorization: Bearer <token>`. The token is an **API key**
  (`shk_…`) or an **OAuth access token** (`sha_…`). The session cookie is never read on these addresses.
- Keys and OAuth tokens never work on the app's own routes (`/api/…`): they cannot change billing, delete the
  account, or make or revoke keys. Those need the person's session.
- `/v1` and `/mcp` answer any `Origin` (there are no cookies, so a page cannot use them for someone) and send CORS
  headers. Only this site's host is answered. `/api` keeps its Origin check.
- No token, or a bad one: `401` with `WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource/mcp"`
  (or `/v1`). A token without the scope a call needs: `403` with `error="insufficient_scope", scope="…"`.

### Scopes

| Scope | Allows |
|---|---|
| `songs:read` | list and read tracks and versions, `list_sounds`, `guide`, `check_code` |
| `songs:write` | `write_song`, `restore_version`, `share_song` |
| `songs:compose` | `make_song`, `change_song` (uses the AI allowance) |
| `audio:export` | `export_audio` (Free: 3 MP3s a month), `get_loop`, `get_parts`, `make_set` (Pro) |

A new key has all four unless the Development page asks for fewer. An OAuth app gets what the person allowed.

### API keys (the Development page)

The Development page (`/development`, signed in, opened from the avatar menu) uses these session routes:

| Route | Does |
|---|---|
| `GET /api/developer` | keys, OAuth connections, the MCP and API addresses, the scopes in words, the plan's limits |
| `GET /api/developer/keys` | the keys, with their use in the last 30 days (requests, compositions, writes, exports, AI cost) |
| `POST /api/developer/keys {name, scopes?}` | a new key: `{ key, secret }`. The secret is shown this once |
| `DELETE /api/developer/keys/:id` | revoke; the key stops at once |
| `GET /api/developer/connections` | apps signed in with OAuth, with their use |
| `DELETE /api/developer/connections/:id` | disconnect; its tokens stop at once |

A key is `shk_` and 32 random bytes. Only its SHA-256 is stored, with its last four characters. At most 20 keys per
person.

## OAuth for connectors

Shawarma is its own authorization server, following the MCP authorization spec (revision 2026-07-28).

| Address | Does |
|---|---|
| `GET /.well-known/oauth-protected-resource/mcp` (also `/v1`, and the root) | RFC 9728: the resource, its authorization server, the scopes |
| `GET /.well-known/oauth-authorization-server` | RFC 8414: endpoints; PKCE `S256` only; `client_id_metadata_document_supported`; `authorization_response_iss_parameter_supported` |
| `POST /oauth/register` | RFC 7591 dynamic registration. Redirects must be `https`, or `http` to `localhost`, `127.0.0.1` or `[::1]`. Google's wildcard forms (`https://oauth-redirect[-sandbox\|-test].googleusercontent.com/r/*` and `/a/*`) match any address under that Google host and path; any other redirect must match exactly |
| `GET /oauth/authorize` | the code flow. A client ID metadata document (an `https` client_id) is fetched (public addresses only, no redirects, 64 KB, 5 s) and cached |
| `GET /consent?request=…` | the app's screen: "Allow *app* to use your Shawarma?" (`studio/app/src/developer/ConsentPage.tsx`). Claude.ai, ChatGPT and Google Gemini (redirects to `claude.ai`, `chatgpt.com`, or Google's three `oauth-redirect…googleusercontent.com` hosts) get a "Verified connector" mark and are named by us (Claude, ChatGPT, Google Gemini), whatever the client calls itself; any other app a warning, and an app on this computer says so. Signed out: Google or an email code first, then back |
| `GET/POST /api/oauth/requests/:id` | what the screen shows, and the answer (session and this site's Origin, as all of `/api`) |
| `POST /oauth/token` | `authorization_code` (with `code_verifier`) and `refresh_token` |
| `POST /oauth/revoke` | RFC 7009; revoking a refresh token disconnects the app (for Google's clients, any token does) |
| `GET /.well-known/google-connected-apps` | Google Connected Console's domain proof, `{"verification_tokens": [...]}` from `SHAWARMA_GOOGLE_CONNECTED_APPS_TOKENS`; 404 when unset |

- Codes live 5 minutes and work once. A code used twice revokes what it gave out.
- Access tokens live 1 hour. Refresh tokens live 30 days and are swapped for a new pair on every use. A used
  refresh token presented again revokes the whole connection (it was copied).
- Google's clients are the exception (Google asks for it: "do not rotate"). A client whose every registered redirect
  is one of Google's (`googleClient` in `oauth/server.ts`) gets the same refresh token back on every refresh, with its
  expiry moved 30 days on; using it again is normal, not theft. It is still stored as a hash, bound to its client,
  and ends when it is not used for 30 days, or when any of its tokens is revoked (Gemini's "unlink" posts either).
- Every token names its resource (RFC 8707): a token for `/mcp` does not work on `/v1`.
- Redirects back to the app carry `state` and `iss` (RFC 9207).
- Codes, tokens and client secrets are stored as hashes only.

## The skill file (/skill.md)

`/skill.md` (`server/src/agentApi/skill.ts`) is a SKILL.md for coding agents, served to anyone. It puts the free path first
(the agent writes the track, `check_code`, then `write_song`) and carries the whole `guide` text. `/developers` gives one
command for each agent that saves it: `~/.claude/skills/shawarma-music/` for Claude Code, `~/.agents/skills/shawarma-music/` for
Codex and Cursor. For Claude Code and Codex the same command adds the MCP server, and the app signs in by itself; Cursor needs a
key (its redirect address is not one the sign-in accepts). A test holds the commands and the file together
(`studio/app/src/developer/setup.test.ts`, `skill.test.ts`).

## The tools (MCP) and routes (/v1)

Every MCP tool declares annotations (`TOOL_HINTS` in `doors.ts`; test: `mcp.test.ts`). `get_song`, `list_songs`,
`list_sounds`, `check_code`, `guide` and `get_job` are read-only. The rest change things but none deletes anything
(every change is a new version). `destructiveHint` is true for the three that change what a track is now
(`change_song`, `write_song`, `restore_version`), so an app may ask the person first, and false for the others; `share_song` is the one with
`openWorldHint` (it makes a public page) and is idempotent (sharing again updates the same link). The descriptions of
`make_song`, `change_song`, `get_loop`, `get_parts` and `make_set` say "Needs Shawarma Pro"; `export_audio` says what Free has.

| MCP tool | /v1 | Who pays |
|---|---|---|
| `make_song` {description, title?, length_seconds?, wait_seconds?} | `POST /v1/songs` {description, …} | the AI allowance (Pro; Free only while its 5 free replies of the week last) |
| `change_song` {song_id, request} | `POST /v1/songs/:id/changes` | the AI allowance |
| `get_song` {song_id} | `GET /v1/songs/:id` | free |
| `list_songs` | `GET /v1/songs` | free |
| (versions) | `GET /v1/songs/:id/versions`, `GET /v1/songs/:id/versions/:vid` | free |
| `restore_version` {song_id, version_id} | `POST /v1/songs/:id/versions/:vid/restore` | free |
| `share_song` {song_id, nickname?} | `POST /v1/songs/:id/share` | free |
| `export_audio` {song_id, format?, version_id?, length_seconds?} | `POST /v1/songs/:id/exports`; the file: `GET /v1/jobs/:id/audio` | Free: 3 MP3s a month, the same count as the app; WAV and more: Pro |
| `get_loop` {song_id, wait_seconds?} | `POST /v1/songs/:id/loop`; the files: `GET /v1/songs/:id/game-files.zip`, `GET /v1/songs/:id/game-files/:folder/:file` | Pro, no model money |
| `get_parts` {song_id, wait_seconds?} | `POST /v1/songs/:id/parts` | Pro, no model money |
| `make_set` {song_id or theme_from or code or description, theme_scene?, title?, scenes?, wait_seconds?} | `POST /v1/sets` | Pro; `description` also uses the AI allowance, the others do not. `theme_from`: a new track whose scenes share that track's melody, by rule (`shared/src/themeSet.ts`) |
| `list_sounds` {query?} | `GET /v1/sounds?query=` | free |
| `write_song` {code, title? or song_id, message?} | `POST /v1/songs` {title, code}; `PUT /v1/songs/:id/code` {code} | free, no AI cost |
| `check_code` {code} | `POST /v1/check` | free |
| `guide` | `GET /v1/guide` | free |
| `get_job` {job_id, wait_seconds?} | `GET /v1/jobs/:id?wait=` | free |

The public reference of these tools is `/docs/api` (and `/docs/api.md`), made from
`studio/app/src/developer/apiReference.ts`. Tests keep it equal to this table (`guide.test.ts`) and to the tools and
arguments the server really has (`mcp.test.ts`): change all three together.

The descriptions and the guide say "Shawarma music code" (tests: `guide.test.ts`, `mcp.test.ts`, `v1.test.ts`).

### Game files

`get_loop`, `get_parts` and `make_set` (`agentApi/game.ts`) read one pack of the track's newest version
(`render/gamePack.ts`, `docs/GAME-FILES.md`): the first call makes it, the next ones only read it. While it is made
the answer is `202` with `{status: "working", step, steps}` and `Retry-After` (MCP: the same in words); there is no
job to poll, the same call again looks. The answer has `engines` (`track.json`, the Godot and Unity scripts, the tempo
sheet), `certificate` (`{id, url, file}`, null in local mode) and `badge`. File names start with the track's name: take
each address from the answer. Who may: `http/gameGate.ts`, the same for the app.

### Two ways to compose

- **Shawarma composes** (`make_song`, `change_song`): the same composer as the app's chat, with the same notes
  (album memory, learned choices, earlier decisions) and the model router. Each round goes through the same usage
  meter as the chat; every usage row names the key or connection (`usage_events.api_key_id`,
  `oauth_connection_id`). The track is saved as an AI version; the app's chat shows the request and the reply. Code
  that does not play is not saved.
- **The agent composes** (`write_song`): the agent writes the code with `guide`, `list_sounds` and `check_code`.
  Shawarma checks it (and refuses code that does not play or hangs), then saves it. No model money.

Every track in a result has `app_url` (`/open?song=<id>`): it opens that track in the app (signed in).

### Long work

Composing and audio can take a while. A request waits up to `wait` seconds (default 40, at most 55) for the
result. When it is not ready, `/v1` answers `202` with `{ job }`, a `Location` and `Retry-After`; MCP answers with
the job and says to call `get_job`. The work runs from the Postgres queue (job kind `agent_compose`, in workers
of their own), so a restart does not lose it: a server that shuts down puts its running composition back in the
queue and the next server finishes it. A job is never retried after an error of its own (its rounds are paid for).

### One reply at a time

A person has one AI reply running at a time, shared with the app's chat. A second composition while one runs:
`409 busy` with `Retry-After` (and the running job, when it is the API's). While the API composes, the app's chat
waits its turn ("Shawarma is still working on …").

### Free and Pro

| | Free | Pro (and its trial) |
|---|---|---|
| `make_song`, `change_song` | only on the 5 free replies a week; then `402 pro_required` (the message points at `write_song`) | the monthly allowance ($6 of model cost) and top-ups |
| `write_song`, `restore_version` | 30 new tracks a day (they count toward the 3 projects), 300 saves a day | 1000 new tracks, 3000 saves a day |
| `check_code` | 300 a day | 3000 a day |
| `export_audio` | 3 MP3s a month, counted together with the app (`billing/entitlements.ts`), then `402 free_mp3`; WAV: `402 pro_export`; 10 files asked for in 24 hours at most | yes, up to 5 minutes of audio |
| `get_loop`, `get_parts`, `make_set` | `402 pro_game` | yes, 10 packs of files a day, for tracks up to 3 minutes |

### Where a track may be used

You own what you make. Free covers your social videos, and free games with a credit line. Pro covers your own games, apps and other projects, also ones that earn money. Studio covers client work.
One track paid for once covers one game or one video project. The words come from `studio/shared/src/rights.ts`, the one
source for every page, the agent tools' instructions and the guide (test: `studio/app/src/landing/rightsWords.test.ts`).

### Limits

All in `server/src/agentApi/options.ts` (`AGENT_LIMITS`), besides the person's own (the chat, saves, checks and
exports limits of `auth/limits.ts`, counted together with the app):

- per key or connection: 300 requests in 10 minutes, and 30 compositions an hour;
- code up to 100,000 characters; at most 20 keys per person;
- per IP address: 20 OAuth registrations an hour, 120 token requests in 10 minutes.

### Audio

`export_audio` asks the render worker (`server/src/render/index.ts` `requestRender`, `projectId` = the project's
uuid, at most `AGENT_LIMITS.exportMaxSeconds` = 300 s) and follows it with `getRender`. The render's own link is
the app's session route, so the result's `audio.url` is `GET /v1/jobs/:id/audio` instead: it serves the file to
the key or OAuth connection that asked for the export (and only that one, with `audio:export`), never to the
session. Three renders waiting: `409 busy`. A render that fails says why (a missing sound, a silent track). Tracks
with the person's own uploaded samples render with them (docs/RUNNING.md, render worker).
`SHAWARMA_FAKE_RENDER=1` answers every render at once with a stand-in file (dev only).

## The description for machines

`GET /openapi.json` is the web API as OpenAPI 3.1 (`openapi.ts`), for anyone. A test compares its paths with the routes.

## Tables (migration 032)

`api_keys`, `oauth_clients`, `oauth_requests`, `oauth_connections`, `oauth_codes`, `oauth_tokens`, `api_jobs`,
`api_usage_days`, and two nullable columns on `usage_events`.
The daily `purge_auth` job removes old requests, codes, tokens, finished jobs and apps nobody connected.

## Tests

- Server: `server/src/agentApi/*.test.ts` (keys, bearer, v1, oauth, mcp with the SDK client against a listening
  server, jobs, guide).
- End to end: `studio/app/e2e-hosted/agentMcp.spec.ts`: a key made on the Development page, an agent over MCP
  (make, change, share, export with the real render worker, download with the key), the key's use on the page,
  `/open?song=`, a track with an uploaded sample rendered, a connector's OAuth sign-in through the consent screen
  (signed in, and signed out with an email code), and `/developers` in the sitemap.
- Pages: `studio/app/src/developer/developer.test.tsx` (the Development page's and consent screen's states),
  `seo/seo.test.ts` (/developers, and its setup lines against the server's routes and tools).
