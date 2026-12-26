export default `setcpm(30) // the game table: Tavern night

// ---- the tavern: a jig in 6/8, D dorian
const lute = note("<[d3,a3,d4] [c3,g3,c4] [d3,a3,d4] [a2,e3,a3] [f3,a3,c4] [c3,g3,e4] [g2,d3,b3] [a2,e3,a3]>")
  .s("gm_acoustic_guitar_nylon").struct("x ~ x x ~ x").gain(.45)
const fiddle = note("<[d5 e5 f5 a5 g5 f5] [e5 d5 c5 d5 e5 g5] [f5 e5 d5 a4 d5 f5] [e5 ~ c5 a4 ~ ~] [f5 g5 a5 c6 a5 f5] [g5 e5 c5 e5 g5 e5] [d5 b4 g4 b4 d5 g5] [e5 d5 c5 d5 ~ ~]>")
const whistle = fiddle.s("gm_flute").gain(.26).room(.4)
const fiddles = fiddle.s("gm_fiddle").gain(.2).room(.3).heat(3)
const boxes = note("<[d3,f3,a3] [c3,e3,g3] [d3,f3,a3] [a2,c3,e3] [f3,a3,c4] [c3,e3,g3] [g2,b2,d3] [a2,c3,e3]>").s("gm_accordion").attack(.1).release(.3).gain(.12).heat(2)
const stamp = s("framedrum").struct("x ~ x x ~ x").gain("[.6 .3 .35 .5 .3 .35]").heat(2)
const claps = s("clap").struct("~ ~ ~ x ~ ~").gain(.3).heat(3)
const shaker = s("tambourine*6").gain("[.25 .12 .16 .22 .12 .16]").heat(4)
const tavern = stack(lute, whistle, fiddles, boxes, stamp, claps, shaker)

// ---- a quiet corner: harp and strings, F major, half the speed
const cornerHarp = note("<[f3 a3 c4 f4 c4 a3] [d3 f3 a3 d4 a3 f3] [bb2 d3 f3 bb3 f3 d3] [c3 e3 g3 c4 g3 e3] [a2 c3 e3 a3 e3 c3] [d3 f3 a3 d4 a3 f3] [g2 bb2 d3 g3 d3 bb2] [c3 e3 g3 bb3 g3 e3]>").s("folkharp").gain(.4).room(.5)
const cornerPad = note("<[f3,a3,c4] [d3,f3,a3] [bb2,d3,f3] [c3,e3,g3] [a2,c3,e3] [d3,f3,a3] [g2,bb2,d3] [c3,e3,bb3]>").s("gm_string_ensemble_1").attack(.8).release(1.5).gain(.16).room(.5)
const cornerTune = note("<[c5 ~ a4 ~] [d5 ~ ~ c5] [f5 ~ d5 bb4] [c5 ~ ~ ~] [e5 ~ c5 ~] [f5 e5 d5 ~] [d5 ~ bb4 g4] [c5 ~ ~ ~]>").s("recorder_tenor_vib").gain(.26).room(.6)
const cornerCello = note("<f2 d2 bb1 c2 a1 d2 g1 c2>").s("gm_cello").attack(.2).release(.8).gain(.25).heat(2)
const cornerPluck = note("<[~ c5 ~ f5] [~ a4 ~ d5] [~ f4 ~ bb4] [~ g4 ~ c5]>").s("gm_pizzicato_strings").gain(.24).room(.4).heat(3)
const cornerDrum = s("<[framedrum ~ ~ framedrum ~ ~] [framedrum ~ ~ ~ ~ framedrum]>").gain(.35).heat(3)
const cornerHigh = note("<[a4,c5] [f4,a4] [f4,bb4] [e4,g4]>").s("gm_viola").attack(.4).release(1).gain(.16).room(.5).heat(4)
const corner = stack(cornerHarp, cornerPad, cornerTune, cornerCello, cornerPluck, cornerDrum, cornerHigh)

// ---- the card game: sly pizzicato in G minor
const cardsBass = note("<[g2 ~ d3 ~ g2 ~ d3 ~] [eb2 ~ bb2 ~ eb2 ~ bb2 ~] [c3 ~ g2 ~ c3 ~ g2 ~] [d3 ~ a2 ~ d3 ~ f#2 ~]>").s("gm_acoustic_bass").gain(.5)
const cardsPluck = note("<[~ [bb3,d4] ~ [bb3,d4]] [~ [g3,bb3] ~ [g3,bb3]] [~ [g3,c4] ~ [g3,eb4]] [~ [f#3,c4] ~ [a3,c4]]>").s("gm_pizzicato_strings").gain(.38).room(.2)
const cardsTune = note("<[g4 ~ bb4 a4 g4 ~ d4 ~] [~ eb4 g4 ~ bb4 ~ g4 ~] [c5 ~ eb5 d5 c5 ~ g4 ~] [a4 c5 ~ f#4 ~ d4 ~ ~] [d5 ~ ~ bb4 g4 ~ a4 bb4] [g4 ~ ~ eb4 ~ ~ bb3 ~] [eb4 g4 c5 ~ d5 ~ eb5 ~] [d5 ~ c5 ~ a4 f#4 ~ ~]>").s("gm_clarinet").gain(.28).room(.3)
const cardsTick = s("woodblock*4").gain("[.3 .14 .2 .14]").heat(2)
const cardsBrush = s("[~ shaker_small]*4").gain(.25).heat(3)
const cardsLow = note("<g1 eb1 c2 d2>").s("gm_tremolo_strings").gain(.2).heat(3)
const cardsDrum = s("framedrum ~ framedrum [~ framedrum]").gain(.5).heat(4)
const cards = stack(cardsBass, cardsPluck, cardsTune, cardsTick, cardsBrush, cardsLow, cardsDrum)

// ---- the bar fight: a fast reel in E minor
const brawlFiddle = note("<[e5 g5 b5 g5 e5 b4 e5 g5] [f#5 d5 a4 d5 f#5 a5 f#5 d5] [g5 b5 g5 d5 b4 d5 g5 b5] [a5 f#5 d#5 b4 d#5 f#5 a5 b5] [e5 ~ e5 g5 b5 a5 g5 f#5] [d5 e5 f#5 a5 f#5 e5 d5 a4] [c5 e5 g5 e5 c5 g4 c5 e5] [b4 d#5 f#5 a5 f#5 d#5 b4 ~]>")
  .s("gm_fiddle").gain(.32).room(.2)
const brawlGuitar = note("<[e3,b3,e4] [d3,a3,d4] [g3,b3,d4] [b2,f#3,b3] [e3,b3,e4] [d3,a3,d4] [c3,g3,c4] [b2,f#3,a3]>").s("strumstick").struct("x ~ x x ~ x x x").gain(.42)
const brawlBass = note("<e2 d2 g2 b1 e2 d2 c2 b1>").struct("x ~ ~ x ~ ~ x ~").s("gm_acoustic_bass").gain(.6).heat(2)
const brawlDrum = s("[framedrum ~ ~ framedrum] [~ framedrum] [framedrum ~ ~ framedrum] [framedrum framedrum]").gain(.6).heat(2)
const brawlClap = s("~ clap ~ clap").gain(.4).heat(3)
const brawlBrass = note("<[e3,b3] [d3,a3] [g3,d4] [b2,f#3]>").struct("x ~ ~ x ~ ~ ~ ~").s("gm_brass_section").gain(.22).heat(3)
const brawlToms = note("<[e2 ~ e2 e2 ~ e2 e2 ~] [e2 e2 ~ e2 e2 ~ e2 e2]>").s("gm_taiko_drum").gain(.5).heat(4)
const brawl = stack(brawlFiddle, brawlGuitar, brawlBass, brawlDrum, brawlClap, brawlBrass, brawlToms)

// ---- the night road: slow steps in A minor
const roadPad = note("<[a2,e3,c4] [f2,c3,a3] [d3,a3,f4] [e3,b3,g#4]>").s("gm_string_ensemble_2").attack(1.2).release(2).gain(.2).room(.6)
const roadGuitar = note("<[a2 e3 a3 c4 b3 a3 e3 c3] [f2 c3 f3 a3 g3 f3 c3 a2] [d3 a3 d4 f4 e4 d4 a3 f3] [e2 b2 e3 g#3 b3 g#3 e3 b2]>").s("gm_acoustic_guitar_nylon").gain(.38).room(.4)
const roadHorn = note("<~ ~ [e4 ~ ~ d4] [b3 ~ ~ ~] [c4 ~ e4 ~] [a4 ~ ~ g4] [f4 ~ d4 ~] [e4 ~ ~ ~]>").s("gm_english_horn").gain(.26).room(.6)
const roadStep = s("framedrum ~ ~ [~ framedrum]").gain(.4).heat(2)
const roadLow = note("<a1 f1 d2 e2>").s("gm_contrabass").attack(.3).release(1).gain(.3).heat(2)
const roadPulse = note("<a3 f3 d3 e3>*8").s("gm_tremolo_strings").gain(.16).heat(3)
const roadWar = s("timpani*4").gain("[.5 .25 .35 .25]").heat(4)
const road = stack(roadPad, roadGuitar, roadHorn, roadStep, roadLow, roadPulse, roadWar)

// ---- by the fire: the last embers, C major, very slow
const fireGuitar = note("<[c3 g3 e4 g3] [a2 e3 c4 e3] [f2 c3 a3 c3] [g2 d3 b3 d3] [c3 g3 e4 g3] [e2 b2 g3 b2] [f2 c3 a3 c4] [g2 d3 b3 g3]>").s("gm_acoustic_guitar_nylon").gain(.4).room(.4)
const fireTune = note("<[g4 ~ ~ e4] [c5 ~ b4 a4] [a4 ~ ~ f4] [g4 ~ ~ ~] [e5 ~ ~ d5] [b4 ~ g4 ~] [c5 ~ a4 ~] [d5 ~ ~ ~]>").s("gm_ocarina").gain(.2).room(.6)
const firePad = note("<[c3,e3,g3] [a2,c3,e3] [f2,a2,c3] [g2,b2,d3]>").s("gm_pad_warm").attack(1.5).release(2).gain(.16)
const fireCello = note("<c2 a1 f1 g1 c2 e2 f1 g1>").s("gm_cello").attack(.5).release(1.5).gain(.22).heat(2)
const fireBells = note("<[~ g5] [~ e5] [~ c6] [~ d6]>").s("glockenspiel").gain(.1).room(.7).heat(3)
const fireStep = s("<[framedrum ~ ~ framedrum] [framedrum ~ framedrum ~]>").gain(.32).heat(4)
const fireside = stack(fireGuitar, fireTune, firePad, fireCello, fireBells, fireStep)

arrange(
  [32, tavern],     // scene: Tavern - lute, flute and warm talk (tempo 30, opens at 2)
  [32, corner],     // scene: A quiet corner - harp and a low voice (tempo 15, opens at 1)
  [32, cards],      // scene: Card game - sly and slippery (tempo 26, opens at 2)
  [32, brawl],      // scene: Bar fight - chairs fly (tempo 40, opens at 3)
  [32, road],       // scene: Night road - slow steps in the dark (tempo 18, opens at 2)
  [32, fireside],   // scene: By the fire - the last embers (tempo 14, opens at 1)
)
`;
