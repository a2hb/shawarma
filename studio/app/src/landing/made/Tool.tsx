// A "Made for" page's small tool (made/tools.ts), in place of the big player: two groups of real radio buttons, the
// pair's recording on the world's Listen button (learn/listen.ts plays it), the pair's chords or 16-step beat, and
// "Make a track from this", a link to the song box that made/toolClient.ts turns into "put this pair's request in the
// box". Prerendered: with no script the first pair still plays and the link still leads to the box (its request is
// the first pair's). Every pair's words and recording are in the page as JSON for made/toolClient.ts.
import type { CSSProperties } from 'react';
import { lang, t } from '../../i18n';
import { clipSrc } from '../learn/audio';
import { comboOf, toolFor, type MadeTool, type ToolCombo } from './tools';
import { toolTiming, type ToolPairData } from './toolClient';

const cssVars = (v: Record<string, string | number>) => v as CSSProperties;

export function toolData(tool: MadeTool): ToolPairData[] {
  return tool.combos.map((c) => ({ pick: c.pick, key: c.key, name: c.name, sound: c.sound, bpm: c.bpm, request: c.request, src: clipSrc(c.key), chords: c.chords, steps: c.steps }));
}

export function ChordCells({ chords }: { chords: NonNullable<ToolCombo['chords']> }) {
  return <>{chords.map((c, i) => <li key={i} style={cssVars({ '--n': i })}><b data-tool-chord="">{c.name}</b><span>{c.numeral}</span></li>)}</>;
}

export function StepRows({ steps }: { steps: NonNullable<ToolCombo['steps']> }) {
  return <>{steps.map((r) => (
    <div key={r.name} className="tl-row">
      <b>{r.name}</b>
      {r.steps.map((on, i) => <span key={i} className={on ? 'tl-pad tl-on' : 'tl-pad'} style={cssVars({ '--s': i })} />)}
    </div>
  ))}</>;
}

export function Tool({ tool: english }: { tool: MadeTool }) {
  const tool = toolFor(english, lang());
  const first = comboOf(tool, ...tool.first);
  const src = clipSrc(first.key);
  // inside a <script> block: "<" written as <, so no "</script>" can end it early
  const json = JSON.stringify(toolData(tool)).replace(/</g, '\\u003c');
  return (
    <div className={`uc-player tl-tool tl-${tool.kind}`} data-tool={tool.kind} style={cssVars(toolTiming(first.bpm))}>
      <p className="tl-heading">{tool.heading}</p>
      <div className="tl-picks">
        {tool.groups.map((g, gi) => (
          <fieldset key={g.id} className="tl-pick">
            <legend>{g.label}</legend>
            <div className="tl-choices">
              {g.choices.map((c) => (
                <label key={c.id} className="tl-choice">
                  <input type="radio" name={`tool-${g.id}`} value={c.id} defaultChecked={c.id === tool.first[gi]} />
                  <span>{c.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
      <div className="tl-now">
        {src && <button type="button" className="uc-play" data-tool-play="" data-listen={src} data-name={first.name} aria-label={t('made.tool.listen', { name: first.name })} />}
        <div aria-live="polite">
          <p className="uc-song-name" data-tool-name="">{first.name}</p>
          <p className="uc-song-sound" data-tool-sound="">{first.sound}</p>
        </div>
      </div>
      {first.chords
        ? <ol className="tl-chord-row" data-tool-chords="" aria-label={t('made.tool.chords')}><ChordCells chords={first.chords} /></ol>
        : <div className="tl-steps" data-tool-steps="" aria-label={t('made.tool.steps')} role="img"><StepRows steps={first.steps ?? []} /></div>}
      <div className="uc-actions">
        <a className="ld-pill ld-pill-big uc-cta" href="#mf-box" data-tool-make="">{t('made.tool.make')}</a>
        <span className="uc-fine">{t('made.tool.noSignUp')}</span>
      </div>
      <script type="application/json" data-tool-data="" dangerouslySetInnerHTML={{ __html: json }} />
    </div>
  );
}
