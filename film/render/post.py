"""The film: three movements joined by dissolves, a score under them, the flight's sounds on top.
python3 post2.py [--draft]"""
import json, os, subprocess, sys, wave
import numpy as np
from PIL import Image, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
DRAFT = '--draft' in sys.argv
SRC = os.path.join(HERE, 'draft6' if DRAFT else 'frames6')
FPS, SR = 30, 48000
EV = json.load(open(os.path.join(HERE, 'events.json')))
TOTAL = EV['total']

# ---------------------------------------------------------------- picture
SHOTS = [('descent', 0, EV['gameIn'] + 1.0, True), ('slip', EV['gameIn'], EV['gameOut'] + 0.8, False), ('landing', EV['gameOut'], TOTAL, True)]

def load(shot, v):
    name, start, _, blur = shot
    k = min(int(round((v - start) * FPS)), int(round((shot[2] - start) * FPS)) - 1)
    subs = [os.path.join(SRC, name, f'{k:04d}_{j}.png') for j in (0, 1, 2)]
    if blur and not DRAFT and all(os.path.exists(f) for f in subs):
        arrs = [np.asarray(Image.open(os.path.join(SRC, name, f'{k:04d}_{j}.png')).convert('RGB'), dtype=np.float32) for j in (0, 1, 2)]
        return Image.fromarray((sum(arrs) / 3).round().astype(np.uint8))
    one = os.path.join(SRC, name, f'{k:04d}.png')
    return Image.open(one if os.path.exists(one) else subs[1]).convert('RGB')

GRAIN = np.random.default_rng(5)
_vig = None

def grade(im):
    """A light film finish: highlights bloom softly, a slight S-curve, a soft vignette and fine grain."""
    global _vig
    a = np.asarray(im, dtype=np.float32) / 255
    h, w = a.shape[:2]
    lum = a @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
    hi = np.clip((lum - 0.72) / 0.28, 0, 1)[..., None] * a
    small = Image.fromarray((hi * 255).astype(np.uint8)).resize((w // 8, h // 8), Image.BILINEAR)
    bloom = np.asarray(small.filter(ImageFilter.GaussianBlur(6)).resize((w, h), Image.BILINEAR), dtype=np.float32) / 255
    a = a + 0.35 * bloom
    a = a + 0.06 * (a - a * a) * (a - 0.5) * 4          # gentle S-curve around mid grey
    if _vig is None:
        y, x = np.mgrid[0:h, 0:w].astype(np.float32)
        r = np.hypot((x - w / 2) / (w / 2), (y - h / 2) / (h / 2)) / np.sqrt(2)
        _vig = (1 - 0.22 * np.clip(r - 0.35, 0, 1) ** 1.6 / 0.65 ** 1.6)[..., None]
    a = a * _vig
    a = a + GRAIN.normal(0, 0.012, (h, w, 1)).astype(np.float32)
    return Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8))

def picture():
    out = os.path.join(HERE, 'out6')
    os.makedirs(out, exist_ok=True)
    n = int(round(TOTAL * FPS))
    for k in range(n):
        v = k / FPS
        on = [s for s in SHOTS if s[1] <= v < s[2]]
        if len(on) == 2:
            x = (v - on[1][1]) / (on[0][2] - on[1][1])
            im = Image.blend(load(on[0], v), load(on[1], v), x * x * (3 - 2 * x))
        else:
            im = load(on[0], v)
        grade(im).save(os.path.join(out, f'{k:04d}.png'))
    return n

# ---------------------------------------------------------------- sound
rng = np.random.default_rng(11)
N = int(TOTAL * SR)
t = np.arange(N) / SR

def band(x, lo, hi):
    X = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1 / SR)
    g = (1 / (1 + (lo / np.maximum(f, 1)) ** 4) if lo > 0 else 1) / (1 + (f / hi) ** 4)
    return np.fft.irfft(X * g, len(x))

def norm(x):
    return x / (np.max(np.abs(x)) + 1e-9)

def env(points):
    ts, vs = zip(*points)
    return np.interp(t, ts, vs)

def place(buf, sig, sec, gain=1.0):
    i = int(sec * SR)
    j = min(N, i + len(sig))
    if j > i:
        buf[i:j] += gain * sig[: j - i]

def tone(freq, dur, attack=0.005, decay=None, harmonics=(1.0, 0.35, 0.12)):
    n = int(dur * SR)
    tt = np.arange(n) / SR
    s = sum(a * np.sin(2 * np.pi * freq * (h + 1) * tt) for h, a in enumerate(harmonics))
    return s * np.minimum(1, tt / attack) * (np.exp(-tt / decay) if decay else 1)

def thump(dur=1.2, f0=70, f1=32):
    n = int(dur * SR)
    tt = np.arange(n) / SR
    f = f1 + (f0 - f1) * np.exp(-tt / 0.15)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-tt / (dur / 3)) + 0.15 * band(rng.standard_normal(n), 20, 400) * np.exp(-tt / 0.08)

def whoosh(dur, lo, hi):
    n = int(dur * SR)
    x = rng.standard_normal(n)
    u = np.linspace(0, 1, n) ** 2
    return norm(band(x, lo, lo * 3) * (1 - u) + band(x, hi / 3, hi) * u) * np.sin(np.pi * np.linspace(0, 1, n)) ** 0.8

def pad(freqs, gain_env):
    """A soft, slowly breathing chord: detuned sines, darkened."""
    s = np.zeros(N)
    for k, f in enumerate(freqs):
        for d in (-0.6, 0.6):
            s += np.sin(2 * np.pi * (f + d) * t + k) * (1 + 0.15 * np.sin(2 * np.pi * 0.11 * t + k))
    return norm(band(s, 30, 2500)) * gain_env

def sound():
    mix = np.zeros(N)
    A2, E3, A3, C4, Cs4, E4, D3, F3 = 110, 164.81, 220, 261.63, 277.18, 329.63, 146.83, 174.61
    c, g0, g1, sl = EV['contact'], EV['gameIn'], EV['gameOut'], EV['slow']
    # the score: A minor over the coast, the flip and the long way down; darker and unresolved at the tower; A major once caught
    mix += 0.20 * pad([A2, E3, A3, C4], env([(0, 0.0), (2.0, 0.55), (11.0, 0.8), (g0 - 1, 0.7), (g0 + 1.2, 0.0)]))
    mix += 0.18 * pad([D3, F3, A3, E4], env([(g0 - 0.5, 0.0), (g0 + 1.2, 0.55), (c - 1.0, 0.9), (c, 0.0)]))
    mix += 0.26 * pad([A2, E3, A3, Cs4, E4], env([(c + 0.6, 0.0), (c + 2.4, 0.9), (TOTAL - 1.3, 0.8), (TOTAL, 0.0)]))
    # a pulse from the save on, quickening toward the catch, stopping dead on it
    beat, x = 1.0, EV['save'] + 0.4
    while x < c - 0.2:
        place(mix, thump(0.35, 85, 45), x, 0.22 + 0.28 * (x - EV['save']) / (c - EV['save']))
        x += beat
        beat = max(0.38, beat * 0.95)
    # wind: high and thin over the coast, rushing as the camera flies in, loud alongside, easing on the way down
    wind = norm(band(rng.standard_normal(N), 60, 900))
    mix += wind * env([(0, 0.18), (1.6, 0.2), (4.0, 0.55), (5.2, 0.7), (EV['ignite'], 0.6), (12.0, 0.35), (g0, 0.2), (g0 + 1, 0.1), (c, 0.04), (c + 0.1, 0.0), (c + 1.3, 0.0), (c + 2.3, 0.08), (TOTAL, 0.05)])
    place(mix, whoosh(3.2, 100, 3500), 1.8, 0.4)  # the fly-in
    # the engines: three thumps as they light in turn, the roar through the flip and the descent, the game's level,
    # a slowed growl, cut at the catch
    roar = norm(band(np.cumsum(rng.standard_normal(N)) * 0.02 + rng.standard_normal(N) * 0.2, 25, 500))
    rumble = np.sin(2 * np.pi * 38 * t + 0.6 * np.sin(2 * np.pi * 7 * t))
    ig = EV['ignite']
    eng = env([(0, 0), (ig, 0), (ig + 0.5, 0.6), (EV['flip'], 0.8), (12.0, 0.9), (g0, 0.7), (g0 + 1, 0.35), (g1, 0.35), (g1 + 0.8, 0.5), (sl - 0.2, 0.45), (sl + 0.2, 0.0), (TOTAL, 0)])
    slowed = norm(band(np.cumsum(rng.standard_normal(N)) * 0.02, 15, 160))
    mix += (roar * 0.8 + rumble * 0.35) * eng + slowed * env([(sl - 0.2, 0), (sl + 0.2, 0.45), (c, 0.45), (c + 0.02, 0), (TOTAL, 0)])
    for k in range(3):
        place(mix, thump(0.8, 95, 40), ig + 0.16 * k, 0.45)
    # the slip: a tritone that rises with it and falls away as the thumb comes back
    dz = env([(EV['slip'] - 0.1, 0), (EV['slip'] + 0.5, 1), (EV['save'], 1), (EV['save'] + 0.8, 0), (TOTAL, 0)])
    mix += 0.13 * dz * (np.sin(2 * np.pi * 311.13 * t) + np.sin(2 * np.pi * 440 * t))
    # the arms: a hydraulic groan as they swing in, a clank as they meet the hull
    n = int((EV['armsMeet'] - EV['closing']) * SR)
    tt = np.arange(n) / SR
    groan = norm(band(rng.standard_normal(n), 80, 600)) * (0.6 + 0.4 * np.sin(2 * np.pi * 9 * tt)) * np.sin(np.pi * tt / (n / SR))
    place(mix, groan, EV['closing'], 0.3)
    place(mix, tone(180, 0.6, decay=0.12, harmonics=(1, 0.7, 0.5, 0.4, 0.3)) + 0.4 * tone(731, 0.6, decay=0.08), EV['armsMeet'], 0.35)
    # the catch, slowed: a deep clunk, then silence but for the fire crackling
    place(mix, thump(2.4, 48, 22) + 0.6 * tone(70, 2.4, decay=0.3, harmonics=(1, 0.6, 0.4, 0.3)), c, 1.0)
    crackle = band(rng.standard_normal(N) * (rng.random(N) < 0.02), 800, 6000)
    mix += 0.5 * norm(crackle) * env([(c, 0), (c + 0.3, 0.5), (c + 2.5, 0.0), (TOTAL, 0)])
    mix = np.tanh(mix * 0.9)
    stereo = np.stack([mix, np.roll(mix, 24)], axis=1)
    pcm = (stereo / np.max(np.abs(stereo)) * 0.9 * 32767).astype(np.int16)
    with wave.open(os.path.join(HERE, 'sound6.wav'), 'wb') as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())

if __name__ == '__main__':
    n = picture()
    sound()
    name = 'catch6-draft.mp4' if DRAFT else 'catch6.mp4'
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-framerate', str(FPS), '-i', os.path.join(HERE, 'out6', '%04d.png'), '-i', os.path.join(HERE, 'sound6.wav'),
                    '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-level', '4.2',
                    '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000',
                    '-movflags', '+faststart', '-shortest', os.path.join(HERE, name)], check=True)
    print('frames', n, name)
