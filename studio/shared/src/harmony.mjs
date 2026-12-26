// How a track's pitched parts sit together. Plain JS so the check service's sandbox child (bare node) can load it
// next to glide.mjs; the app and the server import it through index.ts.
//
// Two checks, both on note rows [begin, end, midi, sound] in cycles (one cycle is one bar here):
// - harmonySync: every pitched part should repeat on one shared chord cycle. "Slower oud" once slowed only the oud's
//   phrase (8 bars became 16) while the bass kept its 8-bar chords: the oud then played bar 1's notes over bar 2's
//   chord, and its clashes with the bass went from 3.6% to 10.2%. A part whose cycle does not divide the shared
//   cycle is reported, with how many bars still line up.
// - verticalClashes: notes of different parts that sound at the same time a second (or a seventh) apart, quarter
//   tones included. A minor pad under a quarter-tone ney clashed in 38% of the slots (beating at 21-58 Hz): the
//   pitch-class check (arabic.ts checkMaqam) cannot see that, because each note alone is inside the maqam.

/** Sounds whose events are drums or fixed-pitch recordings: their `note`/`n` is not a pitch. */
export const UNPITCHED = /^(?:darbuka|riq|bongo|conga|voice_words|rain|bd|sd|hh|oh|cp|rim|lt|mt|ht|cr|cb|rd|white|pink|brown|crackle|perc|tabla|tamb|clap|kick|snare|hat|cymbal)(?:$|[_:\d])/i;
/** Whether a sound's notes are pitches (not a drum, a drum machine's bank_sound, or a fixed recording). */
export const isPitchedSound = (sound) => !UNPITCHED.test(sound) && !/^\d+_/.test(sound);

/** Numbers under this are sample numbers (n picks a recording), not pitches: C1. */
const LOWEST_PITCH = 24;
const PERIODS = [1, 2, 4, 8, 16, 32, 64];
const EPS = 1e-6;
const r4 = (x) => Math.round(x * 1e4) / 1e4;

/** Only the rows that are pitched notes. */
function pitched(rows) {
  return rows.filter((r) => typeof r[2] === 'number' && Number.isFinite(r[2]) && r[2] >= LOWEST_PITCH && isPitchedSound(String(r[3])));
}

/** The note onsets of one part in [a, b), relative to a: a set of "time|pitch" keys. */
function onsetKeys(rows, sound, a, b) {
  const s = new Set();
  for (const r of rows) if (r[3] === sound && r[0] >= a - EPS && r[0] < b - EPS) s.add(`${r4(r[0] - a)}|${r4(r[2])}`);
  return s;
}

/**
 * The shortest cycle (1, 2, 4, 8 … bars) after which a part repeats inside [a, b). A part that never repeats in the
 * window gets the window's length.
 */
export function partPeriod(rows, sound, a, b) {
  const len = b - a;
  const notes = rows.filter((r) => r[3] === sound && r[0] >= a - EPS && r[0] < b - EPS);
  if (!notes.length) return 0;
  const keys = new Set(notes.map((r) => `${r4(r[0])}|${r4(r[2])}`));
  for (const p of PERIODS) {
    if (p >= len) break;
    const ok = notes.every((r) => r[0] + p >= b - EPS || keys.has(`${r4(r[0] + p)}|${r4(r[2])}`))
      // and nothing in the later copies that the first copy lacks
      && notes.every((r) => r[0] - p < a - EPS || keys.has(`${r4(r[0] - p)}|${r4(r[2])}`));
    if (ok) return p;
  }
  return len;
}

/** The value most parts share (ties: the one of the lowest part). */
function sharedOf(periods, lowest) {
  const count = new Map();
  for (const p of Object.values(periods)) count.set(p, (count.get(p) ?? 0) + 1);
  const best = Math.max(...count.values());
  const tied = [...count.entries()].filter(([, n]) => n === best).map(([p]) => p);
  if (tied.length === 1) return tied[0];
  return tied.includes(periods[lowest]) ? periods[lowest] : Math.min(...tied);
}

/**
 * Per section (`sections`: [{ start, cycles, label? }] in cycles; null = one section of `cycles`), each pitched
 * part's cycle, the shared chord cycle, the parts that drift (their cycle does not divide the shared one), and the
 * bars where every part plays what it played one shared cycle before or after (the harmony lines up). Only the parts
 * that carry the harmony count: those with notes in at least half of the section's bars.
 */
export function harmonySync(rows, sections) {
  const notes = pitched(rows);
  const out = [];
  for (const sec of sections) {
    const a = sec.start, b = sec.start + sec.cycles;
    const inSec = notes.filter((r) => r[0] >= a - EPS && r[0] < b - EPS);
    // the parts that carry the harmony: notes in at least half of the bars (a sparse ney call is colour, not chords)
    const sounds = [...new Set(inSec.map((r) => r[3]))]
      .filter((s) => new Set(inSec.filter((r) => r[3] === s).map((r) => Math.floor(r[0] - a + EPS))).size * 2 >= sec.cycles);
    if (sounds.length < 2 || sec.cycles < 2) { out.push({ ...sec, shared: 0, parts: {}, drifting: [], bars: sec.cycles, alignedBars: sec.cycles }); continue; }
    const periods = {};
    const mean = {};
    for (const s of sounds) {
      periods[s] = partPeriod(inSec, s, a, b);
      const m = inSec.filter((r) => r[3] === s);
      mean[s] = m.reduce((x, r) => x + r[2], 0) / m.length;
    }
    const lowest = sounds.reduce((x, s) => (mean[s] < mean[x] ? s : x), sounds[0]);
    const shared = sharedOf(periods, lowest);
    const drifting = sounds.filter((s) => periods[s] > 0 && shared % periods[s] !== 0);
    // a bar lines up when every part's notes in it equal its notes one shared cycle later (or earlier, at the end)
    let aligned = 0;
    for (let k = 0; k < sec.cycles; k++) {
      const bar = a + k;
      const other = k + shared < sec.cycles ? bar + shared : k - shared >= 0 ? bar - shared : null;
      if (other === null) { aligned++; continue; }
      const same = sounds.every((s) => {
        const x = onsetKeys(inSec, s, bar, bar + 1), y = onsetKeys(inSec, s, other, other + 1);
        return x.size === y.size && [...x].every((key) => y.has(key));
      });
      if (same) aligned++;
    }
    out.push({ ...sec, shared, parts: periods, drifting, bars: sec.cycles, alignedBars: aligned });
  }
  return out;
}

/**
 * Intervals (semitones mod 12 from the lower note up, to the nearest quarter tone) that beat when two parts play them
 * together: a quarter tone or a semitone, and the octave's near misses (a minor ninth's mirror, the major and the
 * neutral seventh). Not the neutral second (1.5): a maqam's own step over its tonic drone (Bayati's E half-flat over D).
 */
export const ROUGH = [0.5, 1, 10.5, 11, 11.5];
const QUARTER = new Set([0.5, 10.5, 11.5]);

/**
 * Notes of different parts sounding together at a rough interval, sampled every `step` cycles (default 1/16) over
 * [from, to). `share`: of the slots where two or more parts sound, those with a rough pair; `quarterShare`: those
 * with a quarter-tone rough pair (always worth fixing); `pairs`: the worst pairs, most slots first.
 */
export function verticalClashes(rows, from, to, step = 1 / 16) {
  const notes = pitched(rows).filter((r) => r[1] > from && r[0] < to).sort((x, y) => x[0] - y[0]);
  let slots = 0, rough = 0, quarter = 0;
  const pairs = new Map();
  let next = 0;
  let active = [];
  const n = Math.max(0, Math.ceil((to - from) / step - EPS));
  for (let k = 0; k < n; k++) {
    const t = from + (k + 0.5) * step;
    // notes sorted by start: add the ones that started, drop the ones that ended
    while (next < notes.length && notes[next][0] <= t) active.push(notes[next++]);
    active = active.filter((r) => r[1] > t);
    const sounding = active;
    if (new Set(sounding.map((r) => r[3])).size < 2) continue;
    slots++;
    let anyRough = false, anyQuarter = false;
    for (let i = 0; i < sounding.length; i++) for (let j = i + 1; j < sounding.length; j++) {
      const x = sounding[i], y = sounding[j];
      if (x[3] === y[3]) continue;
      const iv = Math.round((((Math.abs(x[2] - y[2]) % 12) + 12) % 12) * 2) / 2 % 12;
      if (!ROUGH.includes(iv)) continue;
      anyRough = true;
      if (QUARTER.has(iv)) anyQuarter = true;
      const [lo, hi] = x[2] <= y[2] ? [x, y] : [y, x];
      const key = `${lo[3]}|${hi[3]}`;
      pairs.set(key, (pairs.get(key) ?? 0) + 1);
    }
    if (anyRough) rough++;
    if (anyQuarter) quarter++;
  }
  const share = slots ? rough / slots : 0;
  return {
    slots, roughSlots: rough, share: Math.round(share * 1000) / 1000, quarterShare: slots ? Math.round((quarter / slots) * 1000) / 1000 : 0,
    pairs: [...pairs.entries()].sort((x, y) => y[1] - x[1]).slice(0, 4).map(([k, n]) => { const [low, high] = k.split('|'); return { low, high, slots: n }; }),
  };
}

/** Clash share (any rough interval) that is a lot: semitone seconds and sevenths are a colour in most styles (a showcase
 * track with choir and distorted guitar measures 41%, dreamy maj7 chords more), so harmonyIssues does not report them. */
export const CLASH_NOTE_SHARE = 0.5;
/** Quarter-tone clashes are never a colour: a smaller share is already reported. */
export const QUARTER_NOTE_SHARE = 0.1;

/** Two onsets of different parts this far apart (seconds) are heard as one smeared hit (a flam), not as two. */
export const FLAM_MIN_SEC = 0.008;
export const FLAM_MAX_SEC = 0.04;
/** Share of a part's onsets that flam against another part, at or above which the check speaks. */
export const FLAM_SHARE = 0.2;

/**
 * Onsets of a part that land 8-40 ms off another part's onset (a swung hi-hat over a straight darbuka and oud lands
 * 25 ms late at 100 BPM). Per part: its onsets and how many flam; `with`: the part it flams against most.
 */
export function flams(rows, cps) {
  const on = rows.filter((r) => r[3]).map((r) => [r[0] / cps, String(r[3])]).sort((x, y) => x[0] - y[0]);
  const per = new Map();
  for (let i = 0; i < on.length; i++) {
    const [t, s] = on[i];
    const p = per.get(s) ?? { onsets: 0, flams: 0, against: new Map() };
    per.set(s, p);
    p.onsets++;
    // the nearest onset of another part, either side, inside the flam window
    let hit = null;
    for (let j = i - 1; j >= 0 && t - on[j][0] <= FLAM_MAX_SEC; j--) {
      const d = t - on[j][0];
      if (on[j][1] !== s && d >= FLAM_MIN_SEC) { hit = on[j][1]; break; }
    }
    for (let j = i + 1; !hit && j < on.length && on[j][0] - t <= FLAM_MAX_SEC; j++) {
      const d = on[j][0] - t;
      if (on[j][1] !== s && d >= FLAM_MIN_SEC) hit = on[j][1];
    }
    // an onset that also lands exactly with another part is not a flam (a chord, a doubled hit)
    if (hit) {
      const exact = on.some((o, j) => j !== i && o[1] !== s && Math.abs(o[0] - t) < FLAM_MIN_SEC);
      if (!exact) { p.flams++; p.against.set(hit, (p.against.get(hit) ?? 0) + 1); }
    }
  }
  return [...per.entries()].map(([sound, p]) => ({
    sound, onsets: p.onsets, flams: p.flams,
    with: [...p.against.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null,
  }));
}

/** The sentence for a section's drifting parts. */
function driftMessage(s, i, count) {
  const name = s.label ? `section "${s.label}"` : count > 1 ? `section ${i + 1}` : 'the track';
  const parts = s.drifting.map((d) => `${d} repeats every ${s.parts[d]} bars`).join(', ');
  return `in ${name} the chords repeat every ${s.shared} bars but ${parts}: only ${s.alignedBars} of ${s.bars} bars line up, so those parts play against the wrong chord. Keep every pitched part on the shared ${s.shared}-bar chord cycle; to make a part slower, give it fewer or longer notes inside the same cycle (not .slow() on the whole part)`;
}

/**
 * What an edit did to the shared chord cycle: the parts whose own cycle the edit changed so that it no longer divides
 * the shared one, in sections where fewer bars line up than before. Only a change is reported: a long melody over a
 * short chord loop is common and fine (a stateless check flagged it in 6 of 14 sections of a showcase track).
 */
export function harmonyDrift(beforeRows, afterRows, sections) {
  const before = harmonySync(beforeRows, sections);
  const after = harmonySync(afterRows, sections);
  const issues = [];
  after.forEach((s, i) => {
    const b = before[i];
    if (!s.shared || s.alignedBars >= b.alignedBars) return;
    const changed = s.drifting.filter((p) => b.parts[p] !== undefined && b.parts[p] !== s.parts[p]);
    if (!changed.length) return;
    issues.push({ kind: 'harmony_drift', message: driftMessage({ ...s, drifting: changed }, i, sections.length), section: i, before: b.alignedBars, after: s.alignedBars });
  });
  return issues;
}

/**
 * The stateless findings as plain sentences for the model (check_code), empty when the parts sit well together:
 * notes that clash when they sound together, and flams. (A part off the chord cycle needs the code before an edit:
 * harmonyDrift.)
 */
export function harmonyIssues(rows, sections, cps) {
  const issues = [];
  const from = sections.length ? sections[0].start : 0;
  const to = sections.length ? sections[sections.length - 1].start + sections[sections.length - 1].cycles : 0;
  const v = verticalClashes(rows, from, to);
  // only quarter-tone clashes in this stateless check: semitone seconds and sevenths are a style (maj7 and add9 pads
  // under a melody measure up to 60% in the shipped tracks); with a maqam picked, the Arabic card counts them all
  if (v.slots >= 8 && v.quarterShare >= QUARTER_NOTE_SHARE) {
    const who = v.pairs.map((p) => `${p.low} with ${p.high}`).join(', ');
    issues.push({
      kind: 'clash',
      message: `notes of different parts sound a second or a seventh apart at the same time in ${Math.round(v.share * 100)}% of the moments where parts overlap${v.quarterShare ? ` (${Math.round(v.quarterShare * 100)}% with a quarter tone)` : ''}, mostly ${who}: it beats and sounds out of tune. Move the held notes (pads, chords, drones) off the melody's notes: with quarter tones use an open fifth (tonic and fifth, no third) for pads`,
    });
  }
  if (cps > 0) {
    const bad = flams(rows, cps).filter((f) => f.onsets >= 8 && f.flams / f.onsets >= FLAM_SHARE);
    if (bad.length) {
      issues.push({
        kind: 'flam',
        message: `${bad.map((f) => `${f.sound} lands 8-40 ms off ${f.with} in ${Math.round((f.flams / f.onsets) * 100)}% of its hits`).join('; ')}: heard as smeared double hits. Swing the whole groove together (the same swing on drums and melody) or keep it straight`,
      });
    }
  }
  return issues;
}
