// The Arabic words of the two small tools (made/tools.ts lays them over the English ones with toolFor). Words only:
// the ids, chord names (Am, vi), BPM numbers and code stay as in English. The pairs are made in tools.ts from a few
// lists, so their Arabic words are made here the same way, by the pair's choice ids, in the same order.
import type { Words } from '../layOver';
import type { MadeTool, ToolCombo } from './tools';

/** The chord tool's moods: the choice label and the word in the pair's name and request. */
const MOODS: Record<string, { label: string; word: string }> = {
  happy: { label: 'مبهج', word: 'مبهج' },
  dreamy: { label: 'حالم', word: 'حالم' },
  sad: { label: 'حزين', word: 'حزين' },
  tense: { label: 'متوتر', word: 'متوتر' },
};
const MINOR = new Set(['sad', 'tense']);

/** The loop tool's styles: the choice label, the loop's name, and what the request asks for. */
const STYLES: Record<string, { label: string; name: string; request: string }> = {
  lofi: { label: 'لوفاي', name: 'لوب لوفاي', request: 'أبغى لوب لوفاي هيب هوب فيه طبول وباص وكيبورد دافي' },
  house: { label: 'هاوس', name: 'لوب هاوس', request: 'أبغى لوب هاوس فيه كيك على كل ضربة، وباص بين الضربات، وكوردات بيانو' },
  trap: { label: 'تراب', name: 'لوب تراب', request: 'أبغى إيقاع تراب فيه 808 عميق، وهاي هات سريع، وأجراس غامقة' },
  dnb: { label: 'درم آند بيس', name: 'لوب درم آند بيس', request: 'أبغى لوب درم آند بيس فيه طبول سريعة مكسّرة، وباص متدحرج، وباد' },
};
const TEMPOS: Record<string, string> = { slow: 'أبطأ', normal: 'عادي', fast: 'أسرع' };

/** The layers named in a loop's sound line, and the drum rows of its beat. */
const LAYERS: Record<string, string> = { drums: 'طبول', keys: 'كيبورد', bass: 'باص', bells: 'أجراس', pad: 'باد' };
const DRUMS: Record<string, string> = { Kick: 'كيك', Snare: 'سنير', Clap: 'تصفيق', 'Hi-hat': 'هاي هات', 'Open hat': 'هاي هات مفتوح', Rim: 'ريم', Tom: 'توم' };

const keyName = (key: string, mood: string) => `${key.toUpperCase()} ${MINOR.has(mood) ? 'مينور' : 'ماجور'}`;

function chordWords(c: ToolCombo): Words<ToolCombo> {
  const [key, mood] = c.pick;
  const list = (c.chords ?? []).map((x) => x.name).join(' ');
  return {
    name: `${keyName(key, mood)}، ${MOODS[mood]?.word ?? mood}`,
    request: `أبغى لحن ${MOODS[mood]?.word ?? mood} على الكوردات ${list} (${keyName(key, mood)})، فيه طبول وباص ونغمة`,
  };
}

function loopWords(c: ToolCombo): Words<ToolCombo> {
  const style = STYLES[c.pick[0]];
  const [bpm, layers = ''] = c.sound.split(' · ');
  return {
    name: style?.name,
    sound: `سرعة ${bpm} · ${layers.split(', ').map((l) => LAYERS[l] ?? l).join('، ')}`,
    request: style && `${style.request}، على ${c.bpm} BPM`,
    steps: c.steps?.map((r) => ({ name: DRUMS[r.name] ?? r.name })),
  };
}

/** A tool's Arabic words, in the tool's shape (groups and choices by place, pairs by place). */
export function toolWordsAr(tool: MadeTool): Words<MadeTool> {
  if (tool.kind === 'chords') {
    return {
      heading: 'اختر السلّم والجو',
      groups: [
        { label: 'السلّم' },
        { label: 'الجو', choices: tool.groups[1].choices.map((c) => ({ label: MOODS[c.id]?.label })) },
      ],
      combos: tool.combos.map(chordWords),
    };
  }
  return {
    heading: 'اختر النوع والسرعة',
    groups: [
      { label: 'النوع', choices: tool.groups[0].choices.map((c) => ({ label: STYLES[c.id]?.label })) },
      { label: 'السرعة', choices: tool.groups[1].choices.map((c) => ({ label: TEMPOS[c.id] })) },
    ],
    combos: tool.combos.map(loopWords),
  };
}
