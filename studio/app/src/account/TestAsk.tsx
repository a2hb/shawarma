// The one card of a named test's end (server: operator/namedTests.ts): on the end day and for 3 days after, over the
// chat box, which stays usable. "Pro" here is the test's plan (Pro or Studio). Keep Pro opens the normal checkout,
// paid from today (the test was the free time: the server gives a member no second free week); Go back to Free puts
// the card away for good. Nothing is charged without the person's own checkout. The card's shape is the weekly limit
// card's (chat.css .chat-limit).
import { useEffect, useState } from 'react';
import { ServerError } from '../api';
import { track } from '../seo/track';
import { sendTestEvent, startCheckout } from './billingApi';
import type { TestAskCopy } from './billingCopy';
import { appErrorText } from '../songs/pageError';

/** Counted once per page load each: the banner and the card are drawn again on every change of the app. */
const counted = new Set<string>();
const once = (what: string, fn: () => void) => { if (counted.has(what)) return; counted.add(what); fn(); };

/** The test's banner is on screen (Umami only: no name, no date, nothing personal). */
export const noteTestBanner = () => once('banner', () => track('test-banner-shown'));
/** The ask card is on screen: counted with Umami, and the server keeps "saw the ask" for the owner's numbers. */
export const noteTestAsk = () => once('ask', () => { track('test-ask-shown'); void sendTestEvent('ask_seen'); });

export function TestAsk(props: { copy: TestAskCopy; onPriceChanged?(): void; onAnswered(): void; go?(url: string): void;
  /** "Later": the card goes for this visit; it is back at the next one, until the ask's days end. Nothing is stored. */
  onLater?(): void }) {
  const [busy, setBusy] = useState(false);
  const [gone, setGone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { noteTestAsk(); }, []);
  if (gone) return null;
  const go = props.go ?? ((url: string) => window.location.assign(url));
  const keep = async () => {
    setBusy(true);
    setError(null);
    track('test-keep-pro');
    void sendTestEvent('keep_pro');
    try {
      // the currency of the price this card shows: the server charges that or refuses
      const { url } = await startCheckout('month', props.copy.plan, props.copy.currency);
      go(url);
    } catch (e) {
      if (e instanceof ServerError && e.code === 'price_changed') props.onPriceChanged?.();
      setError(appErrorText(e));
      setBusy(false);
    }
  };
  const back = async () => {
    setGone(true);
    track('test-back-to-free');
    await sendTestEvent('back_to_free');
    props.onAnswered();
  };
  return (
    <div className="chat-limit free-limit test-ask" role="status" data-testid="test-ask">
      <p><strong>{props.copy.lead}</strong> {props.copy.body}</p>
      {error && <p className="test-ask-error" role="alert">{error}</p>}
      <div className="ask-foot">
        <div className="limit-actions">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void keep()}>{props.copy.keep}</button>
          <button type="button" className="btn btn-outline" disabled={busy} onClick={() => void back()}>{props.copy.back}</button>
        </div>
        {props.onLater && <p className="test-ask-later"><button type="button" className="link-button" disabled={busy} onClick={() => { track('test-ask-later'); props.onLater!(); }}>{props.copy.later}</button></p>}
      </div>
    </div>
  );
}
