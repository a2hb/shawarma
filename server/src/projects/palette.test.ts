// The album palette: kits found in the list of sounds, suggestions that only ever offer sounds that play,
// kept roles surviving a new suggestion, and edits checked against what was offered.
import { expect, test } from 'vitest';
import { fakeClient } from '../ai/fake';
import { applyEdits, catalogue, paletteText, roleSounds, suggestPalette, suggestRole, type Palette } from './palette';

const NAMES = ['808_bd', '808_sd', '808_hh', '808_cp', '909_bd', '909_sd', '909_hh', 'darbuka_doum', 'darbuka_tek', 'darbuka_ka',
  'sawtooth', 'square', 'gm_synth_bass_1', 'gm_epiano1', 'gm_pad_warm', 'piano', 'gm_string_ensemble_1'];
const cat = catalogue(NAMES);
const tool = (roles: object[]) => ({ tools: [{ name: 'palette', input: { roles } }] });

test('kits are the families in the list (808_bd, 808_sd… is the 808 kit), in drum-machine order; gm_ is not a kit', () => {
  expect([...cat.kits.keys()].sort()).toEqual(['808', '909', 'darbuka']);
  expect(Object.keys(cat.kits.get('808')!)).toEqual(['bd', 'sd', 'hh', 'cp']);
  expect(cat.sounds).toContain('gm_synth_bass_1');
  expect(cat.sounds).not.toContain('808_bd');
});

test('a suggestion keeps only sounds that play, labels them, and leaves kept roles alone', async () => {
  const kept: Palette = { description: 'old', roles: [{ id: 'k1', name: 'Percussion', kind: 'kit', options: [{ label: 'Darbuka', kit: 'darbuka', pieces: cat.kits.get('darbuka')! }], chosen: 0, kept: true }] };
  const client = fakeClient([tool([
    { name: 'Drum kit', kind: 'kit', picks: [{ name: 'RolandTR808', label: 'Not in the list' }, { name: '808', label: 'Classic 808' }, { name: '909', label: 'Punchy 909' }] },
    { name: 'Percussion', kind: 'kit', picks: [{ name: 'darbuka', label: 'Darbuka' }] },
    { name: 'Bass', kind: 'sound', picks: [{ name: 'gm_synth_bass_1', label: 'Synth bass' }, { name: 'made_up', label: 'x' }, { name: 'sawtooth', label: 'Raw saw' }] },
    { name: 'Vocals', kind: 'sound', picks: [{ name: 'nope', label: 'Nothing that plays' }] },
  ])]);
  const r = await suggestPalette(client as any, 'dark Gulf trap, darbuka up front', kept, cat);
  expect(r.value.roles.map((x) => x.name)).toEqual(['Percussion', 'Drum kit', 'Bass']);
  expect(r.value.roles[0]).toBe(kept.roles[0]);
  expect(r.value.roles[1].options.map((o) => o.label)).toEqual(['Classic 808', 'Punchy 909']);
  expect(r.value.roles[2].options.map((o) => o.sound)).toEqual(['gm_synth_bass_1', 'sawtooth']);
  expect(JSON.stringify((client as any).calls[0].messages)).toContain('Already decided (do not repeat these roles): Percussion');
});

test('one role again with a steer; edits pick, keep and swap single pieces, never sounds that do not play', async () => {
  const client = fakeClient([tool([{ name: 'Bass', kind: 'sound', picks: [{ name: 'square', label: 'Hollow square' }] }])]);
  const opts = await suggestRole(client as any, { description: 'x', roles: [] }, { name: 'Bass', kind: 'sound', steer: 'drier', tried: ['sawtooth'] }, cat);
  expect(opts.value).toEqual([{ label: 'Hollow square', sound: 'square' }]);
  expect(JSON.stringify((client as any).calls[0].messages)).toContain('give different ones): sawtooth');

  const stored: Palette = { description: 'd', roles: [
    { id: 'a', name: 'Drum kit', kind: 'kit', options: [{ label: '808', kit: '808', pieces: cat.kits.get('808')! }, { label: '909', kit: '909', pieces: cat.kits.get('909')! }], chosen: 0, kept: false },
    { id: 'b', name: 'Bass', kind: 'sound', options: [{ label: 'Saw', sound: 'sawtooth' }], chosen: 0, kept: false },
  ] };
  const edited = applyEdits(stored, { roles: [{ id: 'a', chosen: 0, kept: true, swaps: { sd: '909_sd', hh: 'not_real' } }, { id: 'zz', chosen: 0, kept: true }] }, cat);
  expect(edited.roles).toHaveLength(1);   // Bass removed, the unknown id ignored
  expect(edited.roles[0]).toMatchObject({ kept: true, swaps: { sd: '909_sd' } });
  expect(roleSounds(edited.roles[0])).toEqual({ bd: '808_bd', sd: '909_sd', hh: '808_hh', cp: '808_cp' });
  expect(paletteText(edited)).toBe('Drum kit: bd 808_bd, sd 909_sd, hh 808_hh, cp 808_cp');
});
