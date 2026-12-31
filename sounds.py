# Renders public/sounds/*.wav. Needs numpy: python3 sounds.py
# A strike is modal: a short contact pulse rings many inharmonic board modes that die within milliseconds.
import wave
import numpy as np

RATE = 48000

def times(seconds):
    return np.arange(int(seconds * RATE)) / RATE

def convolve(a, b):
    size = len(a) + len(b) - 1
    return np.fft.irfft(np.fft.rfft(a, size) * np.fft.rfft(b, size), size)

def mix(length, *parts):
    out = np.zeros(int(length * RATE))
    for at, volume, sound in parts:
        start = int(at * RATE)
        n = min(len(sound), len(out) - start)
        out[start:start + n] += volume * sound[:n]
    return out

def strike(seed, center, width=.62, decay=.0042, contact=.0006, body=(140, .011, .2)):
    random = np.random.default_rng(seed)
    t = times(.22)
    freqs = center * 2 ** (np.linspace(-2.2, 2.2, 46) * width + random.normal(0, .05, 46))
    volumes = np.exp(-.5 * (np.log2(freqs / center) / width) ** 2) * random.uniform(.45, 1, 46)
    decays = decay * (freqs / center) ** -.6 * random.uniform(.75, 1.3, 46)
    out = np.zeros(len(t))
    for f, v, d in zip(freqs, volumes, decays):
        out += random.choice([-1, 1]) * v * np.sin(2 * np.pi * f * t) * (np.exp(-t / d) + .018 * np.exp(-t / (d * 4.5)))
    pulse = np.sin(np.pi * times(contact) / contact) ** 2
    out = convolve(out, pulse)[:len(t)]
    f, d, v = body
    return out / np.abs(out).max() + v * np.sin(2 * np.pi * f * t) * np.exp(-t / d) * np.minimum(1, t / .002)

def bell(f):
    # One soft struck note, no melody: the same for a win, a loss and a draw.
    t = times(1.2)
    partials = [(1, 1, .30), (2.0, .35, .16), (3.01, .12, .08), (5.4, .05, .03)]
    return sum(v * np.sin(2 * np.pi * f * r * t) * np.exp(-t / d) for r, v, d in partials) * (1 - np.exp(-t / .003))

def save(name, sound, level):
    random = np.random.default_rng(7)
    t = times(.1)
    room = np.zeros(len(t))
    for ms, volume in ((6.1, .11), (9.7, .09), (14.3, .065), (21.9, .045)):
        room[int(ms * RATE / 1000)] = volume
    tail = np.convolve(random.normal(0, 1, len(t)), np.ones(12) / 12, "same") * np.exp(-t / .022) * np.minimum(1, t / .008)
    room += .1 * tail / np.sqrt((tail ** 2).sum())
    room[0] = 1
    sound = convolve(sound, room)
    window = int(.03 * RATE)
    sound *= level / np.sqrt(np.convolve(sound ** 2, np.ones(window) / window, "same").max())
    sound *= min(1, .9 / np.abs(sound).max())
    sound = sound[:np.nonzero(np.abs(sound) > .0018)[0][-1]]
    fade = min(len(sound), int(.02 * RATE))
    sound[-fade:] *= np.cos(np.linspace(0, np.pi / 2, fade)) ** 2
    with wave.open(f"public/sounds/{name}.wav", "wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(RATE)
        file.writeframes((sound * 32767).astype("<i2").tobytes())

settle = (140, .01, .05)
save("move", mix(.3, (0, 1, strike(1, 700)), (.021, .16, strike(2, 945, .5, .0025, body=settle))), .2)
# The piece hits the other piece, then the board.
save("capture", mix(.36, (0, .85, strike(3, 1500, .6, .003, .0004, (210, .012, .1))), (.042, 1, strike(4, 658)), (.066, .2, strike(5, 945, .5, .0025, body=settle))), .22)
save("end", bell(440), .13)
