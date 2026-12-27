#!/usr/bin/env python3
"""Синтез усіх звуків гри: ефекти та дві авторські мелодії (струни в дусі бандури + сопілка). Потрібні numpy та ffmpeg."""
import os, subprocess, tempfile, wave
import numpy as np

SR = 44100
OUT = os.path.join(os.path.dirname(__file__), '..', 'assets', 'audio')
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(7)
T = lambda d: np.arange(int(SR * d)) / SR
def hz(n): return 440 * 2 ** ((n - 69) / 12)
def env(x, a=0.005, r=0.05):
    e = np.ones(len(x)); na, nr = int(SR * a), int(SR * r)
    if na: e[:na] = np.linspace(0, 1, na)
    if nr: e[-nr:] *= np.linspace(1, 0, nr)
    return x * e
def low(x, fc):
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR); return np.fft.irfft(X / (1 + (f / fc) ** 4), len(x))
def high(x, fc):
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR); return np.fft.irfft(X * (1 - 1 / (1 + (f / fc) ** 4)), len(x))
def pluck(f, d, bright=0.5, decay=0.9965):
    """Карплус—Стронг: щипок струни."""
    want = SR / f; n = max(2, int(round(want - 0.5))); ratio = (n + 0.5) / want  # фільтр додає пів семпла затримки
    buf = low(rng.uniform(-1, 1, n * 8), 1500 + 6500 * bright)[:n]; buf -= buf.mean(); buf /= np.abs(buf).max() + 1e-9
    total = int(SR * d * ratio) + 2; out = np.empty(total + n); out[:n] = buf
    for i in range(n, total + n, n):
        prev = out[i - n:i]; nxt = decay * 0.5 * (prev + np.roll(prev, 1)); m = min(n, total + n - i); out[i:i + m] = nxt[:m]
    out = np.interp(np.arange(int(SR * d)) * ratio, np.arange(len(out)), out)
    return env(out, 0.001, min(0.2, d * 0.4))
def flute(f, d, vib=5.2):
    t = T(d); ph = 2 * np.pi * f * t + 0.35 * np.sin(2 * np.pi * vib * t) * np.clip(t / 0.4, 0, 1)
    x = np.sin(ph) + 0.28 * np.sin(2 * ph) + 0.1 * np.sin(3 * ph) + 0.03 * low(rng.normal(size=len(t)), 5000)
    return env(x, 0.07, min(0.16, d * 0.4)) * 0.6
def bell(f, d, k=(1, 2.76, 5.4), a=(1, 0.5, 0.25)):
    t = T(d); return env(sum(q * np.sin(2 * np.pi * f * m * t) * np.exp(-t * (4 + 3 * i) / d) for i, (m, q) in enumerate(zip(k, a))), 0.002, 0.05)
def knock(f, d=0.12, noise=0.5):
    t = T(d); return np.sin(2 * np.pi * f * t * (1 + 0.4 * np.exp(-t * 70))) * np.exp(-t * 45) + noise * low(rng.normal(size=len(t)), 2600) * np.exp(-t * 90)
def mix(d, items):
    x = np.zeros(int(SR * d))
    for at, s, g in items:
        i = int(at * SR); m = min(len(s), len(x) - i)
        if m > 0: x[i:i + m] += s[:m] * g
    return x
def room(x, wet=0.2, d=0.9):
    n = int(SR * d); ir = low(rng.normal(size=n), 5000) * np.exp(-np.arange(n) / SR * 5 / d); ir /= np.sqrt((ir ** 2).sum())
    L = len(x) + n; y = np.fft.irfft(np.fft.rfft(x, L) * np.fft.rfft(ir, L), L); return np.pad(x, (0, n)) + wet * y
def save(name, x, peak=0.8, kbps=96, stereo=None):
    x = x if stereo is None else np.stack([x, stereo], 1); x = x / (np.abs(x).max() + 1e-9) * peak
    with tempfile.NamedTemporaryFile(suffix='.wav', delete=False) as f: tmp = f.name
    with wave.open(tmp, 'wb') as w: w.setnchannels(1 if x.ndim == 1 else 2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((x * 32767).astype('<i2').tobytes())
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', tmp, '-b:a', f'{kbps}k', os.path.join(OUT, name + '.mp3')], check=True); os.unlink(tmp)

def effects():
    hits = [0, .09, .17, .3, .37, .5, .58, .69, .76, .83, .88]
    save('dice', room(mix(1.1, [(t, knock(rng.uniform(700, 1500), 0.09, 0.9), 0.9 * (1 - t * 0.6)) for t in hits]), 0.12, 0.3))
    save('step', room(mix(0.16, [(0, knock(430, 0.12, 0.3), 1)]), 0.08, 0.15), 0.5)
    save('land', room(mix(0.35, [(0, knock(180, 0.2, 0.4), 1), (0.09, knock(260, 0.12, 0.2), 0.4)]), 0.15, 0.3), 0.7)
    save('buy', room(mix(1.3, [(0, knock(150, 0.18, 0.9), 0.9)] + [(0.14 + i * 0.09, pluck(hz(n), 0.9, 0.7), 0.6) for i, n in enumerate([62, 66, 69, 74])]), 0.25))
    coin = lambda f: bell(f, 0.5, (1, 1.51, 2.63), (1, 0.7, 0.4))
    save('gain', room(mix(0.9, [(i * 0.075, coin(f), 0.6) for i, f in enumerate([1900, 2300, 2750, 3150])]), 0.15), 0.6)
    save('pay', room(mix(0.8, [(i * 0.1, coin(f), 0.6) for i, f in enumerate([2500, 2000, 1500])]), 0.12), 0.55)
    t = T(0.38); sw = high(low(rng.normal(size=len(t)), 5200), 900) * np.sin(np.pi * t / 0.38) ** 2
    save('card', room(mix(1.0, [(0, sw, 0.9), (0.3, pluck(hz(78), 0.6, 0.8), 0.4), (0.38, pluck(hz(81), 0.6, 0.8), 0.4)]), 0.2), 0.6)
    save('auction', room(mix(1.7, [(0, bell(660, 1.4), 0.8), (0.28, bell(660, 1.4), 0.8), (0.75, knock(210, 0.2, 0.8), 1)]), 0.25), 0.7)
    save('bid', room(mix(0.25, [(0, knock(320, 0.15, 0.6), 1)]), 0.1, 0.2), 0.55)
    save('deal', room(mix(1.4, [(i * 0.11, pluck(hz(n), 1.1, 0.6), 0.6) for i, n in enumerate([57, 64, 69, 73, 76])]), 0.3), 0.7)
    save('build', room(mix(0.95, [(i * 0.17, knock(f, 0.12, 0.9), 0.9) for i, f in enumerate([520, 560, 520])] + [(0.52, pluck(hz(74), 0.5, 0.7), 0.5)]), 0.2, 0.4), 0.7)
    save('jail', room(mix(1.2, [(0, bell(196, 1.0, (1, 2.1, 3.7, 5.1), (1, 0.8, 0.6, 0.4)), 1), (0.2, bell(147, 1.0, (1, 2.1, 3.7, 5.1), (1, 0.8, 0.6, 0.4)), 1)]), 0.3), 0.6)
    save('bankrupt', room(mix(2.4, [(i * 0.33, pluck(hz(n), 1.4, 0.3), 0.8) for i, n in enumerate([69, 65, 62, 57])] + [(1.35, pluck(hz(45), 1.0, 0.2), 0.9)]), 0.35), 0.7)
    win = [(0, 62), (.16, 66), (.32, 69), (.48, 74), (.8, 73), (.96, 74), (1.12, 78), (1.44, 81)]
    save('win', room(mix(3.6, [(t, pluck(hz(n), 1.6, 0.7), 0.55) for t, n in win] + [(t, flute(hz(n), 0.36), 0.3) for t, n in win] + [(1.44 + i * 0.03, pluck(hz(n), 2, 0.5), 0.5) for i, n in enumerate([50, 57, 62, 66, 69, 74])] + [(1.44, flute(hz(81), 1.5), 0.35)]), 0.35), 0.8)
    save('turn', room(mix(0.8, [(0, pluck(hz(69), 0.7, 0.6), 0.6), (0.11, pluck(hz(74), 0.7, 0.6), 0.6)]), 0.2), 0.5)
    save('click', mix(0.06, [(0, knock(900, 0.05, 0.2), 1)]), 0.3)

def tune(name, bpm, bars, chords, lead, bass_pat, lead_gain):
    """Авторська п'єса. Лад — український дорійський (IV підвищений ступінь)."""
    b = 60 / bpm; L = bars * 3 * b; tail = 3.0; left, right, fl = [], [], []
    for bar in range(bars):
        root, triad = chords[bar % len(chords)]; t0 = bar * 3 * b; soft = 0.75 if bar < 2 or bar >= bars - 2 else 1
        left.append((t0, pluck(hz(root), 3 * b + 0.6, 0.25, 0.998), 0.55 * soft))
        for i, k in enumerate(bass_pat):
            at = t0 + (i + 1) * b / 2 + rng.uniform(-0.006, 0.006); n = triad[k % len(triad)] + 12 * (k // len(triad))
            (left if i % 2 else right).append((at, pluck(hz(n), 1.6, 0.42), rng.uniform(0.2, 0.28) * soft))
    for at, n, d in lead:
        if at * b < L:
            fl.append((at * b, flute(hz(n), d * b * 0.96), lead_gain)); right.append((at * b, pluck(hz(n), 1.2, 0.6), 0.22))
    total = L + tail; f = mix(total, fl); a = room(mix(total, left) + f * 0.8, 0.22, 1.6)[:int(total * SR)]; c = room(mix(total, right) + f, 0.22, 1.6)[:int(total * SR)]
    n = int(L * SR)  # хвіст накладається на початок — безшовна петля
    for x in (a, c): x[:len(x) - n] += x[n:]
    save(name, a[:n], 0.62, 112, stereo=c[:n])

def music():
    D, A, G, C, Em, Bm = (50, [57, 62, 65]), (45, [57, 61, 64]), (43, [55, 59, 62]), (48, [55, 60, 64]), (52, [56, 59, 64]), (46, [58, 62, 65])
    ph = lambda s, seq: [(s + x, n, d) for x, n, d in seq]
    a1 = [(0, 69, 1), (1, 68, .5), (1.5, 69, .5), (2, 71, 1), (3, 72, 1.5), (4.5, 71, .5), (5, 69, 1), (6, 68, 1), (7, 65, 1), (8, 64, 1), (9, 62, 3)]
    a2 = [(0, 69, 1), (1, 72, 1), (2, 74, 1), (3, 76, 1.5), (4.5, 74, .5), (5, 72, 1), (6, 71, 1), (7, 68, 1), (8, 71, 1), (9, 69, 3)]
    b1 = [(0, 74, 2), (2, 72, 1), (3, 71, 1), (4, 72, .5), (4.5, 71, .5), (5, 69, 1), (6, 68, 1.5), (7.5, 69, .5), (8, 71, 1), (9, 69, 2.5)]
    b2 = [(0, 65, 1), (1, 69, 1), (2, 68, 1), (3, 69, 1.5), (4.5, 68, .5), (5, 65, 1), (6, 64, 1), (7, 65, .5), (7.5, 64, .5), (8, 61, 1), (9, 62, 3)]
    tune('music-game', 84, 40, [D, D, Bm, A, D, G, A, D, G, D, Em, A, D, C, A, D],
         ph(12, a1) + ph(24, a2) + ph(48, b1) + ph(60, b2) + ph(84, a2) + ph(96, a1), [0, 2, 1, 3, 2], 0.16)
    m1 = [(0, 74, 1.5), (1.5, 72, .5), (2, 71, 1), (3, 69, 2), (5, 68, 1), (6, 69, 1), (7, 71, 1), (8, 72, 1), (9, 74, 3)]
    m2 = [(0, 77, 1.5), (1.5, 76, .5), (2, 74, 1), (3, 76, 1), (4, 74, 1), (5, 72, 1), (6, 71, 1), (7, 68, 1), (8, 71, 1), (9, 69, 3)]
    tune('music-menu', 66, 24, [D, G, D, A, Bm, G, A, D], ph(6, m1) + ph(18, m2) + ph(36, b1) + ph(48, a1), [0, 1, 2, 3, 2], 0.2)

def check():
    for n in (45, 62, 74, 81):
        x = pluck(hz(n), 1.5, 0.5); X = np.abs(np.fft.rfft(x * np.hanning(len(x)), 1 << 19)); f = np.fft.rfftfreq(1 << 19, 1 / SR)
        m = (f > hz(n) * 0.94) & (f < hz(n) * 1.06); cents = 1200 * np.log2(f[m][X[m].argmax()] / hz(n)); assert abs(cents) < 8, (n, cents)

if __name__ == '__main__':
    check()
    effects(); music()
    for f in sorted(os.listdir(OUT)): print(f, os.path.getsize(os.path.join(OUT, f)) // 1024, 'КБ')
