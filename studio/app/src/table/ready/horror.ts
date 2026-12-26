export default `setcpm(14) // the game table: Horror

// ---- the old house: a music box that is a little wrong, B minor
const boxTune = note("<[b5 ~ f#5 d5 ~ f#5] [a#5 ~ g5 e5 ~ c#5] [b5 ~ f#5 d5 ~ b4] [a#4 ~ c#5 f#5 ~ ~] [d6 ~ b5 f#5 ~ d5] [e5 ~ g5 a#5 ~ ~]>").s("gm_music_box").gain(.26).room(.7)
const boxPad = note("<[b2,f#3] [b2,g3] [b2,f#3] [a#2,e3]>").s("gm_pad_bowed").attack(1.5).release(2.5).gain(.16).room(.6)
const boxCreak = note("<~ [~ b2] ~ ~ [~ ~ c3 ~] ~ ~>").s("gm_guitar_fret_noise").gain(.12).room(.7)
const boxLow = note("<b1 g1 b1 a#1>").s("gm_contrabass").attack(.8).release(1.5).gain(.32).heat(2)
const boxClock = s("[clave ~ ~ clave ~ ~]").gain(.09).room(.5).heat(2)
const boxString = note("<[f#4,g4] ~ [f#4,a#4] ~>").s("gm_tremolo_strings").attack(1).release(1).gain(.14).heat(3)
const boxDrum = s("[tom2_mallet tom2_mallet] ~ ~").gain(.4).room(.4).heat(3)
const boxOrgan = note("<[b2,d3,f#3] [g2,b2,e3] [b2,d3,f#3] [a#2,c#3,e3]>").s("pipeorgan_quiet").gain(.18).heat(4)
const house = stack(boxTune, boxPad, boxCreak, boxLow, boxClock, boxString, boxDrum, boxOrgan)

// ---- whispers: no key, no beat
const airGlass = note("<[c4,db4] [c4,d4] [b3,c4] [c4,gb4]>").s("wineglass_slow").attack(1).release(3).gain(.18).room(.9)
const airVoice = note("<[c4 ~ ~] ~ [~ db4 ~] ~ [~ ~ b3] ~ ~>").s("gm_voice_oohs").attack(.6).release(1.5).gain(.16).room(.95).delay(.4)
const airLow = note("<c1 c1 db1 c1>").s("gm_contrabass").attack(1.5).release(2.5).gain(.4).room(.5)
const airTicks = s("<[~ ~ guiro ~] ~ [ratchet ~ ~ ~] ~ ~>").gain(.12).room(.8)
const airBow = note("<[g5,ab5] ~ [gb5,g5] ~>").s("psaltery_bow").attack(.8).gain(.1).room(.8).heat(2)
const airHeart = s("[gm_taiko_drum gm_taiko_drum] ~ ~ ~").note("c2").gain(.45).heat(2)
const airString = note("<[c3 db3]*4 [c3 b2]*4>").s("gm_cello").gain(.24).heat(3)
const airGong = s("<gong2 ~ ~ ~>").gain(.25).room(.8).heat(3)
const airRush = note("<[c5,db5,d5] ~ [b4,c5,db5] [c5,d5,eb5]>").s("gm_tremolo_strings").gain(.16).heat(4)
const whispers = stack(airGlass, airVoice, airLow, airTicks, airBow, airHeart, airString, airGong, airRush)

// ---- it is here: Eb minor, a heartbeat that gets faster with you
const hereLow = note("<[eb1,eb2] [eb1,eb2] [cb1,cb2] [bb1,bb2]>").s("gm_tuba").attack(.3).release(1).gain(.36)
const hereHeart = s("[gm_taiko_drum gm_taiko_drum] ~ [gm_taiko_drum gm_taiko_drum] ~").note("eb2").gain(.5)
const hereChoir = note("<[eb4,gb4] [eb4,a4] [cb4,eb4] [d4,f4]>").s("gm_choir_aahs").attack(.8).release(1.5).gain(.2).room(.8)
const hereKnock = s("<~ [~ [slitdrum slitdrum] ~ ~] ~ [~ ~ ~ slitdrum]>").gain(.3).room(.6).heat(2)
const herePiano = note("<[eb2 ~ ~ ~] ~ [~ ~ a5 ~] [bb1 ~ ~ ~]>").s("kawai").gain(.36).room(.8).heat(2)
const hereRun = note("<[eb3 gb3 a3 gb3]*2 [eb3 gb3 a3 cb4]*2 [cb3 eb3 gb3 eb3]*2 [bb2 d3 f3 ab3]*2>").s("gm_string_ensemble_2").decay(.15).sustain(.2).gain(.28).heat(3)
const hereMetal = s("<[~ anvil] ~ [~ ~ ~ brakedrum] ~>").gain(.22).room(.7).heat(3)
const hereDrum = s("tom2_mallet*8").gain("[.7 .3 .4 .3 .6 .3 .5 .4]").heat(4)
const here = stack(hereLow, hereHeart, hereChoir, hereKnock, herePiano, hereRun, hereMetal, hereDrum)

// ---- run: F minor, high strings and no floor
const runLow = note("<[f2 f2 c3 f2 gb2 f2 e2 f2] [f2 f2 c3 f2 ab2 gb2 f2 e2] [db2 db2 ab2 db2 d2 db2 c2 db2] [c2 c2 g2 c2 e2 g2 bb2 g2]>").s("gm_cello").gain(.44)
const runTop = note("<[c5 db5 c5 ab4 f4 ab4 c5 db5] [f5 e5 f5 c5 ab4 c5 e5 f5] [ab5 g5 ab5 f5 db5 f5 g5 ab5] [g5 e5 c5 e5 g5 bb5 g5 e5]>").s("gm_violin").gain(.22)
const runStab = note("<[f3,b3] [f3,c4] [db3,g3] [c3,gb3]>").struct("~ ~ ~ x ~ ~ x ~").s("gm_orchestra_hit").gain(.16)
const runDrum = s("[tom_stick ~ tom_stick tom_stick] [~ tom_stick tom_stick ~]").gain(.6).heat(2)
const runTim = s("timpani [~ timpani] ~ timpani").gain(.5).heat(3)
const runSlide = note("<[c6 b5 bb5 a5] ~ [ab5 g5 gb5 f5] ~>").s("gm_tremolo_strings").gain(.16).heat(3)
const runBrass = note("<[f2,c3,gb3] [f2,c3,f3] [db2,ab2,d3] [c2,g2,e3]>").s("gm_trombone").struct("x ~ ~ ~ x ~ ~ ~").gain(.32).heat(4)
const runMetal = s("brakedrum*8").gain("[.3 .1 .14 .1]*2").heat(4)
const run = stack(runLow, runTop, runStab, runDrum, runTim, runSlide, runBrass, runMetal)

// ---- the ritual: five beats, C# phrygian, voices in the round
const riteDrum = s("[framedrum ~ framedrum framedrum ~]").gain(.5).room(.5)
const riteChant = note("<[c#3 ~ d3 c#3 ~] [c#3 ~ e3 d3 ~] [b2 ~ c#3 d3 ~] [c#3 ~ ~ ~ ~]>").s("gm_choir_aahs").attack(.05).release(.6).gain(.34).room(.7)
const riteDrone = note("[c#2,g#2]").s("gm_pad_bowed").attack(.5).release(1.5).gain(.2)
const riteBell = s("<fingercymbal ~ ~ ~>").gain(.2).room(.9).heat(2)
const riteUpper = note("<~ ~ [g#3 ~ a3 g#3 ~] [e3 ~ ~ ~ ~]>").s("gm_voice_oohs").gain(.26).room(.8).heat(2)
const riteLow = note("<[c#2 ~ c#2 d2 ~] [c#2 ~ c#2 b1 ~]>").s("gm_contrabass").gain(.45).heat(3)
const riteTaiko = note("[c#2 ~ c#2 c#2 c#2]").s("gm_taiko_drum").gain(.6).heat(3)
const riteHorn = note("<[c#3,d3] ~ [c#3,g#3] ~>").s("gm_french_horn").attack(.3).gain(.3).heat(4)
const riteShake = s("ratchet*5").gain("[.2 .1 .14 .14 .1]").heat(4)
const ritual = stack(riteDrum, riteChant, riteDrone, riteBell, riteUpper, riteLow, riteTaiko, riteHorn, riteShake)

// ---- dawn: it is over, D major with one grey note
const dawnPiano = note("<[d3 a3 f#4 a3] [b2 f#3 d4 f#3] [g2 d3 bb3 d3] [a2 e3 c#4 e3]>").s("piano1").gain(.36).room(.6)
const dawnString = note("<[f#3,a3,d4] [f#3,b3,d4] [g3,bb3,d4] [e3,a3,c#4]>").s("gm_string_ensemble_1").attack(1.5).release(2).gain(.18).room(.7)
const dawnTune = note("<[a4 ~ ~ d5] [f#5 ~ ~ ~] [d5 ~ bb4 ~] [c#5 ~ ~ ~]>").s("gm_oboe").gain(.18).room(.7)
const dawnCello = note("<d2 b1 g1 a1>").s("gm_cello").attack(.5).release(1.5).gain(.26).heat(2)
const dawnBell = note("<[~ a5] ~ [~ d6] ~>").s("glockenspiel").gain(.1).room(.8).heat(3)
const dawnHorn = note("<[d3,a3] [f#3,b3] [g3,bb3] [e3,a3]>").s("gm_french_horn").attack(.5).release(1).gain(.22).room(.6).heat(4)
const dawn = stack(dawnPiano, dawnString, dawnTune, dawnCello, dawnBell, dawnHorn)

arrange(
  [32, house],      // scene: The old house - a music box, a little wrong (tempo 17, opens at 1)
  [32, whispers],   // scene: Whispers - no key, no beat (tempo 11, opens at 1)
  [32, here],       // scene: It is here - a heart that is not yours (tempo 19, opens at 2)
  [32, run],        // scene: Run - high strings and no floor (tempo 38, opens at 3)
  [32, ritual],     // scene: The ritual - voices in fives (tempo 23, opens at 2)
  [32, dawn],       // scene: Dawn - it is over (tempo 14, opens at 1)
)
`;
