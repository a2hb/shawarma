// The stress fixture: a ~5-minute track with 22 parts (Arabic percussion, oud, ney, drums, bass, synths, pads, fx),
// long part names and 9 sections; and a 46-turn chat (EN + AR, long replies, kept and undone changes, one change waiting).
// Exported for the walk: CODE (the saved track), PENDING (the waiting change's code), chatEntries(lang).

const parts = [
  ['darbukaMaqsumDumAndTekGroove', 's("darbuka_doum darbuka_tek ~ darbuka_tek darbuka_doum ~ darbuka_tek ~").gain(.7)'],
  ['riqJinglesOnTheOffbeats', 's("~ riq_jingle ~ riq_jingle, riq_doum ~ ~ ~").gain(.35)'],
  ['riqTekFillsBeforeEachChorus', 's("~ ~ ~ [riq_tek riq_tek riq_tek riq_tek]").gain(.3)'],
  ['oudMelodyInMaqamHijazLow', 'note("<[d3 eb3 f#3 g3] [a3 bb3 a3 g3] [f#3 eb3 d3 ~]>").s("oud").gain(.6).room(.25)'],
  ['oudChordStabsOnTheTwo', 'note("~ [d3,a3] ~ [d3,a3]").s("oud").gain(.35)'],
  ['neyLongBreathyAnswerPhrase', 'note("<d5 ~ eb5 f#5 ~ g5 a5 ~>/2").s("ney").gain(.4).room(.6)'],
  ['kickFourOnTheFloor', 's("bd*4").gain(.8)'],
  ['snareOnTwoAndFour', 's("~ sd ~ sd").gain(.55)'],
  ['clapLayerWithTheSnare', 's("~ cp ~ cp").gain(.3).room(.2)'],
  ['closedHatsSixteenths', 's("hh*16").gain(.25)'],
  ['openHatOnTheAnd', 's("[~ oh]*4").gain(.2)'],
  ['tom fillsLastBar'.replace(' ', ''), 's("~ ~ ~ [lt mt ht ht]").gain(.4)'],
  ['subBassSineFollowingTheRoot', 'note("<d1 d1 bb0 c1>").s("sine").gain(.5)'],
  ['sawBassArpeggioFilteredMid', 'note("<d2 a2 d3 a2>*4").s("sawtooth").lpf(700).gain(.25)'],
  ['supersawLeadForTheBigDrop', 'note("<[d4 f#4 a4 d5] [eb4 g4 bb4 eb5]>").s("supersaw").lpf(3000).gain(.2)'],
  ['squarePluckCounterMelody', 'n("0 2 4 7 4 2").scale("D4:phrygian").s("square").decay(.1).sustain(0).gain(.15)'],
  ['warmPadDroneUnderEverything', 'note("<[d3,a3,d4] [bb2,f3,d4]>").s("triangle").attack(1).release(3).gain(.15)'],
  ['airyHighPadShimmer', 'note("<[a4,d5,f#5]>").s("sine").attack(2).release(4).gain(.08).room(.8)'],
  ['pianoChordsInTheBreakdown', 'note("<[d4,f#4,a4] [eb4,g4,bb4]>").s("piano").gain(.3).room(.4)'],
  ['voiceAhChoirSwell', 'note("<d3 a2>").s("voice_ah").gain(.2).room(.7)'],
  ['whiteNoiseRiserBeforeDrop', 's("white").hpf(sine.range(500, 8000).slow(8)).gain(.06)'],
  ['reverseCymbalFxAndImpact', 's("~ ~ ~ cr").gain(.25).room(.9)'],
];
const v = (i: number) => parts[i][0];
const pick = (...ix: number[]) => `stack(${ix.map(v).join(', ')})`;
// 92 BPM, 4 beats a cycle: 2.6 s a cycle; 116 cycles ≈ 5:02
export const CODE = `setcpm(23) // 92 BPM, about five minutes

${parts.map(([n, c]) => `const ${n} = ${c}`).join('\n')}

arrange(
  [8, ${pick(16, 17, 5)}],                                   // intro
  [16, ${pick(0, 1, 3, 12, 16, 6)}],                        // verse one
  [8, ${pick(0, 1, 2, 3, 4, 12, 13, 20)}],                  // build
  [16, ${pick(0, 1, 6, 7, 8, 9, 10, 12, 13, 14, 15, 21)}],  // drop
  [12, ${pick(16, 17, 18, 19, 5)}],                          // breakdown
  [16, ${pick(0, 1, 3, 4, 6, 7, 9, 12, 13, 16)}],           // verse two
  [8, ${pick(0, 1, 2, 11, 13, 20, 21)}],                     // second build
  [20, ${pick(0, 1, 3, 6, 7, 8, 9, 10, 12, 13, 14, 15, 19, 21)}], // final drop
  [12, ${pick(16, 17, 5, 18)}],                              // outro
)
`;
export const PENDING = CODE
  .replace('s("oud").gain(.6)', 's("oud").gain(.35)')
  .replace('s("ney").gain(.4).room(.6)', 's("ney").gain(.55).room(.75).delay(.2)');

const LONG_EN = `Done. I made the oud melody quieter in the verses so the darbuka sits in front, and I moved the ney answer phrase up an octave in the breakdown so it does not fight with the voice swell. I also shortened the riser before the drop from eight bars to four, because the build was getting long and the energy dipped right before the drop hit. If the drop still feels late, I can cut the second build to four bars as well, or start the supersaw lead two bars earlier so the ear knows something big is coming. Listen from the build (around 1:03) to hear the difference, then keep it or undo it.`;
const LONG_AR = `تمام. خفّضت صوت العود في المقاطع العادية عشان الدربوكة تكون قدّام، ورفعت جملة الناي أوكتاف في الهدوء عشان ما تتعارك مع صوت الكورال. وقصّرت الصعود قبل الدروب من ثمان مازورات لأربع، لأن البناء كان طويل والحماس ينزل قبل الدروب بشوي. إذا للحين تحس الدروب متأخر، أقدر أقصّر البناء الثاني بعد، أو أبدأ الليد قبل بمازورتين عشان الأذن تعرف إن شي كبير جاي. اسمعه من البناء (تقريبًا 1:03) وبعدين خلّه أو تراجع.`;
const asksEn = [
  'make the darbuka louder and add a riq on the offbeats',
  'can you make the whole thing around five minutes long with a proper intro, two verses, a big drop, a breakdown with piano and a long outro that fades with the pad and the ney, kind of like a late night drive through the desert',
  'the bass is muddy, clean it up',
  'add a choir swell in the breakdown',
  'faster hats in the drop',
  'too busy now, take the clap out of the verses',
  'add a reverse cymbal before every drop',
  'the oud should answer the ney, not play at the same time',
  'make the oud quieter and give the ney more space',
];
const asksAr = ['زيد الدربوكة شوي', 'أبغى الناي أوضح في الهدوء', 'خفّف الباص في البداية', 'خل النهاية أطول وتهدأ بالتدريج'];
const short = ['Done.', 'Made the hats busier in the drop.', 'Took the clap out of the verses.', 'Added a choir swell under the breakdown.', 'Cleaned the bass: lower filter, less gain on the saw.'];
const shortAr = ['تم.', 'زدت الدربوكة.', 'خفّفت الباص في البداية.'];

export function chatEntries(lang: 'en' | 'ar'): ({ role: string } & Record<string, unknown>)[] {
  const out: ({ role: string } & Record<string, unknown>)[] = [];
  const ar = lang === 'ar';
  let pid = 0;
  for (let t = 0; t < 40; t++) {
    const useAr = ar ? t % 3 !== 2 : t % 5 === 4;   // mostly Arabic on the Arabic track, a few Arabic turns on the English one
    const ask = useAr ? asksAr[t % asksAr.length] : asksEn[t % asksEn.length];
    out.push({ role: 'user', text: t === 1 ? asksEn[1] + ' ' + asksEn[1] : ask });
    const long = t % 4 === 1;
    out.push({ role: 'assistant', text: long ? (useAr ? LONG_AR : LONG_EN) : useAr ? shortAr[t % shortAr.length] : short[t % short.length] });
    if (t % 2 === 0) {
      const id = `stress-${++pid}`;
      out.push({ role: 'proposal', id, baseCode: CODE, code: CODE.replace('.gain(.7)', `.gain(.${(t % 9) + 1})`), summary: [useAr ? 'دربوكة أعلى' : 'louder darbuka', useAr ? 'رق على الضربات الضعيفة' : 'riq on the offbeats'] });
      out.push(t % 4 === 0
        ? { role: 'decision', proposalId: id, status: 'accepted', accepted: 2, total: 2 }
        : { role: 'decision', proposalId: id, status: 'rejected' });
    }
  }
  // the newest turn: a long request and a change still waiting
  const lastAsk = ar ? 'خل العود أهدى وأعط الناي مساحة أكثر، وخل الصدى أطول شوي في النهاية' : asksEn[8] + ', and give the ney a longer echo at the very end so it fades out slowly under the pad';
  out.push({ role: 'user', text: lastAsk });
  out.push({ role: 'assistant', text: ar ? LONG_AR : LONG_EN });
  // (`lands`: stored by today's server, so the app keeps it by itself on opening the track; chat/land.ts)
  out.push({ role: 'proposal', id: 'stress-waiting', lands: true, baseCode: CODE, code: PENDING, summary: ar ? ['العود أهدى', 'الناي أوضح بصدى أطول'] : ['quieter oud', 'clearer ney with a longer echo'] });
  return out;
}
