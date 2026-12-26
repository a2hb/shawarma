export default `setcpm(16) // the game table: Dungeon

// ---- the way down: D minor, almost nothing
const downDrone = note("<[d2,a2] [d2,a2] [bb1,f2] [a1,e2]>").s("sawtooth").lpf(380).attack(1.5).release(2.5).gain(.15)
const downDrip = note("<[~ a5 ~ ~] [~ ~ ~ d6] [~ f5 ~ ~] [~ ~ e6 ~] [d6 ~ ~ ~] [~ ~ a5 ~]>").s("kalimba").gain(.26).delay(.5).room(.8)
const downChoir = note("<[d3,a3] ~ [bb2,f3] [a2,e3] ~ [d3,f3] ~ [a2,c#4]>").s("gm_choir_aahs").attack(1.2).release(2.5).gain(.16).room(.9)
const downBow = note("<d2 ~ c2 a1 d2 ~ bb1 a1>").s("gm_contrabass").attack(.8).release(1.5).gain(.3).heat(2)
const downStep = s("<[framedrum ~ ~ ~] [~ ~ framedrum ~] [framedrum ~ ~ framedrum] ~>").gain(.4).room(.6).heat(2)
const downPulse = note("[d3 ~ d3 ~]*2").s("gm_pizzicato_strings").gain(.25).room(.4).heat(3)
const downGong = s("<gong ~ ~ ~>").gain(.25).room(.8).heat(4)
const downDrums = s("gm_taiko_drum*4").note("d2").gain("[.6 .3 .45 .35]").heat(4)
const down = stack(downDrone, downDrip, downChoir, downBow, downStep, downPulse, downGong, downDrums)

// ---- torchlit halls: a walking figure in C minor
const hallBass = note("<[c2 ~ g2 ~ eb2 ~ g2 ~] [ab1 ~ eb2 ~ c2 ~ eb2 ~] [f2 ~ c3 ~ ab2 ~ c3 ~] [g1 ~ d2 ~ b1 ~ d2 ~]>").s("gm_pizzicato_strings").gain(.42).room(.3)
const hallHarp = note("<[c4 eb4 g4 ~] [~ c4 eb4 ab4] [f4 ab4 c5 ~] [~ b3 d4 g4]>").s("harp").gain(.3).room(.6)
const hallLow = note("<[c3,eb3,g3] [ab2,c3,eb3] [f2,ab2,c3] [g2,b2,d3]>").s("gm_string_ensemble_1").attack(1).release(1.5).gain(.18).room(.5)
const hallTune = note("<[g4 ~ ~ ab4 g4 ~ eb4 ~] [c4 ~ ~ ~ eb4 ~ ~ ~] [ab4 ~ g4 ~ f4 ~ c4 ~] [d4 ~ ~ ~ ~ ~ ~ ~] [c5 ~ ~ b4 c5 ~ g4 ~] [ab4 ~ ~ ~ eb4 ~ ~ ~] [f4 ~ ab4 ~ c5 ~ ab4 ~] [b4 ~ ~ ~ g4 ~ ~ ~]>").s("gm_bassoon").gain(.26).room(.5).heat(2)
const hallTick = s("woodblock ~ ~ woodblock ~ ~ woodblock ~").gain(.18).room(.4).heat(2)
const hallDrum = s("framedrum ~ [~ framedrum] framedrum").gain(.5).heat(3)
const hallHorn = note("<c3 ab2 f2 g2>").s("gm_french_horn").attack(.2).release(.8).gain(.3).room(.4).heat(3)
const hallRush = note("<c4 ab3 f3 g3>*8").s("gm_tremolo_strings").gain(.2).heat(4)
const hallTaiko = note("<[c2 ~ c2 c2 ~ c2 ~ c2] [c2 c2 ~ c2 c2 ~ c2 c2]>").s("gm_taiko_drum").gain(.55).heat(4)
const halls = stack(hallBass, hallHarp, hallLow, hallTune, hallTick, hallDrum, hallHorn, hallRush, hallTaiko)

// ---- something moves: E and F against each other, no pulse until it is close
const moveGlass = note("<[e4,b4] [f4,b4] [e4,a#4] [e4,b4]>").s("wineglass").attack(.8).release(2).gain(.3).room(.9)
const moveLow = note("<e1 e1 f1 e1>").s("gm_contrabass").attack(1).release(2).hpf(50).gain(.26).room(.5)
const movePluck = note("<[~ ~ ~ b5] ~ [~ f5 ~ ~] [~ ~ e5 ~] ~ [a#5 ~ ~ ~]>").s("psaltery_pluck").gain(.34).delay(.4).room(.8)
const moveScrape = note("<~ [~ e3] ~ ~ [f3 ~] ~>").s("gm_reverse_cymbal").gain(.14).heat(2)
const moveHeart = s("[gm_taiko_drum gm_taiko_drum] ~ ~ ~").note("e2").hpf(60).gain(.32).heat(2)
const moveString = note("<[e4,f4] [e4,f#4] [d#4,e4] [e4,f4]>").s("gm_tremolo_strings").attack(1).gain(.18).room(.5).heat(3)
const moveRun = note("<[e2 f2 e2 d#2]*2 [e2 f2 g2 f2]*2>").s("gm_cello").gain(.3).heat(3)
const moveDrum = s("tom2_mallet*8").gain("[.6 .25 .35 .25 .5 .25 .35 .3]").heat(4)
const moves = stack(moveGlass, moveLow, movePluck, moveScrape, moveHeart, moveString, moveRun, moveDrum)

// ---- the fight: D minor, driving eighths
const fightLow = note("<[d2 d2 a2 d2 d2 bb2 a2 d2] [d2 d2 a2 d2 f2 e2 d2 c2] [bb1 bb1 f2 bb1 bb1 g2 f2 bb1] [a1 a1 e2 a1 c#2 e2 a2 g2]>").s("gm_cello").hpf(90).gain(.4)
const fightSpic = note("<[d4 f4 a4 f4 d4 f4 a4 f4] [d4 f4 a4 d5 c5 a4 f4 e4] [d4 f4 bb4 f4 d4 f4 bb4 f4] [c#4 e4 a4 e4 c#4 e4 g4 e4]>").s("gm_string_ensemble_1").decay(.12).sustain(0).gain(.36)
const fightHigh = fightSpic.add(note(12)).s("gm_violin").gain(.2)
const fightTaiko = note("<[d2 ~ d2 d2 ~ d2 d2 ~] [d2 ~ d2 d2 ~ d2 d2 d2]>").s("gm_taiko_drum").hpf(70).gain(.42).heat(2)
const fightSnare = s("~ snare_low ~ [snare_low ~ ~ snare_low]").gain(.5).heat(3)
const fightHorn = note("<[d3 ~ ~ f3 ~ ~ a3 ~] [a3 ~ ~ ~ g3 ~ f3 ~] [bb3 ~ ~ a3 ~ ~ f3 ~] [e3 ~ ~ ~ a3 ~ ~ ~]>").s("gm_french_horn").gain(.42).room(.3).heat(3)
const fightBrass = note("<[d3,a3,d4] [d3,a3,f4] [bb2,f3,d4] [a2,e3,c#4]>").struct("x ~ ~ x ~ ~ x ~").s("gm_brass_section").gain(.26).heat(4)
const fightCymbal = s("<sus_cymbal ~ ~ ~>").gain(.3).heat(4)
const fightTim = s("timpani*8").gain("[.5 .2 .3 .2 .5 .2 .3 .4]").heat(4)
const fight = stack(fightLow, fightSpic, fightHigh, fightTaiko, fightSnare, fightHorn, fightBrass, fightCymbal, fightTim)

// ---- the last monster: slow and huge, F minor
const bossLow = note("<[f1,f2] [f1,f2] [db1,db2] [c1,c2]>").s("gm_tuba").attack(.05).release(.6).gain(.5)
const bossChoir = note("<[f3,ab3,c4] [f3,ab3,db4] [f3,ab3,db4] [e3,g3,c4] [f3,c4,f4] [ab3,db4,f4] [bb3,db4,gb4] [c4,e4,g4]>").s("gm_choir_aahs").attack(.3).release(1).gain(.32).room(.6)
const bossStrings = note("<[f2 ~ f2 f2 ~ f2 gb2 f2] [f2 ~ f2 f2 ~ ab2 gb2 f2] [db2 ~ db2 db2 ~ db2 eb2 db2] [c2 ~ c2 c2 ~ db2 c2 bb1]>").s("gm_string_ensemble_2").release(.1).gain(.36)
const bossDrum = note("<[f1 ~ ~ f1 ~ ~ f1 ~] [f1 ~ ~ f1 f1 ~ f1 f1]>").s("gm_taiko_drum").gain(.75).heat(2)
const bossOrgan = note("<[f2,c3,f3] [f2,c3,f3] [db2,ab2,db3] [c2,g2,c3]>").s("pipeorgan_quiet").attack(.1).release(.5).gain(.22).heat(3)
const bossHorn = note("<[f3 ~ ~ gb3 f3 ~ c3 ~] [ab3 ~ ~ ~ gb3 ~ f3 ~] [db4 ~ ~ c4 ab3 ~ f3 ~] [g3 ~ ~ ~ e3 ~ c3 ~]>").s("gm_trombone").gain(.42).room(.3).heat(3)
const bossRush = note("<[f4 gb4]*8 [f4 ab4]*8 [db4 f4]*8 [c4 e4]*8>").s("gm_tremolo_strings").gain(.2).heat(4)
const bossHit = s("<gong [~ ~ ~ anvil] ~ [~ anvil]>").gain(.4).room(.5).heat(4)
const boss = stack(bossLow, bossChoir, bossStrings, bossDrum, bossOrgan, bossHorn, bossRush, bossHit)

// ---- treasure: light at last, D major
const goldHarp = note("<[d3 a3 d4 f#4 a4 f#4 d4 a3] [b2 f#3 b3 d4 f#4 d4 b3 f#3] [g2 d3 g3 b3 d4 b3 g3 d3] [a2 e3 a3 c#4 e4 c#4 a3 e3]>").s("folkharp").gain(.42).room(.6)
const goldBells = note("<[f#5 ~ a5 ~] [d6 ~ ~ b5] [b5 ~ g5 ~] [a5 ~ ~ ~]>").s("glockenspiel").gain(.14).room(.7)
const goldPad = note("<[d3,f#3,a3] [b2,d3,f#3] [g2,b2,d3] [a2,c#3,e3]>").s("gm_string_ensemble_1").attack(1).release(1.5).gain(.2).room(.5)
const goldTune = note("<[a4 ~ ~ f#4 a4 ~ d5 ~] [c#5 ~ b4 ~ ~ ~ f#4 ~] [b4 ~ ~ a4 g4 ~ b4 ~] [a4 ~ ~ ~ e4 ~ ~ ~]>").s("gm_oboe").gain(.24).room(.5).heat(2)
const goldHorn = note("<d3 b2 g2 a2>").s("gm_french_horn").attack(.3).release(1).gain(.28).room(.5).heat(3)
const goldTim = s("<[timpani ~ ~ timpani] ~ [timpani ~ ~ ~] [~ ~ timpani timpani]>").gain(.4).heat(4)
const gold = stack(goldHarp, goldBells, goldPad, goldTune, goldHorn, goldTim)

arrange(
  [32, down],    // scene: The way down - cold air, water dripping (tempo 13, opens at 1)
  [32, halls],   // scene: Torchlit halls - careful steps (tempo 24, opens at 2)
  [32, moves],   // scene: Something moves - hold your breath (tempo 16, opens at 2)
  [32, fight],   // scene: Fight - drums and low strings (tempo 36, opens at 3)
  [32, boss],    // scene: The last monster - slow and huge (tempo 28, opens at 3)
  [32, gold],    // scene: Treasure - light at last (tempo 20, opens at 1)
)
`;
