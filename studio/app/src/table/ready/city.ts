export default `setcpm(26) // the game table: City

// ---- the morning market: C mixolydian, everyone at once
const marketPluck = note("<[c3 g3 e4 g3 c4 g3 e4 g3] [bb2 f3 d4 f3 bb3 f3 d4 f3] [f2 c3 a3 c3 f3 c3 a3 c3] [c3 g3 e4 g3 c4 g3 bb3 g3]>").s("gm_dulcimer").gain(.34).room(.2)
const marketTune = note("<[g4 c5 e5 ~ d5 c5 d5 e5] [f5 d5 bb4 ~ c5 d5 ~ ~] [a4 c5 f5 ~ e5 d5 c5 a4] [g4 ~ bb4 a4 g4 ~ ~ ~] [e5 ~ g5 e5 c5 ~ d5 e5] [d5 ~ f5 d5 bb4 ~ ~ ~] [c5 a4 f4 a4 c5 d5 e5 f5] [e5 ~ c5 ~ c5 ~ ~ ~]>").s("recorder_soprano_sus").gain(.17).room(.3)
const marketBass = note("<[c2 ~ g2 ~] [bb1 ~ f2 ~] [f1 ~ c2 ~] [c2 ~ g1 ~]>").s("gm_acoustic_bass").gain(.45)
const marketTamb = s("tambourine2*8").gain("[.25 .1 .16 .1]*2").heat(2)
const marketDrum = s("framedrum [~ framedrum] framedrum ~").gain(.45).heat(2)
const marketReed = note("<[c4,e4] [bb3,d4] [a3,c4] [g3,bb3]>").s("gm_accordion").struct("~ x ~ x").release(.1).gain(.14).heat(3)
const marketClap = s("~ clap ~ [clap ~ ~ clap]").gain(.25).heat(4)
const market = stack(marketPluck, marketTune, marketBass, marketTamb, marketDrum, marketReed, marketClap)

// ---- the court: a stately dance in Bb
const courtHarps = note("<[bb3 d4 f4 d4] [g3 bb3 d4 bb3] [eb3 g3 bb3 g3] [f3 a3 c4 a3]>*2").s("gm_harpsichord").gain(.22).room(.4)
const courtStrings = note("<[bb2,f3,d4] [g2,d3,bb3] [eb3,g3,bb3] [f2,c3,a3]>").s("gm_string_ensemble_1").attack(.3).release(.8).gain(.24).room(.5)
const courtTune = note("<[f5 ~ d5 eb5 f5 ~ bb4 ~] [d5 ~ c5 bb4 a4 ~ g4 ~] [g4 ~ bb4 ~ eb5 ~ d5 c5] [c5 ~ ~ ~ a4 ~ ~ ~] [bb5 ~ a5 g5 f5 ~ d5 ~] [g5 ~ f5 eb5 d5 ~ bb4 ~] [c5 ~ eb5 ~ g4 ~ c5 ~] [a4 ~ bb4 ~ c5 ~ ~ ~]>").s("gm_oboe").gain(.24).room(.4)
const courtCello = note("<[bb2 ~ f2 ~] [g2 ~ d2 ~] [eb2 ~ bb2 ~] [f2 ~ c2 ~]>").s("gm_cello").gain(.3).heat(2)
const courtDrum = s("framedrum ~ framedrum framedrum").gain(.3).heat(2)
const courtHorn = note("<[bb3,d4] [bb3,d4] [bb3,eb4] [a3,c4]>").struct("x ~ x x").s("gm_french_horn").gain(.22).heat(3)
const courtTrumpet = note("<[f4 ~ f4 bb4] ~ [eb4 ~ g4 bb4] [a4 ~ ~ ~]>").s("gm_trumpet").gain(.22).room(.4).heat(4)
const courtTim = s("<[timpani ~ timpani timpani] [timpani ~ ~ ~]>").gain(.4).heat(4)
const court = stack(courtHarps, courtStrings, courtTune, courtCello, courtDrum, courtHorn, courtTrumpet, courtTim)

// ---- over the rooftops: quiet feet, F# minor
const roofBass = note("<[f#2 ~ ~ c#3 ~ ~ e3 ~] [f#2 ~ ~ c#3 ~ a2 ~ ~] [d2 ~ ~ a2 ~ ~ c#3 ~] [c#2 ~ ~ g#2 ~ e#2 ~ ~]>").s("gm_acoustic_bass").gain(.55)
const roofVibes = note("<[~ [a3,c#4] ~ ~] [~ ~ [g#3,c#4] ~] [~ [f#3,a3] ~ ~] [~ ~ [e#3,b3] ~]>").s("vibraphone_soft").gain(.34).room(.5)
const roofTune = note("<[c#5 ~ ~ a4 ~ f#4 ~ ~] ~ [a4 ~ ~ f#4 ~ d4 ~ ~] ~ [f#5 ~ e5 ~ c#5 ~ a4 ~] ~ [d5 ~ c#5 ~ a4 ~ f#4 ~] [e#4 ~ ~ ~ ~ ~ ~ ~]>").s("gm_muted_trumpet").gain(.22).room(.5)
const roofHat = s("[~ shaker_small shaker_small ~]*2").gain(.16).heat(2)
const roofClick = s("~ snare_rim ~ snare_rim").gain(.22).heat(2)
const roofPluck = note("<[f#4 ~ c#4 f#4 ~ c#4 f#4 ~] [d4 ~ a3 d4 ~ a3 c#4 ~]>").s("gm_pizzicato_strings").gain(.26).heat(3)
const roofDrum = s("cajon ~ [~ cajon] ~").gain(.45).heat(3)
const roofLow = note("<f#1 f#1 d1 c#1>").s("gm_tremolo_strings").gain(.22).heat(4)
const roofs = stack(roofBass, roofVibes, roofTune, roofHat, roofClick, roofPluck, roofDrum, roofLow)

// ---- the chase: G minor, no time to look back
const chaseLow = note("<[g2 g2 bb2 g2 d3 g2 c3 bb2] [eb2 eb2 g2 eb2 bb2 eb2 a2 g2] [c2 c2 eb2 c2 g2 c2 f2 eb2] [d2 d2 f#2 d2 a2 d2 c3 a2]>").s("gm_cello").gain(.42)
const chaseTop = note("<[d5 ~ bb4 ~ g4 bb4 d5 ~] [eb5 ~ bb4 ~ g4 ~ bb4 ~] [g5 ~ eb5 ~ c5 eb5 g5 ~] [f#5 ~ d5 ~ a4 c5 d5 ~]>").s("gm_xylophone").gain(.24).room(.2)
const chaseChop = note("<[g3,bb3,d4] [g3,bb3,eb4] [g3,c4,eb4] [f#3,a3,d4]>").struct("~ x x ~ x ~ x ~").s("gm_string_ensemble_1").decay(.1).sustain(0).gain(.34)
const chaseKick = s("cajon*4").gain(.5).heat(2)
const chaseSnare = s("~ snare_hi ~ [snare_hi snare_hi]").gain(.35).heat(3)
const chaseBrass = note("<[g3 ~ ~ ~ bb3 ~ ~ d4] [eb4 ~ ~ ~ ~ ~ d4 bb3] [c4 ~ ~ ~ eb4 ~ ~ g4] [f#4 ~ ~ ~ d4 ~ ~ ~]>").s("gm_brass_section").gain(.26).heat(3)
const chaseBongo = s("bongo*16").n("<0 3 5 2>*8").gain("[.35 .15 .2 .15]*4").heat(4)
const chaseTim = s("[timpani ~ ~ timpani] ~ [~ timpani] timpani").gain(.45).heat(4)
const chase = stack(chaseLow, chaseTop, chaseChop, chaseKick, chaseSnare, chaseBrass, chaseBongo, chaseTim)

// ---- the temple: stone and candles, E dorian
const templeOrgan = note("<[e3,b3] [d3,a3] [e3,g3,b3] [a2,e3,c#4]>").s("pipeorgan_quiet").attack(.5).release(1.5).gain(.24).room(.8)
const templeChoir = note("<[b3,e4] [a3,d4] [g3,b3] [a3,c#4] [b3,g4] [a3,f#4] [b3,e4] [c#4,e4]>").s("gm_choir_aahs").attack(1).release(2).gain(.2).room(.9)
const templeBell = note("<e4 ~ ~ ~ b3 ~ ~ ~>").s("tubularbells").gain(.16).room(.9)
const templeChant = note("<[e3 ~ f#3 g3] [f#3 ~ e3 d3] [e3 ~ ~ b2] [c#3 ~ ~ ~]>").s("gm_voice_oohs").attack(.2).release(.8).gain(.22).room(.7).heat(2)
const templeLow = note("<e2 d2 e2 a1>").s("gm_contrabass").attack(.5).release(1.5).gain(.26).heat(2)
const templeHand = note("<[~ e5] [~ d5] [~ b4] [~ c#5]>").s("handchimes").gain(.2).room(.8).heat(3)
const templeDrum = s("<[framedrum ~ ~ ~] [~ ~ framedrum framedrum]>").gain(.4).room(.6).heat(4)
const temple = stack(templeOrgan, templeChoir, templeBell, templeChant, templeLow, templeHand, templeDrum)

// ---- the docks at night: a slow four in Ab, smoke and water
const dockBass = note("<[f2 ~ c3 ~] [db2 ~ ab2 ~] [bb1 ~ f2 ~] [c2 ~ g2 e2]>").s("gm_acoustic_bass").gain(.5)
const dockKeys = note("<[ab3,c4,eb4] [f3,ab3,c4] [ab3,db4,f4] [g3,bb3,e4]>").struct("~ x ~ ~").s("piano1").gain(.3).room(.5)
const dockSax = note("<[~ c5 ~ ab4] [f4 ~ ~ ~] [~ bb4 db5 f5] [e5 ~ c5 ~] [eb5 ~ c5 ab4] [~ f4 ab4 ~] [bb4 ~ ab4 f4] [g4 ~ ~ ~]>").s("saxello_vib").gain(.2).room(.6)
const dockBrush = s("[shaker_large ~ shaker_large shaker_large]*2").gain(.12).heat(2)
const dockTap = s("~ cajon ~ [~ cajon]").gain(.26).heat(2)
const dockString = note("<[c4,eb4] [c4,f4] [db4,f4] [bb3,e4]>").s("gm_string_ensemble_1").attack(1).release(1).gain(.16).room(.5).heat(3)
const dockLow = s("<[framedrum ~ ~ framedrum] [framedrum ~ framedrum ~]>").gain(.5).heat(4)
const docks = stack(dockBass, dockKeys, dockSax, dockBrush, dockTap, dockString, dockLow)

arrange(
  [32, market],   // scene: Morning market - everyone at once (tempo 28, opens at 2)
  [32, court],    // scene: The court - bows and whispers (tempo 24, opens at 1)
  [32, roofs],    // scene: Over the rooftops - quiet feet (tempo 23, opens at 2)
  [32, chase],    // scene: Chase - do not look back (tempo 38, opens at 3)
  [32, temple],   // scene: Temple - stone and candles (tempo 13, opens at 1)
  [32, docks],    // scene: The docks at night - smoke and water (tempo 17, opens at 1)
)
`;
