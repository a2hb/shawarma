export declare const PCM: number;
export declare const DONE: number;
export declare const FAIL: number;
export declare function encodeFrame(type: number, payload: string | Uint8Array): Buffer;
export declare function doneFrame(summary: unknown): Buffer;
export declare function failFrame(error: string, code?: string): Buffer;
