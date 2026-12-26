// A named test's last-day mail (the test itself: operator/namedTests.ts). One mail on the end day: the tracks the
// person made in the test (each a link), one "Keep Pro" button with the price, and what happens with no action. Run
// from the hourly scan (email/jobs.ts).
//
// The rule it goes by is the trial-ending mail's (email/jobs.ts sendTrialEndingEmails): a service notice about the
// end of something the person has. So it does NOT ask the "Email me about my track" tick and it does not wait for the
// come-back switch (SHAWARMA_COMEBACK_MAIL): the tick is the answer to marketing mail, and this is the one notice
// that the free time is over and that nothing will be charged. The owner's invite tells every member that this one
// mail comes. As the grant-end reminder does (sendCompEndingEmails), it never goes to an address on the do-not-contact
// list, nor to a member who pays, was taken out, or already chose "Go back to Free"; and, as the come-back mails,
// never to an address that bounced or complained.
//
// It uses the come-back machine's parts (email/comeback.ts): the ledger (comeback_mail, kind `test_end`: one row per
// account, written before the mail is made, so two servers or a retried job send one mail), the day's room
// (MAX_MAILS_PER_DAY, counted under the same lock), the look of the mails and the one-click unsubscribe header. A row
// is never taken again: a mail that failed is not sent later. The links are the product's one-time sign-in links
// (auth/laptopLink.ts), with their own rules unchanged.
//
// When: from TEST_END_WINDOW_MS before the test's end, until the end. After the end no mail goes.
import { DIRS, formatDate, localePath, type Lang } from '@shawarma/shared';
import { issueLink, linkUrl } from '../auth/laptopLink';
import { FREE_TASTE, PLAN_PRICES } from '../billing/plans';
import { tx, type Db } from '../db';
import { langOf, t } from '../i18n';
import { log } from '../log';
import { MAX_MAILS_PER_DAY, MAX_MAILS_PER_RUN, unsubscribeUrl } from './comeback';
import { unsubscribeHeaders } from './comebackTemplates';
import type { Mailer } from './mailer';
import { subjectTitle, type Rendered } from './templates';

const HOUR = 3600e3;
/** The mail goes in the last this-long of a test ("the end day"). */
export const TEST_END_WINDOW_MS = 24 * HOUR;
/** Tracks named in the mail (the newest); "Open my tracks" leads to the rest. */
export const MAX_TRACKS_IN_MAIL = 6;
export const TEST_END_LOG_KIND = 'test_end';

export interface TestEndData {
  /** The test's name, the owner's own words. */
  name: string;
  days: number;
  /** The plan the test gives (absent: Pro): the subject, the line under the head and the button name it. */
  plan?: 'pro' | 'studio';
  /** ISO time: the test's end. */
  endsAt: string;
  /** The mail is made on the end's own calendar day (UTC): it may say "today". */
  today: boolean;
  /** Tracks the person made in the test: how many in all, and the newest ones by name. */
  total: number;
  tracks: { name: string; url: string }[];
  /** "Open my tracks" and the button: one-time sign-in links, or the app's address when the person has no track. */
  openUrl: string;
  keepUrl: string;
  unsubscribeUrl: string;
}

type Plural = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };
const plural = (lang: Lang, n: number, forms: Plural) => (forms[new Intl.PluralRules(lang).select(n)] ?? forms.other).replaceAll('{n}', String(n));
const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));

interface Words {
  subjectToday: string; subjectOn: string; head: string; metaToday: Plural; metaOn: Plural;
  made: Plural; madeNone: string; open: string; keep: string; pay: string; nothing: Plural; why: string;
  /** The words around the unsubscribe link at the mail's foot: [before, the link's words, after]. */
  stop: readonly [string, string, string];
}
const WORDS: Record<Lang, Words> = {
  en: {
    subjectToday: 'Your free {plan} test ends today',
    subjectOn: 'Your free {plan} test ends on {date}',
    head: '{name}: the last day',
    metaToday: { one: '{n} day of free {plan} · ends today, {date}', other: '{n} days of free {plan} · ends today, {date}' },
    metaOn: { one: '{n} day of free {plan} · ends on {date}', other: '{n} days of free {plan} · ends on {date}' },
    made: { one: 'You made {n} track in the test. It is yours and it stays.', other: 'You made {n} tracks in the test. They are yours and they stay.' },
    madeNone: 'Your tracks are yours and they stay.',
    open: 'Open my tracks',
    keep: 'Keep {plan}, {price}',
    pay: 'Pay with a card or Apple Pay. Stop any month.',
    nothing: { one: 'If you do nothing, you pay nothing. Your account goes back to Free, with {n} free change a week.', other: 'If you do nothing, you pay nothing. Your account goes back to Free, with {n} free changes a week.' },
    why: 'You get this mail because you joined {name}. It is the only mail about the end of the test.',
    stop: ["Don't want emails about your tracks? ", 'Unsubscribe', ' with one tap.'],
  },
  ar: {
    subjectToday: 'فترة {plan} المجانية تخلص اليوم',
    subjectOn: 'فترة {plan} المجانية تخلص يوم {date}',
    head: 'آخر يوم في «{name}»',
    metaToday: { one: 'يوم واحد من {plan} ببلاش · يخلص اليوم، {date}', two: 'يومين من {plan} ببلاش · تخلص اليوم، {date}', few: '{n} أيام من {plan} ببلاش · تخلص اليوم، {date}', other: '{n} يوم من {plan} ببلاش · تخلص اليوم، {date}' },
    metaOn: { one: 'يوم واحد من {plan} ببلاش · يخلص يوم {date}', two: 'يومين من {plan} ببلاش · تخلص يوم {date}', few: '{n} أيام من {plan} ببلاش · تخلص يوم {date}', other: '{n} يوم من {plan} ببلاش · تخلص يوم {date}' },
    made: { one: 'سوّيت لحن واحد في هالفترة. اللحن لك ويبقى معك.', two: 'سوّيت لحنين في هالفترة. كلها لك وتبقى معك.', few: 'سوّيت {n} ألحان في هالفترة. كلها لك وتبقى معك.', other: 'سوّيت {n} لحن في هالفترة. كلها لك وتبقى معك.' },
    madeNone: 'ألحانك لك وتبقى معك.',
    open: 'افتح ألحاني',
    keep: 'كمّل على {plan} بـ{price}',
    pay: 'ادفع بالبطاقة أو Apple Pay. وتقدر توقّف أي شهر.',
    nothing: { one: 'إذا ما سويت شي، ما راح تدفع شي. يرجع حسابك للمجاني، ولك تعديل مجاني واحد كل أسبوع.', two: 'إذا ما سويت شي، ما راح تدفع شي. يرجع حسابك للمجاني، ولك تعديلين مجانيين كل أسبوع.', few: 'إذا ما سويت شي، ما راح تدفع شي. يرجع حسابك للمجاني، ولك {n} تعديلات مجانية كل أسبوع.', other: 'إذا ما سويت شي، ما راح تدفع شي. يرجع حسابك للمجاني، ولك {n} تعديل مجاني كل أسبوع.' },
    why: 'يوصلك هذا الإيميل لأنك دخلت «{name}». وهو الإيميل الوحيد عن نهايتها.',
    stop: ['ما تبغى إيميلات عن ألحانك؟ ', 'وقّف الإيميلات', ' بضغطة وحدة.'],
  },
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The mail in `lang`; Arabic HTML is right-to-left. The look of the come-back mails (comebackTemplates.ts): the system
 * font, one dark pill button, the grey signature and the small grey line at the foot. The price is the test plan's monthly price
 * from the one list the other emails read (plans.ts PLAN_PRICES through the catalogue's email.price.month): dollars,
 * because a mail does not know where its reader is; the checkout shows the price the reader is charged.
 */
export function renderTestEnd(d: TestEndData, lang: Lang = 'en'): Rendered & { headers: Record<string, string> } {
  const w = WORDS[lang] ?? WORDS.en;
  const name = subjectTitle(d.name);
  const date = formatDate(lang, new Date(d.endsAt), { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const plan = d.plan ?? 'pro';
  const planName = plan === 'studio' ? 'Studio' : 'Pro';
  const price = t(lang, 'email.price.month', { price: String(PLAN_PRICES[plan].month) });
  const subject = fill(d.today ? w.subjectToday : w.subjectOn, { date, plan: planName });
  const head = fill(w.head, { name });
  const meta = fill(plural(lang, d.days, d.today ? w.metaToday : w.metaOn), { date, plan: planName });
  const made = d.total > 0 ? plural(lang, d.total, w.made) : w.madeNone;
  const keep = fill(w.keep, { price, plan: planName });
  const nothing = plural(lang, FREE_TASTE.replies, w.nothing);
  const why = fill(w.why, { name });
  const signature = t(lang, 'email.signature');
  const text = [
    head, meta, made, ...d.tracks.map((x) => `${subjectTitle(x.name)}: ${x.url}`), `${w.open}: ${d.openUrl}`,
    `${keep}: ${d.keepUrl}`, w.pay, nothing, `-- ${signature}`,
    // the unsubscribe link is in the body too, not only in the header a mail app may or may not show
    `${why} ${w.stop[0]}${w.stop[1]}${w.stop[2]} ${d.unsubscribeUrl}`,
  ].join('\n\n');
  const html = [
    `<!doctype html><html lang="${lang}" dir="${DIRS[lang]}"><body dir="${DIRS[lang]}" style="font-family:system-ui,-apple-system,sans-serif;font-size:15px;line-height:1.5;color:#1c1e21;max-width:560px">`,
    `<p style="margin:0;font-size:22px;font-weight:600;line-height:1.3">${esc(head)}</p>`,
    `<p style="margin:2px 0 0;color:#6b7280">${esc(meta)}</p>`,
    `<p>${esc(made)}</p>`,
    ...d.tracks.map((x) => `<p style="margin:6px 0"><a href="${esc(x.url)}" style="color:#1c1e21;font-weight:600">${esc(subjectTitle(x.name))}</a></p>`),
    `<p><a href="${esc(d.openUrl)}" style="color:#1c1e21">${esc(w.open)}</a></p>`,
    `<p style="margin:24px 0 8px"><a href="${esc(d.keepUrl)}" style="display:inline-block;padding:16px 36px;border-radius:999px;background:#1c1e21;color:#ffffff;text-decoration:none;font-weight:600;font-size:17px">${esc(keep)}</a></p>`,
    `<p style="margin:0 0 16px;color:#6b7280">${esc(w.pay)}</p>`,
    `<p>${esc(nothing)}</p>`,
    `<p style="color:#6b7280">${esc(signature)}</p>`,
    `<p style="color:#6b7280;font-size:13px;border-top:1px solid #e5e7eb;padding-top:12px">${esc(why)} ${esc(w.stop[0])}<a href="${esc(d.unsubscribeUrl)}" style="color:#6b7280">${esc(w.stop[1])}</a>${esc(w.stop[2])}</p>`,
    '</body></html>',
  ].join('\n');
  return { subject, text, html, headers: unsubscribeHeaders(d.unsubscribeUrl) };
}

export interface TestEndDeps {
  db: Db;
  mailer: Mailer;
  publicUrl: string;
  sessionSecret: string;
  now?: () => Date;
}

const utcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/**
 * Takes the mail's row in the ledger: the one write that lets a server send it. Under the come-back mails' own lock it
 * counts the day's rows (all kinds together, MAX_MAILS_PER_DAY). Null when the account has its row already, or the
 * day is full (the next hourly run tries again, while the end day lasts).
 */
async function claim(db: Db, userId: string, lang: Lang, now: Date): Promise<number | null> {
  return tx(db, async (c) => {
    await c.query(`select pg_advisory_xact_lock(hashtext('comeback-mail-day'))`);
    const day = (await c.query<{ n: number }>('select count(*)::int as n from comeback_mail where created_at >= $1 and created_at <= $2', [utcDay(now), now])).rows[0];
    if (day.n >= MAX_MAILS_PER_DAY) return null;
    const r = await c.query<{ id: number }>(
      `insert into comeback_mail (user_id, kind, lang, created_at) values ($1, 'test_end', $2, $3) on conflict (user_id, kind) do nothing returning id`, [userId, lang, now]);
    return r.rows[0]?.id ?? null;
  });
}

interface Due { user_id: string; email: string; lang: string | null; joined_at: Date; name: string; days: number; plan: string; ends_at: Date }

/**
 * One run: every member whose test ends within TEST_END_WINDOW_MS gets the mail, once. Safe from two servers at the
 * same time. With email off nothing is read and nothing is written (a row written now would use the mail up).
 */
export async function runTestEndMail(d: TestEndDeps, o: { signal?: AbortSignal } = {}): Promise<{ sent: number; failed: number }> {
  const out = { sent: 0, failed: 0 };
  if (!d.mailer.enabled) return out;
  const { db } = d;
  const now = d.now?.() ?? new Date();
  const due = await db.query<Due>(
    `select m.user_id, u.email::text as email, u.lang, m.joined_at, t.name, t.days, t.plan, t.ends_at
     from test_members m join tests t on t.id = m.test_id join users u on u.id = m.user_id
     left join subscriptions s on s.user_id = m.user_id
     where t.ends_at > $1 and t.ends_at <= $2
       and m.removed_at is null and m.back_to_free_at is null
       and u.deleted_at is null and u.suspended_at is null
       and not (coalesce(s.plan, 'free') in ('pro', 'studio') and s.status in ('active', 'trialing', 'past_due'))
       and not exists (select 1 from operator_mail_dnc x where x.address = lower(u.email::text))
       and not exists (select 1 from comeback_mail c where c.user_id = m.user_id and (c.kind = 'test_end' or c.bounced_at is not null or c.complained_at is not null))
     order by t.ends_at, m.joined_at
     limit $3`,
    [now, new Date(now.getTime() + TEST_END_WINDOW_MS), MAX_MAILS_PER_RUN]);
  for (const m of due.rows) {
    if (o.signal?.aborted) break;
    const lang = langOf(m.lang);
    const id = await claim(db, m.user_id, lang, now);
    if (id === null) continue;
    const end = (status: 'sent' | 'failed' | 'skipped', reason: string | null, more: { linkId?: number; providerId?: string | null } = {}) =>
      db.query(
        `update comeback_mail set status = $2, reason = $3, link_id = coalesce($4, link_id), provider_id = coalesce($5, provider_id),
           sent_at = case when $2 = 'sent' then $6 else sent_at end where id = $1`,
        [id, status, reason?.slice(0, 300) ?? null, more.linkId ?? null, more.providerId ?? null, now]);
    try {
      // the person's own tracks, made since they joined; never another person's, never chat text
      const tracks = await db.query<{ slug: string; name: string }>(
        `select slug, name from projects where owner_id = $1 and trashed_at is null and created_at >= $2 and created_at <= $3
         order by updated_at desc, created_at desc limit $4`, [m.user_id, m.joined_at, now, MAX_TRACKS_IN_MAIL]);
      const total = (await db.query<{ n: number }>(
        'select count(*)::int as n from projects where owner_id = $1 and trashed_at is null and created_at >= $2 and created_at <= $3', [m.user_id, m.joined_at, now])).rows[0].n;
      const app = `${d.publicUrl.replace(/\/$/, '')}${localePath(lang, '/')}`;
      const newest = tracks.rows[0];
      // two one-time sign-in links to the newest track (each works once): "Open my tracks" and the button. The ask
      // card with Keep Pro is on that screen. No track: the app's own address (the person signs in as always)
      const open = newest ? await issueLink(db, d.sessionSecret, m.email, { projectId: newest.slug }, newest.name, now) : null;
      const keep = newest ? await issueLink(db, d.sessionSecret, m.email, { projectId: newest.slug }, newest.name, now) : null;
      const data: TestEndData = {
        name: m.name, days: m.days, plan: m.plan === 'studio' ? 'studio' : 'pro', endsAt: m.ends_at.toISOString(),
        today: utcDay(now).getTime() === utcDay(m.ends_at).getTime(),
        total,
        // a track's own link opens it for the signed-in person (it asks for a sign-in first when there is none)
        tracks: tracks.rows.map((x) => ({ name: x.name, url: `${d.publicUrl.replace(/\/$/, '')}${localePath(lang, '/open')}?song=${encodeURIComponent(x.slug)}` })),
        openUrl: open ? linkUrl(d.publicUrl, open.token, lang) : app,
        keepUrl: keep ? linkUrl(d.publicUrl, keep.token, lang) : app,
        unsubscribeUrl: unsubscribeUrl(d.publicUrl, d.sessionSecret, m.user_id, 'test_end'),
      };
      const r = await d.mailer.sendRendered(m.user_id, TEST_END_LOG_KIND, '', (l) => renderTestEnd(data, l));
      if (r === 'sent') {
        const p = await db.query<{ provider_id: string | null }>(`select provider_id from email_log where user_id = $1 and kind = $2 and period_key = ''`, [m.user_id, TEST_END_LOG_KIND]);
        await end('sent', null, { linkId: open?.id, providerId: p.rows[0]?.provider_id ?? null });
        out.sent += 1;
      } else {
        await end(r === 'skipped' ? 'skipped' : 'failed', r, { linkId: open?.id });
        if (r !== 'skipped') out.failed += 1;
      }
    } catch (e) {
      out.failed += 1;
      log.warn('test-end mail failed', { err: e });
      await end('failed', (e as Error).message || String(e)).catch(() => {});
    }
  }
  if (out.sent || out.failed) log.info('test-end mails', out);
  return out;
}
