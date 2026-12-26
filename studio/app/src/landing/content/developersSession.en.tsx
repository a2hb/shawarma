// /developers' sample session in English (landing/Developers.tsx draws it; an Arabic one sits next to it as
// developersSession.ar.tsx). An agent in a terminal, the tool calls it makes, and the track's pattern playing.
// The tool names and argument names are the server's (server/src/agentApi/guide.test.ts reads this file).
import type { CSSProperties } from 'react';

/** "Boss Hall" after change_song: 1 = in the first version, 2 = added by "make the drums heavier", 0 = rest. */
const PATTERN: { name: string; steps: string }[] = [
  { name: 'Kick', steps: '1002100010021000' },
  { name: 'Snare', steps: '0000100000001000' },
  { name: 'Toms', steps: '0000002200000222' },
  { name: 'Strings', steps: '1000000010000000' },
];

const v = (vars: Record<string, string | number>) => vars as CSSProperties;

export function SessionEn() {
  return (
    <figure className="ag-session" aria-label="A session with an agent">
      <div className="ag-bar" aria-hidden="true">
        <span className="ag-dots"><i /><i /><i /></span>
        <span className="ag-bar-title">claude · ~/boss-fight</span>
        <span className="ag-live"><i />shawarma connected</span>
      </div>
      <div className="ag-lines">
        <p className="ag-you"><b aria-hidden="true">&gt;</b><span><span className="ag-sr">You: </span>Make background music for my game’s boss fight, then make the drums heavier.</span></p>
        <p className="ag-call-line"><b aria-hidden="true">●</b><span>shawarma · <code>make_song</code>(description: “boss fight, game background”)</span></p>
        <p className="ag-result"><b aria-hidden="true">└</b><span>Made “Boss Hall”: 140 BPM, low strings and war drums. <u>shawarma.example/s/k7qmz2</u></span></p>
        <p className="ag-call-line"><b aria-hidden="true">●</b><span>shawarma · <code>change_song</code>(song_id: "boss-hall", request: “heavier drums”)</span></p>
        <p className="ag-result"><b aria-hidden="true">└</b><span>Version 2: a second kick and louder toms. The strings did not change.</span></p>

        <div className="ag-pattern" role="img" aria-label="The drum pattern of version 2: the second kick and the toms are new">
          {PATTERN.map((r) => (
            <div key={r.name} className="ag-row">
              <b>{r.name}</b>
              {[...r.steps].map((x, i) => <span key={i} className={`ag-pad${x === '1' ? ' ag-on' : x === '2' ? ' ag-on ag-new' : ''}`} style={v({ '--s': i })} />)}
            </div>
          ))}
          <div className="ag-row ag-head" aria-hidden="true"><b>Step</b>{Array.from({ length: 16 }, (_, i) => <span key={i} style={v({ '--s': i })} />)}</div>
          <p className="ag-key" aria-hidden="true"><span><i className="ag-key-old" />version 1</span><span><i className="ag-key-new" />new in version 2</span></p>
        </div>

        <p className="ag-agent"><span><span className="ag-sr">Claude: </span>The drums are heavier now. Do you want the MP3?</span></p>
        <p className="ag-you"><b aria-hidden="true">&gt;</b><span><span className="ag-sr">You: </span>Yes please.</span></p>
        <p className="ag-call-line"><b aria-hidden="true">●</b><span>shawarma · <code>export_audio</code>(song_id: "boss-hall", format: “mp3”)</span></p>
        <p className="ag-result"><b aria-hidden="true">└</b><span>boss-hall.mp3 · 1:12</span></p>
        <p className="ag-you ag-prompt" aria-hidden="true"><b>&gt;</b><span className="ag-cursor" /></p>
      </div>
    </figure>
  );
}
