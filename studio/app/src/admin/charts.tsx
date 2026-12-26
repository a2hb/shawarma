// The admin view's charts, hand-rolled SVG: columns (stacked by series), horizontal bars, lines and a meter.
// Drawn in real pixels at the width they get (no scaled text), every size from tokens.css (read once from its
// text: the scale is the same in both themes) and every colour a token class in admin.css (--chart-1..4, one
// blue in four steps, then the ink and line tokens), so they read in light and dark alike. Each has an
// accessible name, shows its values (labels on the marks that matter, every value on hover and in a table
// for screen readers) and says so when there is nothing to draw.
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import tokensCss from '../tokens.css?raw';

// px, or rem for the type sizes (16 px to the rem: the default root size, which charts draw at)
const SCALE = new Map([...tokensCss.slice(0, tokensCss.indexOf(":root[data-theme='dark']")).matchAll(/(--[\w-]+):\s*(-?[\d.]+)(px|rem);/g)].map((m) => [m[1], Number(m[2]) * (m[3] === 'rem' ? 16 : 1)]));
/** A size token in pixels (--sp-*, --sz-*, --r-*, --fs-*, --bw). */
export const tk = (name: string): number => {
  const v = SCALE.get(name);
  if (v === undefined) throw new Error(`no size token ${name}`);
  return v;
};

/** The width the chart's box has (a first guess until it is measured, and when drawn on the server). */
function useWidth(): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(tk('--sz-155'));
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => { if (e.contentRect.width > 0) setW(Math.floor(e.contentRect.width)); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** A round number at or just above `n` (1, 2, 2.5, 5 times a power of ten), for an axis's top. */
export function niceMax(n: number): number {
  if (!(n > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(n));
  return ([1, 2, 2.5, 5, 10].find((m) => m * p >= n) ?? 10) * p;
}

/**
 * Where a column chart's two value labels go: over the highest column, and over the last one, lifted clear of any taller
 * column its words would lie on. Null for the last when that is the highest's own place (its value is in the "Today"
 * card, on hover and in the table).
 */
export function lastLabelY(o: { totals: readonly number[]; peak: number; step: number; width: number; y(v: number): number; gap: number }): number | null {
  const last = o.totals.length - 1;
  const from = Math.max(0, last - Math.ceil(o.width / o.step));
  const peakHalf = Math.ceil(o.width / 2 / o.step);
  if (o.peak !== last && o.peak + peakHalf >= from && o.y(o.totals[last]) > o.y(o.totals[o.peak]) - o.gap * 4) {
    // under the highest column's label: clear only when no taller column is beneath the words
    return o.totals.slice(from, last).some((v) => o.y(v) < o.y(o.totals[last])) ? null : o.y(o.totals[last]);
  }
  return o.y(Math.max(...o.totals.slice(from)));
}

/** A bar's path with its data end rounded (the top, or the right end of a horizontal bar). */
function barPath(x: number, y: number, w: number, h: number, end: 'top' | 'right'): string {
  const r = Math.max(0, Math.min(tk('--r-xs'), w / 2, h / 2));
  if (end === 'top') return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
}

const SERIES = ['chart-s1', 'chart-s2', 'chart-s3', 'chart-s4'];

/** Series names with their colour, in order; only drawn for two or more. */
function Legend(props: { series: readonly string[]; tones?: readonly number[]; classes?: readonly string[] }) {
  if (props.series.length < 2) return null;
  return (
    <ul className="chart-legend">
      {props.series.map((s, i) => <li key={s}><span className={`chart-swatch ${props.classes?.[i] ?? SERIES[props.tones?.[i] ?? i]}`} aria-hidden="true" />{s}</li>)}
    </ul>
  );
}

/** The numbers behind a chart, for screen readers. */
function DataTable(props: { caption: string; head: readonly string[]; rows: readonly (readonly ReactNode[])[] }) {
  return (
    // (hidden around the table: a table's own width ignores the hiding, and a long one widened the page on a phone)
    <div className="visually-hidden"><table>
      <caption>{props.caption}</caption>
      <thead><tr>{props.head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
      <tbody>{props.rows.map((r, i) => <tr key={i}>{r.map((c, j) => (j === 0 ? <th key={j} scope="row">{c}</th> : <td key={j}>{c}</td>))}</tr>)}</tbody>
    </table></div>
  );
}

export interface Column { key: string; label: string; values: number[] }

/**
 * Columns along a time axis, stacked by series bottom to top (`series` names them; one series needs no
 * legend). The axis shows zero, half and the top; the highest column and the last one carry their value.
 */
export function ColumnChart(props: { label: string; columns: Column[]; series?: string[]; classes?: string[]; format(n: number): string; empty: string }) {
  const tone = (j: number) => props.classes?.[j] ?? SERIES[j % SERIES.length];
  const [ref, width] = useWidth();
  const series = props.series ?? [props.label];
  const totals = props.columns.map((c) => c.values.reduce((a, b) => a + b, 0));
  if (props.columns.length === 0 || totals.every((t) => t <= 0)) return <p className="chart-empty" role="note">{props.empty}</p>;
  const left = tk('--sz-12'), bottom = tk('--sz-6'), top = tk('--sp-5'), plotH = tk('--sz-40');
  const plotW = Math.max(tk('--sz-24'), width - left);
  const max = niceMax(Math.max(...totals));
  const y = (v: number) => top + plotH - (v / max) * plotH;
  const step = plotW / props.columns.length;
  const gap = Math.min(tk('--sp-0-5'), step / 4);
  const barW = Math.max(tk('--bw'), step - gap);
  const peak = totals.indexOf(Math.max(...totals));
  const last = totals.length - 1;
  const lastY = lastLabelY({ totals, peak, step, y, gap: tk('--sp-1'), width: props.format(totals[last]).length * tk('--fs-2xs') * 0.65 });
  const every = Math.max(1, Math.ceil(props.columns.length / Math.max(1, Math.floor(plotW / tk('--sz-14')))));
  return (
    <figure className="chart">
      <div ref={ref} className="chart-box">
        <svg role="img" aria-label={props.label} width={width} height={top + plotH + bottom} className="chart-svg">
          {[0, max / 2, max].map((v) => (
            <g key={v}>
              <line className="chart-grid" x1={left} x2={left + plotW} y1={y(v)} y2={y(v)} />
              <text className="chart-axis" x={left - tk('--sp-1-5')} y={y(v)} dy="0.32em" textAnchor="end">{props.format(v)}</text>
            </g>
          ))}
          {props.columns.map((c, i) => {
            const x = left + i * step + gap / 2;
            let base = 0;
            const top_ = c.values.reduce((t, v, j) => (v > 0 ? j : t), -1);
            return (
              <g key={c.key} className="chart-mark">
                <title>{`${c.label}: ${props.format(totals[i])}${series.length > 1 ? ` (${c.values.map((v, j) => `${series[j]} ${props.format(v)}`).join(', ')})` : ''}`}</title>
                {/* the full column, so the hover title works over its gaps too */}
                <rect className="chart-hit" x={left + i * step} y={top} width={step} height={plotH} />
                {c.values.map((v, j) => {
                  if (v <= 0) return null;
                  const y0 = y(base), y1 = y(base + v);
                  base += v;
                  // segments are parted by a surface-coloured gap; the top one has the rounded end
                  const h = Math.max(tk('--bw'), y0 - y1 - (j === top_ ? 0 : gap));
                  return j === top_
                    ? <path key={j} className={tone(j)} d={barPath(x, y0 - h, barW, h, 'top')} />
                    : <rect key={j} className={tone(j)} x={x} y={y0 - h} width={barW} height={h} />;
                })}
                {(i === peak || (i === last && lastY !== null)) && (
                  <text className="chart-value" x={i === last && i !== 0 ? x + barW : x + barW / 2} y={(i === peak ? y(totals[i]) : lastY!) - tk('--sp-1')} textAnchor={i === last && i !== 0 ? 'end' : 'middle'}>{props.format(totals[i])}</text>
                )}
                {(i % every === 0 || i === last) && (i === last || last - i >= every) && (
                  <text className="chart-axis" x={x + barW / 2} y={top + plotH + tk('--sp-4')} textAnchor="middle">{c.label}</text>
                )}
              </g>
            );
          })}
          <line className="chart-baseline" x1={left} x2={left + plotW} y1={y(0)} y2={y(0)} />
        </svg>
      </div>
      <Legend series={series} classes={props.classes} />
      <DataTable caption={props.label} head={['', ...(series.length > 1 ? series : [props.label]), ...(series.length > 1 ? ['Total'] : [])]}
        rows={props.columns.map((c, i) => [c.label, ...c.values.map(props.format), ...(series.length > 1 ? [props.format(totals[i])] : [])])} />
    </figure>
  );
}

export interface Bar { key: string; label: string; value: number; note?: string; tone?: number }

/** Horizontal bars, one per row: its name on the left, the value (and a note) after the bar. */
export function BarList(props: { label: string; bars: Bar[]; format(n: number): string; empty: string; max?: number }) {
  const [ref, width] = useWidth();
  if (props.bars.length === 0 || props.bars.every((b) => b.value <= 0)) return <p className="chart-empty" role="note">{props.empty}</p>;
  const labelW = Math.min(tk('--sz-45'), Math.floor(width * 0.35)), valueW = tk('--sz-45'), rowH = tk('--sz-8'), barH = tk('--sz-5');
  const plotW = Math.max(tk('--sz-10'), width - labelW - valueW);
  const max = props.max ?? Math.max(...props.bars.map((b) => b.value));
  const h = rowH * props.bars.length;
  return (
    <figure className="chart">
      <div ref={ref} className="chart-box">
        <svg role="img" aria-label={props.label} width={width} height={h} className="chart-svg">
          {props.bars.map((b, i) => {
            const w = max > 0 ? Math.max(b.value > 0 ? tk('--bw-2') : 0, (b.value / max) * plotW) : 0;
            const yy = i * rowH + (rowH - barH) / 2;
            return (
              <g key={b.key} className="chart-mark">
                <title>{`${b.label}: ${props.format(b.value)}${b.note ? `, ${b.note}` : ''}`}</title>
                <rect className="chart-hit" x={0} y={i * rowH} width={width} height={rowH} />
                <text className="chart-label" x={labelW - tk('--sp-2')} y={i * rowH + rowH / 2} dy="0.32em" textAnchor="end">{b.label}</text>
                {w > 0 && <path className={SERIES[b.tone ?? 1]} d={barPath(labelW, yy, w, barH, 'right')} />}
                <text className="chart-value" x={labelW + w + tk('--sp-2')} y={i * rowH + rowH / 2} dy="0.32em">
                  {props.format(b.value)}{b.note && <tspan className="chart-note">{` ${b.note}`}</tspan>}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <DataTable caption={props.label} head={['', 'Value', ...(props.bars.some((b) => b.note) ? ['Note'] : [])]}
        rows={props.bars.map((b) => [b.label, props.format(b.value), ...(props.bars.some((x) => x.note) ? [b.note ?? ''] : [])])} />
    </figure>
  );
}

export interface Line { name: string; values: number[]; tone?: number }

/**
 * Lines of counts over the same days (one per series, a legend for two or more), each ending in its last value. The
 * hover title of a day lists every series on it.
 */
export function LineChart(props: { label: string; days: string[]; lines: Line[]; format(n: number): string; empty: string }) {
  const [ref, width] = useWidth();
  const all = props.lines.flatMap((l) => l.values);
  if (props.days.length === 0 || all.every((v) => v <= 0)) return <p className="chart-empty" role="note">{props.empty}</p>;
  const left = tk('--sz-10'), right = tk('--sz-10'), bottom = tk('--sz-6'), top = tk('--sp-3'), plotH = tk('--sz-40');
  const plotW = Math.max(tk('--sz-24'), width - left - right);
  const max = niceMax(Math.max(...all));
  const n = props.days.length;
  const x = (i: number) => left + (n === 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const y = (v: number) => top + plotH - (v / max) * plotH;
  // counts: the half-way line only when it is a whole number
  const ticks = [0, max / 2, max].filter((v) => Number.isInteger(v));
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(plotW / tk('--sz-14')))));
  const tone = (l: Line, i: number) => SERIES[l.tone ?? i].replace('chart-s', 'chart-line-s');
  return (
    <figure className="chart">
      <div ref={ref} className="chart-box">
        <svg role="img" aria-label={props.label} width={width} height={top + plotH + bottom} className="chart-svg">
          {ticks.map((v) => (
            <g key={v}>
              <line className="chart-grid" x1={left} x2={left + plotW} y1={y(v)} y2={y(v)} />
              <text className="chart-axis" x={left - tk('--sp-1-5')} y={y(v)} dy="0.32em" textAnchor="end">{props.format(v)}</text>
            </g>
          ))}
          {props.days.map((d, i) => (i % every === 0 || i === n - 1) && (i === n - 1 || n - 1 - i >= every) ? (
            <text key={d} className="chart-axis" x={x(i)} y={top + plotH + tk('--sp-4')} textAnchor="middle">{d}</text>
          ) : null)}
          {props.lines.map((l, k) => (
            <g key={l.name}>
              <path className={tone(l, k)} d={l.values.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join('')} />
              {/* lines ending on the same value share one label */}
              {props.lines.findIndex((o) => (o.values[n - 1] ?? 0) === (l.values[n - 1] ?? 0)) === k && (
                <text className="chart-value" x={x(n - 1) + tk('--sp-1-5')} y={y(l.values[n - 1] ?? 0)} dy="0.32em">{props.format(l.values[n - 1] ?? 0)}</text>
              )}
            </g>
          ))}
          {props.days.map((d, i) => (
            <g key={d} className="chart-mark">
              <title>{`${d}: ${props.lines.map((l) => `${l.name} ${props.format(l.values[i] ?? 0)}`).join(', ')}`}</title>
              <rect className="chart-hit" x={x(i) - plotW / Math.max(1, n - 1) / 2} y={top} width={plotW / Math.max(1, n - 1)} height={plotH} />
            </g>
          ))}
        </svg>
      </div>
      <Legend series={props.lines.map((l) => l.name)} tones={props.lines.map((l, i) => l.tone ?? i)} />
      <DataTable caption={props.label} head={['', ...props.lines.map((l) => l.name)]} rows={props.days.map((d, i) => [d, ...props.lines.map((l) => props.format(l.values[i] ?? 0))])} />
    </figure>
  );
}

/**
 * Spend against a limit on one horizontal bar: what is spent, the rest of the forecast as a lighter segment
 * (past the limit it turns to the error colour), a marker at `warnAt` of the limit and the limit itself.
 */
export function Meter(props: { label: string; value: number; forecast: number; limit: number; warnAt: number; format(n: number): string }) {
  const [ref, width] = useWidth();
  const barH = tk('--sz-6'), top = tk('--sp-5'), bottom = tk('--sz-6');
  const scale = Math.max(props.limit, props.forecast, props.value) || 1;
  const x = (v: number) => Math.min(width, (v / scale) * width);
  const spent = x(props.value), ahead = x(Math.min(props.forecast, props.limit)), over = x(props.forecast);
  const warn = x(props.limit * props.warnAt), limit = x(props.limit);
  return (
    <figure className="chart">
      <div ref={ref} className="chart-box">
        <svg role="img" aria-label={props.label} width={width} height={top + barH + bottom} className="chart-svg">
          <rect className="chart-track" x={0} y={top} width={limit} height={barH} rx={tk('--r-xs')} />
          {props.forecast > props.value && ahead > spent && <rect className="chart-ahead" x={spent} y={top} width={ahead - spent} height={barH}><title>{`On pace for ${props.format(props.forecast)}`}</title></rect>}
          {over > limit && <rect className="chart-over" x={limit} y={top} width={over - limit} height={barH}><title>{`${props.format(props.forecast - props.limit)} over the limit at this pace`}</title></rect>}
          {spent > 0 && <path className="chart-s1" d={barPath(0, top, spent, barH, 'right')}><title>{`Spent ${props.format(props.value)}`}</title></path>}
          <line className="chart-marker" x1={warn} x2={warn} y1={top - tk('--sp-1')} y2={top + barH + tk('--sp-1')} />
          <text className="chart-axis" x={warn} y={top - tk('--sp-2')} textAnchor="middle">{`${Math.round(props.warnAt * 100)}%`}</text>
          <line className="chart-limit" x1={limit} x2={limit} y1={top - tk('--sp-1')} y2={top + barH + tk('--sp-1')} />
          <text className="chart-axis" x={0} y={top + barH + tk('--sp-4')}>{props.format(0)}</text>
          <text className="chart-value" x={limit} y={top + barH + tk('--sp-4')} textAnchor={limit > width - tk('--sz-24') ? 'end' : 'middle'}>{`${props.format(props.limit)} limit`}</text>
        </svg>
      </div>
      <ul className="chart-legend">
        <li><span className="chart-swatch chart-s1" aria-hidden="true" />Spent {props.format(props.value)}</li>
        <li><span className="chart-swatch chart-ahead" aria-hidden="true" />On pace for {props.format(props.forecast)}</li>
      </ul>
    </figure>
  );
}

/**
 * One daily budget as a bar: the day's amount (the track), the extra money on top of it (its soft shade) and
 * what is spent so far in the budget's own colour; past the budget the spend turns to the error colour.
 * `colour` and `soft` are token classes (admin.css .money-*).
 */
export function BudgetGauge(props: { label: string; spent: number; daily: number; extra: number; colour: string; soft: string; format(n: number): string }) {
  const [ref, width] = useWidth();
  const barH = tk('--sz-5'), h = barH + tk('--sp-1');
  const budget = props.daily + props.extra;
  const scale = Math.max(budget, props.spent) || 1;
  const x = (v: number) => (v / scale) * width;
  const within = Math.min(props.spent, budget);
  return (
    <div ref={ref} className="chart-box">
      <svg role="img" aria-label={`${props.label}: ${props.format(props.spent)} of ${props.format(budget)}`} width={width} height={h} className="chart-svg">
        <rect className="chart-track" x={0} y={0} width={x(props.daily)} height={barH} rx={tk('--r-xs')} />
        {props.extra > 0 && <rect className={props.soft} x={x(props.daily)} y={0} width={x(props.extra)} height={barH}><title>{`${props.format(props.extra)} extra today`}</title></rect>}
        {within > 0 && <path className={props.colour} d={barPath(0, 0, Math.max(tk('--bw-2'), x(within)), barH, 'right')}><title>{`Spent ${props.format(props.spent)}`}</title></path>}
        {props.spent > budget && <rect className="chart-over" x={x(budget)} y={0} width={x(props.spent - budget)} height={barH}><title>{`${props.format(props.spent - budget)} over`}</title></rect>}
      </svg>
    </div>
  );
}

export interface Part { key: string; name: string; value: number; colour: string }

/**
 * Parts of a whole on one horizontal bar, each in its own colour (token classes), against markers (a limit, a
 * worst case) drawn as lines with their labels. The legend lists every part with its value.
 */
export function PartsBar(props: { label: string; parts: Part[]; markers?: { key: string; value: number; label: string; tone: 'limit' | 'marker' }[]; format(n: number): string }) {
  const [ref, width] = useWidth();
  const barH = tk('--sz-8'), top = tk('--sp-5'), bottom = tk('--sz-6');
  const total = props.parts.reduce((a, p) => a + p.value, 0);
  const scale = Math.max(total, ...(props.markers ?? []).map((m) => m.value)) || 1;
  const x = (v: number) => (v / scale) * width;
  let at = 0;
  return (
    <figure className="chart">
      <div ref={ref} className="chart-box">
        <svg role="img" aria-label={props.label} width={width} height={top + barH + bottom} className="chart-svg">
          <rect className="chart-track" x={0} y={top} width={width} height={barH} rx={tk('--r-xs')} />
          {props.parts.map((p) => {
            if (p.value <= 0) return null;
            const x0 = x(at);
            at += p.value;
            return <rect key={p.key} className={p.colour} x={x0} y={top} width={Math.max(tk('--bw-2'), x(at) - x0)} height={barH}><title>{`${p.name}: ${props.format(p.value)}`}</title></rect>;
          })}
          {(props.markers ?? []).map((m, i) => (
            <g key={m.key}>
              <line className={m.tone === 'limit' ? 'chart-limit' : 'chart-marker'} x1={x(m.value)} x2={x(m.value)} y1={top - tk('--sp-1')} y2={top + barH + tk('--sp-1')} />
              <text className="chart-value" x={x(m.value)} y={i % 2 === 0 ? top + barH + tk('--sp-4') : top - tk('--sp-2')}
                textAnchor={x(m.value) > width - tk('--sz-24') ? 'end' : x(m.value) < tk('--sz-24') ? 'start' : 'middle'}>{m.label}</text>
            </g>
          ))}
        </svg>
      </div>
      <ul className="chart-legend">
        {props.parts.map((p) => <li key={p.key}><span className={`chart-swatch ${p.colour}`} aria-hidden="true" />{p.name} {props.format(p.value)}</li>)}
      </ul>
    </figure>
  );
}
