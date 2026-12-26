// /developers' sample session in Saudi Arabic (landing/Developers.tsx picks the page's language). Same shape as
// developersSession.en.tsx: the tool names, argument names, ids, link and file name stay as the server has them.
import type { CSSProperties } from 'react';

/** "Boss Hall" after change_song: 1 = in the first version, 2 = added by "make the drums heavier", 0 = rest. */
const PATTERN: { name: string; steps: string }[] = [
  { name: 'كيك', steps: '1002100010021000' },
  { name: 'سنير', steps: '0000100000001000' },
  { name: 'توم', steps: '0000002200000222' },
  { name: 'وتريات', steps: '1000000010000000' },
];

const v = (vars: Record<string, string | number>) => vars as CSSProperties;

export function SessionAr() {
  return (
    <figure className="ag-session" aria-label="جلسة مع وكيل">
      <div className="ag-bar" aria-hidden="true">
        <span className="ag-dots"><i /><i /><i /></span>
        <span className="ag-bar-title">claude · ~/boss-fight</span>
        <span className="ag-live"><i />shawarma متصل</span>
      </div>
      <div className="ag-lines">
        <p className="ag-you"><b aria-hidden="true">&gt;</b><span><span className="ag-sr">أنت: </span>سوّ موسيقى خلفية لمعركة الوحش الأخير في لعبتي، وبعدين خلّ الطبول أثقل.</span></p>
        <p className="ag-call-line"><b aria-hidden="true">●</b><span>shawarma · <code>make_song</code>(description: «معركة الوحش الأخير، خلفية للعبة»)</span></p>
        <p className="ag-result"><b aria-hidden="true">└</b><span>سوّيت «Boss Hall»: 140 BPM، وتريات غليظة وطبول حرب. <u>shawarma.example/s/k7qmz2</u></span></p>
        <p className="ag-call-line"><b aria-hidden="true">●</b><span>shawarma · <code>change_song</code>(song_id: "boss-hall", request: «طبول أثقل»)</span></p>
        <p className="ag-result"><b aria-hidden="true">└</b><span>النسخة 2: كيك ثاني وتوم أعلى. الوتريات ما تغيّرت.</span></p>

        <div className="ag-pattern" role="img" aria-label="نمط الطبول في النسخة 2: الكيك الثاني والتوم جديدة">
          {PATTERN.map((r) => (
            <div key={r.name} className="ag-row">
              <b>{r.name}</b>
              {[...r.steps].map((x, i) => <span key={i} className={`ag-pad${x === '1' ? ' ag-on' : x === '2' ? ' ag-on ag-new' : ''}`} style={v({ '--s': i })} />)}
            </div>
          ))}
          <div className="ag-row ag-head" aria-hidden="true"><b>الخطوة</b>{Array.from({ length: 16 }, (_, i) => <span key={i} style={v({ '--s': i })} />)}</div>
          <p className="ag-key" aria-hidden="true"><span><i className="ag-key-old" />النسخة 1</span><span><i className="ag-key-new" />جديد في النسخة 2</span></p>
        </div>

        <p className="ag-agent"><span><span className="ag-sr">Claude: </span>الطبول صارت أثقل. تبغى ملف MP3؟</span></p>
        <p className="ag-you"><b aria-hidden="true">&gt;</b><span><span className="ag-sr">أنت: </span>إيه، لو سمحت.</span></p>
        <p className="ag-call-line"><b aria-hidden="true">●</b><span>shawarma · <code>export_audio</code>(song_id: "boss-hall", format: "mp3")</span></p>
        <p className="ag-result"><b aria-hidden="true">└</b><span>boss-hall.mp3 · 1:12</span></p>
        <p className="ag-you ag-prompt" aria-hidden="true"><b>&gt;</b><span className="ag-cursor" /></p>
      </div>
    </figure>
  );
}
