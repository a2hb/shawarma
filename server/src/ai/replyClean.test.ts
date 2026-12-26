import { describe, expect, it } from 'vitest';
import { cleanReply, ReplyCleaner } from './replyClean';

describe('cleanReply', () => {
  it('turns cycles per minute into BPM', () => {
    expect(cleanReply('I slowed it to 34 cycles per minute so the groove breathes.')).toBe('I slowed it to 136 BPM so the groove breathes.');
    expect(cleanReply('Now at about 30 cpm.')).toBe('Now at 120 BPM.');
    expect(cleanReply('It runs at 120 BPM (30 cpm) now.')).toBe('It runs at 120 BPM now.');
    expect(cleanReply('Your breakbeat is one 8-step bar at 136 BPM (34 cycles per minute at four beats per cycle).')).toBe('Your breakbeat is one 8-step bar at 136 BPM.');
  });

  it('drops sentences about tools, checks and what could not be done', () => {
    // the three slips test
    expect(cleanReply('I added a darbuka on the offbeats. The code checks clean.')).toBe('I added a darbuka on the offbeats. ');
    expect(cleanReply("The bass now ducks under the kick. I couldn't listen to the result, so check the levels.")).toBe('The bass now ducks under the kick. ');
    expect(cleanReply('The piano is now an electric piano. The code checks clean with no unknown sounds.')).toBe('The piano is now an electric piano. ');
    expect(cleanReply("I raised the drums. I couldn't listen to the mix this time, so if it feels too hot, let me know.")).toBe('I raised the drums. ');
    expect(cleanReply('check_code found nothing. The hats roll at the end of each bar.')).toBe('The hats roll at the end of each bar.');
    expect(cleanReply("I haven't listened yet, but the snare sits on 3.")).toBe('');
  });

  it('never names the language: "Strudel" becomes "music code"', () => {
    expect(cleanReply('In Strudel, a tilde is a rest.')).toBe('In music code, a tilde is a rest.');
    expect(cleanReply('The hats are fine. Strudel code plays every quoted string as a pattern.')).toBe('The hats are fine. Music code plays every quoted string as a pattern.');
    expect(cleanReply("That is strudel's way of muting a part.")).toBe("That is music code's way of muting a part.");
  });

  it('leaves music words alone', () => {
    const s = 'The kick hits on 1 and the "and" of 2. Want me to add a riq? It checks the bar with a fill every 4 bars.';
    expect(cleanReply(s)).toBe(s);
    expect(cleanReply('Version 2.5 of the drop is louder.')).toBe('Version 2.5 of the drop is louder.');
  });

  it('keeps paragraph breaks', () => {
    expect(cleanReply('First part.\n\nThe code has no errors.\n\nLast part.')).toBe('First part.\n\n\n\nLast part.');
  });
});

describe('ReplyCleaner on a stream', () => {
  const run = (deltas: string[]) => {
    const c = new ReplyCleaner();
    return deltas.map((d) => c.push(d)).join('') + c.end();
  };

  it('gives the same result however the text is cut', () => {
    const text = 'The code checks clean. I moved the clap to beat 3 at 35 cycles per minute. Want a fill?';
    const want = 'I moved the clap to beat 3 at 140 BPM. Want a fill?';
    expect(run([text])).toBe(want);
    expect(run(text.split(''))).toBe(want);
    expect(run(['The code chec', 'ks clean. I moved the clap to beat 3 at 35 cyc', 'les per minute. Want a fill?'])).toBe(want);
  });

  it('holds an unfinished sentence until it ends', () => {
    const c = new ReplyCleaner();
    expect(c.push('The bass is warmer')).toBe('');
    expect(c.push(' now. And')).toBe('The bass is warmer now. ');
    expect(c.end()).toBe('And');
  });
});

describe('long runs of space do not stall the server', () => {
  const runs = [' ', '\t', ' '];
  it('cleans a reply with 100k spaces, tabs or no-break spaces in well under a second', () => {
    for (const ch of runs) {
      const text = `Here it is.${ch.repeat(100_000)}The kick is on 1 (about 30 cpm).`;
      const t0 = performance.now();
      const out = cleanReply(text);
      expect(performance.now() - t0, JSON.stringify(ch)).toBeLessThan(100);
      expect(out.startsWith('Here it is.')).toBe(true);
      expect(out.endsWith('The kick is on 1.')).toBe(true);
    }
  });

  it('streams 100k spaces in small pieces without going back over the whole run each time', () => {
    const c = new ReplyCleaner();
    const t0 = performance.now();
    let out = c.push('Here it is. ');
    for (let i = 0; i < 10_000; i++) out += c.push(' '.repeat(10));
    out += c.push('The hats roll.') + c.end();
    expect(performance.now() - t0).toBeLessThan(300);
    expect(out.startsWith('Here it is.')).toBe(true);
    expect(out.endsWith('The hats roll.')).toBe(true);
  });

  it('a long sentence cut for length still never names the language', () => {
    const c = new ReplyCleaner();
    let out = '';
    for (let i = 0; i < 500; i++) out += c.push('word strudel ');
    out += c.end();
    expect(out).not.toMatch(/strudel/i);
  });
});
