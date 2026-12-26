import { expect, test } from 'vitest';
import { VOICE_WORDS } from '@shawarma/shared';
import { ARABIC_NOTE, GAP_TOOL, languageNote, SYSTEM_PROMPT, systemPromptFor, TOOLS } from './prompt';

test('the assistant keeps to the track: unrelated requests are declined (both prompt variants)', () => {
  for (const p of [SYSTEM_PROMPT, systemPromptFor({ search: true }), systemPromptFor({ search: false })]) {
    expect(p).toMatch(/only help with the user's track in Shawarma/);
    expect(p).toMatch(/Politely decline anything else/);
  }
});

test('the assistant knows the sounds people ask for by name, the glide, and that voices sing no words', () => {
  const p = systemPromptFor({ search: false, gaps: true });
  for (const n of ['s("oud")', 's("ney")', 'bongo_high', 'bongo_low', 'conga_open', 'conga_low', 'conga_mute', 's("voice")', 'voice_ah', 'voice_oo', '.glide(']) expect(p, n).toContain(n);
  expect(p).not.toMatch(/no ney/i);
  expect(p).toMatch(/cannot sing words|no words|not words/i);
  // the gap log's own examples are things we still lack, not things we now have
  expect(JSON.stringify(GAP_TOOL)).not.toMatch(/\b(oud|ney|glide)\b/);
});

test('rain is the recorded rain loop, not noise: s("rain") and s("rain_light") with .loop(1), in every variant', () => {
  for (const p of [SYSTEM_PROMPT, systemPromptFor({ search: true }), systemPromptFor({ search: false, gaps: true })]) {
    expect(p).toContain('s("rain")');
    expect(p).toContain('s("rain_light")');
    expect(p).toMatch(/s\("rain"\)\.loop\(1\)/);
    // the gap log's reply was "pink and white noise with crackle": the prompt now says the loop, not noise, is rain
    expect(p).toMatch(/rain[^.]*not (pink|white|noise)|never (build|make) rain from noise/i);
  }
  expect(JSON.stringify(GAP_TOOL)).not.toMatch(/\brain\b/);
});

test('the assistant knows the sung phrases by their n, and still cannot sing words the person writes', () => {
  const p = systemPromptFor({ search: false, gaps: true });
  expect(p).toContain('s("voice_words")');
  VOICE_WORDS.forEach((w, n) => expect(p, w.words).toContain(`${n} "${w.words}"`));
  expect(p).toMatch(/cannot sing (other )?words/i);
  expect(p).toMatch(/"sung lyrics"/);
});

test('English: the assistant says "track" (or "beat"), never "song"', () => {
  for (const p of [SYSTEM_PROMPT, systemPromptFor({ search: true, gaps: true })]) {
    expect(p).toMatch(/"your track"/);
    expect(p).toMatch(/Never call it a song/);
    // "song" only where it names the search kind (a field value) or says never to use the word
    const rest = p.replace(/Never call it a song/g, '').replace(/kinds \["song", "edit"\]/g, '');
    expect(rest).not.toMatch(/\bsongs?\b/i);
  }
  expect(languageNote('en')).toBeNull();
  expect(languageNote(undefined)).toBeNull();
});

test('Arabic: replies in Saudi white Arabic, a track is «لحن», a beat «إيقاع», the code stays English', () => {
  expect(languageNote('ar')).toBe(ARABIC_NOTE);
  expect(ARABIC_NOTE).toMatch(/Saudi "white" Arabic/);
  for (const w of ['«لحن»', '«ألحان»', '«إيقاع»', '«سوّ»', '«وش»', '«ابغى»', '«الحين»']) expect(ARABIC_NOTE, w).toContain(w);
  expect(ARABIC_NOTE).toMatch(/Never say «أغنية»/);
  expect(ARABIC_NOTE).toMatch(/The code stays in English/);
  // the change list and the idea buttons are read too
  expect(ARABIC_NOTE).toMatch(/propose_edit reason/);
  expect(ARABIC_NOTE).toMatch(/offer_ideas/);
  expect(ARABIC_NOTE).not.toMatch(/strudel/i);
});

test('replies are short (the phone shows them at body size): about 2 sentences, in every prompt variant', () => {
  for (const p of [SYSTEM_PROMPT, systemPromptFor({ search: true }), systemPromptFor({ search: false })]) {
    expect(p).toMatch(/about 2 sentences \(never more than 3\)/);
    expect(p).not.toMatch(/1-3 short sentences/);
  }
});

test('no one groove in the cached prompt: the maqsum is one of several grooves, with a word to vary the tempo', async () => {
  const { GROOVES, grooveFor } = await import('./prompt');
  const p = systemPromptFor({ search: true, gaps: true });
  expect(p).not.toContain('darbuka_doum darbuka_tek ~ darbuka_tek');
  expect(p).toMatch(/vary the tempo/i);
  // several styles at several tempos, each a whole pattern
  expect(GROOVES.length).toBeGreaterThanOrEqual(5);
  expect(new Set(GROOVES.map((g) => g.bpm)).size).toBeGreaterThanOrEqual(4);
  expect(GROOVES.some((g) => /maqsum/i.test(g.style))).toBe(true);
  // the pick is the same for the same request (a retry), and different requests reach different grooves
  expect(grooveFor('calm piano')).toBe(grooveFor('calm piano'));
  const seen = new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'].map((x) => grooveFor(`a track ${x}`).style));
  expect(seen.size).toBeGreaterThanOrEqual(3);
  // never "song" in what the person may be shown about it
  for (const g of GROOVES) expect(`${g.style} ${g.code}`).not.toMatch(/\bsongs?\b/i);
});

test('every groove idea plays: the code runs and uses only known sounds', async () => {
  const { GROOVES } = await import('./prompt');
  const { inspect } = await import('../check/client');
  for (const g of GROOVES) {
    const r = await inspect(g.code);
    expect(r.ok, `${g.style}: ${r.error}`).toBe(true);
    expect(JSON.stringify(r.issues), g.style).not.toMatch(/unknown/i);
  }
});

test('a plain request never gets an Arabic groove idea; a request for Arabic music gets only those', async () => {
  const { grooveFor } = await import('./prompt');
  const plain = ['rainy lo-fi to study', 'boss fight music', 'a happy birthday tune', 'a calm evening', 'night drive, deep bass', 'surprise me',
    'slow tavern music', 'epic dnd battle', 'chill piano', 'synthwave sunset', 'jazzy morning', 'loud money honey journey', 'Arabica coffee shop'];
  for (const r of plain) expect(grooveFor(r).style, r).not.toMatch(/Arabic/);
  for (const r of ['Oud and hand drums', 'Gulf wedding beat', 'an Arabic party', 'maqam hijaz please', 'darbuka solo', 'سهرة في المجلس', 'إيقاع عرس خليجي', 'عود وطبول']) {
    expect(grooveFor(r).style, r).toMatch(/Arabic/);
  }
  // plain requests still spread over several grooves
  expect(new Set(plain.map((r) => grooveFor(r).style)).size).toBeGreaterThanOrEqual(3);
});

test('Arabic words match as words: «عود» inside «السعودية» and «طرب» inside «مضطرب» are not a request for Arabic music', async () => {
  const { ASKS_ARABIC } = await import('./prompt');
  for (const r of ['لحن عن الرياض والسعودية', 'مزاجي مضطرب، شي هادي', 'عودة إلى المدرسة', 'نايلون', 'مجلسي؟ لا، مكتبي']) {
    expect(ASKS_ARABIC.test(r), r).toBe(false);
  }
  for (const r of ['عود وطبول', 'بالعود', 'والعود', 'العود', 'سهرة في المجلس', 'إيقاع عرس خليجي', 'طرب أصيل', 'نغمة عربية', 'العربي', 'مقامات', 'دربوكة', 'لحن شرقي', 'ناي حزين', 'إيقاع صعيدي', 'مقسوم']) {
    expect(ASKS_ARABIC.test(r), r).toBe(true);
  }
});

test('the feel: a named artist, band, track, film or game gets five plain lines in the same reply, never a copy or a claim of likeness', () => {
  for (const p of [SYSTEM_PROMPT, systemPromptFor({ search: true, gaps: true })]) {
    expect(p).toMatch(/names a real artist, band, track, film or game/);
    expect(p).toMatch(/describe_feel/);
    expect(p).toMatch(/same step as your first propose_edit/);
    expect(p).toMatch(/never imitate a specific melody or lyrics/i);
    expect(p).toMatch(/never claim/i);
  }
  const tool = TOOLS.find((x) => x.name === 'describe_feel')!;
  expect(Object.keys((tool.input_schema as any).properties)).toEqual(['tempo', 'groove', 'key', 'sounds', 'mood']);
  expect((tool.input_schema as any).required).toEqual(['tempo', 'groove', 'key', 'sounds', 'mood']);
  // the prompt names no artist of its own
  expect(JSON.stringify(tool)).not.toMatch(/sounds like/i);
});
