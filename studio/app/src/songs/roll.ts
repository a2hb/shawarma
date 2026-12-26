// A small moving piano roll from the runtime's active haps (the song page): the last few cycles scroll
// right to left, one row per pitch (notes) or per sound (drums). Pure drawing, no Strudel.
import type { WireHap } from '../runtime/protocol';
import { tokenValue } from '../theme/tokens';

const NOTE = /^([a-gA-G])([#bsf]*)(-?\d+)?$/;
const STEPS: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

/** MIDI number of a note value ("c3", "eb4", 60), or null. */
export function midiOf(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v !== 'string') return null;
  const m = NOTE.exec(v.trim());
  if (!m) return null;
  let n = STEPS[m[1].toLowerCase()];
  for (const ch of m[2]) n += ch === '#' || ch === 's' ? 1 : -1;
  return n + 12 * ((m[3] === undefined ? 3 : Number(m[3])) + 1);
}

/** The row a hap sits on: its pitch, or (no pitch) a stable spot per sound name below the notes. */
export function rowKey(h: WireHap): { pitched: boolean; key: number } {
  const p = midiOf(h.value.note ?? h.value.n);
  if (p !== null && (h.value.note !== undefined || typeof h.value.s !== 'string')) return { pitched: true, key: p };
  const s = String(h.value.s ?? '');
  let k = 0;
  for (let i = 0; i < s.length; i++) k = (k * 31 + s.charCodeAt(i)) % 997;
  return { pitched: false, key: k };
}

export class Roll {
  private haps = new Map<string, WireHap>();
  private now = 0;
  constructor(private canvas: HTMLCanvasElement, private windowCycles = 4) {}

  push(time: number, haps: WireHap[]) {
    this.now = time;
    for (const h of haps) this.haps.set(`${h.begin}|${h.end}|${JSON.stringify(h.value)}`, h);
    for (const [k, h] of this.haps) if (h.end < time - this.windowCycles) this.haps.delete(k);
    this.draw();
  }

  clear() { this.haps.clear(); this.draw(); }

  draw() {
    const c = this.canvas;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth, h = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const list = [...this.haps.values()];
    if (!list.length) return;
    const rows = list.map(rowKey);
    const pitches = rows.filter((r) => r.pitched).map((r) => r.key);
    const sounds = [...new Set(rows.filter((r) => !r.pitched).map((r) => r.key))].sort((a, b) => a - b);
    // only the pitches in use, high to low: a bass line and chords an octave apart leave no empty band
    const order = [...new Set(pitches)].sort((a, b) => b - a);
    const pitchRows = order.length;
    const total = Math.max(1, pitchRows + sounds.length);
    const rowH = Math.min(16, (h - 16) / total);
    const top = (h - rowH * total) / 2;
    const x = (t: number) => ((t - (this.now - this.windowCycles * 0.75)) / this.windowCycles) * w;
    // a hairline every cycle, and the play head
    g.strokeStyle = tokenValue('--line'); g.lineWidth = 1;
    for (let cyc = Math.ceil(this.now - this.windowCycles); cyc <= this.now + this.windowCycles; cyc++) {
      const xx = Math.round(x(cyc)) + 0.5;
      g.beginPath(); g.moveTo(xx, 0); g.lineTo(xx, h); g.stroke();
    }
    g.strokeStyle = tokenValue('--text');
    const head = Math.round(x(this.now)) + 0.5;
    g.beginPath(); g.moveTo(head, 0); g.lineTo(head, h); g.stroke();
    const ink = tokenValue('--text'), faint = tokenValue('--text-faint');
    list.forEach((hap, i) => {
      const r = rows[i];
      const row = r.pitched ? order.indexOf(r.key) : pitchRows + sounds.indexOf(r.key);
      const x0 = x(hap.begin), x1 = Math.max(x0 + 3, x(hap.end) - 1);
      const active = hap.begin <= this.now && hap.end > this.now;
      g.fillStyle = active ? ink : faint;
      g.fillRect(x0, top + row * rowH + 1, x1 - x0, Math.max(2, rowH - 2));
    });
  }
}
