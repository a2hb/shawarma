import { expect, test } from 'vitest';
import { editChunks, MAX_HUNK_LINES } from './chunkers/edit';
import { MAX_SONG_CHUNKS, songChunks } from './chunkers/song';
import { codeFeatures, miniSoundNames } from './features';
import { MAX_CHUNK_CHARS } from './types';

const layer = (i: number) => `  note("c${i} e${i} g${i} b${i}").s("sawtooth").lpf(${400 + i * 100}).room(0.${i}).delay(.25) /* layer ${i} ${'x'.repeat(200)} */`;

test('long songs also split into stack layers', () => {
  const code = `setcpm(30)\nconst drums = s("bd*4, hh*8").bank("RolandTR909")\nstack(\n  drums,\n${[1, 2, 3, 4, 5, 6].map(layer).join(',\n')}\n)`;
  expect(code.length).toBeGreaterThan(MAX_CHUNK_CHARS);
  const chunks = songChunks(code, { kind: 'song', refBase: 'song:big', title: 'Big' });
  expect(chunks.map((c) => c.sourceRef)).toEqual(['song:big', ...[1, 2, 3, 4, 5, 6, 7].map((i) => `song:big#layer-${i}`)]);
  const drums = chunks[1];
  expect(drums.title).toBe('Big, layer 1 (bd, hh)');
  // the layer is shown with the definition it uses and the tempo
  expect(drums.content).toBe('setcpm(30)\nconst drums = s("bd*4, hh*8").bank("RolandTR909")\ndrums');
  expect(drums.features).toMatchObject({ sounds: ['bd', 'hh'], banks: ['RolandTR909'], cps: 0.5 });
  for (const c of chunks) expect(c.content.length).toBeLessThanOrEqual(MAX_CHUNK_CHARS);
});

test('long songs split into arrange sections with their labels', () => {
  const section = (name: string, i: number) => `const ${name} = stack(\n${layer(i)},\n${layer(i + 1)}\n)`;
  const code = `setcpm(120/4)\n${section('intro', 1)}\n${section('verse', 3)}\n${section('drop', 5)}\narrange(\n  [4, intro], // intro\n  [8, verse], // verse\n  [8, drop], // drop\n)`;
  expect(code.length).toBeGreaterThan(MAX_CHUNK_CHARS);
  const chunks = songChunks(code, { kind: 'song', refBase: 'song:p1', title: 'Your song "Night"', extra: { projectId: 'p1' } });
  expect(chunks[0].features.sections).toEqual(['intro', 'verse', 'drop']);
  expect(chunks[0].features.cps).toBe(0.5);
  expect(chunks.slice(1).map((c) => [c.sourceRef, c.title])).toEqual([
    ['song:p1#section-1', 'Your song "Night", section "intro"'],
    ['song:p1#section-2', 'Your song "Night", section "verse"'],
    ['song:p1#section-3', 'Your song "Night", section "drop"'],
  ]);
  expect(chunks[2].content).toContain('const verse = stack(');
  expect(chunks[2].content).toContain('[8, verse]');
  expect(chunks[2].content).not.toContain('const drop');
  expect(chunks.every((c) => c.features.projectId === 'p1')).toBe(true);
});

test('short songs stay one chunk', () => {
  const chunks = songChunks('s("bd sd")', { kind: 'song', refBase: 'song:x', title: 'X' });
  expect(chunks).toHaveLength(1);
  expect(chunks[0].content).toBe('s("bd sd")');
});

test('accepted edits: request, hunks before/after (at most 40 lines) and summary', () => {
  const base = 'setcpm(30)\ns("bd sd")\nnote("c e g").s("sine")\n';
  const code = 'setcpm(30)\ns("bd*2 sd").bank("RolandTR808")\nnote("c e g").s("sine")\n';
  const [c] = editChunks({ proposalId: 'abc', request: 'punchier 808 kick', summary: ['doubled the kick', '808 bank'], baseCode: base, code, projectName: 'Night' });
  expect(c.sourceRef).toBe('proposal:abc');
  expect(c.title).toBe('Accepted edit in Night: punchier 808 kick');
  expect(c.content).toBe('Request: punchier 808 kick\nSummary: doubled the kick; 808 bank\nOutcome: accepted\nBefore:\ns("bd sd")\nAfter:\ns("bd*2 sd").bank("RolandTR808")');
  expect(c.features).toMatchObject({ sounds: ['bd', 'sd'], banks: ['RolandTR808'], outcome: 'accepted' });

  const [no] = editChunks({ proposalId: 'r', request: 'gated snare', summary: [], baseCode: base, code, outcome: 'rejected', reason: '  too\nwet ' });
  expect(no.title).toBe('Rejected edit: gated snare');
  expect(no.content).toContain('Outcome: rejected\nReason: too wet\n');
  expect(no.features).toMatchObject({ outcome: 'rejected', reason: 'too wet' });

  const long = Array.from({ length: 100 }, (_, i) => `s("hh*${i}")`).join('\n');
  const [big] = editChunks({ proposalId: 'p2', request: 'more hats', summary: [], baseCode: '', code: long });
  const after = big.content.split('After:\n')[1].split('\n');
  expect(after.length).toBeLessThanOrEqual(MAX_HUNK_LINES + 1);
  expect(big.content).toContain('more lines)');
  expect(big.content.length).toBeLessThanOrEqual(MAX_CHUNK_CHARS);
  expect(editChunks({ proposalId: 'p3', request: 'x', summary: [], baseCode: 'a', code: 'a' })).toEqual([]);
});

test('features: sounds from mini-notation, banks, tempo, functions; fragments that do not parse still work', () => {
  expect(miniSoundNames('<bd*2 [hh:3 sd]> ~ cp(3,8) - gm_piano:2')).toEqual(['bd', 'hh', 'sd', 'cp', 'gm_piano']);
  expect(codeFeatures('setcps(0.6)\nn("0 2").s(\'gm_epiano1\').jux(rev).piano()')).toMatchObject({ sounds: ['gm_epiano1', 'piano'], cps: 0.6, functions: ['jux', 'n', 'piano', 's', 'setcps'] });
  expect(codeFeatures('  .s("bd hh").bank("RolandTR909")\n  .room(.5),')).toMatchObject({ sounds: ['bd', 'hh'], banks: ['RolandTR909'] });
  expect(codeFeatures('setcpm(140/4)').cps).toBe(0.5833);
});

// indexing ran on the server's main thread; a ~1 MB save of 'stack' lines took ~17 s (quadratic).
test('a huge song is chunked quickly, with a bounded number of chunks', () => {
  const flat = 'stack(s("bd"), s("hh"));\n'.repeat(20_000);
  const nested = `${'stack(s("bd"), '.repeat(200)}s("hh")${')'.repeat(200)};\n`.repeat(20);
  for (const code of [flat, nested, 'stack()\n'.repeat(60_000)]) {
    const t0 = performance.now();
    const chunks = songChunks(code, { kind: 'song', refBase: 'song:huge', title: 'Huge' });
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(chunks.length).toBeLessThanOrEqual(MAX_SONG_CHUNKS);
    for (const c of chunks) expect(c.content.length).toBeLessThanOrEqual(MAX_CHUNK_CHARS);
  }
});

test('outermost calls only: a stack inside a stack is not a separate layer source', () => {
  const inner = (i: number) => `stack(s("bd${i}"), s("hh${i}"))`;
  const code = `stack(\n${[1, 2, 3].map((i) => `  ${inner(i)} /* ${'x'.repeat(600)} */`).join(',\n')}\n)`;
  const chunks = songChunks(code, { kind: 'song', refBase: 'song:n', title: 'N' });
  expect(chunks.map((c) => c.sourceRef)).toEqual(['song:n', 'song:n#layer-1', 'song:n#layer-2', 'song:n#layer-3']);
});
