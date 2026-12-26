// The public pricing page (/pricing): first "What are you making?" (a game, a game night, a video, client work: which
// plan covers it, from the one rights source, shared/rights.ts), then Free, Pro (recommended) and Studio side by
// side, then what is paid once, and the tax note. Prerendered with DEFAULT_PRICES and STUDIO_PRICES; the page script (seo/client.ts) puts in the
// server's numbers (GET /api/pricing) when they differ, through the data-price attributes (Studio's: studio-*).
// A visitor in Saudi Arabia gets the riyal prices the same way (seo/prices.ts applyLocal): the page is built once
// for everyone in dollars, so no cache can hand one country's price to another. The empty data-price spans
// ("incl-month", "pay") are where the riyal words go. One currency for the whole page: riyals only when every price on
// it has them. What the server may or may not sell now (one track, billing/trackPurchase.ts) is an empty `data-offer`
// place here, filled by the page script from the server's answer, so the built page never names an offer that is off.
import type { ReactNode } from 'react';
import { RIGHTS_MAKING, type RightsTier } from '@shawarma/shared';
import { DocPage, type DocPageProps } from './DocPage';
import { FREE_MP3S, FREE_TRIAL_REPLIES, pricingFaqFor } from './faq';
import { DEFAULT_PRICES, PRO_CHANGES_PER_MONTH, STUDIO_CHANGES_PER_MONTH, STUDIO_PATH, STUDIO_PRICES, TOP_UPS, TRIAL_DAYS, usd, vatNote, yearlySaving } from './proPrices';
import { href, lang, t, type MessageKey } from '../i18n';
import { rich } from '../i18n/rich';

/** The dollar prices an answer names, each to its data-price key, longest first ("$120" before "$12"). */
const FAQ_PRICES: readonly [string, string][] = ([
  [usd(STUDIO_PRICES.year), 'studio-year'], [usd(DEFAULT_PRICES.year), 'year'], [usd(STUDIO_PRICES.month), 'studio-month'],
  [usd(DEFAULT_PRICES.month), 'month'], [usd(TOP_UPS[1].price), `topup-${TOP_UPS[1].pack}`], [usd(TOP_UPS[0].price), `topup-${TOP_UPS[0].pack}`],
] as [string, string][]).sort((a, b) => b[0].length - a[0].length);

/** An answer's text with each price it names in a data-price span, so the page script can put the visitor's price in. The text is the same. */
export function withPriceMarks(text: string): ReactNode {
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(${FAQ_PRICES.map(([p]) => esc(p)).join('|')})(?![\\d,]*\\d)`, 'g');
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(<span key={m.index} data-price={FAQ_PRICES.find(([p]) => p === m[1])![1]}>{m[1]}</span>);
    last = m.index + m[1].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

type Making = keyof typeof RIGHTS_MAKING;
const MAKING: readonly { kind: Making; title: MessageKey }[] = [
  { kind: 'game', title: 'site.pricing.making.game' }, { kind: 'night', title: 'site.pricing.making.night' },
  { kind: 'video', title: 'site.pricing.making.video' }, { kind: 'client', title: 'site.pricing.making.client' },
];

/** One use and what covers it: the plan's name goes to its card below. */
function MakingRow({ tier, use }: { tier: RightsTier; use: string }) {
  // one track: only while the server sells it (seo/prices.ts showOffers fills it)
  if (tier === 'track') return <li data-offer="track-row" data-use={use} hidden />;
  const price = tier === 'free' ? null : tier === 'pro' ? <span data-price="month">{usd(DEFAULT_PRICES.month)}</span> : <span data-price="studio-month">{usd(STUDIO_PRICES.month)}</span>;
  return (
    <li>
      <span>{use}</span>
      <a href={`#plan-${tier}`}><span>{price ? rich('site.pricing.making.plan', { plan: t(tier === 'pro' ? 'site.pricing.pro' : 'site.pricing.studio'), price }) : t('site.pricing.free')}</span></a>
    </li>
  );
}

export function Pricing({ links, signInHref = '/auth/google', comingSoon = false }: DocPageProps & { signInHref?: string; comingSoon?: boolean }) {
  const saving = yearlySaving(DEFAULT_PRICES);
  const studioSaving = yearlySaving(STUDIO_PRICES);
  const month = <span data-price="month">{usd(DEFAULT_PRICES.month)}</span>;
  const topUpPrice = (i: 0 | 1) => <span data-price={`topup-${TOP_UPS[i].pack}`}>{usd(TOP_UPS[i].price)}</span>;
  const notify = `${href('/')}#notify`;
  return (
    <DocPage title={t('site.pricing.title')} links={links} wide>
      <p className="ld-lede">{t('site.pricing.lede', { replies: FREE_TRIAL_REPLIES })}<span data-price="pay" /></p>

      <section className="ld-making" aria-labelledby="making">
        <h2 id="making">{t('site.pricing.making')}</h2>
        <div className="ld-making-cards">
          {MAKING.map(({ kind, title }) => (
            <section key={kind} className="ld-plan" aria-labelledby={`making-${kind}`} data-making={kind}>
              <h3 id={`making-${kind}`}>{t(title)}</h3>
              <ul>
                {RIGHTS_MAKING[kind].map((r) => <MakingRow key={r.tier} tier={r.tier} use={r[lang()]} />)}
                {kind === 'night' && <li><span>{t('site.pricing.making.more')}</span><a href="#pay-once"><span>{rich('site.pricing.making.topUp', { price: topUpPrice(0) })}</span></a></li>}
              </ul>
            </section>
          ))}
        </div>
      </section>

      <h2 className="ld-plans-title">{t('site.pricing.plans')}</h2>
      <div className="ld-plans">
        <section className="ld-plan" aria-labelledby="plan-free">
          <h2 id="plan-free">{t('site.pricing.free')}</h2>
          <p className="ld-price"><span data-price="free">{usd(0)}</span></p>
          <ul>
            <li>{t('site.pricing.free.editor')}</li>
            <li>{t('site.pricing.free.share')}</li>
            <li>{t('site.pricing.free.storage')}</li>
            <li>{t('site.pricing.free.replies', { replies: FREE_TRIAL_REPLIES })}</li>
            <li>{t('site.pricing.free.mp3', { count: FREE_MP3S })}</li>
            <li>{t('site.pricing.free.use')}</li>
          </ul>
          {comingSoon ? <a className="ld-pill ld-pill-line" href={notify}>{t('site.nav.getNotified')}</a> : <a className="ld-pill ld-pill-line" href={signInHref}>{t('site.pricing.startFree')}</a>}
          <p className="ld-plan-note">{t('site.pricing.noCard')}</p>
        </section>

        <section className="ld-plan ld-plan-pro" aria-labelledby="plan-pro">
          <div className="ld-plan-head">
            <h2 id="plan-pro">{t('site.pricing.pro')}</h2>
            <span className="ld-plan-tag">{t('site.pricing.mostChosen')}</span>
          </div>
          <p className="ld-price">
            {rich('site.pricing.perMonth', { price: month })}<span data-price="incl-month" />
            <span className="ld-or">{rich('site.pricing.orPerYear', { price: <span data-price="year">{usd(DEFAULT_PRICES.year)}</span>, saving: saving ? <span data-price="saving"> ({saving})</span> : '' })}</span>
          </p>
          <ul>
            <li>{t('site.pricing.pro.everything')}</li>
            <li>{t('site.pricing.pro.assistant', { changes: PRO_CHANGES_PER_MONTH })}</li>
            <li>{t('site.pricing.pro.export')}</li>
            <li>{t('site.pricing.pro.game')}</li>
            <li>{t('site.pricing.pro.deeper')}</li>
            <li>{t('site.pricing.pro.storage')}</li>
            <li>{t('site.pricing.pro.use')}</li>
          </ul>
          {comingSoon ? <a className="ld-pill" href={notify}>{t('site.nav.getNotified')}</a> : <a className="ld-pill" href={signInHref}>{t('site.pricing.startTrial', { days: TRIAL_DAYS })}</a>}
          <p className="ld-plan-note">{rich('site.pricing.trialNote', { days: TRIAL_DAYS, month })}</p>
        </section>

        <section className="ld-plan" aria-labelledby="plan-studio">
          <h2 id="plan-studio">{t('site.pricing.studio')}</h2>
          <p className="ld-price">
            {rich('site.pricing.perMonth', { price: <span data-price="studio-month">{usd(STUDIO_PRICES.month)}</span> })}<span data-price="incl-studio-month" />
            <span className="ld-or">{rich('site.pricing.orPerYear', { price: <span data-price="studio-year">{usd(STUDIO_PRICES.year)}</span>, saving: studioSaving ? <span data-price="studio-saving"> ({studioSaving})</span> : '' })}</span>
          </p>
          <ul>
            <li>{t('site.pricing.studio.everything')}</li>
            <li>{t('site.pricing.pro.assistant', { changes: STUDIO_CHANGES_PER_MONTH })}</li>
            <li>{t('site.pricing.studio.storage')}</li>
            <li>{t('site.pricing.studio.deeper')}</li>
            <li>{t('site.pricing.studio.agents')}</li>
            <li>{t('site.pricing.studio.use')}</li>
          </ul>
          {comingSoon ? <a className="ld-pill ld-pill-line" href={notify}>{t('site.nav.getNotified')}</a> : <a className="ld-pill ld-pill-line" href={href(STUDIO_PATH)}>{t('site.pricing.getStudio')}</a>}
          <p className="ld-plan-note">{t('site.pricing.studioNote')}</p>
        </section>
      </div>

      <section className="ld-once" aria-labelledby="pay-once">
        <h2 id="pay-once">{t('site.pricing.once')}</h2>
        <div className="ld-making-cards" data-offers>
          <section className="ld-plan" aria-labelledby="once-topup">
            <h3 id="once-topup">{t('site.pricing.topUp')}</h3>
            <p>{rich('site.pricing.pro.topUps', { small: topUpPrice(0), smallChanges: TOP_UPS[0].changes, large: topUpPrice(1), largeChanges: TOP_UPS[1].changes })} {t('site.pricing.topUpKept')}</p>
            <p className="ld-plan-note">{t('site.pricing.topUpHow')}</p>
          </section>
          {/* one track, only while the server sells it */}
          <section className="ld-plan" data-offer="track" hidden />
        </div>
      </section>

      <section className="ld-faq" aria-labelledby="pricing-faq">
        <h2 id="pricing-faq">{t('site.pricing.questions')}</h2>
        <dl>{pricingFaqFor().map((f) => <div key={f.q}><dt>{f.q}</dt><dd>{withPriceMarks(f.a)}</dd></div>)}</dl>
      </section>

      <p className="ld-fine">{rich('site.pricing.fine', { vat: <span data-price="vat">{vatNote()}</span>, terms: (c) => <a href={links?.terms ?? href('/terms')}>{c}</a>, learn: (c) => <a href={links?.learn ?? href('/learn')}>{c}</a> })}</p>
    </DocPage>
  );
}
