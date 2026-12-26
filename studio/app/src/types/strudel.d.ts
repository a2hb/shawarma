/// <reference types="vite/client" />
declare module '@strudel/codemirror';
declare module '@strudel/core';
declare module '@strudel/mini';
declare module '@strudel/soundfonts';
declare module '@strudel/tonal';
declare module '@strudel/transpiler';
declare module '@strudel/webaudio';
declare module 'superdough';
declare module 'superdough/superdoughoutput.mjs';
declare module 'superdough/audioContext.mjs';
declare module '@strudel/draw';

declare module 'supradough' {
  /** The "dough" synth's AudioWorklet module, as the data: URL the package ships (runtime/worklets.ts). */
  export const workletUrl: string;
}
