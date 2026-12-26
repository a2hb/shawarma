// The Arabic catalogue (Saudi Arabic): the same keys as en.ts, one file per part (ar/*.ts). Generated list of
// parts; the words are edited in ar/*.ts. scripts/i18n-sync.mjs keeps the keys in step with English.
import type { Messages } from './index';
import { account } from './ar/account';
import { chat } from './ar/chat';
import { common } from './ar/common';
import { learn } from './ar/learn';
import { made } from './ar/made';
import { seo } from './ar/seo';
import { site } from './ar/site';
import { someone } from './ar/someone';
import { studio } from './ar/studio';
import { table } from './ar/table';
import { video } from './ar/video';

export const ar: Messages = { ...account, ...chat, ...common, ...learn, ...made, ...seo, ...site, ...someone, ...studio, ...table, ...video };
