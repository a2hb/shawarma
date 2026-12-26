// Every ffmpeg the server starts goes through here: it gets PATH and nothing else as its environment, so a
// crafted upload that breaks into an ffmpeg demuxer or decoder finds none of the server's secrets in its own
// environment (SESSION_SECRET, Polar, Resend, the database URL...).
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';

/** The environment for an ffmpeg child: PATH only. */
export function ffmpegEnv(): NodeJS.ProcessEnv {
  return { PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin' };
}

/** spawn('ffmpeg', args) with the minimal environment (any `env` in `opts` is ignored). */
export function spawnFfmpeg(args: string[], opts: Omit<SpawnOptions, 'env'> = {}): ChildProcess {
  return spawn('ffmpeg', args, { ...opts, env: ffmpegEnv() });
}
