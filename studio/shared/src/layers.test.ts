import { describe, expect, it } from 'vitest';
import { hitsFilter, layerCode, levelAt, levelCode, partFacts, planLayers, type PartFacts } from './layers';
import type { NoteRow } from './partsPack';
import { fadeFor, layerGains, level, nextBar } from './stage.mjs';

const hits = (sounds: string[], per: number): NoteRow[] => sounds.flatMap((s) => Array.from({ length: per }, (_, i): NoteRow => [i / per, (i + 1) / per, null, s, 1]));
const notes = (midi: number, per: number): NoteRow[] => Array.from({ length: per }, (_, i): NoteRow => [i / per, (i + 1) / per, midi, 'sawtooth', 1]);
const f = (id: string, rows: NoteRow[]) => partFacts({ id: `const:${id}`, name: id }, rows, 1)!;
const ids = (p: { id: string; only?: string }[]) => p.map((x) => x.id.replace('const:', '') + (x.only ? `:${x.only}` : ''));

const CODE = `setcpm(30)
const drums = s("bd*4, hh*8")
const bass = note("c2*4").s("sawtooth")
const pad = note("[c4,e4,g4]").s("triangle")
arrange([4, stack(drums, bass, pad)])`;

describe('layers', () => {
  it('reads what a part does from its notes', () => {
    expect(f('drums', hits(['bd', 'hh'], 4))).toMatchObject({ kind: 'drums', mixed: true, density: 4 });
    expect(f('hats', hits(['hh'], 8))).toMatchObject({ kind: 'drums', mixed: false });
    expect(f('bass', notes(36, 4)).kind).toBe('bass');
    expect(f('pad', notes(60, 1)).push).toBeLessThan(f('lead', notes(72, 8)).push);
    expect(partFacts({ id: 'x', name: 'x' }, [], 4)).toBeNull();
  });
  it('puts held notes in calm, hats and bass in tense, the kick in fight', () => {
    const plan = planLayers([f('kick', hits(['bd'], 4)), f('hats', hits(['hh'], 8)), f('bass', notes(36, 4)), f('pad', notes(60, 1)), f('lead', notes(72, 16))])!;
    expect(ids(plan.calm)).toEqual(['pad']);
    expect(ids(plan.tense)).toEqual(['hats', 'bass']);
    expect(ids(plan.fight).sort()).toEqual(['kick', 'lead']);
  });
  it('takes a drum part apart when there are two parts, and gives up on too few', () => {
    const plan = planLayers([f('drums', hits(['bd', 'hh'], 4)), f('pad', notes(60, 1))])!;
    expect([ids(plan.calm), ids(plan.tense), ids(plan.fight)]).toEqual([['pad'], ['drums:light'], ['drums:heavy']]);
    expect(planLayers([f('kick', hits(['bd'], 4)), f('pad', notes(60, 1))])).toBeNull();
    expect(planLayers([])).toBeNull();
  });
  it('never leaves a layer empty, and uses every part once', () => {
    const kinds: PartFacts[] = [0, 0.4, 1, 2, 2.6, 3, 4, 5, 6].flatMap((push) => (['drums', 'bass', 'notes'] as const).map((kind) => ({ id: '', name: '', kind, push, density: 1, mixed: false })));
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 500; i++) {
      const facts = Array.from({ length: 3 + Math.floor(rand() * 9) }, (_, n) => ({ ...kinds[Math.floor(rand() * kinds.length)], id: `const:p${n}` }));
      const plan = planLayers(facts)!;
      const all = [...plan.calm, ...plan.tense, ...plan.fight];
      expect(Math.min(plan.calm.length, plan.tense.length, plan.fight.length)).toBeGreaterThan(0);
      expect(new Set(all.map((x) => x.id)).size).toBe(facts.length);
      if (facts.some((x) => x.kind === 'notes')) expect(plan.calm.some((x) => facts.find((y) => y.id === x.id)!.kind === 'notes')).toBe(true);
    }
  });
  it('writes the code of a layer and of a level', () => {
    const plan = planLayers([f('drums', hits(['bd', 'hh'], 4)), f('pad', notes(60, 1))])!;
    const tense = layerCode(CODE, plan, 'tense');
    expect(tense).toContain(`const drums = (s("bd*4, hh*8")\n)${hitsFilter('light')}`);
    expect(tense).toContain('const pad = silence');
    expect(levelCode(CODE, plan, 'fight')).toContain('const drums = s("bd*4, hh*8")\n');
    const label = 'drums: s("bd*4, hh*8")\npad: note("c4").s("sine")';
    const lp = { calm: [{ id: 'label:1' }], tense: [{ id: 'label:0', only: 'light' as const }], fight: [{ id: 'label:0', only: 'heavy' as const }] };
    expect(layerCode(label, lp, 'fight')).toBe(`drums: (s("bd*4, hh*8")\n)${hitsFilter('heavy')}\n_pad: note("c4").s("sine")`);
  });
});

describe('the stage: times and levels', () => {
  it('finds the next bar line, with time to get ready', () => {
    expect(nextBar(1.2, 1, 2)).toBe(3);
    expect(nextBar(2.97, 1, 2)).toBe(5);
    expect(nextBar(0, 1, 2)).toBe(1);
    expect(nextBar(2.95, 1, 2)).toBe(3);
  });
  it('brings the layers in one after another', () => {
    expect(layerGains(0, 3)).toEqual([1, 0, 0]);
    expect(layerGains(0.25, 3)).toEqual([1, 0.5, 0]);
    expect(layerGains(0.5, 3)).toEqual([1, 1, 0]);
    expect(layerGains(1, 3)).toEqual([1, 1, 1]);
    expect(layerGains(0.3, 1)).toEqual([1]);
    expect([levelAt(0), levelAt(0.4), levelAt(1)]).toEqual(['calm', 'tense', 'fight']);
    expect(fadeFor(1)).toBeCloseTo(0.9);
    expect(fadeFor(4)).toBe(1.2);
  });
  it('moves a level from where it will be, with no jump', () => {
    const calls: unknown[][] = [];
    const param = { value: 0, cancelScheduledValues: (t: number) => calls.push(['cancel', t]), setValueAtTime: (v: number, t: number) => calls.push(['set', v, t]), linearRampToValueAtTime: (v: number, t: number) => calls.push(['ramp', v, t]) };
    const g = level(param as unknown as AudioParam, 1);
    g.move(0, 1, 3);
    expect(g.at(2)).toBe(0.5);
    g.move(1, 2, 4);
    expect(calls.slice(3)).toEqual([['cancel', 2], ['ramp', 0.5, 2], ['ramp', 1, 4]]);
    expect(g.at(3)).toBe(0.75);
  });
});
