// What is measured on every screen, in the page itself (one function, no imports: it is sent to the browser).
// Facts only: it says where something is cut, small or on top of something else, never whether that is good.

/** Runs before the page's own scripts: adds up layout shift (Chromium only; WebKit does not report it). */
export function watchShifts() {
  if (window.top !== window) return;
  window.__shots = { cls: 0, shifts: [], supported: false };
  try {
    window.__shots.supported = PerformanceObserver.supportedEntryTypes.includes('layout-shift');
    if (!window.__shots.supported) return;
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) {
        if (e.hadRecentInput) continue;
        window.__shots.cls += e.value;
        const n = (e.sources ?? []).map((s) => (s.node instanceof Element ? s.node.tagName.toLowerCase() + (typeof s.node.className === 'string' && s.node.className ? `.${s.node.className.trim().split(/\s+/)[0]}` : '') : 'text')).slice(0, 3);
        window.__shots.shifts.push({ at: Math.round(e.startTime), value: Math.round(e.value * 1e4) / 1e4, moved: n });
      }
    }).observe({ type: 'layout-shift', buffered: true });
  } catch { /* not in this browser */ }
}

/** `touch`: whether this size is used with a finger (the 44 px rule). Returns { counts, findings, facts }. */
export function measurePage({ touch, keep = 40 }) {
  const vw = document.documentElement.clientWidth || innerWidth, vh = innerHeight;
  const styles = new Map();
  const css = (el) => { let s = styles.get(el); if (!s) styles.set(el, s = getComputedStyle(el)); return s; };
  const up = (el) => el.parentElement ?? (el.getRootNode() instanceof ShadowRoot ? el.getRootNode().host : null);
  const words = (s) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const name = (el) => {
    const one = (e) => e.tagName.toLowerCase() + (e.id ? `#${e.id}` : typeof e.className === 'string' && e.className.trim() ? `.${e.className.trim().split(/\s+/).slice(0, 2).join('.')}` : '');
    const p = up(el);
    return `${p && p !== document.body ? `${one(p)} > ` : ''}${one(el)}`;
  };
  const say = (el) => words(el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.getAttribute('title') || '');
  const box = (r) => [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
  const seenCache = new Map();
  /** Drawn at all: not hidden, not transparent, not clipped to nothing, not in a closed <details>. */
  const drawn = (el) => {
    if (seenCache.has(el)) return seenCache.get(el);
    const s = css(el), p = up(el);
    let ok = s.display !== 'none' && s.visibility === 'visible' && Number(s.opacity) > 0.05 && !(s.clipPath === 'inset(50%)' || s.clip === 'rect(0px, 0px, 0px, 0px)' || s.clip === 'rect(1px, 1px, 1px, 1px)');
    if (ok && (s.overflowX !== 'visible' || s.overflowY !== 'visible')) { const r = el.getBoundingClientRect(); if (s.display !== 'contents' && s.display !== 'inline' && (r.width <= 1.5 || r.height <= 1.5)) ok = false; }
    if (ok && el.checkVisibility && !el.checkVisibility()) ok = false;
    // visibility is inherited but can be turned back on; opacity, display and clipping of a parent always count
    if (ok && p) { const ps = css(p); if (ps.visibility === 'visible' ? !drawn(p) : false) ok = false; }
    seenCache.set(el, ok);
    return ok;
  };
  const scrollsX = (el) => /auto|scroll/.test(css(el).overflowX) && el.scrollWidth > el.clientWidth + 1;
  const scrollsY = (el) => /auto|scroll/.test(css(el).overflowY) && el.scrollHeight > el.clientHeight + 1;
  const clips = (v) => v === 'hidden' || v === 'clip';
  const chain = (el) => { const out = []; for (let p = up(el); p; p = up(p)) out.push(p); return out; };

  // the front: an open modal is the only thing a person can use; what lies under it is not counted
  const modals = [...document.querySelectorAll('[aria-modal="true"], dialog[open]')].filter(drawn);
  const front = modals.at(-1) ?? document.body;
  const all = [...front.querySelectorAll('*')].filter((el) => !(el instanceof SVGElement && el.tagName !== 'svg') && drawn(el));
  const CONTROL = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=menuitem], [role=switch], [role=radio], [role=checkbox], [role=option], [role=slider], [role=separator][tabindex]';
  /** In a closed drawer: a fixed or absolute box that waits, whole, past the left or right edge. */
  const away = (el) => [el, ...chain(el)].some((p) => { if (!/fixed|absolute/.test(css(p).position)) return false; const b = p.getBoundingClientRect(); return b.width > 60 && b.height > 60 && (b.right <= 1 || b.left >= vw - 1); });
  const controls = all.filter((el) => el.matches(CONTROL) && css(el).pointerEvents !== 'none' && !el.closest('[inert]') && !away(el)).filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
  const texts = [];
  for (const el of all) {
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || !n.textContent.trim()) continue;
      const g = document.createRange(); g.selectNodeContents(n);
      const rects = [...g.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
      if (rects.length && !away(el)) texts.push({ el, text: words(n.textContent), rects });
    }
  }

  const findings = {}; const counts = {};
  const put = (kind, list) => { counts[kind] = list.length; findings[kind] = list.slice(0, keep); };

  // ---- sideways scroll: the page or its main scroll area can be pushed left and right
  const root = document.scrollingElement ?? document.documentElement;
  const mains = all.filter((el) => scrollsY(el) && el.clientWidth > vw * 0.6 && el.clientHeight > vh * 0.4);
  const side = [];
  if (root.scrollWidth > vw + 1) side.push({ el: 'page', by: Math.round(root.scrollWidth - vw) });
  for (const m of mains) if (m.scrollWidth > m.clientWidth + 1 && !clips(css(m).overflowX)) side.push({ el: name(m), by: m.scrollWidth - m.clientWidth });
  put('sidewaysScroll', side);

  // ---- outside the viewport, sideways: words or controls past the left or right edge that no row scrolls to; and
  // controls under the fold that nothing can scroll to
  const outside = [];
  const pageScrolls = root.scrollHeight > vh + 1 && !clips(css(document.body).overflowY) && !clips(css(document.documentElement).overflowY);
  const hiddenByAncestor = (el, r, axis) => chain(el).some((p) => { const s = css(p); if (!clips(axis === 'x' ? s.overflowX : s.overflowY)) return false; const b = p.getBoundingClientRect(); return axis === 'x' ? r.right <= b.left + 1 || r.left >= b.right - 1 : r.bottom <= b.top + 1 || r.top >= b.bottom - 1; });
  const mark = (el, r, what) => {
    if (el.closest('[aria-hidden=true]')) return;
    if (r.right > vw + 1.5 || r.left < -1.5) {
      if (hiddenByAncestor(el, r, 'x')) return;
      if (chain(el).some((p) => p !== root && p !== document.body && scrollsX(p) && !mains.includes(p))) return;   // a row made to be swiped
      outside.push({ el: name(el), text: what, side: r.right > vw + 1.5 ? 'right' : 'left', by: Math.round(Math.max(r.right - vw, -r.left)), box: box(r) });
    }
  };
  for (const c of controls) mark(c, c.getBoundingClientRect(), say(c));
  for (const t of texts) if (!t.el.closest(CONTROL)) { const [left, top, right, bottom] = [Math.min(...t.rects.map((r) => r.left)), Math.min(...t.rects.map((r) => r.top)), Math.max(...t.rects.map((r) => r.right)), Math.max(...t.rects.map((r) => r.bottom))]; mark(t.el, { left, top, right, bottom, width: right - left, height: bottom - top }, t.text); }
  for (const c of controls) {
    const r = c.getBoundingClientRect();
    if (r.top < vh - 1 && r.bottom > 1) continue;
    const line = [c, ...chain(c)];
    const fixed = line.some((p) => css(p).position === 'fixed');
    if (line.slice(1).some((p) => p !== document.body && p !== document.documentElement && scrollsY(p))) continue;
    if (!fixed && pageScrolls) continue;
    if (c.closest('[aria-hidden=true]') || hiddenByAncestor(c, r, 'y') || /^(skip|تخ)/i.test(say(c)) || r.bottom < 0) continue;   // a skip link waits above the page
    outside.push({ el: name(c), text: say(c), side: 'bottom', by: Math.round(r.bottom - vh), box: box(r) });
  }
  put('outsideViewport', outside);

  // ---- overlapping controls: two that both take a tap and share more than 3x3 px (one inside the other is not one).
  // What scrolls under a bar that stays put is not counted against the bar.
  const layer = (el) => { for (const p of [el, ...chain(el)]) if (/fixed|sticky/.test(css(p).position)) return p; return null; };
  // An open menu (a floating box with its own colour and shadow) covers what is under it on purpose
  const menu = (el) => chain(el).find((p) => { const m = css(p); return /absolute|fixed/.test(m.position) && m.boxShadow !== 'none' && !/^rgba\(.*, 0\)$|transparent/.test(m.backgroundColor); }) ?? null;
  const cut = (el) => {   // the part of a control its scroll areas and clipping parents let through
    let { left, top, right, bottom } = el.getBoundingClientRect();
    for (const p of chain(el)) { const s = css(p); if (p === document.body || p === document.documentElement || (s.overflowX === 'visible' && s.overflowY === 'visible')) continue; const b = p.getBoundingClientRect(); left = Math.max(left, b.left); top = Math.max(top, b.top); right = Math.min(right, b.right); bottom = Math.min(bottom, b.bottom); }
    return { left, top, right, bottom };
  };
  const live = controls.map((el) => ({ el, r: cut(el), layer: layer(el) })).filter((c) => c.r.right - c.r.left > 3 && c.r.bottom - c.r.top > 3).sort((a, b) => a.r.top - b.r.top);
  const overlaps = [];
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length && live[j].r.top < live[i].r.bottom - 3; j++) {
    const [a, b] = [live[i], live[j]];
    if (a.layer !== b.layer || a.el.contains(b.el) || b.el.contains(a.el)) continue;
    if (menu(a.el) !== menu(b.el)) continue;
    const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    if (w <= 3 || h <= 3) continue;
    const la = a.el.closest('label'), lb = b.el.closest('label');
    if (la && la === lb) continue;
    overlaps.push({ a: name(a.el), aText: say(a.el), b: name(b.el), bText: say(b.el), shared: [Math.round(w), Math.round(h)], at: [Math.round(Math.max(a.r.left, b.r.left)), Math.round(Math.max(a.r.top, b.r.top))] });
  }
  put('overlappingControls', overlaps);

  // ---- clipped text: words cut by a box that hides what does not fit. `dots`: cut with "…" on purpose
  const clipped = [];
  for (const t of texts) {
    if (t.el.closest('[aria-hidden=true]')) continue;
    let hit = null;
    for (const p of [t.el, ...chain(t.el)]) {
      if (p === document.body || p === document.documentElement) break;
      const s = css(p);
      if (/auto|scroll/.test(s.overflowX + s.overflowY)) break;   // it can be scrolled to
      if (!clips(s.overflowX) && !clips(s.overflowY)) continue;
      const b = p.getBoundingClientRect();
      if (b.width < 2 || b.height < 2) break;
      for (const r of t.rects) {
        const x = clips(s.overflowX) ? Math.max(r.right - b.right, b.left - r.left) : 0;
        // a line's box is taller than its letters: only a cut into the letters counts
        const y = clips(s.overflowY) ? Math.max(r.bottom - b.bottom, b.top - r.top) - r.height * 0.22 : 0;
        if (x > 1.5 || y > 1) { hit = { el: name(t.el), by: name(p), text: t.text, cut: [Math.max(0, Math.round(x)), Math.max(0, Math.round(y))], dots: s.textOverflow === 'ellipsis' || (s.webkitLineClamp && s.webkitLineClamp !== 'none') || false }; break; }
      }
      if (hit) break;
    }
    if (hit) clipped.push(hit);
  }
  // placeholders have no text node of their own
  for (const el of controls) if (/^(INPUT|TEXTAREA)$/.test(el.tagName) && el.placeholder && !el.value && el.tagName === 'INPUT' && el.scrollWidth > el.clientWidth + 1) clipped.push({ el: name(el), by: name(el), text: words(el.placeholder), cut: [el.scrollWidth - el.clientWidth, 0], dots: css(el).textOverflow === 'ellipsis' });
  put('clippedText', clipped.filter((c) => !c.dots));
  put('shortenedText', clipped.filter((c) => c.dots));

  // ---- tap targets under 44 px (touch sizes): the control, its label, and an invisible ::before/::after that widens it.
  // Links inside a sentence are listed apart (the 44 px rule leaves them out).
  if (touch) {
    const small = [], inline = [];
    for (const c of controls) {
      const label = c.matches('input[type=checkbox], input[type=radio]') ? c.closest('label') ?? (c.id && document.querySelector(`label[for="${CSS.escape(c.id)}"]`)) : null;
      const r = (label || c).getBoundingClientRect();
      let [w, h] = [r.width, r.height];
      for (const pseudo of ['::before', '::after']) { const s = getComputedStyle(c, pseudo); if (s.content !== 'none' && s.position === 'absolute' && s.pointerEvents !== 'none') { w = Math.max(w, parseFloat(s.width) || 0); h = Math.max(h, parseFloat(s.height) || 0); } }
      if (w >= 43.5 && h >= 43.5) continue;
      const p = up(c);
      const sentence = c.tagName === 'A' && css(c).display === 'inline' && p && [...p.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 2);
      (sentence ? inline : small).push({ el: name(c), text: say(c), size: [Math.round(w), Math.round(h)], at: box(r).slice(0, 2) });
    }
    put('smallTapTargets', small);
    put('smallInlineLinks', inline);
  } else { counts.smallTapTargets = null; counts.smallInlineLinks = null; }

  // ---- text under 12 px
  const tiny = new Map();
  for (const t of texts) { const px = parseFloat(css(t.el).fontSize); if (px < 11.95 && !tiny.has(t.el)) tiny.set(t.el, { el: name(t.el), text: t.text, px: Math.round(px * 10) / 10 }); }
  put('tinyText', [...tiny.values()]);

  // ---- contrast (WCAG AA: 4.5, or 3 for large text), worked out from the colours behind the words. Words on a picture
  // or a gradient cannot be worked out this way: they are counted as unknown, not as failures
  const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const seenColours = new Map();
  const rgba = (c) => {
    if (seenColours.has(c)) return seenColours.get(c);
    const m = /^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/.exec(c);
    let v;
    if (m) v = [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
    else { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; v = [d[0], d[1], d[2], d[3] / 255]; }
    seenColours.set(c, v);
    return v;
  };
  const over = (top, under) => { const a = top[3] + under[3] * (1 - top[3]); return a === 0 ? [0, 0, 0, 0] : [...[0, 1, 2].map((i) => (top[i] * top[3] + under[i] * under[3] * (1 - top[3])) / a), a]; };
  const lum = (c) => { const f = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const behind = (el) => {   // { colour } or null when a picture is behind
    let c = [0, 0, 0, 0];
    for (let p = el; p; p = up(p)) {
      const s = css(p);
      if (s.backgroundImage !== 'none' && s.backgroundClip !== 'text') return null;
      c = over(c, rgba(s.backgroundColor));
      if (c[3] > 0.995) return c;
      if (s.position === 'fixed' || s.position === 'absolute') { /* what is under a floating box may not be its parent: its own colour is nearly always solid */ }
    }
    const scheme = css(document.documentElement).colorScheme;
    return over(c, /dark/.test(scheme) && !/light/.test(scheme) ? [18, 18, 18, 1] : [255, 255, 255, 1]);
  };
  const low = []; let unknown = 0; const done = new Set();
  const judge = (el, colour, text) => {
    if (el.closest('[aria-hidden=true], :disabled, [aria-disabled=true]')) return;
    const s = css(el);
    if (s.webkitTextFillColor && rgba(s.webkitTextFillColor)[3] === 0) { unknown++; return; }
    const bg = behind(el);
    if (!bg) { unknown++; return; }
    let o = 1; for (const p of [el, ...chain(el)]) o *= Number(css(p).opacity);
    const f = rgba(colour); const fg = over([f[0], f[1], f[2], f[3] * o], bg);
    const [a, b] = [lum(fg), lum(bg)]; const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const px = parseFloat(s.fontSize); const need = px >= 24 || (px >= 18.66 && Number(s.fontWeight) >= 700) ? 3 : 4.5;
    if (ratio < need - 0.005) low.push({ el: name(el), text, ratio: Math.round(ratio * 100) / 100, need, colour: `rgb(${fg.slice(0, 3).map(Math.round).join(' ')})`, on: `rgb(${bg.slice(0, 3).map(Math.round).join(' ')})` });
  };
  for (const t of texts) { if (done.has(t.el) || !/[\p{L}\p{N}]/u.test(t.text)) continue; done.add(t.el); judge(t.el, css(t.el).color, t.text); }
  for (const el of controls) if (/^(INPUT|TEXTAREA)$/.test(el.tagName) && el.placeholder && !el.value) judge(el, getComputedStyle(el, '::placeholder').color, words(el.placeholder));
  put('lowContrast', low);
  counts.contrastUnknown = unknown;

  const w = window.__shots;
  const cls = w?.supported ? Math.round(w.cls * 1e4) / 1e4 : null;
  findings.layoutShift = w?.shifts?.slice(0, keep) ?? [];
  return { counts, findings, facts: { layoutShift: cls, title: document.title, dir: document.documentElement.dir || 'ltr', lang: document.documentElement.lang, theme: document.documentElement.dataset.theme ?? null, pageHeight: Math.max(root.scrollHeight, ...mains.map((m) => m.scrollHeight)), modal: modals.length ? name(modals.at(-1)) : null, controls: controls.length } };
}
