// The measurements against a page with known faults, in both engines:  node scripts/shots/measure.check.mjs
import assert from 'node:assert/strict';
import { chromium, webkit } from './browsers.mjs';
import { measurePage, watchShifts } from './measure.mjs';

const page1 = `<!doctype html><html lang="en"><style>button { appearance: none; border: 0; padding: 0; font: inherit; color: #111; background: #ddd }</style><body style="margin:0;background:#fff;font:16px sans-serif;color:#111">
<button style="width:100px;height:44px;position:absolute;left:10px;top:10px">Good one</button>
<button style="width:100px;height:44px;position:absolute;left:80px;top:20px">On top</button>
<button style="width:20px;height:20px;position:absolute;left:10px;top:100px">x</button>
<label style="position:absolute;left:10px;top:130px;display:block;height:44px;width:200px"><input type="checkbox"> Big label</label>
<p style="position:absolute;top:180px;width:200px;margin:0">A sentence with <a href="#a">a link</a> in it</p>
<div style="position:absolute;top:240px;width:60px;overflow:hidden;white-space:nowrap" class="cut">These words do not fit</div>
<div style="position:absolute;top:270px;width:60px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis" class="dots">These words end in dots</div>
<div style="position:absolute;top:300px;font-size:10px" class="tiny">Ten pixels</div>
<div style="position:absolute;top:320px;color:#bbb" class="pale">Pale words</div>
<div style="position:absolute;top:350px;color:#999;background:linear-gradient(#fff,#000)">On a gradient</div>
<div style="position:absolute;top:380px;width:380px;overflow-x:auto;white-space:nowrap"><button style="height:44px;width:300px">Swipe</button><button style="height:44px;width:300px">Row</button></div>
<div style="position:absolute;top:440px;left:340px;width:120px" class="wide">Past the edge</div>
<span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">Only for screen readers, long words</span>
<button style="position:absolute;top:500px;left:10px;width:200px;height:60px">Under a menu</button>
<div style="position:absolute;top:490px;left:0;width:220px;height:120px;background:#fff;box-shadow:0 0 9px #000"><button style="width:200px;height:50px">In the menu</button></div>
<nav style="position:fixed;top:0;left:-300px;width:280px;height:100%"><button style="width:20px;height:20px;font-size:9px">Closed drawer</button></nav>
<div style="height:900px"></div></body></html>`;
const modal = `<!doctype html><html lang="en"><style>button { appearance: none }</style><body style="margin:0"><button style="width:10px;height:10px">u</button><div role="dialog" aria-modal="true" style="position:fixed;inset:50px"><button style="width:80px;height:50px">Close</button></div></body></html>`;

for (const type of [chromium, webkit]) {
  const browser = await type.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 700 } });
    await page.addInitScript(watchShifts);
    await page.route('http://shots.test/', (r) => r.fulfill({ contentType: 'text/html', body: page1 }));
    await page.goto('http://shots.test/');
    const { counts, findings, facts } = await page.evaluate(measurePage, { touch: true });
    const at = `${type.name()}: ${JSON.stringify({ counts, findings }, null, 1)}`;
    assert.equal(counts.sidewaysScroll, 1, at);
    assert.deepEqual(findings.outsideViewport.map((f) => f.text), ['Past the edge'], at);
    assert.deepEqual(findings.overlappingControls.map((f) => [f.aText, f.bText]), [['Good one', 'On top']], at);
    assert.deepEqual(findings.clippedText.map((f) => f.el.split('.').pop()), ['cut'], at);
    assert.deepEqual(findings.shortenedText.map((f) => f.el.split('.').pop()), ['dots'], at);
    assert.deepEqual(findings.smallTapTargets.map((f) => f.text), ['x'], at);
    assert.deepEqual(findings.smallInlineLinks.map((f) => f.text), ['a link'], at);
    assert.deepEqual(findings.tinyText.map((f) => f.text), ['Ten pixels'], at);
    assert.deepEqual(findings.lowContrast.map((f) => f.text), ['Pale words'], at);
    assert.equal(counts.contrastUnknown, 1, at);
    assert.equal(facts.layoutShift === null, type === webkit, at);
    assert.equal((await page.evaluate(measurePage, { touch: false })).counts.smallTapTargets, null);
    await page.setContent(modal);
    const m = await page.evaluate(measurePage, { touch: true });
    assert.equal(m.counts.smallTapTargets, 0, 'what lies under an open dialog is not counted');
    console.log(`${type.name()}: ok`);
  } finally { await browser.close(); }
}
