export default `setcpm(24) // Desert road: maqam Bayati on D, the Gulf rhythm

// the theme: D bayati, with E half-flat (63.5: a quarter tone)
const theme = "<[69 ~ ~ 67 69 ~ 70 69] [67 ~ 65 67 65 ~ 63.5 ~] [65 ~ 67 65 63.5 ~ 62 60] [62 ~ 63.5 ~ 62 ~ ~ ~]>"
const roots = "<38 43 36 38>"
// khaleeji: D - - D - - T -, two in a bar
const khaleeji = s("[darbuka_doum ~ ~ darbuka_doum ~ ~ darbuka_tek ~]*2")

// ---- Menu: the camp before the road
const menuNey = note(theme.add(12)).s("ney").attack(.04).gain(.42).room(.45)
const menuPad = note("<[50,57] [43,50] [48,55] [50,57]>").s("gm_pad_warm").attack(.8).release(1.2).gain(.18)
const menuOud = note("<[38 ~ 45 ~ 50 ~ 45 ~] [43 ~ 50 ~ 55 ~ 50 ~] [36 ~ 43 ~ 48 ~ 43 ~] [38 ~ 45 ~ 50 ~ ~ ~]>").s("oud").clip(1).gain(.45).room(.3).heat(2)
const menuDrum = s("framedrum ~ ~ framedrum ~ ~ ~ ~").gain(.34).heat(3)
const menu = stack(menuNey, menuPad, menuOud, menuDrum)

// ---- Level: on the road
const levelOud = note(theme.sub(12)).s("oud").clip(1).gain(.7).room(.15)
const levelBass = note(roots).struct("x ~ ~ x ~ ~ x ~").s("gm_acoustic_bass").gain(.5)
const levelDrum = khaleeji.gain(.45)
const levelClap = s("~ cp ~ [~ cp]").gain(.2).heat(2)
const levelRiq = s("riq_jingle*16").gain("[.24 .08 .14 .08]*4").heat(3)
const levelNey = note(theme.add(12)).s("ney").gain(.32).room(.35).heat(3)
const levelStrings = note(theme).s("gm_string_ensemble_1").release(.1).gain(.22).room(.25).heat(4)
const level = stack(levelOud, levelBass, levelDrum, levelClap, levelRiq, levelNey, levelStrings)

// ---- Boss: the sandstorm
const bossCello = note(theme.sub(12)).s("gm_cello").release(.08).gain(.6)
const bossStrings = note(theme).s("gm_string_ensemble_1").release(.08).gain(.34).room(.15).heat(2)
const bossOud = note("<[38 50]*4 [43 55]*4 [36 48]*4 [38 50]*4>").s("oud").clip(1).gain(.5)
const bossDrum = khaleeji.gain(.56)
const bossKa = s("[~ darbuka_ka darbuka_ka ~]*4").gain(.3).heat(3)
const bossLow = note("[38 ~ ~ 38 ~ ~ 38 ~]*2").s("gm_timpani").gain(.45).heat(4)
const boss = stack(bossCello, bossStrings, bossOud, bossDrum, bossKa, bossLow)

// ---- Win: the first phrase, up to the high D
const winStrings = note("<[69 ~ ~ 67 69 ~ 70 69] [74@5 ~@3]>").s("gm_violin").gain(.42).room(.25)
const winOud = note("<[57 ~ ~ 55 57 ~ 58 57] [62@5 ~@3]>").s("oud").clip(1).gain(.65)
const winChord = note("<[38,50,57] [[38,50,57]@5 ~@3]>").s("gm_string_ensemble_1").gain(.26).room(.25)
const winDrum = s("<[darbuka_doum ~ ~ darbuka_doum ~ ~ darbuka_tek ~]*2 [darbuka_doum ~ ~ ~]>").gain(.49)
const win = stack(winStrings, winOud, winChord, winDrum)

// ---- Lose: the same phrase, slow, down to D
const loseNey = note("<[81 ~ ~ 79 81 ~ 82 81] [74@5 ~@3]>").s("ney").attack(.05).gain(.42).room(.45)
const loseLow = note("<~ [[38,50,57]@5 ~@3]>").s("gm_cello").attack(.1).gain(.34).room(.3)
const loseDrum = s("<~ [framedrum ~ ~ ~]>").gain(.4)
const lose = stack(loseNey, loseLow, loseDrum)

arrange(
  [8, menu],    // scene: Menu - the camp before the road (tempo 18, opens at 1)
  [8, level],   // scene: Level - on the road (tempo 24, opens at 2)
  [8, boss],    // scene: Boss - the sandstorm (tempo 29, opens at 3)
  [2, win],     // scene: Win - plays once (tempo 26, opens at 3)
  [2, lose],    // scene: Lose - plays once (tempo 16, opens at 1)
)
`;
