// "A track made for your next video" (/made-for-you): the by-hand offer, on a plain page. It tests demand, so
// nothing is paid here: the one button opens the contact form with the request filled in, and the form goes the way
// every contact message goes. The page is answered only while the server's switch is on (SHAWARMA_MADE_FOR_YOU=on,
// server/src/http/appStatic.ts FLAG_PAGES); nothing links to it. It names no person: "we" is Shawarma.
import { DocPage, type DocPageProps } from './DocPage';
import { sar } from './proPrices';
import { href, t } from '../i18n';
import './madeForYou.css';

/**
 * The two prices in Saudi riyals, whole riyals. OWNER-CHANGEABLE. They are agreed and paid by hand, so no payment
 * product stands behind them.
 */
export const MADE_FOR_YOU_SAR = { one: 59, three: 149 } as const;

/** The contact form with the request filled in (landing/contactPrefill.ts prefillRequest; nothing personal is in the address). */
export const askHref = () => `${href('/contact')}?request=${encodeURIComponent(t('site.madeForYou.request', { one: sar(MADE_FOR_YOU_SAR.one), three: sar(MADE_FOR_YOU_SAR.three) }))}`;

export function MadeForYou({ links }: DocPageProps) {
  return (
    <DocPage title={t('site.madeForYou.title')} links={links} className="ld-mfy-page">
      <p className="ld-lede">{t('site.madeForYou.lede')}</p>
      <ul className="ld-mfy-points">
        <li>{t('site.madeForYou.point1')}</li>
        <li>{t('site.madeForYou.point2')}</li>
        <li>{t('site.madeForYou.point3')}</li>
        <li>{t('site.madeForYou.point4')}</li>
      </ul>
      <div className="ld-mfy-prices">
        <p className="ld-mfy-price"><span>{t('site.madeForYou.one')}</span><b>{sar(MADE_FOR_YOU_SAR.one)}</b></p>
        <p className="ld-mfy-price"><span>{t('site.madeForYou.three')}</span><b>{sar(MADE_FOR_YOU_SAR.three)}</b></p>
      </div>
      <p className="ld-mfy-action"><a className="ld-pill ld-pill-big" href={askHref()} data-made-ask="">{t('site.madeForYou.ask')}</a></p>
      <p className="ld-fine">{t('site.madeForYou.fine')}</p>
    </DocPage>
  );
}
