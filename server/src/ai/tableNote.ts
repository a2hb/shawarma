// What the assistant is told when it writes a game table. In a file of its own: prompt.ts sends it with a board
// request only. The app reads exactly this shape (shared/src/scenes.ts findScenes), and TABLE_EXAMPLE is checked as
// a track is, and as a table (check-service/src/tableNote.test.ts).

/** Two scenes in the shape the note asks for. */
export const TABLE_EXAMPLE = `setcpm(24)

const roadLute = note("<[a2 e3 a3 c4] [f2 c3 f3 a3] [g2 d3 g3 b3] [e2 b2 e3 g#3]>").s("gm_acoustic_guitar_nylon").gain(.4)
const roadFlute = note("<[e5 ~ c5 a4] [f5 ~ ~ e5] [d5 b4 ~ g4] [e5 ~ ~ ~] [a5 ~ g5 e5] [c5 ~ a4 ~] [b4 d5 g5 ~] [g#4 ~ ~ ~]>").s("gm_flute").gain(.25).room(.4)
const roadDrum = s("framedrum ~ ~ framedrum").gain(.4).heat(2)
const roadStrings = note("<[a3,c4] [f3,a3] [g3,b3] [e3,g#3]>").s("gm_tremolo_strings").gain(.18).heat(3)
const roadWar = s("timpani*4").gain("[.5 .25 .35 .25]").heat(4)
const road = stack(roadLute, roadFlute, roadDrum, roadStrings, roadWar)

const fightLow = note("<[d2 d2 ~ d2] [d2 d2 ~ f2] [bb1 bb1 ~ bb1] [a1 a1 c#2 e2]>").s("gm_contrabass").gain(.5)
const fightTune = note("<[d4 f4 a4 f4] [e4 g4 bb4 g4] [f4 bb4 d5 bb4] [e4 a4 c#5 a4] [a4 d5 f5 d5] [g4 bb4 e5 bb4]>").s("gm_string_ensemble_1").gain(.3)
const fightDrum = s("framedrum [~ framedrum] framedrum framedrum").gain(.55).heat(2)
const fightHorns = note("<[d3,a3] [d3,g3] [bb2,f3] [a2,e3]>").struct("x ~ x ~").s("gm_brass_section").gain(.25).heat(3)
const fightToms = s("timpani*8").gain("[.5 .2 .3 .2]*2").heat(4)
const fight = stack(fightLow, fightTune, fightDrum, fightHorns, fightToms)

arrange(
  [32, road],    // scene: Road - light, walking (tempo 22, opens at 2)
  [32, fight],   // scene: Fight - drums and low strings (tempo 36, opens at 3)
)`;

/**
 * Sent before the request only when the app says the request is for a board (the chat route's `intent: 'board'`, or
 * the /board command): never guessed from the person's words. A board request is one ordinary reply.
 */
export const BOARD_NOTE = `SCENE BOARD: This track is a table of scenes for a tabletop game. The app shows one big button for each scene; a tap plays that scene alone until the next tap, for up to an hour, and the next scene comes in on a bar line. Build the track in this shape, and keep it in this shape when you change it:
- One const for each part, one const for each scene (a stack of its parts), then ONE arrange() at the end of the code with one entry for each scene, each on its own line and ending with its mark as a line comment: [32, tavern],   // scene: Name - two or three words on its feel (tempo 30, opens at 2)
- The comment starts with "scene:" exactly. Name is one or two words, in the language of the request. The length is a plain whole number of cycles, 32, written as a number, never a variable.
- (tempo N, opens at M) ends the comment, in English: tempo is the scene's own speed in cycles a minute, as setcpm takes it (12 to 20 slow, 22 to 30 walking, 32 to 42 a fight); opens at is its strength when tapped, 1 calm, 2 tense, 3 fight, 4 desperate. The first line's setcpm is only for playing the whole track.
- Four strengths in every scene, with .heat() last on a part: no .heat() plays always, .heat(2) from tense up, .heat(3) from fight up, .heat(4) only when desperate. Each step adds at least one part. The parts with no .heat() are whole music alone: a tune and what carries it.
- It must not wear out: a tune of 6 or 8 bars in <...>, and other parts of 3, 4, 5 or 7 bars, so they meet in new ways. The app adds small changes by itself. No intro, no ending, no fill that only makes sense before another scene.
- Scenes differ: each has its own tempo, a key of its own (near or far, as the story asks) and its own lead instrument. A fight is dense and driving; a rest is sparse and soft.
- Choose instruments for the game's setting as the request tells it (a fantasy tavern is plucked strings, flutes and hand drums). No drum machine and no regional rhythm unless the request asks for one.
- In each scene the drums are parts of their own that use drum sounds (the table can turn the drums off).
- If the request names the scenes, make exactly those, in that order. If it names none, make five: Tavern, Travel, Fight, Boss, Rest.
- When the request is about one scene, change only that scene's parts; leave the other scenes and the arrange() as they are.
- In your reply say how many scenes there are and that each one plays until the next tap. One or two sentences.
Two scenes in this shape:
${TABLE_EXAMPLE}`;
