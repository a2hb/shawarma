export default `setcpm(26) // the game table: Desert and souk

// ---- the souk: maqsum in D hijaz, oud and riq
const soukOud = note("<[d3 a3 d4 eb4 f#4 eb4 d4 c4] [bb3 a3 g3 a3 bb3 a3 g3 f#3] [g3 a3 bb3 c4 d4 c4 bb3 a3] [f#3 g3 a3 g3 f#3 eb3 d3 ~]>").s("oud").gain(.6)
const soukNey = note("<~ ~ [d5 ~ eb5 d5 c5 ~ bb4 ~] [a4 ~ ~ ~ ~ ~ ~ ~] [a4 ~ bb4 c5 d5 ~ ~ ~] [eb5 d5 c5 bb4 a4 ~ ~ ~] [g4 ~ a4 bb4 a4 ~ g4 f#4] [d4 ~ ~ ~ ~ ~ ~ ~]>").s("ney").gain(.3).room(.4)
const soukDrum = s("darbuka_doum darbuka_tek ~ darbuka_tek darbuka_doum ~ darbuka_tek ~").gain(.55).heat(2)
const soukRiq = s("riq_jingle*8").gain("[.3 .12 .2 .12]*2").heat(2)
const soukKa = s("[~ darbuka_ka]*8").gain("[.12 .2 .14 .24]*2").heat(3)
const soukStrings = note("<[d5 eb5 f#5 eb5 d5 ~ ~ ~] [bb4 a4 g4 a4 ~ ~ ~ ~] [g4 a4 bb4 c5 d5 ~ ~ ~] [f#4 g4 a4 g4 f#4 eb4 d4 ~]>").s("gm_string_ensemble_1").gain(.2).room(.3).heat(3)
const soukClap = s("~ clap ~ [~ clap]").gain(.3).heat(4)
const soukBass = note("<d2 g1 g1 d2>").struct("x ~ ~ ~ x ~ ~ ~").s("gm_acoustic_bass").gain(.5).heat(3)
const souk = stack(soukOud, soukNey, soukDrum, soukRiq, soukKa, soukStrings, soukClap, soukBass)

// ---- the caravan: a slow camel's step, A kurd
const caravanStep = s("darbuka_doum ~ ~ darbuka_ka ~ darbuka_doum ~ ~").gain(.42)
const caravanOud = note("<[a2 ~ e3 ~ a3 ~ bb3 ~] [a3 ~ g3 ~ f3 ~ e3 ~] [d3 ~ a3 ~ d4 ~ c4 ~] [bb3 ~ a3 ~ ~ ~ ~ ~]>").s("oud").gain(.55).room(.2)
const caravanPad = note("<[a2,e3] [g2,d3] [d3,a3] [a2,e3]>").s("gm_string_ensemble_2").attack(1.5).release(2).gain(.18).room(.6)
const caravanNey = note("<[e5 ~ ~ f5] [e5 ~ d5 ~] [c5 ~ ~ d5] [bb4 ~ a4 ~] ~ ~ ~ ~>").s("ney").gain(.26).room(.7).delay(.2)
const caravanBell = s("<[~ fingercymbal] ~>").gain(.14).room(.6).heat(2)
const caravanRiq = s("riq_doum ~ riq_tek ~").gain(.3).heat(2)
const caravanLow = note("<a1 g1 d2 a1>").s("gm_contrabass").attack(.3).release(1).gain(.34).heat(3)
const caravanFrame = s("framedrum*4").gain("[.5 .2 .3 .25]").heat(4)
const caravan = stack(caravanStep, caravanOud, caravanPad, caravanNey, caravanBell, caravanRiq, caravanLow, caravanFrame)

// ---- the oasis at night: D bayati (the second note sits between e flat and e)
const oasisOud = note("<[50 ~ 57 ~ 62 ~ ~ ~] [60 58 57 55 53 ~ ~ ~] [51.5 ~ 53 55 57 ~ 55 53] [51.5 ~ 50 ~ ~ ~ ~ ~]>").s("oud").gain(.55).room(.4)
const oasisNey = note("<[74 ~ ~ 72] [70 ~ 69 ~] [~ 67 69 ~] [65 ~ ~ ~] [69 ~ 70 72] [69 ~ ~ ~] [67 65 63.5 ~] [62 ~ ~ ~]>").s("ney").gain(.24).room(.8)
const oasisPad = note("<[d3,a3] [g2,d3] [f3,a3] [d3,a3]>").s("gm_pad_warm").attack(2).release(2.5).gain(.16)
const oasisWater = note("<[~ a5 ~ d6 ~ ~] [~ ~ g5 ~ ~ a5]>").s("harp").gain(.14).room(.8)
const oasisTap = s("<[riq_tek ~ ~ ~] [~ ~ riq_tek riq_tek]>").gain(.2).room(.4).heat(2)
const oasisLow = note("<d2 g1 f2 d2>").s("gm_cello").attack(.6).release(1.5).gain(.24).heat(2)
const oasisDrum = s("darbuka_doum ~ [~ darbuka_tek] ~ darbuka_doum darbuka_tek ~ ~").gain(.35).heat(3)
const oasisRiq = s("riq_jingle*8").gain("[.16 .06 .1 .06]*2").heat(4)
const oasis = stack(oasisOud, oasisNey, oasisPad, oasisWater, oasisTap, oasisLow, oasisDrum, oasisRiq)

// ---- the ruins: wind over stone, E phrygian
const ruinDrone = note("[e2,b2]").s("gm_pad_bowed").attack(1.5).release(2.5).gain(.18)
const ruinNey = note("<[b4 ~ ~ ~] [c5 ~ b4 ~] ~ [a4 ~ g4 ~] [f4 ~ ~ ~] [e4 ~ ~ ~] ~ ~>").s("ney").attack(.2).gain(.26).room(.95).delay(.4)
const ruinPluck = note("<[~ e4 ~ ~] ~ [~ ~ f4 ~] [~ b3 ~ ~]>").s("psaltery_pluck").gain(.26).room(.8)
const ruinLow = note("<e1 f1 e1 d1>").s("gm_contrabass").attack(.8).release(2).gain(.36).heat(2)
const ruinDrum = s("<[framedrum ~ ~ ~] [~ ~ framedrum ~]>").gain(.4).room(.8).heat(2)
const ruinString = note("<[e4,f4] ~ [e4,g4] [d4,f4]>").s("gm_tremolo_strings").attack(.8).gain(.16).room(.5).heat(3)
const ruinStep = s("darbuka_doum ~ darbuka_ka ~ ~ darbuka_ka ~ ~").gain(.4).heat(3)
const ruinHit = note("[e2 ~ e2 e2 ~ ~ e2 ~]").s("gm_taiko_drum").gain(.55).heat(4)
const ruins = stack(ruinDrone, ruinNey, ruinPluck, ruinLow, ruinDrum, ruinString, ruinStep, ruinHit)

// ---- raiders: malfuf at full gallop, G hijaz
const raidDrum = s("darbuka_doum ~ ~ darbuka_tek ~ ~ darbuka_tek ~").gain(.7)
const raidStrings = note("<[g4 ab4 b4 c5 b4 ab4 g4 ~] [g4 b4 d5 eb5 d5 c5 b4 ab4] [c5 d5 eb5 f5 eb5 d5 c5 b4] [b4 ab4 g4 f4 ab4 g4 ~ ~]>").s("gm_string_ensemble_1").release(.1).gain(.3)
const raidOud = note("<[g2 g3]*4 [g2 d3]*4 [c3 g3]*4 [d3 g2]*4>").s("oud").gain(.5)
const raidKa = s("[darbuka_ka darbuka_ka ~ darbuka_ka]*4").gain(.22).heat(2)
const raidLow = note("<g1 g1 c2 d2>").struct("x ~ ~ x ~ ~ x ~").s("gm_contrabass").gain(.5).heat(2)
const raidRiq = s("riq_jingle*16").gain("[.3 .12 .18 .12]*4").heat(3)
const raidHorn = note("<[g3 ~ ~ b3 ~ ~ d4 ~] [eb4 ~ ~ ~ d4 ~ ~ ~] [c4 ~ ~ eb4 ~ ~ f4 ~] [d4 ~ ~ ~ g3 ~ ~ ~]>").s("gm_french_horn").gain(.4).heat(3)
const raidTaiko = note("g1 ~ ~ g1 ~ ~ g1 g1").s("gm_taiko_drum").gain(.6).heat(4)
const raidCry = note("<[g5 ab5]*4 ~ [c6 b5]*4 ~>").s("gm_shanai").gain(.14).room(.3).heat(4)
const raid = stack(raidDrum, raidStrings, raidOud, raidKa, raidLow, raidRiq, raidHorn, raidTaiko, raidCry)

// ---- the palace: ten slow beats, C nahawand
const palaceQanun = note("<[c4 eb4 g4 c5 g4 eb4 c4 g3 c4 eb4] [ab3 c4 eb4 ab4 eb4 c4 ab3 eb3 ab3 c4] [f3 ab3 c4 f4 c4 ab3 f3 c3 f3 ab3] [g3 b3 d4 g4 d4 b3 g3 d3 g3 b3]>").s("dantranh").gain(.3).room(.4)
const palaceString = note("<[c3,g3,eb4] [ab2,eb3,c4] [f3,ab3,c4] [g2,d3,b3]>").s("gm_string_ensemble_1").attack(.8).release(1.5).gain(.2).room(.6)
const palaceNey = note("<[g4 ~ ~ ab4 g4 ~ f4 ~ eb4 ~] [c5 ~ ~ ~ bb4 ~ ab4 ~ ~ ~] [ab4 ~ g4 ~ f4 ~ ~ ~ c5 ~] [b4 ~ ~ ~ ~ ~ g4 ~ ~ ~]>").s("ney").gain(.24).room(.6)
const palaceDrum = s("darbuka_doum ~ ~ darbuka_tek ~ darbuka_doum darbuka_doum darbuka_tek ~ ~").gain(.36).heat(2)
const palaceBass = note("<c2 ab1 f1 g1>").s("gm_cello").attack(.1).release(1).gain(.3).heat(2)
const palaceRiq = s("riq_jingle*10").gain("[.2 .08 .08 .16 .08]*2").heat(3)
const palaceOud = note("<[~ ~ ~ ~ ~ ~ g3 ab3 g3 f3] [~ ~ ~ ~ ~ ~ eb3 f3 g3 ab3] ~ [~ ~ ~ ~ ~ ~ d3 f3 ab3 b3]>").s("oud").gain(.5).heat(3)
const palaceTim = s("<[timpani ~ ~ ~ ~] [timpani ~ ~ timpani ~]>").gain(.4).heat(4)
const palace = stack(palaceQanun, palaceString, palaceNey, palaceDrum, palaceBass, palaceRiq, palaceOud, palaceTim)

arrange(
  [32, souk],      // scene: The souk - oud, ney and a hundred voices (tempo 27, opens at 2)
  [32, caravan],   // scene: Caravan - slow steps on the sand (tempo 18, opens at 2)
  [32, oasis],     // scene: Oasis at night - water and stars (tempo 14, opens at 1)
  [32, ruins],     // scene: The ruins - wind over old stone (tempo 13, opens at 1)
  [32, raid],      // scene: Raiders - at full gallop (tempo 38, opens at 3)
  [32, palace],    // scene: The palace - ten slow beats (tempo 11, opens at 1)
)
`;
