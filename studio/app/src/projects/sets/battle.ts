export default `setcpm(28) // Battle: maqam Hijaz on D, saidi and malfuf

// the theme: D hijaz
const theme = "<[62 ~ 62 63 66 ~ 63 62] [67 ~ 66 63 62 ~ ~ ~] [69 ~ 69 70 69 67 66 67] [66 63 66 ~ 63 ~ 62 ~]>"
const roots = "<38 43 38 38>"
// saidi: D T - D D - T -     malfuf: D - - T - - T -, two in a bar
const saidi = s("darbuka_doum darbuka_tek ~ darbuka_doum darbuka_doum ~ darbuka_tek ~")
const malfuf = s("[darbuka_doum ~ ~ darbuka_tek ~ ~ darbuka_tek ~]*2")

// ---- Menu: the night before
const menuCello = note(theme.sub(12)).s("gm_cello").attack(.04).gain(.5).room(.35)
const menuPad = note("<[38,45] [43,50] [38,45] [38,45]>").s("gm_string_ensemble_1").attack(.8).release(1.2).gain(.18).room(.35)
const menuDrum = s("framedrum ~ ~ ~ framedrum ~ ~ ~").gain(.36).heat(2)
const menuOud = note(theme.sub(12)).s("oud").clip(1).gain(.4).room(.2).heat(3)
const menu = stack(menuCello, menuPad, menuDrum, menuOud)

// ---- Level: the march
const levelOud = note(theme.sub(12)).s("oud").clip(1).gain(.7)
const levelBass = note(roots).struct("x ~ ~ x x ~ ~ ~").s("gm_contrabass").gain(.5)
const levelDrum = saidi.gain(.49)
const levelRiq = s("riq_jingle*8").gain("[.28 .12]*4").heat(2)
const levelHorn = note(theme.sub(12)).s("gm_french_horn").gain(.4).room(.2).heat(3)
const levelStrings = note(theme).s("gm_string_ensemble_1").release(.1).gain(.28).room(.15).heat(4)
const level = stack(levelOud, levelBass, levelDrum, levelRiq, levelHorn, levelStrings)

// ---- Boss: the charge
const bossTrombone = note(theme.sub(12)).s("gm_trombone").release(.08).gain(.5)
const bossStrings = note(theme.add(12)).s("gm_string_ensemble_1").release(.08).gain(.32).room(.15).heat(2)
const bossOud = note("<[38 50]*4 [43 55]*4 [38 50]*4 [38 50]*4>").s("oud").clip(1).gain(.5)
const bossDrum = malfuf.gain(.6)
const bossKa = s("[~ darbuka_ka darbuka_ka ~]*4").gain(.32).heat(3)
const bossTimpani = note("[38 ~ ~ 38 ~ ~ 38 ~]*2").s("gm_timpani").gain(.55).heat(4)
const boss = stack(bossTrombone, bossStrings, bossOud, bossDrum, bossKa, bossTimpani)

// ---- Win: the first phrase, up to the high D
const winTrumpet = note("<[62 ~ 62 63 66 ~ 63 62] [74@5 ~@3]>").s("gm_trumpet").gain(.46).room(.25)
const winBrass = note("<[50,57] [[50,54,57]@5 ~@3]>").s("gm_brass_section").gain(.34).room(.2)
const winLow = note("<38 [38@5 ~@3]>").s("gm_contrabass").gain(.5)
const winDrum = s("<[darbuka_doum darbuka_tek ~ darbuka_doum darbuka_doum ~ darbuka_tek ~] [darbuka_doum ~ ~ ~]>").gain(.52)
const win = stack(winTrumpet, winBrass, winLow, winDrum)

// ---- Lose: the same phrase, slow and low
const loseCello = note("<[50 ~ 50 51 54 ~ 51 50] [38@5 ~@3]>").s("gm_cello").attack(.05).gain(.6).room(.4)
const loseLow = note("<~ [[45,50]@5 ~@3]>").s("gm_string_ensemble_1").attack(.1).gain(.24).room(.35)
const loseDrum = s("<~ [framedrum ~ ~ ~]>").gain(.45)
const lose = stack(loseCello, loseLow, loseDrum)

arrange(
  [8, menu],    // scene: Menu - the night before (tempo 20, opens at 1)
  [8, level],   // scene: Level - the march (tempo 28, opens at 2)
  [8, boss],    // scene: Boss - the charge (tempo 33, opens at 3)
  [2, win],     // scene: Win - plays once (tempo 30, opens at 3)
  [2, lose],    // scene: Lose - plays once (tempo 17, opens at 1)
)
`;
