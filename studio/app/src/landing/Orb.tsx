// The home page's orb: a track drawn from its own notes, one ring for each part, whose edge says how much of it
// plays. The drawing and its controls stand in the page as the server writes it; landing/orbPlay.ts plays it. Three
// ways to the same thing: a tap (or the round button) plays and stops, the three levels are a radio group, and the
// edge can be pulled. The rules are orbLogic.ts.
import { t } from '../i18n';
import { LEVELS, ROAD, ringsSvg } from './orbLogic';

const PART_WORD = { pad: 'chords', lead: 'melody', low: 'bass', drums: 'drums' } as const;
type RoadPart = keyof typeof PART_WORD;
/** The word for one of the example's parts. */
export const partWord = (id: string) => t(`site.orb.part.${PART_WORD[id as RoadPart]}`);

export function Orb() {
  const name = t('site.orb.name');
  return (
    <div className="hm-orb" data-orb="" data-taps-ok="" data-on="false" data-level="0">
      <span className="hm-orb-rest" aria-hidden="true" />
      <span className="hm-orb-core" aria-hidden="true" />
      <svg viewBox="0 0 1000 1000" aria-hidden="true">
        <g data-orb-rings dangerouslySetInnerHTML={{ __html: ringsSvg(ROAD) }} />
        <line className="hm-orb-hand" data-orb-hand x1="500" y1="430" x2="500" y2="22" />
      </svg>
      <button type="button" className="hm-orb-go" data-orb-go="" data-playing="false" data-name={name} data-cover="house" aria-label={t('site.orb.play', { name })}><span className="hm-orb-play" aria-hidden="true" /></button>
      <span className="hm-orb-grip" data-orb-grip="" aria-hidden="true">
        <svg viewBox="0 0 24 24"><path d="M9 5H5v4M15 19h4v-4M5 5l5.5 5.5M19 19l-5.5-5.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </span>
    </div>
  );
}

/** Under the orb: the three levels, what is heard now, the parts, and (once it plays) the sentence to make one like it. */
export function OrbDeck({ like = true }: { like?: boolean }) {
  return (
    <div className="hm-deck" data-orb-deck="">
      <fieldset className="hm-levels" role="radiogroup" data-orb-levels="">
        <legend className="visually-hidden">{t('site.orb.levels')}</legend>
        {LEVELS.map((l, i) => <label key={l}><input type="radio" name="orb-level" value={i} defaultChecked={i === 0} className="visually-hidden" /><span>{t(`site.orb.${l}`)}</span></label>)}
      </fieldset>
      <p className="hm-tell" data-orb-tell="" role="status">{t('site.orb.start')}</p>
      <ul className="hm-parts" data-orb-parts="">
        {ROAD.map((p) => <li key={p.id} data-part-name={p.id} data-lv={p.level} data-s={p.level ? 'off' : 'on'}>{partWord(p.id)}</li>)}
      </ul>
      {like && <a className="hm-link" href="#ld-title" data-mine={t('site.orb.likeAsk')} data-mine-id="orb" data-orb-like="" hidden>{t('site.orb.like')}</a>}
    </div>
  );
}
