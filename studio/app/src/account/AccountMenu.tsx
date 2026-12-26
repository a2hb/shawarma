// The account at the bottom of the sidebar (hosted mode): who is signed in and their plan. Opens a menu: name and
// email; the plan with its one action (the free trial on Free, with its free replies left; the allowance and the
// next charge on Pro); Account, Manage billing, Help & feedback, Admin (admins only) and Sign out; and small links
// to pricing, privacy and terms. Under the name and plan: the release in a pill.
import { LangSwitch } from '../i18n/LangSwitch';
import { useEffect, useRef, useState } from 'react';
import type { Me } from '../api';
import { defaultLinks } from '../landing/contact';
import { localForAll, readLocal, shownPrice, STUDIO_PATH, TOP_UP_ITEMS, TOP_UPS, type TopUpPack } from '../landing/proPrices';
import { AllowanceMeter } from './AllowanceMeter';
import { type BillingStatus } from './billingApi';
import { upgradeAction } from './UpgradeDialog';
import { billingLine, freeRepliesLine, topUpLeftLine } from './billingCopy';
import './account.css';
import { ReportProblem } from '../feedback/ReportProblem';
import { BUILD } from '../build';
import { href, t } from '../i18n';
import { appErrorText } from '../songs/pageError';
import { menuMove } from '../shell/keys';

type HostedMe = Extract<Me, { mode: 'hosted' }>;

const initial = (s: string) => (s.trim()[0] ?? '?').toUpperCase();

export function Avatar(props: { user: HostedMe['user']; size?: number }) {
  const [broken, setBroken] = useState(false);
  const label = props.user.name ?? props.user.email;
  return props.user.avatarUrl && !broken
    ? <img className="avatar" src={props.user.avatarUrl} alt="" width={props.size ?? 24} height={props.size ?? 24} referrerPolicy="no-referrer" onError={() => setBroken(true)} />
    : <span className="avatar avatar-initial" aria-hidden="true">{initial(label)}</span>;
}


export function AccountMenu(props: {
  me: HostedMe;
  billing: BillingStatus | null;
  onUpgrade(): void;
  onManageBilling(): Promise<void>;
  onSignOut(): Promise<void>;
  /** Opens the Account page (export, sign out everywhere, delete). */
  onAccount(): void;
  /** Called when the panel opens (refresh the allowance). */
  onOpen?(): void;
  /** Settings and the Trash live here in hosted mode (the sidebar's foot holds only the account). */
  onSettings?(): void;
  onTrash?(): void;
  /** Opens the Development page (/development: API keys and agents, developer/DevelopmentPage.tsx). */
  onDevelopment?(): void;
  /** Buys a top-up ($5 or $10) any time on paid Pro. */
  onTopUp?(pack: TopUpPack): void;
  /** The guides, when the menu is where they are reached from (a phone: its My tracks has no sidebar). */
  learnHref?: string;
  /** A laptop's track panel top bar: the picture only (the name and plan are in the menu), the menu opening below it. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<null | 'billing' | 'signout'>(null);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const plan = props.billing?.plan ?? props.me.plan;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    // Escape closes and gives focus back to the account button (audit F9)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const inside = root.current?.contains(document.activeElement);
      setOpen(false);
      if (inside) button.current?.focus();
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
  }, [open]);

  const run = async (kind: 'billing' | 'signout', fn: () => Promise<void>) => {
    setBusy(kind);
    setError(null);
    try { await fn(); } catch (e) { setError(appErrorText(e)); } finally { setBusy(null); }
  };

  const line = props.billing ? billingLine(props.billing) : null;
  const showBilling = props.billing?.hasBillingAccount ?? (plan !== 'free' || (props.billing !== null && props.billing.status !== 'none'));
  // paid Pro (or its trial) changes to Studio in Manage billing (/billing/studio says so and opens it)
  const toStudio = plan === 'pro' && Boolean(props.billing?.hasBillingAccount) && Boolean(props.billing?.planPrices?.studio);
  const name = props.me.user.name ?? props.me.user.email;
  const close = (fn: () => void) => () => { setOpen(false); fn(); };

  return (
    <div className={`account${props.compact ? ' compact' : ''}`} ref={root}>
      {open && (
        <div className="account-panel" role="dialog" aria-label={t('account.title')}
          onKeyDown={(e) => {
            // up and down step through the panel's items, Home and End go to the first and last
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
            const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('.account-item, .account-plan .btn, .account-topup .btn, .account-links a')).filter((x) => !x.hasAttribute('disabled'));
            if (!items.includes(document.activeElement as HTMLElement) && document.activeElement !== e.currentTarget) return;
            e.preventDefault();
            menuMove(items, e.key);
          }}>
          <div className="account-who">
            <Avatar user={props.me.user} size={32} />
            <div className="account-who-text">
              <strong>{name}</strong>
              {props.me.user.name && <span>{props.me.user.email}</span>}
              {props.compact && BUILD.version && <span className="version-pill" title={`Shawarma ${BUILD.id}`}>v{BUILD.version}</span>}
            </div>
          </div>
          <div className="account-plan">
            {plan === 'free' ? <>
              <p className="account-plan-line"><strong>{t('account.menu.freePlan')}</strong> {freeRepliesLine(props.billing ?? props.me.billing) ?? t('account.menu.proAdds')}</p>
              <button type="button" className="btn btn-primary" onClick={close(props.onUpgrade)}>{upgradeAction(props.billing?.trialDays ?? props.me.billing.trialDays, (props.billing ?? props.me.billing).trialUsed)}</button>
            </> : <>
              <p className="account-plan-line"><strong>{plan === 'studio' ? t('account.menu.studioPlan') : props.billing?.trial ? t('account.menu.proTrial') : t('account.menu.proPlan')}</strong>{props.billing?.comp ? t('account.menu.comp') : ''}</p>
              {props.billing && <AllowanceMeter status={props.billing} />}
            </>}
            {/* top-ups on every plan: Free, the trial, Pro and Studio */}
            {props.billing?.canTopUp && props.onTopUp && (
              <div className="account-topup" role="group" aria-label={t('account.menu.topUp')}>
                <span>{t('account.menu.topUp')}</span>
                {TOP_UPS.map((p) => <button key={p.pack} type="button" className="btn btn-outline" onClick={close(() => props.onTopUp!(p.pack))}>{shownPrice(`topup-${p.pack}`, p.price, localForAll(readLocal(props.billing?.local), TOP_UP_ITEMS)).text}</button>)}
              </div>
            )}
            {topUpLeftLine(props.billing) && <p className="account-billing-line">{topUpLeftLine(props.billing)}</p>}
            {line && <p className={`account-billing-line${line.tone === 'alert' ? ' alert' : ''}`}>{line.text}</p>}
          </div>
          {error && <div role="alert" className="err-text account-error">{error} <ReportProblem error={error} /></div>}
          <div className="account-items">
            <button type="button" className="account-item" onClick={close(props.onAccount)}>{t('account.title')}</button>
            {props.onSettings && <button type="button" className="account-item" onClick={close(props.onSettings)}>{t('account.menu.settings')}</button>}
            {props.onTrash && <button type="button" className="account-item" onClick={close(props.onTrash)}>{t('account.menu.trash')}</button>}
            {props.onDevelopment && <button type="button" className="account-item" onClick={close(props.onDevelopment)}>{t('account.menu.development')}</button>}
            {showBilling && (
              <button type="button" className="account-item" disabled={busy !== null} onClick={() => void run('billing', props.onManageBilling)}>
                {busy === 'billing' ? t('account.openingBilling') : t('account.manageBilling')}
              </button>
            )}
            {toStudio && <a className="account-item" href={href(STUDIO_PATH)} onClick={() => setOpen(false)}>{t('account.menu.toStudio')}</a>}
            {props.learnHref && <a className="account-item" href={href(props.learnHref)} target="_blank" rel="noopener" onClick={() => setOpen(false)}>{t('studio.sidebar.learn')}</a>}
            {/* from=app: the contact page fills in the signed-in email; the menu closes behind the new tab */}
            <a className="account-item" href={`${defaultLinks.contact}?from=app`} target="_blank" rel="noopener" onClick={() => setOpen(false)}>{t('account.menu.help')}</a>
            {/* the same page in the other language (i18n/LangSwitch.tsx) */}
            <LangSwitch className="account-item" onSwitch={() => setOpen(false)} />
            {props.me.admin && <a className="account-item" href="/admin">{t('account.menu.admin')}</a>}
          </div>
          <div className="account-items">
            <button type="button" className="account-item" disabled={busy !== null} onClick={() => void run('signout', props.onSignOut)}>
              {busy === 'signout' ? t('account.signingOut') : t('account.menu.signOut')}
            </button>
          </div>
          <nav className="account-links" aria-label={t('account.menu.about')}>
            <a href={href('/pricing')} target="_blank" rel="noopener">{t('account.menu.pricing')}</a>
            <a href={href('/privacy')} target="_blank" rel="noopener">{t('account.menu.privacy')}</a>
            <a href={href('/terms')} target="_blank" rel="noopener">{t('account.menu.terms')}</a>
          </nav>
        </div>
      )}
      <button ref={button} type="button" className="btn btn-ghost account-button" aria-expanded={open} aria-label={t(plan === 'studio' ? 'account.menu.buttonStudio' : plan === 'pro' ? 'account.menu.buttonPro' : 'account.menu.buttonFree', { name })}
        onClick={() => { const next = !open; setOpen(next); if (next) props.onOpen?.(); }}>
        <Avatar user={props.me.user} />
        {!props.compact && <span className="account-id">
          <span className="account-id-row">
            <span className="account-name">{name}</span>
            <span className={`plan-badge${plan !== 'free' ? ' pro' : ''}`}>{plan === 'studio' ? 'Studio' : plan === 'pro' ? (props.billing?.trial ? t('account.menu.proTrial') : 'Pro') : t('account.menu.badgeFree')}</span>
          </span>
          {BUILD.version && <span className="version-pill" title={`Shawarma ${BUILD.id}`}>v{BUILD.version}</span>}
        </span>}
      </button>
    </div>
  );
}
