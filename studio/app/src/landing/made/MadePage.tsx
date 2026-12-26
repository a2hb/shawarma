// The one template of the "Made for" pages (made/types.ts, made/pages.ts), each in its own world (landing/worlds.tsx,
// landing/worlds.css, chosen by the page's `theme`): the scene behind a big title, the first song in the world's big
// player, the other songs as smaller cards (on the Suno page, the three as the story of one song, then a plain side
// by side), what to ask for and why it fits, questions, and the home page's song box with this page's request already
// typed in. Prerendered (seo/render.tsx); seo/client.ts wires the box and the Listen buttons as on the home page.
// Every page links to a few related ones, to the list of them all and to the guides.
import { BADGE_ALT, BADGE_SIZE, BADGE_THEMES, badgeFile } from '@shawarma/shared';
import { byLang } from '../../i18n/content';
import { href, lang, t } from '../../i18n';
import { rich } from '../../i18n/rich';
import { defaultLinks, type LandingLinks } from '../contact';
import { Footer, SiteHeader } from '../DocPage';
import { LIST_PATH, relatedPaths } from '../footerLinks';
import { HaveAccount } from '../Landing';
import { SongBox } from '../SongBox';
import { useSite } from '../site';
import { CLIP_FILES, clipSrc } from '../learn/audio';
import { Code } from '../learn/Code';
import { songBpm, songParts } from '../songParts';
import { FeaturedPlayer, Scene, SongCard } from '../worlds';
import { madePagesFor } from './pages';
import { CREDITS_IN, type MadeFor } from './types';
import { FileTool } from '../filetools/FileTool';
import { Tool } from './Tool';
import { songView } from './view';

/** A few pages to go on to (footerLinks.ts relatedPaths), each with its line. */
export function madeLinks(path: string): { href: string; name: string; blurb: string }[] {
  const all = new Map([
    ...madePagesFor(lang()).map((p) => ({ href: href(p.path), name: p.name, blurb: p.blurb })),
    { href: href('/table'), name: t('table.name'), blurb: t('site.home.nightText') },
  ].map((l) => [l.href, l]));
  return relatedPaths(path).map((h) => all.get(h)!);
}

/** The id of the n-th row or table of its kind: mf-more, mf-more-2, ... */
const nth = (id: string, n: number) => (n ? `${id}-${n + 1}` : id);

export function MadePage({ page: p, links = defaultLinks }: { page: MadeFor; links?: LandingLinks }) {
  const { comingSoon, signInHref } = useSite();
  const songs = p.songs.map(songView);
  const first = songs[0];
  // a tool takes the big player's place, so every song is a card under it
  const rest = p.tool || p.fileTool ? songs : songs.slice(1);
  const story = p.theme === 'brand';
  const lead = p.h1.slice(0, p.h1.length - p.h1Tail.length).trimEnd();
  const creditsLine = byLang(CREDITS_IN);
  const credits = [...p.faq.map((f) => f.a), ...p.points.items.map((i) => i.text)].some((x) => x.includes(creditsLine));
  const card = (s: typeof first, step?: number) => (
    <SongCard key={s.key} song={{ name: s.name, sound: s.sound, src: clipSrc(s.clip) }} emoji={s.emoji} ask={s.ask} open={comingSoon ? null : s.open} step={step} />
  );
  return (
    <div className={`landing ld-usecase ld-made ld-theme-${p.theme}`}>
      <SiteHeader links={links} />
      <section className="uc-hero" aria-labelledby="mf-title">
        <Scene theme={p.theme} />
        <div className="uc-hero-inner">
          <nav className="ld-crumbs" aria-label={t('made.page.crumbs')}><a href={links.home}>{t('made.page.home')}</a><span aria-hidden="true">/</span><span aria-current="page">{p.name}</span></nav>
          <h1 id="mf-title" className="uc-title">{lead} <span>{p.h1Tail}</span></h1>
          {p.intro.length > 0 && <div className="uc-lede">{p.intro.map((t) => <p key={t}>{t}</p>)}</div>}
          {p.facts && <>
            <ul className="mf-facts" aria-label={p.facts.label}>
              {p.facts.items.map((f) => <li key={f.tag}><b>{f.tag}</b><strong>{f.head}</strong><span>{f.text}</span></li>)}
            </ul>
            <p className="mf-checked">{p.facts.checked}</p>
          </>}

          {p.fileTool ? <FileTool kind={p.fileTool} /> : p.tool ? <Tool tool={p.tool} /> : story ? (
            <section className="mf-story-sec" aria-labelledby="mf-songs">
              <h2 id="mf-songs">{p.songsHeading}</h2>
              <ol className="mf-story">{songs.map((s, i) => card(s, i + 1))}</ol>
              {!comingSoon && <p className="mf-story-cta"><a className="ld-pill ld-pill-big uc-cta" href="#mf-box">{t('made.page.makeYours')}</a></p>}
            </section>
          ) : first && (
            <FeaturedPlayer theme={p.theme} song={{ name: first.name, sound: first.sound, src: clipSrc(first.clip), code: first.code, seconds: CLIP_FILES[first.clip]?.seconds, bpm: songBpm(first.code) }} parts={songParts(first.code)}>
              {!comingSoon && (
                <div className="uc-actions">
                  {p.door && <a className="ld-pill ld-pill-big uc-cta" href={href(p.door.href)}>{p.door.text}</a>}
                  <a className={p.door ? 'uc-open' : 'ld-pill ld-pill-big uc-cta'} href="#mf-box">{t('made.page.makeYours')}</a>
                  <a className="uc-open" href={first.open}>{t('made.page.openFirst')}</a>
                </div>
              )}
            </FeaturedPlayer>
          )}
        </div>
      </section>

      <main className="uc-main mf-main">
        {!story && rest.length > 0 && (
          <section className="mf-songs-sec" aria-labelledby="mf-songs">
            <h2 id="mf-songs">{p.songsHeading}</h2>
            <ul className="mf-songs">{rest.map((s) => card(s))}</ul>
          </section>
        )}

        {p.sections?.map((sec) => (
          <section key={sec.id} className="mf-sec" aria-labelledby={sec.id}>
            <h2 id={sec.id}>{sec.heading}</h2>
            {sec.text && <p className="mf-sub">{sec.text}</p>}
            {sec.cards && (
              <div className="mf-cards">
                {sec.cards.map((c) => (
                  <article key={c.title} className="mf-card" aria-labelledby={`${sec.id}-${c.title.replace(/\W+/g, '-').toLowerCase()}`}>
                    <h3 id={`${sec.id}-${c.title.replace(/\W+/g, '-').toLowerCase()}`}>{c.title}</h3>
                    <p>{c.text}</p>
                    {c.badge && <div className="mf-badges">{BADGE_THEMES.map((b) => <img key={b} src={`/brand/${badgeFile(b)}`} alt={BADGE_ALT} width={BADGE_SIZE.width} height={BADGE_SIZE.height} loading="lazy" />)}</div>}
                    {c.lines && <pre className="ld-code mf-lines" tabIndex={0} aria-label={t('made.page.setupOf', { name: c.title })}><code>{c.lines}</code></pre>}
                    {c.steps && <ol>{c.steps.map((st) => <li key={st}>{st}</li>)}</ol>}
                  </article>
                ))}
              </div>
            )}
            {sec.table && (
              <table className="mf-table mf-plain">
                <thead><tr>{sec.table.head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
                <tbody>{sec.table.rows.map((r) => <tr key={r[0]}>{r.map((cell, i) => <td key={i} data-who={sec.table!.head[i]}>{i === 0 ? <code>{cell}</code> : cell}</td>)}</tr>)}</tbody>
              </table>
            )}
            {sec.link && <p className="mf-sec-link"><a href={/^\/(?!game\/)/.test(sec.link.href) ? href(sec.link.href) : sec.link.href}>{sec.link.text}</a></p>}
          </section>
        ))}

        {p.compare?.map((c, n) => (
          <section key={c.them} className="mf-compare" aria-labelledby={nth('mf-compare', n)}>
            <h2 id={nth('mf-compare', n)}>{c.heading}</h2>
            {c.text && <p className="mf-sub">{c.text}</p>}
            <table className="mf-table">
              <thead><tr><th scope="col"><span className="visually-hidden">{t('made.page.compareWhat')}</span></th><th scope="col">{c.them}</th><th scope="col" className="mf-us">{c.us}</th></tr></thead>
              <tbody>{c.rows.map((r) => (
                <tr key={r.what}><th scope="row">{r.what}</th><td data-who={c.them}>{r.them}{r.since && <span className="mf-since">{r.since}</span>}</td><td className="mf-us" data-who={c.us}>{r.us}</td></tr>
              ))}</tbody>
            </table>
            {c.checked && <p className="mf-checked">{c.checked}</p>}
            {c.link && <p className="mf-sec-link"><a href={c.link.href}>{c.link.text}</a></p>}
          </section>
        ))}

        {p.more?.map((m, n) => (
          <section key={m.heading} className="mf-songs-sec mf-more" aria-labelledby={nth('mf-more', n)}>
            <h2 id={nth('mf-more', n)}>{m.heading}</h2>
            {m.text && <p className="mf-sub">{m.text}</p>}
            <ul className="mf-songs">{m.songs.map(songView).map((s) => card(s))}</ul>
          </section>
        ))}

        <div className="uc-grid">
          <section aria-labelledby="mf-asks">
            <h2 id="mf-asks">{rich('made.page.asksHeading', { em: (c) => <em>{c}</em> })}</h2>
            <p className="mf-sub">{t('made.page.asksText')}</p>
            <ul className="uc-asks">{p.asks.map((a) => <li key={a}><span>{t('made.page.you')}</span>{a}</li>)}</ul>
          </section>
          <section aria-labelledby="mf-points">
            <h2 id="mf-points">{p.points.heading}</h2>
            <ul className={p.points.steps ? 'uc-tips mf-points mf-steps' : 'uc-tips mf-points'}>
              {p.points.items.map((i, n) => (
                <li key={i.title}>
                  <span aria-hidden="true">{p.points.steps ? n + 1 : i.icon}</span>
                  <div><h3>{i.title}</h3><p>{i.text}</p></div>
                </li>
              ))}
            </ul>
          </section>
        </div>

        {first && (
          <details className="uc-code">
            <summary>{t('made.page.seeCode', { name: first.name })}</summary>
            <div><Code code={first.code.trimEnd()} label={t('made.page.codeOf', { name: first.name })} open={false} /></div>
          </details>
        )}

        <section className="mf-faq" aria-labelledby="mf-faq">
          <h2 id="mf-faq">{t('made.page.questions')}</h2>
          <dl>{p.faq.map((f) => <div key={f.q}><dt>{f.q}</dt><dd>{f.a}</dd></div>)}</dl>
          {credits && <p className="mf-credits">{rich('made.page.credits', { a: (c) => <a href={`${links.terms}#sound-credits`}>{c}</a> })}</p>}
        </section>

        <section className="uc-end mf-end" id="mf-box" aria-labelledby="mf-end">
          <h2 id="mf-end">{p.box.heading}</h2>
          {comingSoon ? <>
            <p>{t('made.page.opensSoon')}</p>
            <a className="ld-pill ld-pill-big uc-cta" href={`${links.home}#notify`}>{t('made.page.notify')}</a>
          </> : <>
            <p>{p.box.text}</p>
            <div className="mf-box">
              <SongBox prefill={p.box.request} />
              <HaveAccount signInHref={signInHref} links={links} />
            </div>
          </>}
        </section>

        <nav className="ld-sec mf-others" aria-labelledby="mf-others">
          <h2 id="mf-others">{t('made.page.more')}</h2>
          <ul>
            {madeLinks(p.path).map((l) => <li key={l.href}><a href={l.href}>{l.name}</a><span>{l.blurb}</span></li>)}
            <li><a href={href(LIST_PATH)}>{t('site.list.title')}</a><span>{t('site.list.lede')}</span></li>
            <li><a href={links.learn}>{t('made.page.learn')}</a><span>{t('made.page.learnBlurb')}</span></li>
          </ul>
        </nav>
      </main>
      <Footer links={links} />
    </div>
  );
}
