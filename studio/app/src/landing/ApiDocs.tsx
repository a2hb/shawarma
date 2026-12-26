// /docs/api: the public API reference, in the /developers world (the `agent` world: landing/developers.css). Every
// word comes from developer/apiReference.ts, the same source as its markdown copy (/docs/api.md), so the page and the
// copy cannot differ, and tests keep that source equal to the server's tools. Never names the music engine.
import { API_EXAMPLE, API_EXAMPLE_ANSWER, apiReferenceFor } from '../developer/apiReference';
import { lang, t } from '../i18n';
import { rich } from '../i18n/rich';
import { defaultLinks, type LandingLinks } from './contact';
import { Footer, SiteHeader } from './DocPage';
import { useSite } from './site';
import { Scene } from './worlds';
import './developers.css';

const Lines = ({ text, label }: { text: string; label: string }) => (
  <figure className="ld-codefig"><pre className="ld-code" tabIndex={0} aria-label={label}><code>{text}</code></pre></figure>
);

export function ApiDocs({ links = defaultLinks }: { links?: LandingLinks }) {
  const { comingSoon, signInHref } = useSite();
  const ref = apiReferenceFor(lang());
  return (
    <div className="landing ld-usecase ld-dev ld-theme-agent ld-apidocs">
      <SiteHeader links={links} />
      <section className="uc-hero" aria-labelledby="ad-title">
        <Scene theme="agent" />
        <div className="uc-hero-inner">
          <nav className="ld-crumbs" aria-label={t('made.page.crumbs')}>
            <a href={links.home}>{t('made.page.home')}</a><span aria-hidden="true">/</span>
            <a href={links.developers}>{t('made.dev.crumb')}</a><span aria-hidden="true">/</span>
            <span aria-current="page">{t('made.api.crumb')}</span>
          </nav>
          <p className="ag-kicker"><span>{t('made.dev.kickerMcp')}</span><span>{t('made.api.kickerWeb')}</span></p>
          <h1 id="ad-title" className="uc-title">{rich('made.api.title', { tail: (c) => <span>{c}</span> })}</h1>
          <div className="uc-lede"><p>{ref.intro}</p></div>
          <div className="uc-actions">
            {comingSoon
              ? <a className="ld-pill ld-pill-big uc-cta" href={`${links.home}#notify`}>{t('made.page.notify')}</a>
              : <a className="ld-pill ld-pill-big uc-cta" href={signInHref}>{t('made.dev.getKey')}</a>}
            <a className="uc-open" href={`${links.developers}#setup`}>{t('made.api.setUp')}</a>
          </div>
        </div>
      </section>

      <main className="uc-main ag-main">
        <section className="ag-sec ag-tools" aria-labelledby="ad-doors">
          <h2 id="ad-doors">{t('made.api.doors')}</h2>
          <table>
            <thead><tr><th scope="col">{t('made.api.door')}</th><th scope="col">{t('made.api.address')}</th><th scope="col">{t('made.api.for')}</th></tr></thead>
            <tbody>{ref.doors.map((d) => <tr key={d.name}><td>{d.name}</td><td><code>{d.address}</code></td><td>{d.what}</td></tr>)}</tbody>
          </table>
        </section>

        <section className="ag-sec" aria-labelledby="ad-auth">
          <h2 id="ad-auth">{t('made.api.auth')}</h2>
          <ul className="ad-list">{ref.auth.map((x) => <li key={x}>{x}</li>)}</ul>
          <div className="ag-tools ad-scopes">
            <table>
              <thead><tr><th scope="col">{t('made.api.scope')}</th><th scope="col">{t('made.api.allows')}</th></tr></thead>
              <tbody>{ref.scopes.map((s) => <tr key={s.scope}><td><code>{s.scope}</code></td><td>{s.allows}</td></tr>)}</tbody>
            </table>
          </div>
        </section>

        <section className="ag-sec" aria-labelledby="ad-tools">
          <h2 id="ad-tools">{t('made.api.tools')}</h2>
          <p className="ag-lede">{t('made.api.toolsLede')}</p>
          <div className="ad-tools">
            {ref.tools.map((tool) => (
              <article key={tool.name} className="ag-client ad-tool" id={tool.name} aria-labelledby={`ad-${tool.name}`}>
                <h3 id={`ad-${tool.name}`}><code>{tool.name}</code></h3>
                <p>{tool.what}</p>
                {tool.args.length > 0 ? (
                  <div className="ag-tools ad-args">
                    <table>
                      <thead><tr><th scope="col">{t('made.api.argument')}</th><th scope="col">{t('made.api.type')}</th><th scope="col">{t('made.api.whatItIs')}</th></tr></thead>
                      <tbody>{tool.args.map((a) => (
                        <tr key={a.name}><td><code>{a.name}</code>{a.required ? ` ${t('made.api.required')}` : ''}</td><td>{a.type}</td><td>{a.what}</td></tr>
                      ))}</tbody>
                    </table>
                  </div>
                ) : <p>{t('made.api.noArgs')}</p>}
                <p className="ad-v1">{t('made.api.webApi')} {tool.v1.map((r, i) => <span key={r}>{i > 0 ? ', ' : ''}<bdi dir="ltr"><code>{r}</code></bdi></span>)}</p>
                <p className="ad-plan">{t('made.api.plan', { plan: tool.plan })}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="ag-sec" aria-labelledby="ad-example">
          <h2 id="ad-example">{t('made.api.example')}</h2>
          <div className="ag-clients">
            <article className="ag-client" aria-labelledby="ad-ask">
              <h3 id="ad-ask">{t('made.api.exampleAsk')}</h3>
              <Lines text={API_EXAMPLE} label={t('made.dev.apiRequest')} />
            </article>
            <article className="ag-client" aria-labelledby="ad-answer">
              <h3 id="ad-answer">{t('made.api.answer')}</h3>
              <Lines text={API_EXAMPLE_ANSWER} label={t('made.api.answerLabel')} />
            </article>
          </div>
        </section>

        <section className="ag-sec" aria-labelledby="ad-long">
          <h2 id="ad-long">{t('made.api.long')}</h2>
          <ul className="ad-list">{ref.longWork.map((x) => <li key={x}>{x}</li>)}</ul>
        </section>

        <section className="ag-sec ag-tools" aria-labelledby="ad-plans">
          <h2 id="ad-plans">{t('made.api.plans')}</h2>
          <table>
            <thead><tr><th scope="col">{t('made.dev.tool')}</th><th scope="col">{t('made.dev.payer.free')}</th><th scope="col">{t('made.dev.payer.pro')}</th></tr></thead>
            <tbody>{ref.plans.map((p) => <tr key={p.what}><td>{p.what}</td><td data-plan={t('made.dev.payer.free')}>{p.free}</td><td data-plan={t('made.dev.payer.pro')}>{p.pro}</td></tr>)}</tbody>
          </table>
          <p className="ag-more"><a href={links.pricing}>{t('made.dev.seePricing')}</a></p>
        </section>

        <section className="ag-sec" aria-labelledby="ad-limits">
          <h2 id="ad-limits">{t('made.api.limits')}</h2>
          <ul className="ad-list">{ref.limits.map((x) => <li key={x}>{x}</li>)}</ul>
        </section>

        <section className="uc-end" aria-labelledby="ad-end">
          <h2 id="ad-end">{t('made.api.end')}</h2>
          <p>{t('made.api.endText')}</p>
          <div className="uc-actions ag-end-actions">
            <a className="ld-pill ld-pill-big uc-cta" href={`${links.developers}#setup`}>{t('made.dev.seeSetup')}</a>
          </div>
        </section>
      </main>

      <Footer links={links} />
    </div>
  );
}
