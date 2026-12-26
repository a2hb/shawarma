// A tool for the visitor's own sound files, in place of a "Made for" page's big player (made/MadePage.tsx, `fileTool`):
// the loop checker, the length changer and the loudness checker. Prerendered: the place to drop a file, what it takes and
// where the file goes (nowhere). filetools/client.ts, loaded only on these pages, reads the file in the browser and fills
// the rest in. Nothing here or there sends the file, its name or its sound: seo/recorder.ts stays off these pages too.
import type { FileToolKind } from '../made/types';
import { t } from '../../i18n';
import { rich } from '../../i18n/rich';
import { clipSrc } from '../learn/audio';
import { LEVELS } from './targets';

/** The files behind "Try an example": the site's own recordings. */
const EXAMPLES: Record<FileToolKind, string[]> = { loop: ['house'], length: ['made-loop-funk'], level: ['made-loop-funk', 'made-loop-afro', 'house'] };

const Radio = ({ name, value, on, children }: { name: string; value: string; on?: boolean; children: string }) => (
  <label className="tl-choice"><input type="radio" name={name} value={value} defaultChecked={on} /><span>{children}</span></label>
);

function LoopPanel() {
  return <>
    <Wave />
    <div className="ft-sliders" dir="ltr">
      <label><span>{t('made.file.start')} <output data-ft-start-out="" /></span><input type="range" min="0" step="0.005" data-ft-start="" /></label>
      <label><span>{t('made.file.end')} <output data-ft-end-out="" /></span><input type="range" min="0" step="0.005" data-ft-end="" /></label>
    </div>
    <fieldset className="tl-pick">
      <legend>{t('made.file.fix')}</legend>
      <div className="tl-choices">
        <Radio name="ft-fix" value="as-is" on>{t('made.file.fix.asIs')}</Radio>
        <Radio name="ft-fix" value="quiet">{t('made.file.fix.quiet')}</Radio>
        <Radio name="ft-fix" value="fade">{t('made.file.fix.fade')}</Radio>
      </div>
    </fieldset>
    <div className="ft-sliders ft-one" data-ft-fade-row="" hidden><label><span>{t('made.file.fadeLength')} <output data-ft-fade-out="" /></span><input type="range" min="5" max="500" step="5" defaultValue="40" data-ft-fade="" /></label></div>
    <figure className="ft-join" dir="ltr">
      <svg viewBox="0 0 200 60" preserveAspectRatio="none" aria-hidden="true"><path className="ft-join-end" data-ft-join-end="" /><path className="ft-join-start" data-ft-join-start="" /></svg>
      <figcaption>{t('made.file.joinPicture')}</figcaption>
    </figure>
    <p className="ft-now" data-ft-now="" role="status" />
    <label className="ft-check" data-ft-intro-row="" hidden><input type="checkbox" data-ft-intro="" /> <span>{t('made.file.keepIntro')}</span></label>
    <Actions second={t('made.file.hearJoin')} play={t('made.file.playLoop')} fine={t('made.file.loopPoints')} />
  </>;
}

function LengthPanel() {
  return <>
    <Wave />
    <div className="ft-length">
      <label className="ft-time"><span>{t('made.file.newLength')}</span><input type="text" inputMode="numeric" defaultValue="1:00" autoComplete="off" dir="ltr" data-ft-target="" /></label>
      <div className="tl-choices" role="group" aria-label={t('made.file.newLength')}>
        {['0:30', '1:00', '2:00', '5:00', '10:00', '60:00'].map((x) => <button key={x} type="button" className="ft-chip" data-ft-set={x}><bdi>{x}</bdi></button>)}
      </div>
    </div>
    <fieldset className="tl-pick">
      <legend>{t('made.file.ending')}</legend>
      <div className="tl-choices">
        <Radio name="ft-ending" value="own" on>{t('made.file.ending.own')}</Radio>
        <Radio name="ft-ending" value="fade">{t('made.file.ending.fade')}</Radio>
      </div>
    </fieldset>
    <div className="ft-pieces" dir="ltr" data-ft-pieces="" aria-hidden="true" />
    <p className="ft-now" data-ft-now="" role="status" />
    <Actions second={t('made.file.hearOneJoin')} play={t('made.file.play')} fine="" />
  </>;
}

function LevelPanel() {
  return <>
    <table className="ft-files" data-private="">
      <thead><tr><th scope="col">{t('made.file.name')}</th><th scope="col">{t('made.file.loudness')}</th><th scope="col">{t('made.file.peak')}</th><th scope="col">{t('made.file.change')}</th></tr></thead>
      <tbody data-ft-files="" />
    </table>
    <fieldset className="tl-pick">
      <legend>{t('made.file.level')}</legend>
      <div className="tl-choices">{LEVELS.map((l, i) => <Radio key={l.lufs} name="ft-level" value={String(l.lufs)} on={i === 0}>{t(l.key)}</Radio>)}</div>
    </fieldset>
    <p className="ft-now" data-ft-now="" role="status" />
    <Actions fine={t('made.file.ceiling')} />
  </>;
}

const Wave = () => (
  <div className="ft-wave" dir="ltr" data-ft-wave="" aria-hidden="true"><div data-ft-bars="" /><i className="ft-region" /><i className="ft-head" /></div>
);

const Actions = ({ play, second, fine }: { play?: string; second?: string; fine: string }) => (
  <div className="uc-actions">
    {play && <button type="button" className="ft-btn" data-ft-play="" data-label={play}>{play}</button>}
    {second && <button type="button" className="ft-btn" data-ft-second="" data-label={second}>{second}</button>}
    <button type="button" className="ld-pill ld-pill-big uc-cta" data-ft-download="">{t('made.file.download')}</button>
    <span className="uc-fine" data-ft-fine="">{fine}</span>
  </div>
);

export function FileTool({ kind }: { kind: FileToolKind }) {
  const many = kind === 'level';
  const examples = EXAMPLES[kind].map(clipSrc).filter(Boolean).join(' ');
  return (
    <div className={`uc-player ft-tool`} data-file-tool={kind}>
      <label className="ft-drop" data-ft-drop="">
        <input type="file" accept="audio/*,.wav,.mp3,.ogg,.oga,.opus,.flac,.m4a" multiple={many} data-ft-input="" />
        <strong>{t(many ? 'made.file.dropMany' : 'made.file.drop')}</strong>
        <span className="ld-pill ld-pill-big uc-cta" aria-hidden="true">{t(many ? 'made.file.chooseMany' : 'made.file.choose')}</span>
        <span className="uc-fine">{t(many ? 'made.file.kindsMany' : 'made.file.kinds')}</span>
      </label>
      {!many && <p className="ft-name" data-ft-name="" data-private="" dir="auto" hidden />}
      <p className="ft-found" data-ft-found="" role="status" />
      <p className="ft-stays">{rich('made.file.stays', { b: (c) => <b>{c}</b> })}</p>
      <p className="ft-example"><button type="button" className="ft-btn" data-ft-example={examples}>{t(many ? 'made.file.exampleMany' : 'made.file.example')}</button></p>
      <noscript><p className="ft-stays">{t('made.file.noScript')}</p></noscript>
      <div className="ft-panel" data-ft-panel="" hidden>
        {kind === 'loop' ? <LoopPanel /> : kind === 'length' ? <LengthPanel /> : <LevelPanel />}
        <p className="ft-make"><a className="uc-open" href="#mf-box" data-ft-make="">{t('made.file.make')}</a></p>
      </div>
    </div>
  );
}
