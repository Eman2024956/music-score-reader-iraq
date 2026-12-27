"""Makes assets/sounds/note.wav: the short two-tone bell for an instruction. Run: python3 tool/sound.py"""
import math, struct, wave

RATE = 44100
tones = [(0.0, 880.0), (0.13, 1318.5)]  # start in seconds, pitch in Hz
out = []
for i in range(int(RATE * 0.6)):
    t, v = i / RATE, 0.0
    for start, pitch in tones:
        s = t - start
        if s > 0:
            loud = min(1, s / 0.004) * math.exp(-s * 9)
            v += loud * (math.sin(2 * math.pi * pitch * s) + 0.25 * math.sin(4 * math.pi * pitch * s))
    out.append(v * min(1, (0.6 - t) / 0.03))
peak = max(map(abs, out))
with wave.open('assets/sounds/note.wav', 'wb') as f:
    f.setparams((1, 2, RATE, 0, 'NONE', ''))
    f.writeframes(b''.join(struct.pack('<h', int(v / peak * 26000)) for v in out))
