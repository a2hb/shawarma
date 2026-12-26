// The web API's description (OpenAPI 3.1) at /openapi.json, for anyone, signed in or not (/v1 itself is as before:
// nothing under it answers without a key). Its paths are the ones doors.ts registerV1 has (openapi.test.ts compares).
// Never names the music engine.
import { MAX_FIT_SEC, MIN_FIT_SEC } from '@shawarma/shared';

type Schema = Record<string, unknown>;
const str = (description: string, extra: Schema = {}): Schema => ({ type: 'string', description, ...extra });
const obj = (properties: Record<string, Schema>, required: string[] = []): Schema => ({ type: 'object', properties, ...(required.length ? { required } : {}) });
const ref = (name: string): Schema => ({ $ref: `#/components/schemas/${name}` });
const json = (description: string, schema: Schema) => ({ description, content: { 'application/json': { schema } } });

const SONG_ID = { name: 'id', in: 'path', required: true, schema: { type: 'string' }, description: 'The track\'s id, from GET /v1/songs or an earlier answer.' };
const VERSION_ID = { name: 'vid', in: 'path', required: true, schema: { type: 'string' }, description: 'The version\'s id.' };
const JOB_ID = { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' }, description: 'The job\'s id.' };
const WAIT: Schema = { type: 'number', minimum: 0, maximum: 55, default: 40, description: 'Seconds to wait for the result before the answer is a job.' };
const CODE = str('The whole track as Shawarma music code (GET /v1/guide says how).', { maxLength: 100_000 });
const SAVED = obj({ song: ref('Track'), version: ref('Version'), check: ref('Check') });
const COMPOSED = obj({ song: ref('Track'), version: ref('Version'), reply: str('What Shawarma says about it.'), changes: { type: 'array', items: { type: 'string' } }, job: ref('Job') });

const FILE = { name: 'file', in: 'path', required: true, schema: { type: 'string' }, description: 'The file\'s name, from the answer that made it.' };
const GAME_FILES = {
  200: json('Every file\'s address, for the same key', obj({ status: { enum: ['done'] }, song_id: { type: 'string' }, bpm: { type: 'number' }, zip: obj({ url: { type: 'string', format: 'uri' }, bytes: { type: 'integer' } }), music: { type: 'array', items: { type: 'object' } },
    engines: obj({ list: str('track.json, read by both scripts.'), godot: str('The Godot script.'), unity: str('The Unity script.'), tempo_sheet: str('CSV for FMOD and Wwise: tempo, bars, loop points and key of each file.') }),
    certificate: { type: ['object', 'null'], description: 'The track\'s rights certificate: its number, the public page that shows it, and the text file.' },
    badge: obj({ light: str('PNG or SVG, optional to use.'), dark: str('The same for a dark page.'), read_me: str('The snippet that links to Shawarma.') }) })),
  202: json('Still being made: send the same request again after Retry-After seconds', obj({ status: { enum: ['working'] }, song_id: { type: 'string' }, step: { type: 'integer' }, steps: { type: 'integer' }, retry_after_sec: { type: 'number' } })),
};

interface Op { id: string; summary: string; scope?: string; params?: object[]; body?: Schema; ok: Record<string, object>; long?: boolean }
const op = (o: Op) => ({
  operationId: o.id, summary: o.summary,
  security: [{ key: [] }, { signIn: o.scope ? [o.scope] : [] }],
  ...(o.params ? { parameters: o.params } : {}),
  ...(o.body ? { requestBody: { required: true, content: { 'application/json': { schema: o.body } } } } : {}),
  responses: {
    ...o.ok,
    ...(o.long ? { 202: json('Not ready yet: follow the job (Location and Retry-After say where and when).', obj({ job: ref('Job') }, ['job'])) } : {}),
    default: json('An error: 401 no or bad token, 402 needs Pro, 403 the token may not do this, 404, 409 busy, 422 the code does not play, 429 over a limit (Retry-After).', ref('Error')),
  },
});

export function openApi(publicUrl: string): object {
  const base = publicUrl.replace(/\/+$/, '');
  return {
    openapi: '3.1.0',
    info: {
      title: 'Shawarma web API', version: '1',
      description: `Make instrumental tracks from words or from music code, change one part at a time, share and download them. For agents there is also an MCP server with the same tools: ${base}/mcp. In words: ${base}/docs/api. Writing the code yourself (POST /v1/songs with "code") works on a free account and uses no AI.`,
      contact: { name: 'Shawarma', url: `${base}/contact` }, termsOfService: `${base}/terms`,
    },
    servers: [{ url: base }],
    externalDocs: { url: `${base}/docs/api` },
    security: [{ key: [] }],
    paths: {
      '/v1/me': { get: op({ id: 'me', summary: 'Whose key this is, and what it may do', ok: { 200: json('The account and the key', obj({ user: obj({ email: { type: 'string' }, name: { type: ['string', 'null'] } }), credential: obj({ kind: { enum: ['key', 'oauth'] }, name: { type: 'string' }, scopes: { type: 'array', items: { type: 'string' } } }) })) } }) },
      '/v1/songs': {
        get: op({ id: 'list_songs', summary: 'Your tracks, newest first', scope: 'songs:read', ok: { 200: json('The tracks', obj({ songs: { type: 'array', items: ref('Track') } })) } }),
        post: op({
          id: 'create_song', summary: 'A new track: from your own code (write_song, songs:write, free), or from words (make_song, songs:compose, counts toward chat use)', scope: 'songs:write',
          body: { oneOf: [
            obj({ title: str('The track\'s name.', { maxLength: 100 }), code: CODE, message: str('A note for the version list.', { maxLength: 200 }) }, ['title', 'code']),
            obj({ description: str('What the track should be, in words.', { minLength: 3, maxLength: 2000 }), title: str('The track\'s name (default: from the description).', { maxLength: 100 }), length_seconds: { type: 'number', minimum: 5, maximum: 600 }, wait: WAIT }, ['description']),
          ] },
          ok: { 201: json('The new track', { anyOf: [SAVED, COMPOSED] }) }, long: true,
        }),
      },
      '/v1/songs/{id}': { get: op({ id: 'get_song', summary: 'A track: its code, newest versions and links', scope: 'songs:read', params: [SONG_ID], ok: { 200: json('The track', obj({ song: ref('Track') })) } }) },
      '/v1/songs/{id}/code': { put: op({ id: 'write_song', summary: 'Save your own code as a new version', scope: 'songs:write', params: [SONG_ID], body: obj({ code: CODE, message: str('What changed.', { maxLength: 200 }), base_version_id: str('Refuse if the track changed since this version.') }, ['code']), ok: { 200: json('The track', SAVED) } }) },
      '/v1/songs/{id}/changes': { post: op({ id: 'change_song', summary: 'Shawarma changes only what you ask for', scope: 'songs:compose', params: [SONG_ID], body: obj({ request: str('What to change, in words.', { minLength: 2, maxLength: 4000 }), wait: WAIT }, ['request']), ok: { 200: json('The track', COMPOSED) }, long: true }) },
      '/v1/songs/{id}/versions': { get: op({ id: 'list_versions', summary: 'Every version of a track', scope: 'songs:read', params: [SONG_ID], ok: { 200: json('The versions', obj({ versions: { type: 'array', items: ref('Version') } })) } }) },
      '/v1/songs/{id}/versions/{vid}': { get: op({ id: 'get_version', summary: 'One version with its code', scope: 'songs:read', params: [SONG_ID, VERSION_ID], ok: { 200: json('The version', obj({ version: ref('Version') })) } }) },
      '/v1/songs/{id}/versions/{vid}/restore': { post: op({ id: 'restore_version', summary: 'Make an earlier version the newest again', scope: 'songs:write', params: [SONG_ID, VERSION_ID], ok: { 200: json('The track', obj({ song: ref('Track'), version: ref('Version') })) } }) },
      '/v1/songs/{id}/share': { post: op({ id: 'share_song', summary: 'A public page that plays the track without signing in', scope: 'songs:write', params: [SONG_ID], body: obj({ nickname: str('The maker\'s name on the page; needed only the first time an account shares.', { minLength: 2, maxLength: 24 }) }), ok: { 200: json('The link', obj({ share: obj({ url: { type: 'string', format: 'uri' }, shared: { type: 'boolean' }, plays: { type: 'integer' }, remixes: { type: 'integer' }, remix_allowed: { type: 'boolean' } }) })) } }) },
      '/v1/songs/{id}/exports': { post: op({ id: 'export_audio', summary: 'Make an MP3 or WAV file', scope: 'audio:export', params: [SONG_ID], body: obj({ format: { enum: ['mp3', 'wav'], default: 'mp3' }, version_id: str('A version (default: the newest).'), length_seconds: { type: 'number', minimum: MIN_FIT_SEC, maximum: MAX_FIT_SEC, description: 'Make the file exactly this long, with a real ending. The track itself stays as it is.' }, wait: WAIT }), ok: { 200: json('The file\'s address, for the same key', obj({ audio: obj({ url: { type: 'string', format: 'uri' }, format: { enum: ['mp3', 'wav'] }, version_id: { type: 'string' }, song_id: { type: 'string' } }), job: ref('Job') })) }, long: true }) },
      '/v1/songs/{id}/loop': { post: op({ id: 'get_loop', summary: 'The track as files for a game engine: WAV and OGG that repeat with no gap, and an intro (Pro, or a track paid for once)', scope: 'audio:export', params: [SONG_ID], body: obj({ wait: WAIT }), ok: GAME_FILES }) },
      '/v1/songs/{id}/parts': { post: op({ id: 'get_parts', summary: 'The track as three layers (calm, tense, fight), and win, lose, pick-up and level-up sounds in its key (Pro, or a track paid for once)', scope: 'audio:export', params: [SONG_ID], body: obj({ wait: WAIT }), ok: GAME_FILES }) },
      '/v1/sets': { post: op({
        id: 'make_set', summary: 'Menu, level, boss, win and lose music in one key and speed (Pro). From a track that is there, the melody of one, or your own code it uses no AI; from words it counts toward chat use', scope: 'audio:export',
        body: { oneOf: [
          obj({ song_id: str('Make the set from this track.'), wait: WAIT }, ['song_id']),
          obj({ theme_from: str('The id of a track whose melody every scene of the new set shares.'), theme_scene: str('The scene of that track the melody comes from (default: its first).', { maxLength: 60 }), scenes: { type: 'array', items: { type: 'string', maxLength: 40 }, maxItems: 8 }, title: str('The new track\'s name.', { maxLength: 100 }), wait: WAIT }, ['theme_from']),
          obj({ code: CODE, title: str('The new track\'s name.', { maxLength: 100 }), wait: WAIT }, ['code']),
          obj({ description: str('The game and its mood, in words.', { minLength: 3, maxLength: 1200 }), title: str('The new track\'s name.', { maxLength: 100 }), scenes: { type: 'array', items: { type: 'string', maxLength: 40 }, maxItems: 8 }, wait: WAIT }, ['description']),
        ] },
        ok: { ...GAME_FILES, 201: json('Composed from words: the new track', COMPOSED) },
      }) },
      '/v1/songs/{id}/game-files.zip': { get: op({ id: 'game_files_zip', summary: 'All the game files in one zip', scope: 'audio:export', params: [SONG_ID], ok: { 200: { description: 'The zip', content: { 'application/zip': {} } } } }) },
      '/v1/songs/{id}/game-files/{file}': { get: op({ id: 'game_file', summary: 'One game file at the top of the zip', scope: 'audio:export', params: [SONG_ID, FILE], ok: { 200: { description: 'The file' } } }) },
      '/v1/songs/{id}/game-files/{folder}/{file}': { get: op({ id: 'game_file_in_folder', summary: 'One game file in a folder of the zip', scope: 'audio:export', params: [SONG_ID, { name: 'folder', in: 'path', required: true, schema: { type: 'string' }, description: 'The folder, for example music or layers.' }, FILE], ok: { 200: { description: 'The file', content: { 'audio/wav': {}, 'audio/ogg': {}, 'audio/mpeg': {} } } } }) },
      '/v1/check': { post: op({ id: 'check_code', summary: 'Check code without saving it', scope: 'songs:read', body: obj({ code: CODE }, ['code']), ok: { 200: json('Whether it plays', ref('Check')) } }) },
      '/v1/sounds': { get: op({ id: 'list_sounds', summary: 'The sounds the code can use', scope: 'songs:read', params: [{ name: 'query', in: 'query', schema: { type: 'string', maxLength: 60 }, description: 'Part of a sound name.' }], ok: { 200: json('The sounds', obj({ groups: { type: 'array', items: obj({ name: { type: 'string' }, names: { type: 'array', items: { type: 'string' } } }) }, matches: { type: 'array', items: { type: 'string' } } })) } }) },
      '/v1/guide': { get: op({ id: 'guide', summary: 'How to write Shawarma music code', scope: 'songs:read', ok: { 200: json('The guide, as Markdown', obj({ title: { type: 'string' }, text: { type: 'string' } })) } }) },
      '/v1/jobs/{id}': { get: op({ id: 'get_job', summary: 'A long request\'s state and result', params: [JOB_ID, { name: 'wait', in: 'query', schema: { type: 'number', minimum: 0, maximum: 55 }, description: 'Seconds to wait for it.' }], ok: { 200: json('The job', obj({ job: ref('Job') })) } }) },
      '/v1/jobs/{id}/audio': { get: op({ id: 'job_audio', summary: 'An export\'s file, for the key that asked for it', scope: 'audio:export', params: [JOB_ID], ok: { 200: { description: 'The file', content: { 'audio/mpeg': {}, 'audio/wav': {} } } } }) },
    },
    components: {
      securitySchemes: {
        key: { type: 'http', scheme: 'bearer', description: `An API key (shk_…) from ${base}/development. A free account can make one.` },
        signIn: { type: 'oauth2', flows: { authorizationCode: { authorizationUrl: `${base}/oauth/authorize`, tokenUrl: `${base}/oauth/token`, refreshUrl: `${base}/oauth/token`, scopes: {
          'songs:read': 'Read tracks, versions, sounds and the guide; check code', 'songs:write': 'Save, restore and share tracks', 'songs:compose': 'Have Shawarma make and change tracks', 'audio:export': 'Download MP3, WAV and game files',
        } } } },
      },
      schemas: {
        Track: obj({ id: { type: 'string' }, name: { type: 'string' }, code: str('The track\'s music code.'), updated_at: { type: 'string', format: 'date-time' }, app_url: str('Opens the track in the app.', { format: 'uri' }), share_url: { type: ['string', 'null'], description: 'Its public page, when shared.' }, head_version_id: { type: ['string', 'null'] }, versions_count: { type: 'integer' }, versions: { type: 'array', items: ref('Version') } }, ['id', 'name']),
        Version: obj({ id: { type: 'string' }, n: { type: 'integer' }, source: { type: 'string' }, message: { type: 'string' }, created_at: { type: 'string', format: 'date-time' }, code: { type: 'string' } }, ['id', 'n']),
        Check: obj({ ok: { type: 'boolean' }, error: { type: 'string' }, unknown_sounds: { type: 'array', items: { type: 'string' } }, duration_sec: { type: ['number', 'null'] } }, ['ok']),
        Job: obj({ id: { type: 'string' }, kind: { enum: ['make', 'change', 'export'] }, status: { enum: ['queued', 'running', 'done', 'failed'] }, poll_url: { type: 'string', format: 'uri' }, retry_after_sec: { type: 'number' }, result: { type: 'object' }, error: obj({ message: { type: 'string' }, code: { type: 'string' } }) }, ['id', 'status']),
        Error: obj({ error: str('What went wrong, in words.'), code: { type: 'string' }, retry_after_sec: { type: 'number' } }, ['error']),
      },
    },
  };
}
