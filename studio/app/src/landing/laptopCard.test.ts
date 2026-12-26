// The home page's track card (tryBox.ts songHtml). The visitor's own track: the track's row, the change row (one
// free change with no account), "Keep my track" as the main button, then the small links: "Share link", and on a
// phone "Send to my laptop" (it opens the address in the card). A track opened by its own link keeps the plain card:
// "Keep this track".
import { expect, test } from 'vitest';
import { changeHtml, changeState, keepHref, playingWords, songHtml } from './tryBox';

const song = { id: 'abc123def456', request: 'calm <piano>', code: 'note("c")' };

test('a phone, the own track: Keep my track is the main button; Share link and Send to my laptop are small links', () => {
  const html = songHtml(song, true, { change: { left: true } });
  expect(html).toContain('data-laptop="start"');
  const keep = html.slice(html.indexOf('class="ld-own-keep"'), html.indexOf('data-laptop-part="form"'));
  expect(keep).toMatch(/class="ld-make ld-make-big" data-email-signin="" data-return="\/open\?try=abc123def456" data-try-keep>Keep my track</);
  expect(keep).toContain('Free: this track saved, 5 changes a week, 3 projects.');
  expect(keep).toMatch(/class="ld-keep-here" data-try-share>Share link</);
  expect(keep).toMatch(/class="ld-keep-here" data-laptop-open>Send to my laptop</);
  // one main button in the card's first part
  expect(keep.match(/ld-make-big/g)).toHaveLength(1);
  // the send box: one email field and Send link, "No code, no password"
  const form = html.slice(html.indexOf('data-laptop-part="form"'), html.indexOf('data-laptop-part="sent"'));
  expect(form.match(/<input /g)).toHaveLength(1);
  expect(form).toContain('type="email"');
  expect(form).toContain('>Send link<');
  expect(form).toContain('No code, no password.');
  // sent
  const sent = html.slice(html.indexOf('data-laptop-part="sent"'));
  expect(sent).toContain('Sent. Open the email on your laptop.');
  expect(sent).toContain('>Keep playing here<');
  // the request is escaped
  expect(html).not.toContain('<piano>');
});

test('a laptop, the own track: the same card with no word about a laptop', () => {
  const html = songHtml(song, false, { change: { left: true } });
  expect(html).toContain('>Keep my track<');
  expect(html).toContain('>Share link<');
  expect(html).toContain(`data-return="${keepHref(song.id)}"`);
  expect(html).not.toMatch(/data-laptop|to my laptop/i);
});

test('the change row, state 1: "Change it", "1 free change", three chips and a small box', () => {
  const html = songHtml(song, true, { change: { left: true } });
  expect(html).toContain('data-change-state="open"');
  expect(html).toMatch(/<span>Change it<\/span><span class="ld-change-free">1 free change<\/span>/);
  expect([...html.matchAll(/data-change-chip="(\w+)">([^<]+)</g)].map((m) => [m[1], m[2]])).toEqual([['faster', 'Faster'], ['bass', 'Add bass'], ['darker', 'Darker']]);
  expect(html).toContain('placeholder="Or type a change"');
  expect(html).toContain('maxlength="200"');
});

test('the change row, state 2: what changed, "Free change used", and what keeping gives (5 free changes a week)', () => {
  const html = songHtml(song, true, { change: { left: false, chip: 'faster', text: 'Make it faster' } });
  expect(html).toContain('data-change-state="used"');
  expect(html).toMatch(/<span>Changed: faster<\/span><span class="ld-change-free">Free change used<\/span>/);
  expect(html).toContain('Keep your track to change it more. You get 5 free changes a week.');
  expect(html).not.toContain('data-change-chip');
  // typed words are shown as typed, escaped
  expect(changeHtml('used', { left: false, chip: null, text: 'more <drums>' })).toContain('Changed: more &#60;drums&#62;');
  expect(playingWords({ left: false, chip: 'faster', text: 'Make it faster' })).toBe('Playing · now faster');
  expect(playingWords({ left: false, chip: null, text: 'more drums' })).toBe('Playing · changed');
  expect(playingWords({ left: true })).toBe('Playing');
  expect(playingWords(null)).toBe('Playing');
});

test('no change row when there is nothing to offer: an older server, or a change that can no longer be asked', () => {
  expect(changeState(undefined)).toBe('none');
  expect(changeState(null)).toBe('none');
  expect(changeState({ left: false })).toBe('none');
  expect(changeState({ left: true })).toBe('open');
  expect(changeState({ left: false, chip: null, text: 'x' })).toBe('used');
  const html = songHtml(song, true, {});
  expect(html).toContain('data-change-state="none"');
  expect(html).not.toContain('Change it');
  expect(html).toContain('>Keep my track<');
});

test('a track opened by its own link: the plain card, Keep this track, no change row', () => {
  const html = songHtml(song);
  expect(html).toContain('>Keep this track<');
  expect(html).toContain(`data-return="${keepHref(song.id)}"`);
  expect(html).not.toMatch(/laptop/i);
  expect(html).not.toContain('data-change');
  expect(html).not.toContain('Share link');
});

// ---- "The feel" on the visitor's own track -------------------------------------------

test('the feel: five plain lines, the note and "Change feel" under the track row; the card writes no name', () => {
  const feel = { tempo: '100 to 110 BPM, steady', groove: 'a kick on every beat', key: 'minor, a little dark', sounds: 'warm bass, bright plucks', mood: 'calm, but it moves' };
  const named = { ...song, request: 'something like the Copper Owls' };
  const html = songHtml(named, true, { change: { left: true }, feel });
  expect(html).toContain('data-feel');
  for (const line of Object.values(feel)) expect(html).toContain(line);
  expect(html).toContain('A new melody, not a copy. Nothing was uploaded.');
  expect(html).toContain('data-feel-change');
  // the visitor's own request shows what they typed; the feel block itself has no name in it
  const block = html.slice(html.indexOf('<section class="ld-feel"'), html.indexOf('</section>'));
  expect(block).not.toMatch(/copper|owls/i);
  expect(html.indexOf('data-feel')).toBeGreaterThan(html.indexOf('data-try-play'));
  expect(html.indexOf('data-feel')).toBeLessThan(html.indexOf('data-change '));
  // with the free change used there is nothing for "Change feel" to lead to
  expect(songHtml(named, true, { change: { left: false, text: 'darker' }, feel })).not.toContain('data-feel-change');
  // no feel, no block; and a track opened by its link has none
  expect(songHtml(song, true, { change: { left: true } })).not.toContain('data-feel');
  expect(songHtml(named)).not.toContain('data-feel');
});
