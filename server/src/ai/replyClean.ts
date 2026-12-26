// The last guard on the assistant's words before the chat: the prompt asks for music words only, and short (Haiku)
// replies still slip about 1 in 10 ("the code checks clean", "I couldn't listen"). Tempo in cycles per minute
// becomes BPM (4 beats a cycle, as the prompt assumes); a sentence about tools, checks or what could not be done is
// dropped. Works on the stream: text is held to the end of each sentence, then passed on. The language's name, which
// the prompt keeps for the model only, becomes "music code" if it slips out.

const TOOL_NAMES = /\b(?:check_code|propose_edit|query_events|request_audio_analysis|search_examples|describe_feel)\b/i;
const PROCESS = [
  TOOL_NAMES,
  // "the code checks clean", "it checks out", "everything checked fine"
  /\b(?:code|it|everything|song|this|that)\s+(?:still\s+|now\s+)?(?:checks?|checked)\s+(?:out|clean|fine|ok(?:ay)?)\b/i,
  /\b(?:the\s+)?code\s+(?:has\s+no|runs\s+without(?:\s+any)?|is\s+free\s+of)\s+(?:errors?|problems?|issues?)\b/i,
  /\bno\s+(?:errors?|problems?|issues?)\s+(?:found\s+)?in\s+the\s+code\b/i,
  // "I couldn't listen", "I haven't listened to the result", "wasn't able to measure"
  /\b(?:couldn't|could\s+not|can't|cannot|didn't|did\s+not|haven't|have\s+not|wasn't\s+able\s+to|was\s+unable\s+to)\s+(?:yet\s+)?(?:listen|hear|measure|render|analy[sz]e)/i,
];
// an aside that only restates the tempo in cycles: "136 BPM (34 cycles per minute at four beats per cycle)"
// (it may start only where a run of space starts: from inside a long run it would read to its end again and again)
const CPM_ASIDE = /(?<!\s)\s*\([^()]*\b(?:cycles\s+per\s+minute|cpm)\b[^()]*\)/gi;
const CPM = /(?:about\s+|roughly\s+|~)?(\d+(?:\.\d+)?)\s*(?:cycles\s+per\s+minute|cpm)\b/gi;
// "Strudel", "Strudel code", "Strudel's": the person only ever reads "music code"
const LANGUAGE = /\bstrudel(?:\s+code)?\b/gi;
// the end of a sentence (kept with it), or a line break
const BOUNDARY = /[.!?]+["')\]]*(?:\s+|$)|\n+/g;
/** A run of space this long (not line breaks) is shown as one space: no reply needs it, and it costs time to clean. */
const LONG_SPACE = /[^\S\n]{64,}/g;
/** A "sentence" longer than this is passed on in parts, so the stream never goes over a huge one again and again. */
export const MAX_SENTENCE = 2000;

/** One sentence (with its trailing space or break), cleaned; '' when it should not be shown. */
export function cleanSentence(s: string): string {
  s = s.replace(LONG_SPACE, ' ');
  if (PROCESS.some((re) => re.test(s))) {
    // keep the line break it ended with, so paragraphs still split
    return /\n/.test(s) ? s.slice(s.search(/\n/)) : '';
  }
  return scrubName(s.replace(CPM_ASIDE, '').replace(CPM, (_m, n: string) => `${Math.round(Number(n) * 4)} BPM`));
}

/** The language's name as "music code" ("Music code" at the start): for any model text the person sees. */
export function scrubName(s: string): string {
  return s.replace(LANGUAGE, (_m, at: number, all: string) => (/^\s*$/.test(all.slice(0, at)) ? 'Music code' : 'music code'));
}

/**
 * The code the model wrote, with the language's name taken out of its comments (the person reads them, and a
 * shared track shows them). Strings are left as they are: a sound's or a sample's URL must still work.
 */
export function scrubCodeComments(code: string): string {
  if (!/strudel/i.test(code)) return code;
  let out = '';
  let i = 0;
  let quote = '';
  while (i < code.length) {
    const c = code[i];
    if (quote) {
      const end = c === '\\' ? i + 2 : c === quote ? i + 1 : -1;
      if (end > 0) { out += code.slice(i, end); i = end; if (c === quote) quote = ''; continue; }
      out += c; i++; continue;
    }
    if (c === '"' || c === "'" || c === '`') { quote = c; out += c; i++; continue; }
    if (c === '/' && (code[i + 1] === '/' || code[i + 1] === '*')) {
      const block = code[i + 1] === '*';
      let end = block ? code.indexOf('*/', i + 2) : code.indexOf('\n', i);
      end = end < 0 ? code.length : block ? end + 2 : end;
      out += code.slice(i, end).replace(LANGUAGE, 'music code');
      i = end;
      continue;
    }
    out += c; i++;
  }
  return out;
}

/** Splits text into sentences: every complete one, and the unfinished rest. */
function split(text: string): { done: string[]; rest: string } {
  const done: string[] = [];
  let last = 0;
  for (const m of text.matchAll(BOUNDARY)) {
    const end = m.index! + m[0].length;
    // "2.5", "e.g." mid-number: a boundary needs space or a break after it, which the pattern requires,
    // except at the very end of what has arrived (more may follow): hold that part
    if (end === text.length && !/\s$/.test(m[0])) break;
    done.push(text.slice(last, end));
    last = end;
  }
  let rest = text.slice(last);
  // no end in sight: pass the long part on, cut after its last space (a word is never cut, unless there is no space)
  while (rest.length > MAX_SENTENCE) {
    const space = rest.slice(0, MAX_SENTENCE).search(/\s\S*$/);
    const cut = space > 0 ? space + 1 : MAX_SENTENCE;
    done.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  return { done, rest };
}

/** Cleans a whole reply at once. */
export function cleanReply(text: string): string {
  const { done, rest } = split(text);
  const out = [...done, rest].map(cleanSentence).join('');
  // everything was process talk: say nothing rather than leave stray breaks
  return out.trim() ? out.replace(/^\s+/, '') : '';
}

/** The streaming form: push deltas in, get the cleaned text that is ready; end() returns the rest. */
export class ReplyCleaner {
  private buf = '';
  private started = false;

  /** `drop`: one more rule of the reply at hand, asked for each sentence (ai/feel.ts: a claim of likeness). */
  constructor(private readonly drop?: (sentence: string) => boolean) {}
  private clean = (s: string) => (this.drop?.(s) ? (/\n/.test(s) ? s.slice(s.search(/\n/)) : '') : cleanSentence(s));

  push(delta: string): string {
    this.buf += delta;
    const { done, rest } = split(this.buf);
    this.buf = rest;
    return this.out(done.map(this.clean).join(''));
  }

  end(): string {
    const last = this.buf;
    this.buf = '';
    return this.out(this.clean(last));
  }

  /** Nothing but space before the first words: a dropped first sentence leaves no gap. */
  private out(text: string): string {
    if (!this.started) {
      text = text.replace(/^\s+/, '');
      if (text) this.started = true;
    }
    return text;
  }
}
