// The push switch (push/service.ts). Push is ON only when both VAPID keys are set and belong together:
// SHAWARMA_PUSH_PUBLIC_KEY and SHAWARMA_PUSH_PRIVATE_KEY (make them with `pnpm --filter @shawarma/server shawarma
// push-keys`). Without them nothing about push shows: no ask, no Settings block, no worker registered, nothing sent.
// So a release ships safe before the owner makes the keys.
//
// The kill switch: SHAWARMA_PUSH_WORKER=off. Push is off as above, AND /sw.js becomes a worker that unregisters itself
// and closes nothing else (http/pushWorker.ts): every browser that installed the worker drops it the next time it
// checks (at the latest a day later; browsers check a worker's script on each page load, past its HTTP cache).
import { log } from '../log';
import { parseVapidKeys, type VapidKeys } from './webpush';

export interface PushConfig {
  /** The checked VAPID key pair; null: push is off. */
  keys: VapidKeys | null;
  /** RFC 8292's contact (`sub`): SHAWARMA_PUSH_SUBJECT (a mailto: or https: address), else the site's address. */
  subject: string;
  /** SHAWARMA_PUSH_WORKER=off: push off and the worker unregisters itself. */
  workerOff: boolean;
}

/** Whether push messages are on: keys set and the worker not switched off. */
export const pushOn = (c: PushConfig | null | undefined): c is PushConfig & { keys: VapidKeys } => Boolean(c?.keys && !c.workerOff);

let warned = false;
export function pushConfig(env: NodeJS.ProcessEnv = process.env, publicUrl = ''): PushConfig {
  const pub = env.SHAWARMA_PUSH_PUBLIC_KEY?.trim();
  const priv = env.SHAWARMA_PUSH_PRIVATE_KEY?.trim();
  const keys = pub || priv ? parseVapidKeys({ publicKey: pub, privateKey: priv }) : null;
  if ((pub || priv) && !keys && !warned) {
    warned = true;
    log.warn('SHAWARMA_PUSH_PUBLIC_KEY / SHAWARMA_PUSH_PRIVATE_KEY are not a matching VAPID pair: push is off');
  }
  const subject = env.SHAWARMA_PUSH_SUBJECT?.trim();
  return {
    keys,
    subject: subject && /^(mailto:|https:\/\/)/.test(subject) ? subject : publicUrl,
    workerOff: env.SHAWARMA_PUSH_WORKER?.trim().toLowerCase() === 'off',
  };
}
