"""Builds the rain loops (`rain`, `rain_light`) from two CC0 field recordings on Freesound:
  rain.wav (`rain`):        "Rain heavy 2 (rural)" by jmbphilmes (sound 200272), heavy rain on open land, no other sounds;
  light.wav (`rain_light`): "Light Rain" by soundrecorder7 (sound 167034), light rain, no thunder or other sounds.
Both CC0 1.0, from the public HQ previews (2026-11-17), decoded to mono 44.1 kHz float WAV first:
  ffmpeg -i <preview>.mp3 -ac 1 -ar 44100 -c:a pcm_f32le <name>.wav
Steps, per loop:
1. a high-pass at 120 Hz (2nd order, twice): rain is the hiss and the drops; the rumble under it would sit on the bass;
2. pick the steadiest stretch (the window whose loudness per half second varies least; 200272's thunder at 43-50 s
   is outside the searched range);
3. make it loop: LOOP seconds plus XFADE more, the extra tail cross-faded (equal power: rain is noise, so the two
   ends are uncorrelated) into the head, so the last sample flows into the first with no click and no dip;
4. loudness, K-weighted and ungated as tone.ts and make-oud.py: `rain` at -17 LUFS like the oud and the ney,
   `rain_light` 3 dB under (-20): a lighter rain is a quieter one. Peak <= -1 dBFS: the heavy rain's few big drops
   go through a 3 ms look-ahead limiter (wrapped around the loop) rather than turning the whole loop down.
   No fades: it is a loop.
Played with .loop(1): superdough repeats the buffer while the note lasts (s("rain").loop(1).slow(4)).
Deterministic. Usage (from studio/app): python3 scripts/make-rain.py <dir with 200272.wav and 167034.wav> public/kits/rain"""
import sys, json, numpy as np
from scipy.io import wavfile
from scipy.signal import lfilter
from scipy.ndimage import minimum_filter1d, uniform_filter1d

FS = 44100
LOOP, XFADE = 10.0, 1.0
# output name: (source file, search range in seconds)
# file names: the server's /kits/ route takes [a-z0-9-] only, so `rain_light` is rain/light.wav
SRC = {'rain': ('200272.wav', (3.0, 42.0), -17.0, 'rain'), 'rain_light': ('167034.wav', (1.0, 26.0), -20.0, 'light')}

def biquad(kind, f0, Q=1.0, gain_db=4):
    w = 2 * np.pi * f0 / FS; al = np.sin(w) / (2 * Q); c = np.cos(w)
    if kind == 'hs':
        A = 10 ** (gain_db / 40); s = 2 * np.sqrt(A) * al
        b = [A * (A + 1 + (A - 1) * c + s), -2 * A * (A - 1 + (A + 1) * c), A * (A + 1 + (A - 1) * c - s)]
        a = [A + 1 - (A - 1) * c + s, 2 * (A - 1 - (A + 1) * c), A + 1 - (A - 1) * c - s]
    else:  # 'hp'
        b = [(1 + c) / 2, -(1 + c), (1 + c) / 2]; a = [1 + al, -2 * c, 1 - al]
    return np.array(b) / a[0], np.array(a) / a[0]

def lufs(x):
    b, a = biquad('hs', 1500, np.sqrt(.5)); y = lfilter(b, a, x); b, a = biquad('hp', 38, .5); y = lfilter(b, a, y)
    return -0.691 + 10 * np.log10(2 * np.mean(y ** 2) + 1e-20)   # mono counted as both sides, as tone.ts

def load(p):
    sr, x = wavfile.read(p); assert sr == FS, (p, sr)
    x = x.astype(np.float64)
    if x.ndim > 1: x = x.mean(axis=1)
    return x / 32768 if np.max(np.abs(x)) > 2 else x

def steadiest(x, lo, hi, length):
    """Start of the window of `length` samples in [lo, hi) seconds whose half-second loudness varies least."""
    h = FS // 2; n = len(x) // h
    db = np.array([10 * np.log10(np.mean(x[i * h:(i + 1) * h] ** 2) + 1e-20) for i in range(n)])
    k = int(np.ceil(length / h)); best = None
    for i in range(int(lo * 2), int(hi * 2) - k + 1):
        v = np.std(db[i:i + k]) + 0.5 * (np.max(db[i:i + k]) - np.median(db[i:i + k]))   # no lone loud drop
        if best is None or v < best[0]: best = (v, i)
    return best[1] * h

def seamless(seg, n_loop, n_x):
    """seg has n_loop + n_x samples: its tail (which follows seg[n_loop - 1]) fades out over the head."""
    t = np.arange(n_x) / n_x
    out = seg[:n_loop].copy()
    out[:n_x] = seg[:n_x] * np.sin(0.5 * np.pi * t) + seg[n_loop:n_loop + n_x] * np.cos(0.5 * np.pi * t)
    return out

def limit(y, ceiling_db=-1.0, ms=3.0):
    """A look-ahead peak limiter, applied around the loop (the gain wraps too, so the seam stays seamless): the few big
    drops of the heavy rain come down to the ceiling over `ms`, the rest of the rain is untouched."""
    lim = 10 ** (ceiling_db / 20); w = int(ms * FS / 1000) | 1
    g = np.minimum(1, lim / (np.abs(y) + 1e-12))
    gp = np.concatenate([g[-w:], g, g[:w]])
    gp = uniform_filter1d(minimum_filter1d(gp, 2 * w + 1), 2 * w + 1)
    return y * gp[w:-w]

def seam(y, near=2048):
    """The jump from the last sample to the first, against the biggest step between neighbours near the seam."""
    steps = np.abs(np.diff(np.concatenate([y[-near:], y[:near]])))
    return float(abs(y[0] - y[-1])), float(np.max(np.delete(steps, near - 1)))

if __name__ == '__main__':
    src, out = sys.argv[1], sys.argv[2]
    n_loop, n_x = int(LOOP * FS), int(XFADE * FS)
    report = {}
    for name, (f, (lo, hi), ref, file) in SRC.items():
        x = load(f"{src}/{f}")
        for _ in range(2):
            b, a = biquad('hp', 120, np.sqrt(.5)); x = lfilter(b, a, x)
        start = steadiest(x, lo, hi, n_loop + n_x)
        y = seamless(x[start:start + n_loop + n_x], n_loop, n_x)
        for _ in range(3):   # the limiter takes a little loudness off: measure again
            y *= 10 ** ((ref - lufs(y)) / 20); y = limit(y)
        pk = np.max(np.abs(y)); lim = 10 ** (-1 / 20)
        if pk > lim: y *= lim / pk   # the smoothing may leave a hair over
        wavfile.write(f"{out}/{file}.wav", FS, np.round(np.clip(y, -1, 1) * 32767).astype(np.int16))
        jump, step = seam(y)
        report[name] = {'from': f, 'start_s': round(start / FS, 2), 'sec': round(len(y) / FS, 2), 'lufs': round(lufs(y), 1),
                        'peak_db': round(20 * np.log10(np.max(np.abs(y))), 1), 'seam_jump': round(jump, 4), 'max_step_near': round(step, 4)}
    print(json.dumps(report, indent=1))
