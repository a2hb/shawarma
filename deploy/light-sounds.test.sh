#!/usr/bin/env bash
# Tests the light copies of the sounds (deploy/light-sounds.mts); no network, no server:
#   bash deploy/light-sounds.test.sh
# Needs ffmpeg with libopus (the app's image and a Mac's have it).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
tsx="$here/../server/node_modules/.bin/tsx"
fails=0
ok()  { echo "ok   $*"; }
bad() { echo "FAIL $*"; fails=$((fails + 1)); }

cat > "$tmp/t.mts" <<TS
import fs from 'node:fs';
import path from 'node:path';
import { gmFirstFonts, GM_PIN } from '$here/fetch-samples.mts';
import { compare, decode, encode, encodeExact, framesAt48, gitId, lighten, LIMITS, makeCopies, problems, splitFont, wavInfo } from '$here/light-sounds.mts';
import { lightPackUrl, originalLength, parseLightList } from '$here/../studio/shared/src/lightSounds.ts';
let fails = 0;
const check = (ok: boolean, desc: string, more: unknown = '') => { console.log((ok ? 'ok   ' : 'FAIL ') + desc + (ok ? '' : ' ' + JSON.stringify(more))); if (!ok) fails++; };
/** A 16-bit WAV. */
const wav = (rate: number, chs: Float32Array[]) => {
  const n = chs[0].length, b = Buffer.alloc(44 + n * chs.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(chs.length, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * chs.length * 2, 28); b.writeUInt16LE(chs.length * 2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * chs.length * 2, 40);
  chs.forEach((x, c) => x.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + (i * chs.length + c) * 2)));
  return b;
};
let seed = 1;
const noise = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647) * 2 - 1; };
/** A plucked note after 30 ms of silence. */
const pluck = (rate: number, sec: number, hz = 220) => Float32Array.from({ length: Math.round(rate * sec) }, (_, i) => { const t = i / rate - 0.03; return t < 0 ? 0 : 0.6 * Math.exp(-3 * t) * (Math.sin(2 * Math.PI * hz * t) + 0.3 * Math.sin(2 * Math.PI * hz * 3 * t)); });

const a = wav(44100, [pluck(44100, 1.237), pluck(44100, 1.237, 221)]);
const info = wavInfo(a)!;
check(info.channels === 2 && info.rate === 44100 && info.bits === 16 && info.frames === 54552, 'a WAV is read', info);
check(wavInfo(Buffer.from('not a wav, but long enough to look at: 0123456789 0123456789')) === null, 'something else is not');
const made = await lighten(a);
check(made.kind === 'opus' && made.copy !== null && made.copy.length < a.length / 4, 'a note becomes Opus, a quarter of the size at most', { ...made, copy: made.copy?.length });
check(JSON.stringify(originalLength(made.copy!)) === '{"frames":54552,"rate":44100}', 'the copy says the length of its original');
check((await encode(a, info, 160000)).equals(await encode(a, info, 160000)), 'the same input gives the same bytes');

// the check finds what would be heard
const o = await decode(a, 2), n = framesAt48(info);
const moved = (by: number) => o.map((x) => { const y = new Float32Array(x.length); for (let i = 0; i < y.length; i++) y[i] = x[i - by] ?? 0; return y; });
check(problems(compare(o, o, n)).length === 0, 'a sound is like itself', compare(o, o, n));
check(problems(compare(o, moved(2), n)).some((p) => p.startsWith('lag')), 'two samples late is found');
check(problems(compare(o, moved(-2), n)).some((p) => p.startsWith('lag')), 'two samples early is found');
check(problems(compare(o, o.map((x) => x.slice(0, -5)), n)).some((p) => p.startsWith('length')), 'five samples short is found');
check(problems(compare(o, o.map((x) => x.map((v) => v * 0.95)), n)).some((p) => p.startsWith('level')), 'half a decibel quieter is found');
check(problems(compare(o, o.map((x) => x.map((v, i) => (i < 1200 ? 0.01 : v))), n)).some((p) => p.startsWith('before')), 'a sound before the attack is found');
check(problems(compare(o, o.map((x) => x.map((v, i) => (i > 9600 && i < 10560 ? 0 : v))), n)).some((p) => p.startsWith('moment')), 'a hole of 20 ms is found');
check(problems(compare(o, o.map((x) => { let y = 0; return x.map((v) => (y += 0.1 * (v - y))); }), n)).some((p) => p.startsWith('band')), 'a duller sound is found');

// noise up to the very top: Opus would lose what is over 20 kHz, so FLAC or the WAV itself
const hat = Float32Array.from({ length: 9000 }, (_, i) => noise() * Math.exp(-i / 1500));
const bright = wav(44100, [hat]);
const b = await lighten(bright);
check(b.why.length > 0 && b.kind === 'flac', 'a bright noise does not become Opus', b.why);

const soft = Float32Array.from({ length: 9000 }, (_, i) => noise() * 0.02 * Math.exp(-i / 1500));
const exact = await encodeExact(wav(44100, [soft]), wavInfo(wav(44100, [soft]))!);
check(exact !== null && exact.readUInt32BE(22) === 9000, 'a FLAC copy holds the same samples and says how many', exact?.length);

// a GM instrument
const zone = (lo: number, hi: number, body: string) => \`{ midi:24 ,originalPitch:6000 ,keyRangeLow:\${lo} ,keyRangeHigh:\${hi} ,loopStart:10 ,loopEnd:20 ,coarseTune:0 ,fineTune:-3 ,sampleRate:44100 ,ahdsr:false ,file:'\${Buffer.from(body).toString('base64')}' ,anchor:0.1 }\`;
const font = \`console.log('load x');\\nvar _tone_x={\\n\\tzones:[\\n\${zone(0, 60, 'ID3 low')}\\n,\${zone(61, 127, 'ID3 high')}\\n]};\`;
const parts = splitFont(font);
check(JSON.stringify(parts?.zones) === '[[6000,0,60,10,20,0,-3,44100],[6000,61,127,10,20,0,-3,44100]]' && parts!.files[1].toString() === 'ID3 high', 'an instrument is taken apart', parts?.zones);
check(splitFont(font.replace("file:'", "sample:'")) === null && splitFont('var x={ zones:[] }') === null, 'one with other parts is left whole');

const first = await gmFirstFonts();
check(first.length > 100 && first.every((f) => GM_PIN.files[f] || GM_PIN.absent.includes(f)), 'the soundfont of each instrument is known and pinned', first.length);

// the job, on a small packs folder
const packs = '$tmp/packs', put = (f: string, x: Buffer | string) => { fs.mkdirSync(path.dirname(path.join(packs, f)), { recursive: true }); fs.writeFileSync(path.join(packs, f), x); };
put('VCSL/Harp & Co/A#1.wav', a); put('VCSL/hat.wav', bright); put('VCSL/broken.wav', 'RIFFxxxxWAVE and nothing more, just some text that is long enough'); put('uzu-drumkit/bd/1.wav', a);
put('gm/good.js', font); put('gm/changed.js', font + ' ');
const pin = { repo: '', commit: '', folder: '', absent: [], files: { good: gitId(Buffer.from(font)), changed: gitId(Buffer.from(font)) } };
const before = fs.readFileSync(path.join(packs, 'VCSL/Harp & Co/A#1.wav'));
const read = () => parseLightList(JSON.parse(fs.readFileSync(path.join(packs, 'light-1.json'), 'utf8')))!;
const quiet = { log: () => {}, pin, fonts: ['good', 'changed', 'not there'] };

const none = await makeCopies(packs, { ...quiet, free: async () => 3 });
check(none.stopped !== null && none.made === 0 && !fs.existsSync(path.join(packs, 'light-1/VCSL')), 'a full disk: nothing is made, nothing fails', none);
check(read().wav.VCSL.length === 3 && Object.keys(read().gm).length === 0, '  and the list offers nothing');
let calls = 0;
const half = await makeCopies(packs, { ...quiet, free: async () => (++calls > 3 ? 3 : 100) });
check(half.stopped !== null && half.made === 1, 'a disk that fills on the way: it stops there', half);
const r = await makeCopies(packs, quiet);
const list = read();
check(r.stopped === null && r.kept === 1 && r.made >= 1 && r.fonts === 1, 'the next run makes the rest', r);
check(list.wav.VCSL.includes('broken.wav') && list.wav['uzu-drumkit'].length === 0, 'what has no copy is in the list', list.wav);
check(Object.keys(list.gm).join() === 'good', 'an instrument that is not the pinned file is not split', Object.keys(list.gm));
const at = lightPackUrl('https://x.test/packs/VCSL/Harp%20%26%20Co/A%231.wav', 'https://x.test/packs', list)!;
check(fs.existsSync(path.join(packs, decodeURIComponent(at.url.slice('https://x.test/packs/'.length)))), 'the player finds the copy where the job put it', at);
check(fs.readFileSync(path.join(packs, 'light-1/gm/good/1.mp3'), 'utf8') === 'ID3 high', 'the parts of an instrument are there, byte for byte');
check(fs.readFileSync(path.join(packs, 'VCSL/Harp & Co/A#1.wav')).equals(before), 'the originals are as they were');
check(!fs.readdirSync(packs, { recursive: true }).some((f) => String(f).endsWith('.part')), 'no half files are left');
const again = await makeCopies(packs, quiet);
check(again.made === 0 && again.kept === r.kept + r.made && again.refused === r.refused, 'a run with nothing to do does nothing', again);
check(LIMITS.lag <= 0.5 && LIMITS.length <= 1, 'the limits on time stay where they were');
console.log(fails ? '\n' + fails + ' failed' : '');
process.exit(fails ? 1 : 0);
TS
"$tsx" "$tmp/t.mts" || fails=$((fails + 1))

"$tsx" "$here/light-sounds.mts" --kits "$here/../studio/app/public/kits" --check && ok "each copy of our own kits passes the check, and the lists of the FLAC and WAV ones are right" || bad "our own kits' copies (make them again: tsx deploy/light-sounds.mts --kits studio/app/public/kits)"

[ "$fails" = 0 ] && echo "all passed" || { echo "$fails failed"; exit 1; }
