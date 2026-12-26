// /developers: let your AI agent make music with Shawarma, through the MCP server or the /v1 API. A world of its own
// (the `agent` world: landing/worlds.tsx's scene, landing/developers.css, the --ag-* tokens): an agent's terminal at
// night, with the sample session as the featured block and its drum pattern lighting up step by step. Linked from
// every public page's header and footer. Live (seo/routes.ts, with its questions as FAQPage data). Every setup line
// and tool name matches the server (server/src/agentApi). Never names the music engine.
import { clientsFor, MCP_URL, API_URL, KEY_PLACEHOLDER, payerLabel, toolsFor } from '../developer/setup';
import { lang, t } from '../i18n';
import { byLang } from '../i18n/content';
import { rich } from '../i18n/rich';
import { SessionEn } from './content/developersSession.en';
import { SessionAr } from './content/developersSession.ar';
import { defaultLinks, type LandingLinks } from './contact';
import { Footer, SiteHeader } from './DocPage';
import { C } from './learn/Code';
import { developersFaqFor } from './developersFaq';
import { CREDITS_IN } from './made/types';
import { useSite } from './site';
import { Scene } from './worlds';
import './developers.css';

/** Setup lines as plain text: the guides' code colouring is for music code (it would grey out "//" in a URL). */
const Lines = ({ text, label }: { text: string; label: string }) => (
  <figure className="ld-codefig"><pre className="ld-code" tabIndex={0} aria-label={label}><code>{text}</code></pre></figure>
);


const CURL = `curl ${API_URL}/songs \\\n  -H "Authorization: Bearer ${KEY_PLACEHOLDER}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"description": "calm 20-second intro for a podcast"}'`;

export function Developers({ links = defaultLinks }: { links?: LandingLinks }) {
  const { comingSoon, signInHref } = useSite();
  const clients = clientsFor(lang());
  const keyClients = clients.filter((c) => c.auth === 'key');
  const signInClients = clients.filter((c) => c.auth === 'sign-in');
  const Session = byLang({ en: SessionEn, ar: SessionAr });
  const creditsLine = byLang(CREDITS_IN);
  const cta = comingSoon
    ? <a className="ld-pill ld-pill-big uc-cta" href={`${links.home}#notify`}>{t('made.page.notify')}</a>
    : <a className="ld-pill ld-pill-big uc-cta" href={signInHref}>{t('made.dev.getKey')}</a>;
  return (
    <div className="landing ld-usecase ld-dev ld-theme-agent">
      <SiteHeader links={links} />
      <section className="uc-hero" aria-labelledby="dv-title">
        <Scene theme="agent" />
        <div className="uc-hero-inner">
          <nav className="ld-crumbs" aria-label={t('made.page.crumbs')}><a href={links.home}>{t('made.page.home')}</a><span aria-hidden="true">/</span><span aria-current="page">{t('made.dev.crumb')}</span></nav>
          <p className="ag-kicker"><span>{t('made.dev.kickerMcp')}</span><span>{t('made.dev.kickerApi')}</span></p>
          <h1 id="dv-title" className="uc-title">{rich('made.dev.title', { tail: (c) => <span>{c}</span> })}</h1>
          <div className="uc-lede">
            <p>{t('made.dev.lede')}</p>
          </div>
          <div className="uc-actions">
            {cta}
            <a className="uc-open" href="#setup">{t('made.dev.seeSetup')}</a>
          </div>
          <Session />
        </div>
      </section>

      <main className="uc-main ag-main">
        <section className="ag-sec" aria-labelledby="dv-why">
          <h2 id="dv-why">{rich('made.dev.why', { em: (c) => <em>{c}</em> })}</h2>
          <p className="ag-lede">{t('made.dev.whyText')}</p>
          <ol className="ag-steps">
            <li><h3>{t('made.dev.step1')}</h3><p>{t('made.dev.step1Text')}</p></li>
            <li><h3>{t('made.dev.step2')}</h3><p>{t('made.dev.step2Text')}</p></li>
            <li><h3>{t('made.dev.step3')}</h3><p>{t('made.dev.step3Text')}</p></li>
          </ol>
        </section>

        <section className="ag-sec ag-tools" aria-labelledby="dv-tools">
          <h2 id="dv-tools">{t('made.dev.tools')}</h2>
          <p className="ag-lede">{rich('made.dev.toolsLede', { url: <C>{API_URL}</C>, a: (c) => <a href={links.apiDocs}>{c}</a> })}</p>
          <table>
            <thead><tr><th scope="col">{t('made.dev.tool')}</th><th scope="col">{t('made.dev.does')}</th><th scope="col">{t('made.dev.plan')}</th></tr></thead>
            <tbody>
              {toolsFor(lang()).map((tool) => (
                <tr key={tool.name}><td><code>{tool.name}</code></td><td>{tool.does}</td><td><span className={`ag-pay ag-pay-${tool.pays}`}>{payerLabel(tool.pays)}</span></td></tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="ag-sec" aria-labelledby="dv-modes">
          <h2 id="dv-modes">{t('made.dev.modes')}</h2>
          <div className="ag-modes">
            <div className="ag-mode ag-mode-pro">
              <p className="ag-mode-tag">{t('made.dev.payer.pro')}</p>
              <h3>{t('made.dev.modePro')}</h3>
              <p>{t('made.dev.modeProText')}</p>
            </div>
            <div className="ag-mode">
              <p className="ag-mode-tag">{t('made.dev.payer.free')}</p>
              <h3>{t('made.dev.modeFree')}</h3>
              <p>{t('made.dev.modeFreeText')}</p>
            </div>
          </div>
          <p className="ag-more"><a href={links.pricing}>{t('made.dev.seePricing')}</a></p>
        </section>

        <section className="ag-sec" id="setup" aria-labelledby="dv-setup">
          <h2 id="dv-setup">{t('made.dev.setup')}</h2>
          <h3 className="ag-sub">{t('made.dev.oneLine')}</h3>
          <p className="ag-lede">{rich('made.dev.oneLineText', { a: (c) => <a href="/skill.md">{c}</a> })}</p>
          <div className="ag-installs">
            {clients.filter((c) => c.install).map((c) => (
              <article key={c.id} className="ag-client" aria-labelledby={`dv-in-${c.id}`}>
                <h4 id={`dv-in-${c.id}`}>{c.name}</h4>
                <Lines text={c.install!} label={t('made.page.setupOf', { name: c.name })} />
                <p>{c.after}</p>
              </article>
            ))}
          </div>
          <h3 className="ag-sub">{t('made.dev.withKey')}</h3>
          <p className="ag-lede">{rich('made.dev.setupLede', { url: <C>{MCP_URL}</C>, key: <C>{KEY_PLACEHOLDER}</C> })}</p>
          <div className="ag-clients">
            {keyClients.map((c) => (
              <article key={c.id} className="ag-client" aria-labelledby={`dv-${c.id}`}>
                <h3 id={`dv-${c.id}`}>{c.name}</h3>
                <p>{c.where}</p>
                <Lines text={c.snippet!(KEY_PLACEHOLDER)} label={t('made.page.setupOf', { name: c.name })} />
              </article>
            ))}
            {signInClients.map((c) => (
              <article key={c.id} className="ag-client" aria-labelledby={`dv-${c.id}`}>
                <h3 id={`dv-${c.id}`}>{c.name}</h3>
                <p>{c.where}</p>
                <ol>{c.steps!.map((s) => <li key={s}>{s}</li>)}</ol>
              </article>
            ))}
            <article className="ag-client" aria-labelledby="dv-api">
              <h3 id="dv-api">{t('made.dev.ownCode')}</h3>
              <p>{t('made.dev.ownCodeText')}</p>
              <Lines text={CURL} label={t('made.dev.apiRequest')} />
            </article>
          </div>
        </section>

        <section className="ag-sec ld-faq ag-faq" aria-labelledby="dv-faq">
          <h2 id="dv-faq">{t('made.page.questions')}</h2>
          <dl>
            {developersFaqFor(lang()).map((f) => (
              <div key={f.q}><dt>{f.q}</dt><dd>{f.a}{f.a.includes(creditsLine) && <> <a href={`${links.terms}#sound-credits`}>{t('made.dev.soundCredits')}</a></>}</dd></div>
            ))}
          </dl>
        </section>

        <section className="uc-end" aria-labelledby="dv-end">
          <h2 id="dv-end">{t('made.dev.end')}</h2>
          <p>{t('made.dev.endText')}</p>
          <div className="uc-actions ag-end-actions">
            {cta}
            <a className="uc-open" href={links.pricing}>{t('made.dev.seePricing')}</a>
          </div>
        </section>
      </main>

      <Footer links={links} />
    </div>
  );
}
