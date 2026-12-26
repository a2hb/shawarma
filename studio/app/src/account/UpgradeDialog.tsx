import { useRef, useState } from 'react';
import { localForAll, payNote, readLocal, shownPrice, STUDIO_CHANGES_PER_MONTH, vatIncluded, vatNote, yearlySaving, type LocalOffer } from '../landing/proPrices';
import { ServerError } from '../api';
import { startCheckout, trialAction, type BillingInterval, type PaidPlan } from './billingApi';
import './account.css';
import { ReportProblem } from '../feedback/ReportProblem';
import { href, t } from '../i18n';
import { rich } from '../i18n/rich';
import { CloseIcon } from '../shell/PhoneShell';
import { useBigSheet } from '../shell/bigSheet';
import { DialogFrame } from '../shell/dialog';
import { appErrorText } from '../songs/pageError';

/** The other plan's row on a phone points the reading way (mirrored right to left, bigSheet.css). */
const ChevronIcon = () => <svg className="phone-icon ic ic-5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 5l5 5-5 5" /></svg>;

/** The action that opens the upgrade dialog: the trial, or Pro itself for someone who has had the trial. */
export const upgradeAction = (trialDays: number, trialUsed = false) => (trialUsed ? t('account.upgrade.toPro') : trialAction(trialDays));

/**
 * Start Pro's free trial: pick monthly or yearly billing, then go to Polar's checkout, which takes a card
 * and charges it when the trial ends (Polar adds the trial; someone who had one before pays at once).
 * Value first, then the choice, what it costs, the button, and the fine print last. `trialUsed`: our
 * records say this person had the trial (billing status), so the dialog offers Pro from today; Polar can
 * know more (another address, the same card), so the trial wording says it is once per person.
 * `reason`: the Pro feature that opened it, said first (song export). `prices`: the server's (billing status, from plans.ts PRICES); without them the options say only how often.
 * `local`: the server's riyal offer to a visitor in Saudi Arabia (billing status): with a riyal price for everything the
 * dialog shows, all of it is in riyals with "VAT included" and how to pay, and so is the checkout; else dollars. When the
 * server answers that the price shown is no longer charged, `onPriceChanged` reads the prices again.
 * `plan`: the plan it opens on; with `studioPrices` (and `canStudio`) a line switches between Pro and Studio.
 * Studio has no trial: it starts the day it is paid.
 * On a phone it rises from the foot as a sheet (shell/bigSheet.css): the two buttons full width with the main one
 * first, the other plan as a row, Pricing and Terms as two buttons. A laptop keeps the dialog.
 */
export function UpgradeDialog(props: {
  onClose(): void; reason?: string; trialDays: number; trialUsed?: boolean; prices?: { month: number; year: number }; go?(url: string): void;
  plan?: PaidPlan; studioPrices?: { month: number; year: number }; canStudio?: boolean; canPro?: boolean;
  local?: LocalOffer | null; onPriceChanged?(): void;
}) {
  const [plan, setPlan] = useState<PaidPlan>(props.plan ?? 'pro');
  const studio = plan === 'studio';
  const p = studio ? props.studioPrices : props.prices;
  // one currency for the whole dialog, the other plan's line and its prices too: riyals only when every one has them
  const local = localForAll(readLocal(props.local), [...(props.prices && props.canPro !== false ? ['pro-month', 'pro-year'] as const : []),
    ...(props.studioPrices && (studio || props.canStudio) ? ['studio-month', 'studio-year'] as const : [])]);
  const shown = p ? { month: shownPrice(`${plan}-month`, p.month, local), year: shownPrice(`${plan}-year`, p.year, local) } : null;
  // "two months free" compares the two prices: said only when both are in one currency
  const saving = p && shown && shown.month.currency === shown.year.currency
    ? yearlySaving(shown.month.currency === 'SAR' ? { month: local!.amounts[`${plan}-month`]!, year: local!.amounts[`${plan}-year`]! } : p) : null;
  const priceOf: Partial<Record<BillingInterval, string>> = shown
    ? { month: t('account.upgrade.perMonth', { price: shown.month.text }), year: saving ? t('account.upgrade.perYearSaving', { price: shown.year.text, saving }) : t('account.upgrade.perYear', { price: shown.year.text }) }
    : {};
  const [interval, setChoice] = useState<BillingInterval>('month');
  const chosen = shown?.[interval];
  const riyals = chosen?.currency === 'SAR';
  const price = chosen ? `${t(interval === 'year' ? 'account.upgrade.perYear' : 'account.upgrade.perMonth', { price: chosen.text })}${riyals ? vatIncluded() : ''}` : '';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firstOption = useRef<HTMLInputElement>(null);
  const phone = useBigSheet();


  const go = props.go ?? ((url: string) => window.location.assign(url));
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      // the currency of the price this dialog shows for the choice: the server charges that or refuses
      const { url } = await startCheckout(interval, plan, chosen?.currency ?? 'USD');
      go(url);
    } catch (e) {
      // the price shown is not charged any more: read the prices again, so the dialog shows what is
      if (e instanceof ServerError && e.code === 'price_changed') props.onPriceChanged?.();
      setError(appErrorText(e));
      setBusy(false);
    }
  };

  const option = (value: BillingInterval, label: string, hint: string) => (
    <label className="upgrade-option">
      <input ref={value === 'month' ? firstOption : undefined} type="radio" name="upgrade-interval" value={value}
        checked={interval === value} onChange={() => setChoice(value)} />
      <strong>{label}</strong>
      <span>{priceOf[value] ?? hint}</span>
    </label>
  );

  return (
    <DialogFrame labelledBy="upgrade-title" phone={phone} onClose={props.onClose} initial={() => firstOption.current}>
        {phone && <span className="action-sheet-grab" aria-hidden="true" />}
        <div className="modal-head">
          <h2 id="upgrade-title">{studio ? t('account.upgrade.toStudio') : upgradeAction(props.trialDays, props.trialUsed)}</h2>
          <button className="btn btn-ghost btn-icon" aria-label={t('account.upgrade.close')} onClick={props.onClose}>{phone ? <CloseIcon /> : '×'}</button>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="modal-section">
          {props.reason && <p className="upgrade-reason">{props.reason}</p>}
          <p className="muted">{studio ? t('account.upgrade.studioFeatures', { changes: STUDIO_CHANGES_PER_MONTH }) : t('account.upgrade.features')}</p>
          <fieldset className="upgrade-options">
            <legend>{t('account.upgrade.billing')}</legend>
            {option('month', t('account.upgrade.monthly'), t('account.upgrade.monthlyHint'))}
            {option('year', t('account.upgrade.yearly'), t('account.upgrade.yearlyHint'))}
          </fieldset>
          {p && (
            <p className="upgrade-then">
              {studio ? rich('account.upgrade.studioToday', { b: (c) => <strong>{c}</strong>, price })
                : props.trialUsed ? rich('account.upgrade.startsToday', { b: (c) => <strong>{c}</strong>, price })
                : rich('account.upgrade.daysFree', { b: (c) => <strong>{c}</strong>, count: props.trialDays, price })}
              {/* a riyal price: how to pay, in words that hold on every device */}
              {riyals && ` ${payNote()}`}
            </p>
          )}
          {!studio && props.canStudio && props.studioPrices && (
            <button type="button" className="upgrade-switch" onClick={() => setPlan('studio')}>{t('account.upgrade.orStudio', { price: shownPrice('studio-month', props.studioPrices.month, local).text })}{phone && <ChevronIcon />}</button>
          )}
          {studio && props.canPro !== false && <button type="button" className="upgrade-switch" onClick={() => setPlan('pro')}>{t('account.upgrade.orPro')}{phone && <ChevronIcon />}</button>}
          {error && <div role="alert" className="err-text">{error} <ReportProblem error={error} /></div>}
          <div className="upgrade-actions row">
            <button type="button" className="btn btn-outline" onClick={props.onClose}>{t('account.upgrade.notNow')}</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? t('account.upgrade.opening') : t('account.upgrade.continue')}</button>
          </div>
          <p className="muted upgrade-fine">
            {props.trialUsed || studio
              ? t('account.upgrade.cancelAnyTime')
              : t('account.upgrade.chargedAtEnd')}
            {vatNote(local)}{!phone && <> <a href={href('/pricing')} target="_blank" rel="noopener">{t('account.upgrade.pricing')}</a> · <a href={href('/terms')} target="_blank" rel="noopener">{t('account.upgrade.terms')}</a></>}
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
