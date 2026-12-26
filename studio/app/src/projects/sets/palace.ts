export default `setcpm(13) // The palace: maqam Nahawand on C, samai thaqil (ten beats in a bar)

// the theme: C nahawand, ten steps in a bar
const theme = "<[67 ~ ~ 65 63 ~ 62 63 65 ~] [63 ~ ~ 62 60 ~ 59 60 62 ~] [65 ~ ~ 67 68 ~ 67 65 63 ~] [62 ~ 63 62 ~ 59 60 ~ ~ ~]>"
const roots = "<36 36 41 43>"
// samai thaqil: D - - T - D D T - -
const samai = s("darbuka_doum ~ ~ darbuka_tek ~ darbuka_doum darbuka_doum darbuka_tek ~ ~")

// ---- Menu: the garden
const menuHarp = note(theme).s("gm_orchestral_harp").gain(.6).room(.35)
const menuPad = note("<[48,55,63] [48,55,63] [53,60,68] [55,59,62]>").s("gm_string_ensemble_1").attack(.6).release(1).gain(.16).room(.35)
const menuFlute = note("<~ ~ [~ ~ ~ ~ ~ 80 79 77 75 ~] [74 ~ 75 74 ~ 71 72 ~ ~ ~]>").s("gm_flute").gain(.26).room(.4).heat(2)
const menuRiq = s("riq_doum ~ ~ riq_tek ~ riq_doum riq_doum riq_tek ~ ~").gain(.24).heat(3)
const menu = stack(menuHarp, menuPad, menuFlute, menuRiq)

// ---- Level: the halls
const levelOud = note(theme.sub(12)).s("oud").clip(1).gain(.7).room(.2)
const levelBass = note(roots).struct("x ~ ~ ~ ~ x x ~ ~ ~").s("gm_contrabass").gain(.5)
const levelDrum = samai.gain(.41)
const levelRiq = s("riq_jingle*10").gain("[.26 .12 .12 .2 .12]*2").heat(2)
const levelViolin = note(theme.add(12)).s("gm_violin").gain(.32).room(.3).heat(3)
const levelPluck = note("<[48,55,63] [48,55,63] [53,60,68] [55,59,62]>").struct("~ ~ ~ x ~ ~ ~ x ~ ~").s("gm_pizzicato_strings").gain(.4).heat(4)
const level = stack(levelOud, levelBass, levelDrum, levelRiq, levelViolin, levelPluck)

// ---- Boss: the duel in the great hall
const bossCello = note(theme.sub(12)).s("gm_cello").release(.08).gain(.6)
const bossStrings = note(theme).s("gm_string_ensemble_1").release(.08).gain(.36).room(.15).heat(2)
const bossOud = note("<[36 48]*5 [36 48]*5 [41 53]*5 [43 55]*5>").s("oud").clip(1).gain(.5)
const bossDrum = samai.gain(.56)
const bossKa = s("[darbuka_ka darbuka_ka]*10").gain("[.22 .1]*10").heat(3)
const bossTimpani = note(roots).struct("x ~ ~ x ~ x x x ~ ~").s("gm_timpani").gain(.5).heat(4)
const boss = stack(bossCello, bossStrings, bossOud, bossDrum, bossKa, bossTimpani)

// ---- Win: the first phrase, up to the high C
const winHorn = note("<[67 ~ ~ 65 63 ~ 62 63 65 ~] [72@6 ~@4]>").s("gm_trumpet").gain(.42).room(.25)
const winStrings = note("<[55 ~ ~ 53 51 ~ 50 51 53 ~] [60@6 ~@4]>").s("gm_string_ensemble_1").gain(.32).room(.25)
const winLow = note("<43 [[36,48,55]@6 ~@4]>").s("gm_cello").gain(.36).room(.2)
const winDrum = s("<[darbuka_doum ~ ~ darbuka_tek ~ darbuka_doum darbuka_doum darbuka_tek ~ ~] [darbuka_doum ~ ~ ~ ~]>").gain(.49)
const win = stack(winHorn, winStrings, winLow, winDrum)

// ---- Lose: the same phrase, slow, down to C
const loseClarinet = note("<[67 ~ ~ 65 63 ~ 62 63 65 ~] [60@6 ~@4]>").s("gm_clarinet").attack(.04).gain(.42).room(.4)
const loseLow = note("<~ [[36,48,55]@6 ~@4]>").s("gm_cello").attack(.1).gain(.34).room(.3)
const lose = stack(loseClarinet, loseLow)

arrange(
  [8, menu],    // scene: Menu - the garden (tempo 11, opens at 1)
  [8, level],   // scene: Level - the halls (tempo 13, opens at 2)
  [8, boss],    // scene: Boss - the duel in the great hall (tempo 18, opens at 3)
  [2, win],     // scene: Win - plays once (tempo 16, opens at 3)
  [2, lose],    // scene: Lose - plays once (tempo 10, opens at 1)
)
`;
