export default `setcpm(18) // Night watch: maqam Saba on D, masmudi kabir

// the theme: D saba, with E half-flat (63.5: a quarter tone) and G flat
const theme = "<[62 ~ 63.5 ~ 65 ~ ~ ~] [66 ~ 65 63.5 65 ~ ~ ~] [69 ~ ~ 66 65 ~ 63.5 ~] [65 63.5 62 ~ ~ ~ ~ ~]>"
const roots = "<38 38 41 38>"
// masmudi kabir: D - D - - - T - D - - - T - T -
const masmudi = s("darbuka_doum ~ darbuka_doum ~ ~ ~ darbuka_tek ~ darbuka_doum ~ ~ ~ darbuka_tek ~ darbuka_tek ~")

// ---- Menu: the lamps go out
const menuNey = note(theme.add(12)).s("ney").attack(.05).gain(.4).room(.5)
const menuPad = note("[38,50]").s("gm_pad_warm").attack(.8).release(1.2).gain(.2)
const menuOud = note("<[~ ~ ~ ~ ~ 50 ~ ~] [~ ~ ~ ~ ~ 53 ~ 51.5] ~ [~ ~ ~ 50 ~ 45 ~ ~]>").s("oud").clip(1).gain(.45).room(.35).heat(2)
const menuDrum = s("riq_doum ~ ~ ~ ~ ~ riq_tek ~").gain(.24).heat(3)
const menu = stack(menuNey, menuPad, menuOud, menuDrum)

// ---- Level: through the alleys
const levelOud = note(theme.sub(12)).s("oud").clip(1).gain(.7).room(.2)
const levelBass = note(roots).struct("x ~ x ~ ~ ~ ~ ~ x ~ ~ ~ ~ ~ ~ ~").s("gm_contrabass").gain(.5)
const levelDrum = masmudi.gain(.38)
const levelRiq = s("riq_jingle*8").gain("[.18 .07]*4").heat(2)
const levelNey = note(theme.add(12)).s("ney").gain(.3).room(.4).heat(3)
const levelStrings = note(theme).s("gm_string_ensemble_1").attack(.05).release(.2).gain(.2).room(.3).heat(4)
const level = stack(levelOud, levelBass, levelDrum, levelRiq, levelNey, levelStrings)

// ---- Boss: seen
const bossCello = note(theme.sub(12)).s("gm_cello").release(.08).gain(.62)
const bossStrings = note(theme).s("gm_string_ensemble_1").release(.08).gain(.34).room(.15).heat(2)
const bossOud = note("[38 50]*8").s("oud").clip(1).gain(.46)
const bossDrum = masmudi.gain(.56)
const bossKa = s("[~ darbuka_ka darbuka_ka darbuka_ka]*4").gain(.26).heat(3)
const bossTimpani = note("38 ~ 38 ~ ~ ~ 38 ~ 38 ~ ~ ~ 38 ~ 38 ~").s("gm_timpani").gain(.5).heat(4)
const boss = stack(bossCello, bossStrings, bossOud, bossDrum, bossKa, bossTimpani)

// ---- Win: the first phrases, home by a bright high D
const winNey = note("<[74 ~ 75.5 ~ 77 ~ ~ ~ 78 ~ 77 75.5 77 ~ ~ ~] [86@5 ~@3]>").s("ney").gain(.42).room(.3)
const winOud = note("<[50 ~ 51.5 ~ 53 ~ ~ ~ 54 ~ 53 51.5 53 ~ ~ ~] [62@5 ~@3]>").s("oud").clip(1).gain(.65)
const winLow = note("<[38,50] [[38,50,57]@5 ~@3]>").s("gm_string_ensemble_1").gain(.28).room(.25)
const winDrum = s("<[darbuka_doum ~ darbuka_doum ~ ~ ~ darbuka_tek ~ darbuka_doum ~ ~ ~ darbuka_tek ~ darbuka_tek ~] [darbuka_doum ~ ~ ~]>").gain(.45)
const win = stack(winNey, winOud, winLow, winDrum)

// ---- Lose: the same phrases, slow, down to D
const loseCello = note("<[50 ~ 51.5 ~ 53 ~ ~ ~ 54 ~ 53 51.5 53 ~ ~ ~] [38@5 ~@3]>").s("gm_cello").attack(.05).gain(.6).room(.4)
const loseLow = note("<~ [[38,50]@5 ~@3]>").s("gm_pad_warm").attack(.1).gain(.24).room(.35)
const lose = stack(loseCello, loseLow)

arrange(
  [8, menu],    // scene: Menu - the lamps go out (tempo 15, opens at 1)
  [8, level],   // scene: Level - through the alleys (tempo 18, opens at 2)
  [8, boss],    // scene: Boss - seen (tempo 24, opens at 3)
  [2, win],     // scene: Win - plays once (tempo 17, opens at 3)
  [2, lose],    // scene: Lose - plays once (tempo 12, opens at 1)
)
`;
