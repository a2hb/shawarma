export default `setcpm(20) // the game table: Wilderness

// ---- the forest path: G major, unhurried
const pathHarp = note("<[g3 b3 d4 b3 g4 d4 b3 d4] [e3 g3 b3 g3 e4 b3 g3 b3] [c3 e3 g3 e3 c4 g3 e3 g3] [d3 f#3 a3 f#3 d4 a3 f#3 a3]>").s("harp").gain(.32).room(.6)
const pathPad = note("<[g2,d3,b3] [e2,b2,g3] [c3,g3,e4] [d3,a3,f#4]>").s("gm_pad_warm").attack(1).release(2).gain(.17)
const pathFlute = note("<[b4 ~ d5 ~] [e5 ~ d5 b4] [c5 ~ e5 g5] [f#5 ~ ~ ~] [d5 ~ b4 g4] [b4 ~ ~ e5] [g5 ~ e5 c5] [a4 ~ d5 ~]>").s("gm_flute").gain(.24).room(.6)
const pathDrum = s("framedrum ~ [~ framedrum] ~").gain(.35).heat(2)
const pathCello = note("<g2 e2 c2 d2>").s("gm_cello").attack(.3).release(1).gain(.25).heat(2)
const pathShake = s("shaker_small*8").gain("[.2 .08 .12 .08]*2").heat(3)
const pathHorn = note("<[g3 ~ ~ b3] [e3 ~ ~ g3] [c4 ~ ~ e4] [d4 ~ ~ a3]>").s("gm_french_horn").gain(.26).room(.5).heat(3)
const pathRun = note("g2 ~ [~ g2] g2").s("gm_taiko_drum").gain(.5).heat(4)
const path = stack(pathHarp, pathPad, pathFlute, pathDrum, pathCello, pathShake, pathHorn, pathRun)

// ---- the high pass: open fifths, wide sky, D
const passPad = note("<[d3,a3,e4] [d3,a3,e4] [bb2,f3,c4] [c3,g3,d4]>").s("gm_string_ensemble_1").attack(1.5).release(2.5).gain(.22).room(.7)
const passHorn = note("<[d3 ~ a3 ~] [~ ~ g3 a3] [f3 ~ ~ d3] [e3 ~ ~ ~] [d4 ~ c4 a3] [~ ~ ~ ~] [bb3 ~ a3 f3] [g3 ~ ~ ~]>").s("gm_french_horn").gain(.34).room(.7)
const passHarp = note("<[~ d5 ~ a5] [~ e5 ~ ~] [~ f5 ~ c6] [~ g5 ~ d5]>").s("folkharp").gain(.22).room(.8)
const passLow = note("<d2 d2 bb1 c2>").s("gm_contrabass").attack(.6).release(1.5).gain(.3).heat(2)
const passTim = s("<[timpani ~ ~ timpani] ~ [timpani ~ ~ ~] [~ ~ timpani timpani]>").gain(.4).room(.4).heat(2)
const passRise = note("<[d4 a4]*4 [e4 a4]*4 [f4 c5]*4 [g4 d5]*4>").s("gm_string_ensemble_1").decay(.2).sustain(.2).gain(.22).heat(3)
const passTaiko = note("[d2 ~ d2 d2] [d2 ~ d2 ~]").s("gm_taiko_drum").gain(.5).heat(4)
const passTop = note("<[a4,d5] [a4,e5] [f4,c5] [g4,d5]>").s("gm_trumpet").attack(.1).release(.6).gain(.18).room(.5).heat(4)
const pass = stack(passPad, passHorn, passHarp, passLow, passTim, passRise, passTaiko, passTop)

// ---- the storm: C# minor, everything leans
const stormLow = note("<[c#2 ~ c#2 g#2] [a1 ~ a1 e2] [f#1 ~ f#1 c#2] [g#1 ~ g#1 d#2]>").s("gm_cello").gain(.4)
const stormSwirl = note("<[c#4 d#4 e4 g#4 e4 d#4] [c#4 e4 a4 c#5 a4 e4] [f#4 a4 c#5 a4 f#4 c#4] [g#3 b#3 d#4 g#4 d#4 b#3]>*2").s("gm_string_ensemble_2").decay(.15).sustain(.3).gain(.22).room(.4)
const stormWood = note("<[~ g#5] ~ [~ ~ c#6 ~] ~ [e5 ~ ~ ~] ~>").s("gm_piccolo").gain(.12).room(.7)
const stormTim = s("<[timpani ~ timpani ~] [timpani ~ ~ [timpani timpani]]>").gain(.45).heat(2)
const stormRoll = s("<timpani_roll ~ ~ ~>").gain(.35).heat(2)
const stormHorn = note("<[c#3,g#3] [a2,e3] [f#2,c#3] [g#2,d#3]>").s("gm_trombone").attack(.2).release(.5).gain(.28).heat(3)
const stormCym = s("<sus_cymbal ~ ~ [~ sus_cymbal2]>").gain(.28).heat(3)
const stormDrum = note("[c#2 c#2 ~ c#2 ~ c#2]*2").s("gm_taiko_drum").gain(.55).heat(4)
const storm = stack(stormLow, stormSwirl, stormWood, stormTim, stormRoll, stormHorn, stormCym, stormDrum)

// ---- hunted: seven beats that never settle, E phrygian
const huntPulse = note("<[e2 e2 e2 f2 e2 g2 f2] [e2 e2 e2 f2 e2 d2 f2]>").s("gm_pizzicato_strings").gain(.45)
const huntBow = note("<[e3,b3] [f3,b3] [e3,a3] [d3,a3]>").s("gm_string_ensemble_1").attack(.6).release(1).gain(.18).room(.4)
const huntBird = note("<~ [~ ~ ~ b5 ~ ~ ~] ~ [~ f5 ~ ~ ~ e5 ~]>").s("gm_shakuhachi").gain(.2).room(.7).delay(.3)
const huntDrum = s("[framedrum ~ ~ framedrum ~ framedrum ~]").gain(.5).heat(2)
const huntRim = s("[~ tom_rim tom_rim ~ tom_rim ~ tom_rim]").gain(.25).heat(3)
const huntLow = note("<e1 f1 e1 d1>").s("gm_contrabass").gain(.4).heat(2)
const huntString = note("<[b3 c4 b3 a3 b3 g3 f3] [b3 c4 d4 c4 b3 a3 f3]>").s("gm_viola").gain(.28).heat(3)
const huntTaiko = s("gm_taiko_drum*7").note("e2").gain("[.7 .3 .3 .6 .3 .6 .4]").heat(4)
const hunted = stack(huntPulse, huntBow, huntBird, huntDrum, huntRim, huntLow, huntString, huntTaiko)

// ---- the ambush: A minor, all at once
const ambushLow = note("<[a1 a1 e2 a1 g1 a1 e2 g2] [f1 f1 c2 f1 e1 f1 c2 e2] [d2 d2 a2 d2 c2 d2 a2 c3] [e2 e2 b2 e2 d2 e2 g#2 b2]>").s("gm_cello").gain(.44)
const ambushRun = note("<[a4 b4 c5 e5 c5 b4 a4 e4] [f4 g4 a4 c5 a4 g4 f4 c4] [d5 e5 f5 a5 f5 e5 d5 a4] [e5 d5 b4 g#4 b4 d5 e5 g#5]>").s("gm_violin").gain(.24)
const ambushChop = note("<[a3,c4,e4] [f3,a3,c4] [d3,f3,a3] [e3,g#3,b3]>").struct("~ x ~ x ~ x x ~").s("gm_string_ensemble_1").decay(.12).sustain(0).gain(.34)
const ambushDrum = note("[a1 ~ ~ a1] [~ a1 a1 ~]").s("gm_taiko_drum").gain(.7).heat(2)
const ambushSnare = s("[~ snare_modern]*2").gain(.32).heat(3)
const ambushHorn = note("<[a3 ~ ~ e4 ~ ~ d4 c4] [c4 ~ ~ a3 ~ ~ ~ ~] [d4 ~ ~ f4 ~ ~ e4 d4] [b3 ~ ~ e4 ~ ~ ~ ~]>").s("gm_french_horn").gain(.42).heat(3)
const ambushBrass = note("<[a2,e3,a3] [f2,c3,f3] [d3,a3,d4] [e3,b3,e4]>").struct("x ~ x ~ ~ x ~ ~").s("gm_brass_section").gain(.25).heat(4)
const ambushTom = s("tom_stick*16").gain("[.3 .15 .2 .15]*4").heat(4)
const ambush = stack(ambushLow, ambushRun, ambushChop, ambushDrum, ambushSnare, ambushHorn, ambushBrass, ambushTom)

// ---- camp: a slow three, E minor to G
const campGuitar = note("<[e3 b3 g4] [c3 g3 e4] [g2 d3 b3] [d3 a3 f#4] [e3 b3 g4] [a2 e3 c4] [b2 f#3 d4] [e3 b3 g4]>").s("gm_acoustic_guitar_nylon").gain(.42).room(.4)
const campTune = note("<[b4 ~ g4] [e5 ~ d5] [d5 ~ b4] [a4 ~ ~] [g4 ~ b4] [c5 ~ a4] [f#4 ~ a4] [b4 ~ ~]>").s("recorder_alto_sus").gain(.2).room(.6)
const campPad = note("<[e3,g3,b3] [c3,e3,g3] [g2,b2,d3] [d3,f#3,a3]>").s("gm_pad_warm").attack(1.5).release(2).gain(.14)
const campBass = note("<e2 c2 g1 d2 e2 a1 b1 e2>").s("gm_acoustic_bass").gain(.4).heat(2)
const campSticks = s("~ clave clave").gain(.1).room(.4).heat(3)
const campLow = note("<[e3 g3] [c3 e3] [b2 d3] [a2 d3]>").s("gm_viola").attack(.3).gain(.2).heat(3)
const campDrum = s("framedrum ~ [~ framedrum]").gain(.4).heat(4)
const camp = stack(campGuitar, campTune, campPad, campBass, campSticks, campLow, campDrum)

arrange(
  [32, path],     // scene: Forest path - harp, flute, morning light (tempo 20, opens at 1)
  [32, pass],     // scene: The high pass - horns under a wide sky (tempo 17, opens at 2)
  [32, storm],    // scene: Storm - wind in every string (tempo 28, opens at 2)
  [32, hunted],   // scene: Hunted - something keeps up with you (tempo 25, opens at 2)
  [32, ambush],   // scene: Ambush - all at once (tempo 38, opens at 3)
  [32, camp],     // scene: Camp - a slow three by the fire (tempo 22, opens at 1)
)
`;
