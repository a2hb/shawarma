// Plain words people use for sounds, mapped to the function names and terms the reference uses. The reference search
// is keyword search (BM25), so "muffled" alone never finds lpf. Before a query goes to the check service it is
// widened with these words. Keys are lower case; a key with a space matches as a phrase. Measure with recall.test.ts
// after a change here.
const SYNONYMS: [key: string, terms: string][] = [
  ['echo', 'delay delayfeedback'],
  ['muffled', 'lpf lowpass cutoff'],
  ['muffle', 'lpf lowpass cutoff'],
  ['muddy', 'hpf highpass hcutoff'],
  ['rumble', 'hpf highpass hcutoff'],
  ['arpeggiate', 'arp arpeggio'],
  ['arpeggio', 'arp'],
  ['arpeggios', 'arp'],
  ['filter sweep', 'lfo low frequency oscillator'],
  ['sweep the filter', 'lfo low frequency oscillator'],
  ['staccato', 'clip legato'],
  ['some of the time', 'sometimes sometimesBy'],
  ['verse and chorus', 'arrange'],
  ['hardware synth', 'midi'],
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const MATCHERS = SYNONYMS.map(([key, terms]) => ({ re: new RegExp(`\\b${escape(key)}\\b`, 'i'), terms: terms.split(' ') }));

/** The query plus the reference words for the plain words in it. Each added word appears once. */
export function expandQuery(query: string): string {
  const seen = new Set(query.toLowerCase().split(/\W+/).filter(Boolean));
  const added: string[] = [];
  for (const { re, terms } of MATCHERS) {
    if (!re.test(query)) continue;
    for (const t of terms) {
      if (seen.has(t.toLowerCase())) continue;
      seen.add(t.toLowerCase());
      added.push(t);
    }
  }
  return added.length ? `${query} ${added.join(' ')}` : query;
}
