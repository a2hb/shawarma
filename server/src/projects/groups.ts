// Projects: folders of songs, like Claude's projects. Each has a memory (what Shawarma should know about
// every song in it) and a sound palette (the sounds to build with). Both go into the assistant's request
// for any song in the project (projectNote). Songs are the `projects` rows; this is `song_groups`.
import type { Queryable } from '../db';
import { NotFoundError } from './store';
import { EMPTY_PALETTE, paletteText, type Palette } from './palette';

/** `color`: one of the six track colours (1-6), or null. */
export interface SongGroup { id: string; name: string; memory: string; sounds: string[]; palette: Palette; color: number | null; songs: number; updatedAt: string }

export const GROUP_LIMITS = { name: 80, memory: 4000, sounds: 40, sound: 60 } as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export class GroupNotFoundError extends NotFoundError { constructor() { super('That project was not found.'); } }

export async function listGroups(db: Queryable, owner: string): Promise<SongGroup[]> {
  const r = await db.query<{ id: string; name: string; memory: string; sounds: string[]; palette: Palette; color: number | null; songs: number; updated_at: Date }>(
    `select g.id, g.name, g.memory, g.sounds, g.palette, g.color, g.updated_at,
            (select count(*)::int from projects p where p.group_id = g.id and p.trashed_at is null) as songs
       from song_groups g where g.owner_id = $1 order by g.updated_at desc`, [owner]);
  return r.rows.map((g) => ({ id: g.id, name: g.name, memory: g.memory, sounds: g.sounds, palette: g.palette ?? EMPTY_PALETTE, color: g.color ?? null, songs: g.songs, updatedAt: g.updated_at.toISOString() }));
}

const clean = (p: { name?: string; memory?: string; sounds?: string[] }) => ({
  ...(p.name !== undefined ? { name: p.name.trim().slice(0, GROUP_LIMITS.name) || 'Untitled project' } : {}),
  ...(p.memory !== undefined ? { memory: p.memory.trim().slice(0, GROUP_LIMITS.memory) } : {}),
  ...(p.sounds !== undefined ? { sounds: [...new Set(p.sounds.map((s) => s.trim()).filter(Boolean).map((s) => s.slice(0, GROUP_LIMITS.sound)))].slice(0, GROUP_LIMITS.sounds) } : {}),
});

export async function createGroup(db: Queryable, owner: string, p: { name: string; memory?: string; sounds?: string[] }): Promise<SongGroup> {
  const c = clean({ memory: '', sounds: [], ...p });
  const r = await db.query<{ id: string; updated_at: Date }>(
    'insert into song_groups (owner_id, name, memory, sounds) values ($1, $2, $3, $4) returning id, updated_at', [owner, c.name, c.memory, c.sounds]);
  return { id: r.rows[0].id, name: c.name!, memory: c.memory!, sounds: c.sounds!, palette: EMPTY_PALETTE, color: null, songs: 0, updatedAt: r.rows[0].updated_at.toISOString() };
}

export async function updateGroup(db: Queryable, owner: string, id: string, p: { name?: string; memory?: string; sounds?: string[]; color?: number | null }): Promise<void> {
  if (!UUID.test(id)) throw new GroupNotFoundError();
  const c = clean(p);
  // color: undefined keeps it, null clears it
  const r = await db.query(
    `update song_groups set name = coalesce($3, name), memory = coalesce($4, memory), sounds = coalesce($5, sounds),
            color = case when $6 then $7::smallint else color end, updated_at = now()
      where id = $1 and owner_id = $2`, [id, owner, c.name ?? null, c.memory ?? null, c.sounds ?? null, p.color !== undefined, p.color ?? null]);
  if (!r.rowCount) throw new GroupNotFoundError();
}

export async function readPalette(db: Queryable, owner: string, id: string): Promise<Palette> {
  if (!UUID.test(id)) throw new GroupNotFoundError();
  const r = await db.query<{ palette: Palette }>('select palette from song_groups where id = $1 and owner_id = $2', [id, owner]);
  if (!r.rows[0]) throw new GroupNotFoundError();
  return r.rows[0].palette ?? EMPTY_PALETTE;
}

export async function savePalette(db: Queryable, owner: string, id: string, palette: Palette): Promise<void> {
  const r = await db.query('update song_groups set palette = $3, updated_at = now() where id = $1 and owner_id = $2', [id, owner, JSON.stringify(palette)]);
  if (!r.rowCount) throw new GroupNotFoundError();
}

/** Deleting a project keeps its songs; they go back to Recents only. */
export async function deleteGroup(db: Queryable, owner: string, id: string): Promise<void> {
  if (!UUID.test(id)) throw new GroupNotFoundError();
  const r = await db.query('delete from song_groups where id = $1 and owner_id = $2', [id, owner]);
  if (!r.rowCount) throw new GroupNotFoundError();
}

/** Moves a song (by its slug) into a project, or out of it (null). */
export async function setSongGroup(db: Queryable, owner: string, slug: string, groupId: string | null): Promise<void> {
  if (groupId !== null) {
    if (!UUID.test(groupId)) throw new GroupNotFoundError();
    const g = await db.query('select 1 from song_groups where id = $1 and owner_id = $2', [groupId, owner]);
    if (!g.rowCount) throw new GroupNotFoundError();
  }
  // only the live track: a trashed one with the same id keeps its own album
  const r = await db.query('update projects set group_id = $3 where owner_id = $1 and slug = $2 and trashed_at is null', [owner, slug, groupId]);
  if (!r.rowCount) throw new NotFoundError('That track was not found.');
}

/** What the assistant is told about the song's project, or null when the song is in none (or it says nothing). */
export async function projectNote(db: Queryable, owner: string, slug: string): Promise<string | null> {
  const r = await db.query<{ name: string; memory: string; sounds: string[]; palette: Palette | null }>(
    `select g.name, g.memory, g.sounds, g.palette from projects p join song_groups g on g.id = p.group_id
      where p.owner_id = $1 and p.slug = $2 and p.trashed_at is null`, [owner, slug]);
  const g = r.rows[0];
  const palette = g ? paletteText(g.palette ?? EMPTY_PALETTE) : null;
  if (!g || (!g.memory && !g.sounds.length && !palette)) return null;
  return [
    `PROJECT: this track is part of the person's album "${g.name}". Keep it consistent with the album.`,
    g.memory ? `What they want you to remember for every track in it:\n${g.memory}` : null,
    g.palette?.description ? `The album's sound: ${g.palette.description}` : null,
    palette ? `The album's sounds, one per role (build each part with its role's sound; others only if asked or none fits):\n${palette}` : null,
    g.sounds.length ? `Build with these sounds when a part needs one (others only if asked or none fits): ${g.sounds.join(', ')}` : null,
  ].filter(Boolean).join('\n');
}
