// The same song after "slower oud": .slow(2) makes the 8-bar line 16 bars long over the 8-bar bass, with swung hats over a straight drum
setcpm(50)

const line = note(`<
    [g3 ~ a3 bb3 ~ a3 g3 ~]
    [eb3 ~ g3 ~ bb3 ~ g3 eb3]
    [f3 ~ a3 ~ c4 ~ a3 f3]
    [d3 ~ f3 ~ a3 ~ f3 d3]
    [c3 ~ eb3 ~ g3 ~ eb3 c3]
    [bb2 ~ d3 ~ f3 ~ d3 bb2]
    [a2 ~ c3 ~ eb3 ~ c3 a2]
    [d3 ~ f#3 ~ a3 ~ f#3 d3]
  >`)
const answer = note(`<
    [bb3 a3 g3 ~ d3 ~ g3 ~]
    [g3 ~ eb3 ~ bb3 g3 ~ eb3]
    [a3 ~ f3 ~ c4 a3 ~ f3]
    [f3 ~ d3 ~ a3 f3 ~ d3]
    [eb3 ~ c3 ~ g3 eb3 ~ c3]
    [d3 ~ bb2 ~ f3 d3 ~ bb2]
    [c3 ~ a2 ~ eb3 c3 ~ a2]
    [f#3 ~ d3 ~ a3 f#3 ~ d3]
  >`)

const playOud = p => p.slow(2).s("oud").hpf(70).room(.15).gain(.8)

const drums = s("darbuka_doum darbuka_ka ~ darbuka_tek darbuka_doum ~ darbuka_tek darbuka_ka").gain(.4)
const kick = s("bd ~ ~ bd ~ ~ bd ~").bank("808").gain(.7)
const hats = s("hh*8").bank("808").gain("[.24 .12]*4").swingBy(1/6, 4)
const bass = note("<g1 eb2 f1 d2 c2 bb1 a1 d2>").struct("x ~ ~ x ~ ~ x ~")
  .s("sine").lpf(240).release(.8).gain(.55)

arrange(
  [8, stack(playOud(line), bass)],
  [16, stack(drums, kick, hats, bass, playOud(line))],
  [16, stack(drums, kick, hats, bass, playOud(answer))],
  [8, stack(playOud(line), bass)]
).velocity(.5)
