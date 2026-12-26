// The charts as they render (react-dom/server): named, values shown, a table for screen readers, an empty state.
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { usd } from './adminApi';
import { BarList, ColumnChart, lastLabelY, LineChart, Meter, niceMax, tk } from './charts';

const texts = (html: string, cls: string) => [...html.matchAll(new RegExp(`<text class="${cls}"[^>]*>([^<]*)`, 'g'))].map((m) => m[1]);

test('sizes come from tokens.css; the axis top is a round number', () => {
  expect(tk('--sp-2')).toBe(8);
  expect(tk('--r-xs')).toBe(4);
  expect(() => tk('--nope')).toThrow();
  expect([0, 0.7, 3.2, 6, 11, 240].map(niceMax)).toEqual([1, 1, 5, 10, 20, 250]);
});

test('columns: an image with a name, the axis, the peak and the last value labelled, every value in the table', () => {
  const columns = [['10-01', 0.5], ['10-02', 2], ['10-03', 0], ['10-04', 1.25]].map(([d, v]) => ({ key: String(d), label: String(d), values: [Number(v)] }));
  const html = renderToStaticMarkup(<ColumnChart label="AI cost per day" columns={columns} format={usd} empty="None." />);
  expect(html).toContain('role="img" aria-label="AI cost per day"');
  expect(texts(html, 'chart-axis').slice(0, 3)).toEqual(['$0.00', '$1.00', '$2.00']);
  expect(texts(html, 'chart-value')).toEqual(['$2.00', '$1.25']);
  expect(html).toContain('<title>10-02: $2.00</title>');
  expect(html).toContain('<caption>AI cost per day</caption>');
  expect(html).toContain('<th scope="row">10-03</th><td>$0.00</td>');
  expect(html).not.toContain('chart-legend');   // one series: the title names it
  // marks wear token classes, never a colour
  expect(html).toMatch(/class="chart-s1"/);
  expect(html).not.toMatch(/fill="#|style="fill/);
});

test('stacked columns: a legend, a segment per series, the tooltip and table split by series', () => {
  const html = renderToStaticMarkup(<ColumnChart label="Cost by model" series={['Opus', 'Haiku']} format={usd} empty="None."
    columns={[{ key: 'a', label: 'a', values: [1, 0.5] }, { key: 'b', label: 'b', values: [0, 2] }]} />);
  expect(html).toContain('chart-legend');
  expect(html).toContain('<title>a: $1.50 (Opus $1.00, Haiku $0.50)</title>');
  expect(html).toContain('<th scope="col">Total</th>');
  expect(html.match(/class="chart-s[12]"/g)).toHaveLength(3);   // a's two segments and b's one (a zero draws nothing)
});

test('empty: a note instead of a chart', () => {
  expect(renderToStaticMarkup(<ColumnChart label="x" columns={[]} format={usd} empty="No AI use this period." />)).toBe('<p class="chart-empty" role="note">No AI use this period.</p>');
  expect(renderToStaticMarkup(<ColumnChart label="x" columns={[{ key: 'a', label: 'a', values: [0] }]} format={usd} empty="Nothing." />)).toContain('Nothing.');
  expect(renderToStaticMarkup(<BarList label="x" bars={[]} format={usd} empty="No models." />)).toContain('No models.');
});

test('bars: a row per item with its name, value and note', () => {
  const html = renderToStaticMarkup(<BarList label="By model" format={usd} empty="-"
    bars={[{ key: 'o', label: 'Opus 5.5', value: 3, note: '12 calls' }, { key: 'h', label: 'Haiku 5.5', value: 0.4, note: '40 calls' }]} />);
  expect(html).toContain('role="img" aria-label="By model"');
  expect(texts(html, 'chart-label')).toEqual(['Opus 5.5', 'Haiku 5.5']);
  expect(html).toContain('$3.00<tspan class="chart-note"> 12 calls</tspan>');
  expect(html).toContain('<title>Haiku 5.5: $0.40, 40 calls</title>');
});

test('lines: one path per series in its tone, the last values labelled, a legend, each day in the hover and the table', () => {
  const html = renderToStaticMarkup(<LineChart label="Per day" format={String} empty="Nothing."
    days={['10-01', '10-02', '10-03']} lines={[{ name: 'Signed up', values: [2, 5, 3], tone: 2 }, { name: 'Paid', values: [0, 1, 1], tone: 0 }]} />);
  expect(html).toContain('role="img" aria-label="Per day"');
  expect(html.match(/<path class="chart-line-s3"/g)).toHaveLength(1);
  expect(html.match(/<path class="chart-line-s1"/g)).toHaveLength(1);
  expect(texts(html, 'chart-value')).toEqual(['3', '1']);
  expect(texts(html, 'chart-axis')).toEqual(['0', '5', '10-01', '10-02', '10-03']);   // 2.5 is not a count: no half-way line
  expect(html).toContain('<title>10-02: Signed up 5, Paid 1</title>');
  expect(html).toContain('chart-legend');
  expect(html).toContain('<th scope="row">10-03</th><td>3</td><td>1</td>');
  expect(renderToStaticMarkup(<LineChart label="x" days={['a']} lines={[{ name: 'n', values: [0] }]} format={String} empty="Nothing." />)).toContain('Nothing.');
});

test('meter: spent, the pace ahead, a 70% marker and the limit; past the limit in the error colour', () => {
  const under = renderToStaticMarkup(<Meter label="Month" value={84} forecast={151} limit={200} warnAt={0.7} format={(n) => `$${Math.round(n)}`} />);
  expect(under).toContain('role="img" aria-label="Month"');
  expect(under).toContain('<title>Spent $84</title>');
  expect(under).toContain('<title>On pace for $151</title>');
  expect(texts(under, 'chart-axis')).toEqual(['70%', '$0']);
  expect(texts(under, 'chart-value')).toEqual(['$200 limit']);
  expect(under).not.toContain('chart-over');
  const over = renderToStaticMarkup(<Meter label="Month" value={120} forecast={260} limit={200} warnAt={0.7} format={(n) => `$${Math.round(n)}`} />);
  expect(over).toContain('<title>$60 over the limit at this pace</title>');
  const none = renderToStaticMarkup(<Meter label="Month" value={0} forecast={0} limit={200} warnAt={0.7} format={(n) => `$${Math.round(n)}`} />);
  expect(none).not.toContain('Spent $0</title>');
  expect(none).toContain('Spent $0');   // the legend still says so
});

test('columns: the last value never lies on a taller column, and is left out when it cannot stand clear', () => {
  const y = (v: number) => 100 - v;   // 100 px for 100
  const at = (totals: number[], width = 30, step = 20) => lastLabelY({ totals, peak: totals.indexOf(Math.max(...totals)), step, width, y, gap: 4 });
  expect(at([1, 90, 0, 0, 0, 5])).toBe(95);           // nothing tall beside it: on its own column
  expect(at([90, 1, 1, 1, 60, 5])).toBe(40);          // the taller neighbour under its words: lifted over it
  expect(at([1, 1, 1, 1, 90, 5])).toBeNull();         // the highest column itself: that label has the place
  expect(at([1, 1, 90])).toBe(10);                    // the last is the highest
  const html = renderToStaticMarkup(<ColumnChart label="Cost" format={usd} empty="None." columns={[...Array.from({ length: 28 }, (_, i) => ({ key: `d${i}`, label: `d${i}`, values: [0] })), { key: 'a', label: '12-22', values: [9.5] }, { key: 'b', label: '12-23', values: [0.01] }]} />);
  expect(texts(html, 'chart-value')).toEqual(['$9.50']);
  // two dates never stand side by side at the end
  expect(texts(html, 'chart-axis').slice(-1)).toEqual(['12-23']);
  expect(texts(html, 'chart-axis')).not.toContain('12-22');
});
