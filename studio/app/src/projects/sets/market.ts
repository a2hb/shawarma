export default `setcpm(25) // Market day: maqam Rast on C, maqsum

// the theme: C rast, with E and B half-flat (63.5 and 70.5: quarter tones)
const theme = "<[60 62 63.5 65 67 ~ 65 63.5] [65 ~ 63.5 62 63.5 ~ ~ ~] [67 69 70.5 69 67 65 67 ~] [65 63.5 62 63.5 60 ~ ~ ~]>"
const roots = "<36 36 43 36>"
// maqsum: D T - T D - T -
const maqsum = s("darbuka_doum darbuka_tek ~ darbuka_tek darbuka_doum ~ darbuka_tek ~")

// ---- Menu: the stalls open
const menuOud = note(theme.sub(12)).s("oud").clip(1).gain(.6).room(.25)
const menuPad = note("<[48,55] [48,55] [43,50] [48,55]>").s("gm_string_ensemble_1").attack(.5).release(1).gain(.16).room(.3)
const menuRiq = s("riq_doum ~ riq_tek ~").gain(.26).heat(2)
const menuBass = note(roots).s("gm_contrabass").gain(.4).heat(3)
const menu = stack(menuOud, menuPad, menuRiq, menuBass)

// ---- Level: the crowd
const levelOud = note(theme.sub(12)).s("oud").clip(1).gain(.7).room(.15)
const levelBass = note(roots).struct("x ~ ~ ~ x ~ x ~").s("gm_acoustic_bass").gain(.5)
const levelDrum = maqsum.gain(.45)
const levelRiq = s("riq_jingle*8").gain("[.28 .12 .2 .12]*2").heat(2)
const levelKa = s("[~ darbuka_ka]*8").gain("[.12 .2 .14 .22]*2").heat(3)
const levelNey = note(theme.add(12)).s("ney").gain(.34).room(.3).heat(3)
const levelStrings = note(theme).s("gm_string_ensemble_1").release(.1).gain(.24).room(.2).heat(4)
const level = stack(levelOud, levelBass, levelDrum, levelRiq, levelKa, levelNey, levelStrings)

// ---- Boss: a chase through the stalls
const bossStrings = note(theme.sub(12)).s("gm_cello").release(.08).gain(.6)
const bossHigh = note(theme.add(12)).s("gm_violin").release(.08).gain(.32).room(.15).heat(2)
const bossOud = note("<[36 48]*4 [36 48]*4 [43 55]*4 [36 48]*4>").s("oud").clip(1).gain(.5)
const bossDrum = maqsum.fast(2).gain(.52)
const bossRiq = s("riq_jingle*16").gain("[.28 .1 .16 .1]*4").heat(3)
const bossLow = note(roots).struct("x ~ x x ~ x x ~").s("gm_contrabass").release(.08).gain(.5).heat(4)
const boss = stack(bossStrings, bossHigh, bossOud, bossDrum, bossRiq, bossLow)

// ---- Win: the first phrase, up to the high C
const winOud = note("<[48 50 51.5 53 55 ~ 53 51.5] [60@5 ~@3]>").s("oud").clip(1).gain(.7)
const winStrings = note("<[60 62 63.5 65 67 ~ 65 63.5] [72@5 ~@3]>").s("gm_violin").gain(.4).room(.25)
const winChord = note("<[36,48,55] [[36,48,55]@5 ~@3]>").s("gm_string_ensemble_1").gain(.26).room(.25)
const winDrum = s("<[darbuka_doum darbuka_tek ~ darbuka_tek darbuka_doum ~ darbuka_tek ~] [darbuka_doum ~ ~ ~]>").gain(.49)
const win = stack(winOud, winStrings, winChord, winDrum)

// ---- Lose: the same phrase, slow, down to the low C
const loseNey = note("<[72 74 75.5 77 79 ~ 77 75.5] [72@5 ~@3]>").s("ney").attack(.05).gain(.45).room(.4)
const loseLow = note("<~ [[36,48,55]@5 ~@3]>").s("gm_cello").attack(.1).gain(.34).room(.3)
const loseDrum = s("<~ [darbuka_doum ~ ~ ~]>").gain(.4)
const lose = stack(loseNey, loseLow, loseDrum)

arrange(
  [8, menu],    // scene: Menu - the stalls open (tempo 20, opens at 1)
  [8, level],   // scene: Level - the crowd (tempo 25, opens at 2)
  [8, boss],    // scene: Boss - a chase through the stalls (tempo 31, opens at 3)
  [2, win],     // scene: Win - plays once (tempo 27, opens at 3)
  [2, lose],    // scene: Lose - plays once (tempo 17, opens at 1)
)
`;
