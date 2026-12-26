// "A track for someone" never asks again what was already answered. The steps per occasion, who it is for after an
// occasion, and the panel's words: the occasions' hints do not answer a later question, and one sentence is not said
// three times.
import { afterEach, describe, expect, test } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ar } from '../i18n/ar';
import { registerCatalogue, setLang, t, tIn, type MessageKey } from '../i18n';
import {
  DEFAULTS, IMPLIED_RELATION, relationAfter, someoneRequest, someoneSteps, stepAfter, SUGGESTED_RELATION, SOMEONE_FEELS, SOMEONE_OCCASIONS, SOMEONE_RELATIONS,
} from './someone';
import { SomeonePanel } from './SomeonePanel';

registerCatalogue('ar', ar);
afterEach(() => setLang('en'));
const k = (s: string) => s as MessageKey;

describe('the steps', () => {
  test('"A friend" already says who it is for: two steps, no "Who is it for?"', () => {
    expect(someoneSteps('friend')).toEqual(['occasion', 'style']);
    expect(stepAfter('occasion', 'friend')).toBe('style');
    expect(relationAfter('friend', null)).toBe('friend');
    // whatever was picked before (say, for a birthday): the occasion's own answer wins
    expect(relationAfter('friend', 'sister', 'birthday')).toBe('friend');
  });
  test('every other occasion asks who it is for, then how it feels and which sound leads, on one step', () => {
    for (const o of ['birthday', 'graduation', 'eid'] as const) {
      expect(someoneSteps(o)).toEqual(['occasion', 'who', 'style']);
      expect(stepAfter('occasion', o)).toBe('who');
      expect(stepAfter('who', o)).toBe('style');
      expect(stepAfter('style', o)).toBeNull();
    }
    expect(someoneSteps(null)).toEqual(['occasion', 'who', 'style']);
  });
  test('no step offers an answer the occasion already gave', () => {
    for (const o of SOMEONE_OCCASIONS) {
      const implied = IMPLIED_RELATION[o];
      if (implied) expect(someoneSteps(o)).not.toContain('who');
      else expect(someoneSteps(o)).toContain('who');
    }
  });
  test('Eid is for the family: "My family" is chosen already, and can be changed', () => {
    expect(SUGGESTED_RELATION.eid).toBe('family');
    expect(relationAfter('eid', null)).toBe('family');
    expect(relationAfter('birthday', null)).toBeNull();
  });
  test('an answer the person gave stays when the occasion changes; one an occasion gave by itself does not', () => {
    expect(relationAfter('graduation', 'mum', 'birthday')).toBe('mum');
    expect(relationAfter('birthday', 'friend', 'friend')).toBeNull();
    expect(relationAfter('birthday', 'family', 'eid')).toBeNull();
  });
  test('the feel and the sound come chosen from the occasion (not asked twice: the hints say what the day is, not how it feels)', () => {
    for (const l of ['en', 'ar'] as const) {
      const feels = SOMEONE_FEELS.map((f) => tIn(l, k(`someone.feel.${f}`)).toLocaleLowerCase());
      for (const o of SOMEONE_OCCASIONS) {
        const hint = tIn(l, k(`someone.occHint.${o}`)).toLocaleLowerCase();
        for (const f of feels) expect(hint.includes(f), `${l} ${o}: "${hint}" answers the feel ("${f}")`).toBe(false);
      }
    }
    for (const o of SOMEONE_OCCASIONS) expect(DEFAULTS[o].feel).toBeTruthy();
  });
  test('the request for "A friend" says it once: "for a friend"', () => {
    const s = someoneRequest({ occasion: 'friend', relation: relationAfter('friend', null)!, feel: 'calm', sound: 'piano' }, 'en');
    expect(s).toBe('A calm track for a friend, led by soft piano. No occasion, just a small gift.');
    expect(s.match(/friend/g)).toHaveLength(1);
  });
});

describe('the panel', () => {
  const noop = async () => {};
  test('step 1: the occasions as big boxes, a progress bar, and no title or line that repeats the card', () => {
    const html = renderToStaticMarkup(<SomeonePanel phone={false} busy={false} onAsk={noop} />);
    expect(html).toContain('What is the occasion?');
    expect(html).toContain('Step 1 of 3');
    expect(html).toContain('role="progressbar"');
    for (const o of SOMEONE_OCCASIONS) expect(html).toContain(t(k(`someone.occ.${o}`)));
    // the card above already says what this is: no "A track for someone" title, no "3 short questions" line again
    expect(html).not.toContain('A track for someone');
    expect(html).not.toMatch(/3 short questions/);
    // the way back to the box is the Describe it card, not a link here
    expect(html).not.toContain('Something else');
  });
  test('"A friend": the next step is how it feels; who it is for is never asked, and "A friend" shows once, as the chosen answer', () => {
    const html = renderToStaticMarkup(<SomeonePanel phone={false} busy={false} onAsk={noop} start={{ occasion: 'friend', step: 'style' }} />);
    expect(html).toContain('Step 2 of 2');
    expect(html).not.toContain('Who is it for?');
    expect(html).toContain('How should it feel?');
    expect(html).toContain('Which sound leads?');
    expect(html.match(/A friend/g)).toHaveLength(1);
    for (const r of SOMEONE_RELATIONS.filter((x) => x !== 'friend')) expect(html).not.toContain(t(k(`someone.who.${r}`)));
  });
  test('Birthday: step 2 of 3 asks who it is for; the chosen occasion is a chip above, not asked again', () => {
    const html = renderToStaticMarkup(<SomeonePanel phone={false} busy={false} onAsk={noop} start={{ occasion: 'birthday', step: 'who' }} />);
    expect(html).toContain('Step 2 of 3');
    expect(html).toContain('Who is it for?');
    expect(html).not.toContain('What is the occasion?');
    expect(html).toMatch(/someone-answer[^>]*>[^<]*Birthday/);
  });
});
