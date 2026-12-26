// AudioWorklet module for offline renders (engine.ts renderRange), served from the app's own origin: the runtime's
// script-src has no data:. Math.random in the worklet scope is a hash of the absolute frame (from the render's
// start) and the draw's index within that block, so a voice gets the same phases in a chunk's context as in a single
// pass. The chunk's start frame comes from engine.ts: one 'seeded-random-offset' node with processorOptions.offset
// (frames), made right after this module is added and before the render starts. (An ?offset= in the module's address
// did not reach every context: chunks then drew a single pass's numbers at the wrong frames.)
let OFFSET = 0;
registerProcessor('seeded-random-offset', class extends AudioWorkletProcessor {
  constructor(o) { super(); OFFSET = Number(o?.processorOptions?.offset) | 0; }
  process() { return false; }
});
let frame = -1, k = 0;
Math.random = () => {
  if (currentFrame !== frame) { frame = currentFrame; k = 0; }
  let a = (Math.imul((currentFrame + OFFSET) | 0, 0x9e3779b1) ^ Math.imul(++k, 0x85ebca77)) | 0;
  a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
