// The English catalogue: the source of truth. Every user-facing word of the app and the public pages, one file per
// part of the product (en/*.ts); keys start with the file's name. ar.ts has the same keys (i18n.test.ts checks).
// Long-form pages (Terms, Privacy, guides, "Made for" pages) are per-language content files instead (content.ts).
import { common } from './en/common';
import { site } from './en/site';
import { learn } from './en/learn';
import { made } from './en/made';
import { studio } from './en/studio';
import { chat } from './en/chat';
import { account } from './en/account';
import { seo } from './en/seo';
import { video } from './en/video';
import { someone } from './en/someone';
import { table } from './en/table';

export const en = { ...common, ...site, ...learn, ...made, ...studio, ...chat, ...account, ...seo, ...video, ...someone, ...table };
