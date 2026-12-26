// The track box: "a track before signing up" (landing/tryBox.ts brings it to life on any page that has it). The home page
// shows it empty with a hint and three ideas; the "Made for" pages (made/MadePage.tsx) show it with their own request
// already typed in (`prefill`), so one tap on Make my track makes that page's track.
import { t } from '../i18n';
import { BOX_STYLE_SECONDS, FIRST_IDEAS, surpriseChip, type BoxStyle } from './homeScrollLogic';
import { clipSrc } from './learn/audio';

/** One idea: a tap plays five seconds of its recording (learn/listen.ts) and writes its request into the box (readyTracks.ts). */
function Idea({ idea }: { idea: BoxStyle }) {
  const src = clipSrc(idea.clip);
  const name = t('site.box.styleName', { name: idea.name });
  return src && (
    <button type="button" className="ld-pill hm-idea" data-listen={src} data-listen-seconds={BOX_STYLE_SECONDS} data-name={name} data-style={idea.id} data-style-ask={idea.ask} data-playing="false" aria-label={t('site.home.listen', { name })}>
      <span className="hm-play-tri" aria-hidden="true" /><span>{idea.name}</span>{idea.isNew && <span className="hm-new">{t('site.box.styleNew')}</span>}
    </button>
  );
}

/**
 * `styles` (the home page): the ideas. The first three stand in the box in one row, the others behind "More" with
 * "Surprise me". A second tap on the same idea, its words not edited, makes the track (readyTracks.ts), as the button does.
 * "Surprise me" is a one-tap request (a submit button): its words are one of three requests. The first idea's request is what an
 * empty box makes (`data-try-default`).
 */
export function SongBox({ prefill, placeholder, styles }: { prefill?: string; placeholder?: string; styles?: readonly BoxStyle[] }) {
  const fresh = styles?.find((s) => s.isNew);
  const surprise = surpriseChip();
  return (
    <>
      <div className="ld-prompt-slot" data-try-slot>
        <form className="ld-prompt" data-try noValidate>
          <label className="visually-hidden" htmlFor="try-request">{t('site.box.label')}</label>
          <textarea id="try-request" className="ld-prompt-input" rows={2} maxLength={300} autoCorrect="off" spellCheck={false} enterKeyHint="go" placeholder={placeholder ?? t('site.box.placeholder')} defaultValue={prefill} data-try-prefill={prefill ? '' : undefined} data-try-default={styles?.[0]?.ask} />
          {styles && (
            <div className="hm-pick">
              <div className="hm-ideas" role="group" aria-label={t('site.home.chips')}>{styles.slice(0, FIRST_IDEAS).map((s) => <Idea key={s.id} idea={s} />)}</div>
              <details className="hm-more" data-ideas-more>
                <summary className="ld-pill hm-idea">{t('site.box.more')}</summary>
                <div className="hm-more-panel">
                  <p id="try-styles">{t('site.box.styleHint')}{fresh ? ` ${t('site.box.styleNewLine', { name: fresh.name })}` : ''}</p>
                  <div className="hm-more-ideas" role="group" aria-labelledby="try-styles">
                    {styles.slice(FIRST_IDEAS).map((s) => <Idea key={s.id} idea={s} />)}
                    <button type="submit" className="ld-pill hm-idea" data-try-chip={surprise.id} data-try-asks={JSON.stringify(surprise.asks)}>{surprise.text}</button>
                  </div>
                </div>
              </details>
            </div>
          )}
          <div className="ld-prompt-row">
            <button type="submit" className="ld-make">{t('site.home.makeMine')}</button>
          </div>
          <p className="ld-prompt-error" role="alert" data-try-error />
        </form>
      </div>
      <p className="ld-prompt-note" data-try-note>{t('site.box.note')}</p>
    </>
  );
}
