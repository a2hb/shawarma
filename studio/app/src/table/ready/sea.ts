export default `setcpm(24) // the game table: Sea

// ---- open sea: a rolling 6/8 in D major
const seaRoll = note("<[d3 a3 d4 f#4 d4 a3] [g2 d3 g3 b3 g3 d3] [b2 f#3 b3 d4 b3 f#3] [a2 e3 a3 c#4 a3 e3]>").s("folkharp").gain(.4).room(.4)
const seaPad = note("<[d3,a3,f#4] [g2,d3,b3] [b2,f#3,d4] [a2,e3,c#4]>").s("gm_string_ensemble_1").attack(.8).release(1.5).gain(.2).room(.6)
const seaHorn = note("<[a3 ~ ~ d4 ~ e4] [b3 ~ ~ ~ ~ a3] [d4 ~ ~ f#4 ~ e4] [c#4 ~ ~ ~ ~ ~] [f#4 ~ ~ e4 ~ d4] [b3 ~ ~ d4 ~ g4] [f#4 ~ d4 b3 ~ d4] [e4 ~ ~ ~ ~ ~]>").s("gm_french_horn").gain(.34).room(.5)
const seaBass = note("<[d2 ~ ~ a1 ~ ~] [g1 ~ ~ d2 ~ ~] [b1 ~ ~ f#2 ~ ~] [a1 ~ ~ e2 ~ ~]>").s("gm_contrabass").gain(.4).heat(2)
const seaDrum = s("framedrum ~ ~ framedrum ~ framedrum").gain(.45).heat(2)
const seaFiddle = note("<[d5 e5 f#5 a5 f#5 e5] [d5 b4 g4 b4 d5 b4] [b4 d5 f#5 d5 b4 f#4] [e5 c#5 a4 c#5 e5 a5]>").s("gm_fiddle").gain(.2).room(.3).heat(3)
const seaTim = s("timpani ~ ~ timpani ~ timpani").gain(.45).heat(4)
const seaTop = note("<[d4,a4] [d4,b4] [f#4,b4] [e4,c#5]>").s("gm_trumpet").attack(.05).release(.4).gain(.2).heat(4)
const sail = stack(seaRoll, seaPad, seaHorn, seaBass, seaDrum, seaFiddle, seaTim, seaTop)

// ---- the harbour: a hornpipe on the squeezebox, G
const harbourBox = note("<[g4 b4 d5 b4 g4 b4 d5 e5] [d5 b4 g4 b4 a4 ~ d4 ~] [e4 g4 c5 g4 e4 g4 c5 d5] [d5 c5 b4 a4 g4 ~ ~ ~]>").s("gm_accordion").gain(.22).room(.2)
const harbourGuitar = note("<[g2,d3,b3] [d3,a3,f#4] [c3,g3,e4] [g2,d3,b3]>").struct("x ~ x ~ x ~ x x").s("gm_acoustic_guitar_steel").gain(.32)
const harbourBass = note("<[g2 ~ d2 ~] [d2 ~ a2 ~] [c2 ~ g2 ~] [g2 ~ d2 ~]>").s("gm_acoustic_bass").gain(.45)
const harbourSpoon = s("[~ clave clave ~]*2").gain(.18).heat(2)
const harbourStamp = s("cajon ~ cajon ~").gain(.45).heat(2)
const harbourWhistle = note("<[~ ~ d6 b5 g5 ~ b5 ~] [a5 ~ f#5 ~ d5 ~ ~ ~] [~ ~ c6 g5 e5 ~ g5 ~] [a5 b5 a5 f#5 g5 ~ ~ ~]>").s("gm_whistle").gain(.12).room(.3).heat(3)
const harbourClap = s("~ clap ~ clap").gain(.3).heat(4)
const harbour = stack(harbourBox, harbourGuitar, harbourBass, harbourSpoon, harbourStamp, harbourWhistle, harbourClap)

// ---- the gale: C minor, waves of strings
const galeWave = note("<[c3 d3 eb3 g3 c4 g3 eb3 d3] [ab2 c3 eb3 ab3 c4 ab3 eb3 c3] [f2 ab2 c3 f3 ab3 f3 c3 ab2] [g2 b2 d3 g3 b3 g3 d3 b2]>").s("gm_string_ensemble_2").release(.2).gain(.32)
const galeLow = note("<c2 ab1 f1 g1>").s("gm_contrabass").attack(.1).release(.8).gain(.42)
const galeCry = note("<[g4 ~ ~ ab4] [g4 ~ eb4 ~] [f4 ~ ~ c5] [b4 ~ ~ ~]>").s("gm_english_horn").gain(.24).room(.5)
const galeTim = s("<timpani_roll [timpani ~ ~ timpani] ~ [~ timpani timpani ~]>").gain(.42).heat(2)
const galeCym = s("<sus_cymbal2 ~ ~ ~>").gain(.26).heat(2)
const galeHorn = note("<[c3,g3] [ab2,eb3] [f2,c3] [g2,d3]>").struct("x ~ ~ x ~ ~ ~ ~").s("gm_french_horn").gain(.34).heat(3)
const galeDrum = note("[c2 ~ c2 c2 ~ c2 ~ c2]").s("gm_taiko_drum").gain(.55).heat(3)
const galeTop = note("<[c5 eb5]*8 [c5 ab4]*8 [ab4 f5]*8 [b4 g5]*8>").s("gm_tremolo_strings").gain(.16).heat(4)
const gale = stack(galeWave, galeLow, galeCry, galeTim, galeCym, galeHorn, galeDrum, galeTop)

// ---- boarders: A minor in a hard 6/8
const boardLow = note("<[a2 a2 e3 a2 c3 b2] [f2 f2 c3 f2 a2 g2] [d2 d2 a2 d2 f2 e2] [e2 e2 b2 e2 g#2 b2]>").s("gm_cello").gain(.44)
const boardFiddle = note("<[a4 c5 e5 a5 e5 c5] [f5 c5 a4 c5 f5 a5] [d5 f5 a5 f5 d5 a4] [e5 g#5 b5 g#5 e5 d5]>").s("gm_fiddle").gain(.28)
const boardGuitar = note("<[a2,e3,a3] [f2,c3,f3] [d3,a3,d4] [e2,b2,e3]>").struct("x ~ x x ~ x").s("strumstick").gain(.38)
const boardDrum = note("a1 ~ a1 a1 ~ a1").s("gm_taiko_drum").gain(.65).heat(2)
const boardSnare = s("~ ~ ~ snare_low ~ snare_low").gain(.4).heat(3)
const boardBrass = note("<[a3 ~ ~ c4 ~ e4] [f4 ~ ~ c4 ~ ~] [d4 ~ ~ f4 ~ a4] [g#4 ~ ~ e4 ~ ~]>").s("gm_brass_section").gain(.27).heat(3)
const boardTom = s("tom2_stick*12").gain("[.3 .14 .2]*4").heat(4)
const boardBell = s("<[handbells ~] ~>").gain(.2).heat(4)
const boarders = stack(boardLow, boardFiddle, boardGuitar, boardDrum, boardSnare, boardBrass, boardTom, boardBell)

// ---- the deep: whole tones, far below
const deepPad = note("<[c3,e3,g#3] [d3,f#3,a#3] [c3,f#3,a#3] [bb2,d3,f#3]>").s("gm_pad_sweep").attack(2).release(3).gain(.16).room(.8)
const deepBell = note("<[g#5 ~ ~ ~] [~ ~ f#5 ~] [~ d6 ~ ~] ~ [~ ~ ~ a#5]>").s("vibraphone_bowed").gain(.2).room(.95).delay(.4)
const deepCall = note("<[c4 ~ ~] ~ [d4 ~ e4] ~ [f#4 ~ ~] ~>").s("gm_shakuhachi").attack(.4).release(1.5).gain(.16).room(.9)
const deepLow = note("<c2 d2 c2 bb1>").s("gm_contrabass").attack(1).release(2).gain(.36).heat(2)
const deepKnock = s("<[gm_taiko_drum ~ ~ ~] ~ [~ ~ gm_taiko_drum ~] ~>").note("c2").gain(.4).room(.8).heat(2)
const deepRipple = note("<[c4 e4 g#4 c5 g#4 e4]*2 [d4 f#4 a#4 d5 a#4 f#4]*2>").s("harp").gain(.22).room(.7).heat(3)
const deepChoir = note("<[g#3,c4] [a#3,d4] [a#3,c4] [f#3,d4]>").s("gm_choir_aahs").attack(1).release(1.5).gain(.22).room(.8).heat(3)
const deepDrum = s("tom2_mallet*4").gain("[.6 .3 .4 .3]").room(.4).heat(4)
const deep = stack(deepPad, deepBell, deepCall, deepLow, deepKnock, deepRipple, deepChoir, deepDrum)

// ---- the island: E major, nothing to do
const isleGuitar = note("<[e3 b3 g#4 b3] [a2 e3 c#4 e3] [e3 b3 g#4 b3] [b2 f#3 d#4 f#3]>*2").s("gm_acoustic_guitar_nylon").gain(.36).room(.3)
const isleMarimba = note("<[~ e4 ~ g#4 ~ ~ b4 ~] [~ c#5 ~ a4 ~ ~ e4 ~] [~ b4 ~ g#4 ~ ~ e4 ~] [~ f#4 ~ d#4 ~ ~ b3 ~]>").s("marimba").gain(.36).room(.3)
const islePad = note("<[e3,g#3,b3] [a2,c#3,e3] [e3,g#3,b3] [b2,d#3,f#3]>").s("gm_pad_warm").attack(1).release(2).gain(.13)
const isleBass = note("<[e2 ~ ~ b1] [a1 ~ ~ e2] [e2 ~ ~ b1] [b1 ~ ~ f#2]>").s("gm_acoustic_bass").gain(.4).heat(2)
const isleShake = s("shaker_small*8").gain("[.16 .06 .1 .06]*2").heat(2)
const isleFlute = note("<[g#5 ~ ~ e5] [c#5 ~ e5 ~] [b4 ~ ~ ~] ~ [e5 ~ f#5 g#5] [a5 ~ ~ e5] [f#5 ~ ~ ~] ~>").s("gm_pan_flute").gain(.2).room(.5).heat(3)
const isleConga = s("conga_low ~ [~ conga_open] conga_high").gain(.4).heat(4)
const island = stack(isleGuitar, isleMarimba, islePad, isleBass, isleShake, isleFlute, isleConga)

arrange(
  [32, sail],       // scene: Open sea - a long swell and a good wind (tempo 24, opens at 2)
  [32, harbour],    // scene: Harbour - the squeezebox by the boats (tempo 29, opens at 2)
  [32, gale],       // scene: Gale - waves over the rail (tempo 32, opens at 3)
  [32, boarders],   // scene: Boarders - blades on deck (tempo 40, opens at 3)
  [32, deep],       // scene: The deep - far below the light (tempo 12, opens at 1)
  [32, island],     // scene: Island - nothing to do (tempo 21, opens at 1)
)
`;
