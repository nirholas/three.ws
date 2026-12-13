#!/usr/bin/env python3
"""Synthesize the score for "Give your AI a body" (wireframe cut).

Every cue is read from the same timeline constants as body.cpp, so picture
and sound cannot drift. Deterministic: no wall clock, seeded noise.
Writes a 48 kHz stereo 16-bit WAV to the path given (default out/sound.wav).
"""
import math, random, struct, sys, wave
from pathlib import Path

RATE = 48000
LENGTH = 14.0
# Mirrors body.cpp. Change both together.
SPARK_IN, SPARK_HIT = 0.55, 4.25
WAVE_START = 4.30
WAKE_A, WAKE_B = 5.05, 6.75
LOOK_A, LOOK_B = 6.55, 7.85
WAVE_A, WAVE_B = 8.75, 10.55
TITLE = 11.30

N = int(RATE * LENGTH)
L = [0.0] * N
R = [0.0] * N
rng = random.Random(1729)


def smooth(a, b, t):
    t = min(1.0, max(0.0, (t - a) / (b - a)))
    return t * t * (3 - 2 * t)


def add(i, v, pan=0.0):
    if 0 <= i < N:
        g = (pan + 1) * math.pi / 4
        L[i] += v * math.cos(g)
        R[i] += v * math.sin(g)


def tone(start, freq, dur, amp, pan=0.0, attack=0.004, partials=((1, 1.0),), decay=None):
    """A struck tone: fast attack, exponential decay, a few (in)harmonic partials."""
    decay = decay or dur / 4.5
    s0 = int(start * RATE)
    for k in range(int(dur * RATE)):
        t = k / RATE
        env = min(1.0, t / attack) * math.exp(-t / decay)
        v = sum(a * math.sin(2 * math.pi * freq * m * t) for m, a in partials)
        add(s0 + k, amp * env * v, pan)


# Bed: a low fifth that breathes in, then opens when the body wakes.
for i in range(N):
    t = i / RATE
    fade = smooth(0, 1.6, t) * (1 - smooth(LENGTH - 1.2, LENGTH, t))
    open_ = 0.55 + 0.45 * smooth(WAKE_A, WAKE_B, t)
    breath = 0.85 + 0.15 * math.sin(2 * math.pi * 0.18 * t)
    v = 0.050 * math.sin(2 * math.pi * 55 * t) + 0.030 * math.sin(2 * math.pi * 82.41 * t)
    v += 0.018 * open_ * math.sin(2 * math.pi * 110 * t + 0.7)
    add(i, v * fade * open_ * breath)

# The spark: a high shimmer that grows as it nears and pans with its flight
# (screen left to centre), gliding up a little before it lands.
for i in range(int(SPARK_IN * RATE), int((SPARK_HIT + 0.05) * RATE)):
    t = i / RATE
    k = (t - SPARK_IN) / (SPARK_HIT - SPARK_IN)
    amp = 0.045 * smooth(0, 0.15, k) * (0.35 + 0.65 * k) * (1 - smooth(0.97, 1.0, k))
    glide = 1 + 0.06 * k * k
    trem = 0.75 + 0.25 * math.sin(2 * math.pi * (7 + 5 * k) * t)
    v = math.sin(2 * math.pi * 1567.98 * glide * t) + 0.6 * math.sin(2 * math.pi * 2349.32 * glide * t + 1.3)
    v += 0.25 * (rng.random() * 2 - 1) * k
    add(i, amp * trem * v, pan=-0.75 + 0.75 * k)

# Arrival: a soft body thump under a bell.
s0 = int(SPARK_HIT * RATE)
for k in range(int(0.6 * RATE)):
    t = k / RATE
    f = 62 + 50 * math.exp(-t / 0.05)
    add(s0 + k, 0.30 * math.exp(-t / 0.13) * math.sin(2 * math.pi * f * t))
tone(SPARK_HIT, 523.25, 3.2, 0.11, partials=((1, 1.0), (2.76, 0.32), (5.40, 0.12)), decay=0.9)

# The amber running through the body: four rising plucks, left to right.
for n, (f, pan) in enumerate(((659.25, -0.3), (783.99, -0.1), (987.77, 0.1), (1174.66, 0.3))):
    tone(WAVE_START + 0.12 + n * 0.21, f, 1.4, 0.06, pan=pan, partials=((1, 1.0), (2, 0.18)), decay=0.35)

# The head finds the lens: one small wooden tick on the turn's arrival.
tone(LOOK_B - 0.15, 1760, 0.12, 0.05, partials=((1, 1.0), (3.1, 0.4)), decay=0.02)

# Two waves of the hand, one note at the top of each.
for n in range(2):
    tone(WAVE_A + 0.22 + n / 1.15, 783.99 if n == 0 else 987.77, 1.2, 0.07, pan=-0.35,
         partials=((1, 1.0), (2, 0.25), (3, 0.08)), decay=0.4)

# The title: a quiet open chord that rings out to the end.
for f, a in ((261.63, 0.05), (392.00, 0.04), (493.88, 0.03), (587.33, 0.035), (783.99, 0.02)):
    for i in range(int(TITLE * RATE), N):
        t = i / RATE - TITLE
        env = smooth(0, 0.9, t) * (1 - smooth(LENGTH - TITLE - 1.4, LENGTH - TITLE, t))
        add(i, a * env * math.sin(2 * math.pi * f * t))

peak = max(max(abs(x) for x in L), max(abs(x) for x in R))
gain = 0.79 / peak  # about -2 dBFS
out = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parents[1] / 'out' / 'sound.wav')
out.parent.mkdir(parents=True, exist_ok=True)
with wave.open(str(out), 'wb') as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(RATE)
    w.writeframes(b''.join(struct.pack('<hh', int(l * gain * 32767), int(r * gain * 32767)) for l, r in zip(L, R)))
print(out)
