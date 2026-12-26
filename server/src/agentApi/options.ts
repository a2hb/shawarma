// Shawarma for agents: every limit and setting of the API keys, /v1, /mcp and the OAuth sign-in in one place.
import type { RateRule } from '../auth/limits';

export const AGENT_LIMITS = {
  /** API keys one person can have at a time. */
  keysPerUser: 20,
  /** Longest music code write_song and check_code take, in characters. */
  maxCodeChars: 100_000,
  /** Longest audio export_audio renders, in seconds (the rest of the song is cut; the render worker's cap is 300 too). */
  exportMaxSeconds: 300,
  rate: {
    /** Any request with one key or connection. */
    credential: { limit: 300, windowSec: 10 * 60 },
    /** Shawarma's AI composing (make_song, change_song) with one key or connection; the person's chat limit also counts. */
    composeCredential: { limit: 30, windowSec: 60 * 60 },
    /** Dynamic client registrations, per IP address. */
    register: { limit: 20, windowSec: 60 * 60 },
    /** Token requests, per IP address (revocation requests have their own count under the same rule). */
    token: { limit: 120, windowSec: 10 * 60 },
    /** Authorization requests (GET /oauth/authorize, signed out), per IP address. */
    authorize: { limit: 60, windowSec: 10 * 60 },
    /** Any request with any of one person's keys and connections together. */
    user: { limit: 1500, windowSec: 10 * 60 },
  } satisfies Record<string, RateRule>,
  /** /mcp without a token (openDoor.ts): messages and code checks per network, and code checks from everyone together. */
  open: {
    message: { limit: 60, windowSec: 60 },
    check: { limit: 10, windowSec: 60 },
    checkAll: { limit: 60, windowSec: 60 },
  } satisfies Record<string, RateRule>,
  /**
   * Per person and UTC day: new songs from write_song (they count toward the plan's projects too), every save
   * from write_song and restore_version (new songs included), and code checks.
   */
  daily: {
    free: { songs: 30, writes: 300, checks: 300 },
    pro: { songs: 1000, writes: 3000, checks: 3000 },
    // Studio: three times Pro's
    studio: { songs: 3000, writes: 9000, checks: 9000 },
  },
  /** Long work: how long a request waits for its result before it answers with a job to poll. */
  wait: { defaultSec: 40, maxSec: 55 },
  /** The longest one composition may take before it is stopped. */
  composeTimeoutMs: 180_000,
  oauth: {
    accessTtlSec: 3600, refreshTtlDays: 30, codeTtlSec: 300, requestTtlSec: 600,
    /** Apps one person can have connected at a time. */
    connectionsPerUser: 50,
    /** How long a client document that cannot be fetched again is still used after its cache time (a short outage). */
    staleClientDays: 7,
  },
};

export type AgentLimits = typeof AGENT_LIMITS;

/** A render as the API asks for it (render/index.ts requestRender: projectId is the project's uuid). */
export interface RenderRequest { ownerId: string; projectId: string; versionId: string; format: 'mp3' | 'wav'; maxSeconds?: number; /** Exactly this long, with an end. */ exactSeconds?: number }
export interface RenderStatus { status: 'queued' | 'running' | 'done' | 'failed'; url?: string; error?: string }
/** The render worker (render/index.ts), and where a finished render's file is (for the API's own download). */
export interface Renderer {
  requestRender(args: RenderRequest): Promise<{ jobId: string }>;
  getRender(jobId: string, ownerId: string): Promise<RenderStatus>;
  /** The finished file on disk, or null when it is gone (or not finished). */
  file(jobId: string, ownerId: string): Promise<{ path: string; name: string; format: 'mp3' | 'wav' } | null>;
}

/** A client ID metadata document as fetched (oauth/clientDocument.ts). */
export interface ClientDocument { json: unknown; maxAgeSec?: number }

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

export interface AgentApiOptions {
  limits: DeepPartial<AgentLimits>;
  render: Renderer;
  /** Fetches a client ID metadata document (default: https only, public addresses only). */
  fetchClientDocument: (url: string) => Promise<ClientDocument>;
}

/** AGENT_LIMITS with `over` laid on top. */
export function limitsWith(over: DeepPartial<AgentLimits> = {}): AgentLimits {
  const merge = (a: any, b: any): any => {
    if (!b || typeof b !== 'object') return b ?? a;
    const out: any = { ...a };
    for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === 'object' && !Array.isArray(v) ? merge(a?.[k], v) : v ?? a?.[k];
    return out;
  };
  return merge(AGENT_LIMITS, over);
}
