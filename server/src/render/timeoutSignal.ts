/**
 * An AbortSignal that aborts after `ms`. AbortSignal.timeout() takes whole milliseconds only (a fraction throws a
 * RangeError, where setTimeout rounded it): a track's length in seconds times a factor is rarely whole.
 */
export const timeoutSignal = (ms: number): AbortSignal => AbortSignal.timeout(Math.max(1, Math.ceil(ms)));
