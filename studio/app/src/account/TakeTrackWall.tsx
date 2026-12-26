import { useEffect, useRef, useState } from 'react';
import { localForAll, payNote, sar, shownPrice, usd, vatNote, type LocalOffer } from '../landing/proPrices';
import { ServerError } from '../api';
import { startTrackCheckout } from './billingApi';
import { upgradeAction } from './UpgradeDialog';
import './account.css';
import { ReportProblem } from '../feedback/ReportProblem';
import { href, t } from '../i18n';
import { CloseIcon } from '../shell/PhoneShell';
import { useBigSheet } from '../shell/bigSheet';
import { DialogFrame } from '../shell/dialog';
import { track } from '../seo/track';
import { appErrorText } from '../songs/pageError';

/** The Terms section that says where a downloaded track may be used (landing/legal/terms.*.tsx, "use-by-plan"). */
export const termsUseHref = () => `${href('/terms')}#use-by-plan`;

/**
 * The right-to-use line: the label, the product's own sentence for Free and Pro downloads (the Terms' words, pinned
 * to them by a test) and the link to the Terms section. Shown before the payment (the wall) and after it (TrackYours).
 */
export function RightToUse() {
  return (
    <div className="take-right">
      <span className="take-right-title">{t('account.take.rightTitle')}</span>
      <p>{t('account.take.right')} <a href={termsUseHref()} target="_blank" rel="noopener">{t('account.take.fullTerms')}</a></p>
    </div>
  );
}

/**
 * The download wall on Free when one track can be paid for once: two offers side by side. "Take this track" comes
 * first and is chosen first: one payment (the price the server gave: riyals with VAT inside for a visitor it offers
 * them to, else dollars) for this track's WAV and MP3, for good. "Every track: Pro" is today's offer: choosing it
 * and pressing the button opens the upgrade dialog as before (`onPro`). The one-time payment goes to the payment
 * provider's checkout with the track's id; the server charges exactly the price shown here or refuses
 * (`price_changed`: the prices are read again, `onPriceChanged`). `owned` from the server (paid in another tab):
 * `onOwned` shows "It is yours" instead. On a phone it is the product's sheet from the foot (shell/bigSheet.css); a
 * laptop gets the dialog. It is the one download wall (account/downloadRule.ts): the track, the track fitted to a
 * video, and the parts pack, which stays Pro: taking a track does not include it, and the wall says so (`forParts`:
 * opened from the pack).
 */
export function TakeTrackWall(props: {
  projectId: string; priceUsd: number; local?: LocalOffer | null; proPrices?: { month: number }; trialDays: number; trialUsed?: boolean;
  /** Opened from the parts pack (Pro only): the wall says so, and Pro is chosen first. */
  forParts?: boolean;
  onClose(): void; onPro(): void; onOwned(): void; onPriceChanged?(): void; go?(url: string): void;
}) {
  const [choice, setChoice] = useState<'track' | 'pro'>(props.forParts ? 'pro' : 'track');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const phone = useBigSheet();
  // one helper decides each shown price (riyals for an item the server offers them for, else dollars)
  // one currency for the wall and the Pro dialog behind it: riyals only when each of their prices has them
  const local = localForAll(props.local, ['track', 'pro-month', 'pro-year']);
  const price = shownPrice('track', props.priceUsd, local);
  const riyals = price.currency === 'SAR';
  const amount = riyals ? props.local!.amounts.track! : props.priceUsd;
  const pro = props.proPrices ? shownPrice('pro-month', props.proPrices.month, local) : null;

  useEffect(() => {
    track('wall-shown', { offers: 'track+pro', currency: price.currency, ...(props.forParts ? { from: 'parts' } : {}) });
  }, []);

  const go = props.go ?? ((url: string) => window.location.assign(url));
  const submit = async () => {
    if (choice === 'pro') { track('wall-pro-tap'); props.onPro(); return; }
    setBusy(true);
    setError(null);
    track('take-track-tap', { currency: price.currency });
    try {
      // the price this wall shows: the server charges that or refuses
      const { url } = await startTrackCheckout(props.projectId, { currency: price.currency, amount }, window.location.pathname);
      try { window.sessionStorage.setItem(TAKE_STARTED, props.projectId); } catch { /* no storage: the paid count misses one */ }
      go(url);
    } catch (e) {
      if (e instanceof ServerError && e.code === 'owned') { props.onOwned(); return; }
      if (e instanceof ServerError && (e.code === 'price_changed' || e.code === 'track_off')) props.onPriceChanged?.();
      setError(appErrorText(e));
      setBusy(false);
    }
  };

  return (
    <DialogFrame labelledBy="take-title" className="take-wall" phone={phone} onClose={props.onClose} initial={() => first.current}>
        {phone && <span className="action-sheet-grab" aria-hidden="true" />}
        <div className="modal-head">
          <h2 id="take-title">{t('account.take.title')}</h2>
          <button className="btn btn-ghost btn-icon" aria-label={t('account.upgrade.close')} onClick={props.onClose}>{phone ? <CloseIcon /> : '×'}</button>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="modal-section">
          <p className="muted">{t(props.forParts ? 'account.take.partsLede' : 'account.take.lede')}</p>
          <fieldset className="upgrade-options take-offers">
            <legend>{t('account.take.offers')}</legend>
            <label className="upgrade-option">
              <input ref={first} type="radio" name="take-offer" value="track" checked={choice === 'track'} onChange={() => setChoice('track')} />
              <strong>{t('account.take.track')}</strong>
              <span>{t('account.take.trackHint')}</span>
              <b className="take-price">{t('account.take.once', { price: price.text })}</b>
            </label>
            <label className="upgrade-option">
              <input type="radio" name="take-offer" value="pro" checked={choice === 'pro'} onChange={() => setChoice('pro')} />
              <strong>{t('account.take.pro')}</strong>
              <span>{props.trialUsed ? t('account.take.proHintPaid') : t('account.take.proHint', { count: props.trialDays })}</span>
              {pro && <b className="take-price">{t('account.upgrade.perMonth', { price: pro.text })}</b>}
            </label>
          </fieldset>
          <RightToUse />
          {choice === 'track' && <p className="take-rule">{t('account.take.rule')} {t('account.take.noParts')}</p>}
          {error && <div role="alert" className="err-text">{error} <ReportProblem error={error} /></div>}
          <div className="upgrade-actions row">
            <button type="button" className="btn btn-outline" onClick={props.onClose}>{t('account.upgrade.notNow')}</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? t('account.upgrade.opening') : choice === 'track' ? t('account.take.button', { price: price.text }) : upgradeAction(props.trialDays, props.trialUsed)}
            </button>
          </div>
          <p className="muted upgrade-fine">
            {t('account.take.fine')}{vatNote(local)}{riyals && ` ${payNote()}`}
            {!phone && <> <a href={href('/pricing')} target="_blank" rel="noopener">{t('account.upgrade.pricing')}</a> · <a href={href('/terms')} target="_blank" rel="noopener">{t('account.upgrade.terms')}</a></>}
          </p>
          {phone && (
            <nav className="sheet-links" aria-label={t('account.menu.about')}>
              <a href={href('/pricing')} target="_blank" rel="noopener">{t('account.upgrade.pricing')}</a>
              <a href={href('/terms')} target="_blank" rel="noopener">{t('account.upgrade.terms')}</a>
            </nav>
          )}
        </form>
    </DialogFrame>
  );
}

/** Set when this tab went to pay for a track (its id), so the return counts `take-track-paid` once. */
export const TAKE_STARTED = 'shawarma.takeStarted';

/** "SAR 19" / "$5": a paid amount as the receipts and the "It is yours" badge show it (another currency: its code and the number). */
export const paidText = (currency: string, amount: number): string => (currency === 'SAR' ? sar(amount) : currency === 'USD' ? usd(amount) : `${currency} ${amount}`);
