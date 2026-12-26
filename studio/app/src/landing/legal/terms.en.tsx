// The Terms page in English (landing/Terms.tsx picks the page's language; terms.ar.tsx follows in Phase 3).
// The prices, the trial and the operator come in as props, so every language says the same.
import { RIGHTS_AI, RIGHTS_AI_LIMITS, RIGHTS_KEPT, RIGHTS_OWN, RIGHTS_TERMS, soundCreditsFor } from '@shawarma/shared';
import type { LegalProps } from './types';
import { ContactLink } from '../DocPage';

export const termsEn = {
  title: 'Terms',
  Body: ({ links, operator, pricing, month, year, studioMonth, studioYear, trialDays, freeExportDays, freeMp3s }: LegalProps & { pricing: string; month: string; year: string; studioMonth: string; studioYear: string; trialDays: number; freeExportDays: number; freeMp3s: number }) => <>
    <p>These terms are the agreement between you and {operator}, who runs Shawarma (“Shawarma”, “we”). By signing in you agree to them. Questions go through <ContactLink href={links?.contact} />.</p>

    <h2>Who can use it</h2>
    <p>You must be at least 18. You sign in with a Google account or with a code we email to you; either way your account is your email address. If you lose access to your Google account, sign in with a code sent to the same address. If you lose access to the address too, write to us from another one and we will help where we can confirm the account is yours. One account per person; keep your sign-in to yourself.</p>

    <h2>Your tracks are yours</h2>
    <p>{RIGHTS_OWN.en} You give us permission to store and process them only to run the service for you (saving versions, playing and checking tracks, making them ready to download, and sending your requests to the assistant). We do not claim any ownership and do not use your tracks for anything else.</p>

    <h2 id="use-by-plan">Where you may use your tracks</h2>
    <p>Owning your tracks does not change by plan. What the plan decides is where you may use the audio you make with Shawarma (downloads, videos and shared links), because it is built from the built-in sounds and Shawarma’s service:</p>
    <ul>
      <li><strong>{RIGHTS_TERMS.free.en.label}</strong>{` ${RIGHTS_TERMS.free.en.text}`}</li>
      <li><strong>{RIGHTS_TERMS.pro.en.label}</strong>{` ${RIGHTS_TERMS.pro.en.text}`}</li>
      <li><strong>{RIGHTS_TERMS.studio.en.label}</strong>{` ${RIGHTS_TERMS.studio.en.text}`}</li>
      <li><strong>{RIGHTS_TERMS.track.en.label}</strong>{` ${RIGHTS_TERMS.track.en.text}`}</li>
    </ul>
    <p>{RIGHTS_KEPT.en}</p>
    <p id="loop-packs">The free monthly loops may be used in your own tracks, videos and other work, but may not be sold or shared again as loops or as a loop pack.</p>

    <h2>What the assistant writes</h2>
    <p>{RIGHTS_AI.en} You may use what it writes for any purpose, including commercially, and we claim no ownership of it. {RIGHTS_AI_LIMITS.en}, and it can be wrong or break your track. A finished change is kept by itself; Undo brings the earlier version back, and every version is kept.</p>

    <h2>Acceptable use</h2>
    <ul>
      <li>Nothing illegal, and nothing that harms or harasses other people.</li>
      <li>Only upload sounds you have the right to use. Don’t upload samples that infringe someone else’s rights.</li>
      <li>Don’t abuse the assistant: no automated scripts, no getting around the monthly limit, no using it for things unrelated to making music in Shawarma.</li>
      <li>Don’t try to break out of the sandbox that runs tracks, reach other people’s data, or overload or attack the service.</li>
    </ul>
    <p>We may suspend or close an account that breaks these rules. Where we can, we will tell you why first and let you download your tracks.</p>

    <h2>Plans and payments</h2>
    <p>The free plan includes the editor, sounds, sharing, the video for TikTok and {freeMp3s} downloads of a track as an MP3 file each calendar month, with limits on projects and storage. Each MP3 made on the free plan names Shawarma in the file’s information. Pro adds the assistant, downloading every track as WAV and MP3, more projects and more storage, for {month} a month or {year} a year. Studio adds three times Pro’s monthly assistant use, more projects and storage, and the wider use above, for {studioMonth} a month or {studioYear} a year (current prices on the <a href={pricing}>pricing page</a>). Payments are handled by Polar, the merchant of record: Polar sells you the subscription, charges your card, and handles tax and invoices. Prices exclude VAT where it applies; Polar adds it at checkout.</p>
    <ul>
      <li><strong>Trial.</strong> Pro starts with a {trialDays}-day free trial, once per person. You add a card at checkout; it is charged when the trial ends (the monthly or yearly price you picked) unless you cancel before then, in which case you pay nothing.</li>
      <li><strong>Studio</strong> has no free trial: it starts, and is charged, when you buy it. Changing from Pro to Studio in Manage billing charges only the difference for the rest of the period.</li>
      <li><strong>Top-ups.</strong> On any plan, also the free one, you can buy more assistant use with one payment. It is used after what your plan includes, and it stays on your account until you use it, also when your plan changes or ends.</li>
      <li><strong>Renewal.</strong> Pro and Studio renew automatically every month or year until you cancel.</li>
      <li><strong>Cancelling.</strong> Cancel any time from Manage billing in the app. It takes effect at the end of the period you paid for; you keep your plan until then and are not charged again.</li>
      <li><strong>Refunds.</strong> Refunds follow Polar’s refund policy. We also look at requests case by case: send one through <ContactLink href={links?.contact} />.</li>
      <li><strong>Price changes</strong> apply from your next renewal, and we tell you in the app before then.</li>
    </ul>

    <h2>Monthly limit and fair use</h2>
    <p>Pro and Studio include a monthly limit of assistant use (the trial a smaller one). When you reach it, the editor, playback and downloads keep working; the assistant waits until the limit resets with your next billing month, or you buy a top-up. To keep the service running for everyone, the assistant may pause for a day when overall use is very high. If you had more projects or files than your plan keeps, they stay; you just can’t add more until you are under the limit. The free downloads are counted per person, not per account, and downloads through the API or an AI agent count too. On the free plan, files made for download (videos, and those MP3s) are kept for {freeExportDays} days and then deleted; your tracks are never deleted, and you can make them again at any time.</p>

    <h2>Changes to the service, and ending it</h2>
    <p>We may change, add or remove features. You can stop using Shawarma and delete your account at any time from Account in the app. If we ever shut the service down, we will give at least 30 days’ notice in the app so you can save your tracks, and refund any unused prepaid time.</p>

    <h2>No guarantees</h2>
    <p>Shawarma is provided as it is, without warranties of any kind, to the extent the law allows. Keep your own copies of work that matters to you (Export my data and audio downloads make that easy). Our total liability to you for anything related to the service is limited to what you paid us in the 12 months before the claim, and we are not liable for indirect losses such as lost profits or lost work, except where the law does not allow such limits.</p>

    <h2 id="sound-credits">Sound credits</h2>
    <p>The built-in sounds are recordings and instruments made by other people and shared under their own licences. Shawarma uses them unchanged, unless the credit says otherwise; to load faster, many play from smaller, compressed copies:</p>
    <ul>
      {soundCreditsFor('hosted').map((c) => (
        <li key={c.title}>
          <a href={c.sourceUrl} rel="noreferrer">{c.title}</a> by {c.author}, {c.licenceUrl ? <a href={c.licenceUrl} rel="noreferrer">{c.licence}</a> : c.licence}.
        </li>
      ))}
    </ul>

    <h2>Law</h2>
    <p>These terms are governed by the laws of the country where {operator} is established, and its courts have jurisdiction, except where the law of your country gives you rights that cannot be taken away.</p>

    <h2>Changes to these terms</h2>
    <p>If these terms change in a way that matters, we will tell you in the app before the change takes effect. Using Shawarma after that means you accept the new terms; if you don’t, you can cancel and delete your account.</p>
  </>,
};
