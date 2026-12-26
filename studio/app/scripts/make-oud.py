"""Builds the oud sample points from the three CC0 notes (hammondman, Freesound 172682/172683/172684):
1. measure each source's real pitch (they are -2/-17/-13 cents off) so every output is in tune;
2. repitch by resampling, then undo the body shift with a static EQ: the oud body is a fixed resonator, so the
   long-term spectral envelope of the source S(f) is the body; after resampling by r it sits at S(f/r); the filter
   S(f)/S(f/r) (smoothed, clamped +-12 dB) puts the body back where it was (formant-preserving repitch);
3. add a synthesised pick: a 3 ms band-passed noise click (1.5-6 kHz) plus a bright string attack (harmonics up to
   6 kHz, decaying in 20-120 ms, gliding 8 cents down to pitch over 30 ms), so the attack has a real 2-4 kHz band;
4. set loudness to -17 LUFS (K-weighted, ungated, as tone.ts; the original notes measured about -16), peak <= -1 dBFS, trim at -50 dB, fade.
Deterministic (seeded noise). Usage (from studio/app): python3 scripts/make-oud.py <dir with the three original CC0 notes g2/a2/c3.wav> public/kits/oud
The originals are in git history (commit bb971578), since the built g2/a2/c3 replace them."""
import sys, json, numpy as np
from scipy.io import wavfile
from scipy.signal import lfilter, resample_poly
from fractions import Fraction

FS = 44100
SRC = {43: 'g2', 45: 'a2', 48: 'c3'}
NAMES = ['c', 'c#', 'd', 'eb', 'e', 'f', 'f#', 'g', 'ab', 'a', 'bb', 'b']
TARGETS = [36, 39, 42, 43, 45, 48, 51, 54, 57, 60, 63]
name = lambda m: f"{NAMES[m % 12]}{m // 12 - 1}".replace('#', 's')

def load(p):
    sr, x = wavfile.read(p); assert sr == FS
    return x.astype(np.float64) / 32768

def f0_of(x, nom, a=.05, b=.4):
    """The pitch heard: 50-400 ms after the pluck (a string starts sharp and settles, so a later window reads lower)."""
    seg = x[int(a * FS):int(b * FS)]; n = 1 << 19
    X = np.abs(np.fft.rfft(seg * np.hanning(len(seg)), n)); fr = np.fft.rfftfreq(n, 1 / FS)
    hps = X.copy()
    for h in (2, 3, 4): hps[:len(X) // h] *= X[::h][:len(X) // h]
    m = (fr > nom / 1.3) & (fr < nom * 1.3); i = np.argmax(hps * m)
    a, b, c = np.log(X[i - 1:i + 2] + 1e-12); p = 0.5 * (a - c) / (a - 2 * b + c)
    return fr[i] + p * (fr[1] - fr[0])

def biquad(kind, f0, Q=1.0, gain_db=4):
    w = 2 * np.pi * f0 / FS; al = np.sin(w) / (2 * Q); c = np.cos(w)
    if kind == 'hs':
        A = 10 ** (gain_db / 40); s = 2 * np.sqrt(A) * al
        b = [A * (A + 1 + (A - 1) * c + s), -2 * A * (A - 1 + (A + 1) * c), A * (A + 1 + (A - 1) * c - s)]
        a = [A + 1 - (A - 1) * c + s, 2 * (A - 1 - (A + 1) * c), A + 1 - (A - 1) * c - s]
    elif kind == 'hp':
        b = [(1 + c) / 2, -(1 + c), (1 + c) / 2]; a = [1 + al, -2 * c, 1 - al]
    elif kind == 'bp':
        b = [al, 0, -al]; a = [1 + al, -2 * c, 1 - al]
    return np.array(b) / a[0], np.array(a) / a[0]

def lufs(x):
    b, a = biquad('hs', 1500, np.sqrt(.5)); y = lfilter(b, a, x); b, a = biquad('hp', 38, .5); y = lfilter(b, a, y)
    return -0.691 + 10 * np.log10(2 * np.mean(y ** 2) + 1e-20)   # mono counted as both sides, as tone.ts

def envelope(x, f0):
    """Long-term power spectrum smoothed over max(1/3 octave, 3 harmonics): the body, not the partials."""
    n = 1 << 16; X = np.zeros(n // 2 + 1); hop = n // 4
    for i in range(0, max(1, len(x) - n), hop):
        X += np.abs(np.fft.rfft(np.pad(x[i:i + n], (0, max(0, n - len(x[i:i + n])))) * np.hanning(n))) ** 2
    fr = np.fft.rfftfreq(n, 1 / FS); c = np.concatenate([[0], np.cumsum(X)])
    out = np.empty_like(X)
    for k, f in enumerate(fr):
        half = max(f * (2 ** (1 / 6) - 1), 1.5 * f0)
        lo = np.searchsorted(fr, f - half); hi = max(lo + 1, np.searchsorted(fr, f + half))
        out[k] = (c[hi] - c[lo]) / (hi - lo)
    return fr, out + out.max() * 1e-9

def repitch(x, ratio, f0):
    """Resample by `ratio` (pitch up when > 1), then the static body correction."""
    fr_ = Fraction(1 / ratio).limit_denominator(2000)
    y = resample_poly(x, fr_.numerator, fr_.denominator)
    fr, S = envelope(x, f0)
    shifted = np.interp(fr / ratio, fr, S)   # the body after resampling sits at S(f / r)
    H = np.sqrt(S / shifted); H = np.clip(H, 10 ** (-12 / 20), 10 ** (12 / 20))
    n = 1 << int(np.ceil(np.log2(len(y) + 4096)))
    Hn = np.interp(np.fft.rfftfreq(n, 1 / FS), fr, H)
    z = np.fft.irfft(np.fft.rfft(np.pad(y, (2048, n - len(y) - 2048))) * Hn, n)   # zero-phase
    return z[2048:2048 + len(y)]

def thock(length, seed):
    """The risha on gut/nylon: a soft, dark knock (low-mid noise, 6-10 ms), no bright click and no twang."""
    rng = np.random.default_rng(seed); t = np.arange(length) / FS
    n = rng.standard_normal(length) * np.exp(-t / 0.004) * (t < 0.03)
    b, a = biquad('bp', 320, 0.9); body = lfilter(b, a, n)
    b, a = biquad('bp', 900, 1.2); knock = lfilter(b, a, n) * 0.2
    return body + knock

def course(y, cents=4.0, delay_ms=2.5, level=0.85):
    """A double course: the same note on a second string a few cents sharp, a hair later (a light chorus)."""
    r = 2 ** (cents / 1200); fr_ = Fraction(1 / r).limit_denominator(4000)
    z = resample_poly(y, fr_.numerator, fr_.denominator)[:len(y)]
    z = np.pad(z, (int(delay_ms / 1000 * FS), 0))[:len(y)]
    z = np.pad(z, (0, len(y) - len(z)))
    return (y + level * z) / (1 + level)

def darken(y):
    """Little above 5 kHz, and no nasal 1-3 kHz peak: a gentle shelf down over 4 kHz, a wide dip at 2 kHz."""
    b, a = biquad('hs', 4000, np.sqrt(.5), -6); y = lfilter(b, a, y)
    w = 2 * np.pi * 2000 / FS; A = 10 ** (-3 / 40); al = np.sin(w) / (2 * 0.7); c = np.cos(w)
    b = np.array([1 + al * A, -2 * c, 1 - al * A]); a = np.array([1 + al / A, -2 * c, 1 - al / A])
    return lfilter(b / a[0], a / a[0], y)

def pick(f, length, seed):
    rng = np.random.default_rng(seed); t = np.arange(length) / FS
    click = rng.standard_normal(length) * np.exp(-t / 0.0012) * (t < 0.006)
    b, a = biquad('bp', 3000, 0.7); click = lfilter(b, a, click)
    glide = f * 2 ** ((8 / 1200) * np.exp(-t / 0.03))     # 8 cents sharp at the pluck, settling in ~30 ms
    ph = 2 * np.pi * np.cumsum(glide) / FS
    s = np.zeros(length)
    for k in range(2, int(6000 / f) + 1):
        fk = k * f
        if fk < 900: continue
        tau = 0.12 * (1000 / fk) ** 0.8                    # higher partials die faster, as a plucked gut/nylon string
        s += np.sin(k * ph + rng.uniform(0, 2 * np.pi)) * np.exp(-t / tau) / k ** 0.6
    s *= np.minimum(1, t / 0.0007)
    return click, s

def finish(x, ref_lufs):
    x = x * 10 ** ((ref_lufs - lufs(x)) / 20)
    pk = np.max(np.abs(x)); lim = 10 ** (-1 / 20)
    if pk > lim: x *= lim / pk
    thr = 10 ** (-50 / 20) * np.max(np.abs(x))
    last = np.nonzero(np.abs(x) > thr)[0][-1]; x = x[:last + 1]
    n = len(x) // 4; x[-n:] *= 0.5 * (1 + np.cos(np.pi * np.arange(n) / n))
    x[:44] *= np.linspace(0, 1, 44)
    return x

if __name__ == '__main__':
    src, out = sys.argv[1], sys.argv[2]
    srcs = {m: load(f"{src}/{n}.wav") for m, n in SRC.items()}
    real = {m: f0_of(x, 440 * 2 ** ((m - 69) / 12)) for m, x in srcs.items()}
    ref = -17.0   # the existing oud notes measure about -16 to -17; -17 leaves every point room under the -1 dB peak
    report = {}
    for m in TARGETS:
        k = min(SRC, key=lambda k: (abs(k - m), -k))
        target = 440 * 2 ** ((m - 69) / 12); ratio = target / real[k]
        y = repitch(srcs[k], ratio, real[k]) if abs(1200 * np.log2(ratio)) > 1 else srcs[k].copy()
        # the heard window of the result maps onto a different stretch of the source: measure the result and correct once
        ratio *= target / f0_of(y, target)
        y = repitch(srcs[k], ratio, real[k])
        # a real double course and the risha's soft knock; no synthesised bright twang (it read as a sitar)
        y = course(y)
        k_ = thock(len(y), m); pk = np.max(np.abs(y))
        y = darken(y + k_ / np.max(np.abs(k_)) * pk * 10 ** (-26 / 20))
        y = finish(y, ref)
        wavfile.write(f"{out}/{name(m)}.wav", FS, np.round(np.clip(y, -1, 32767 / 32768) * 32767).astype(np.int16))
        report[name(m)] = {'from': SRC[k], 'shift_st': round(12 * np.log2(ratio), 2), 'sec': round(len(y) / FS, 2), 'lufs': round(lufs(y), 1)}
    print(json.dumps({'source_cents': {SRC[m]: round(1200 * np.log2(f / (440 * 2 ** ((m - 69) / 12))), 1) for m, f in real.items()}, 'ref_lufs': round(ref, 1), 'points': report}, indent=1))
