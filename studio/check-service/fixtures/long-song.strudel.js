// Night bus: a full song, written for these tests
// Piano > strings > groove > breakdown > groove > last chord
setcpm(30) // 120 BPM

// ================= CHORDS =================
// Am  F  C  G  Am  F  Dm  E
const chords = note(`<
  [a3,c4,e4]
  [f3,a3,c4]
  [c4,e4,g4]
  [g3,b3,d4]
  [a3,c4,e4]
  [f3,a3,c4]
  [d3,f3,a3]
  [e3,g#3,b3]
>`)
const roots = "<a1 f1 c2 g1 a1 f1 d2 e1>"

const softPiano = chords.s("piano").gain(.5).room(.6).size(5)
const pads = chords.s("gm_string_ensemble_1").attack(.8).release(1.5)
  .gain(.35).room(.8).size(7)
const choir = chords.s("gm_choir_aahs").attack(1).release(2)
  .gain(.25).room(.9).size(8)

// ================= MELODIES =================
const theme = note(`<
  [e5@3 d5 c5@2 a4@2]
  [c5@4 a4@2 g4@2]
  [g4@2 c5@2 e5@3 d5]
  [d5@6 b4@2]
  [e5@3 g5 e5@2 c5@2]
  [a4@2 c5@2 f5@4]
  [f5@2 e5@2 d5@2 a4@2]
  [b4@4 g#4@4]
>`)
const flute = theme.s("gm_flute").attack(.05).vib(5).vibmod(.08).gain(.45).room(.5)
const lead = theme.s("sawtooth").lpf(1800).decay(.3).sustain(.5).gain(.3)
  .delay(.25).delaytime(.25).delayfeedback(.35)
const bells = note("<[a5 ~ e5 ~] [c6 ~ a5 ~] [g5 ~ e5 ~] [b5 ~ g5 ~]>")
  .s("gm_music_box").gain(.25).room(.7)
const arp = chords.arp("0 1 2 1 0 2 1 2").s("triangle").decay(.12).sustain(0)
  .gain(sine.range(.12, .3).slow(4)).room(.4)

// ================= RHYTHM =================
const bass = note(roots).struct("x ~ ~ x ~ x ~ ~")
  .s("sawtooth").lpf(400).decay(.25).sustain(.4).gain(.55)
const longBass = note(roots).s("sine").attack(.1).release(.4).gain(.5)
const kick = s("bd*4").gain(.9)
const snare = s("~ sd ~ sd").gain(.6)
const hats = s("hh*8").gain("[.3 .15]*4")
const rolls = s("<[hh*8] [hh*8] [hh*8] [hh*4 hh*12]>").gain(.2)
const shaker = s("white").struct("x*16").hpf(8000).decay(.03).sustain(0).gain(.08)
const fill = s("<~ ~ ~ [~ ~ sd*2 sd*4]>").gain(.5)

const beat = stack(kick, snare, hats, shaker)

// ================= SECTIONS =================
const opening = stack(softPiano, longBass)
const strings = stack(softPiano, pads, longBass)
const verse = stack(softPiano, bass, kick, hats)
const lift = stack(softPiano, bass, pads, beat, fill)
const chorus = stack(softPiano, pads, bass, lead, beat, rolls)
const bridge = stack(pads, choir, bells, longBass)
const drumsOnly = stack(kick, snare, rolls, shaker)
const lastChord = stack(
  note("[a2,e3,a3,c4,e4]").slow(4).s("piano").gain(.6).room(.9).size(8),
  note("[a3,c4,e4]").slow(4).s("gm_choir_aahs").release(3).gain(.35)
)

arrange(
  [8,  opening],                 // I.   piano alone
  [8,  strings],                 // II.  strings come in
  [8,  verse],                   // III. first verse
  [8,  stack(verse, flute)],     // the theme, on flute
  [4,  lift],                    // lift
  [16, chorus],                  // first chorus
  [4,  drumsOnly],               // drums alone
  [8,  stack(verse, arp)],       // second verse, with the arpeggio
  [4,  lift],                    // lift again
  [8,  bridge],                  // bridge: choir and bells
  [4,  drumsOnly],               // the beat returns
  [12, stack(chorus, choir)],    // last chorus
  [4,  lastChord],               // the last chord
  [4,  silence]                  // end
)
