#!/usr/bin/env python3
"""Render the game's original, seamless card-table instrumental (NumPy + ffmpeg).

The score and synthesis below are original; no recordings or soundfonts are sampled.
Run: python3 tools/build-music.py
"""
import hashlib
import json
import math
from pathlib import Path
import shutil
import subprocess
import tempfile
import wave

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'audio' / 'music'
RATE, BPM, BARS = 44100, 112, 32
BEAT = 60 / BPM
FRAMES = round(BARS * 4 * BEAT * RATE)
mix = np.zeros((FRAMES, 2), dtype=np.float64)
rng = np.random.default_rng(146)


def hz(note):
    return 440 * 2 ** ((note - 69) / 12)


def envelope(t, duration, attack=.012, release=.08):
    return np.minimum(1, t / attack) * np.minimum(1, np.maximum(0, duration-t) / release)


def add(signal, beat, gain, pan=0):
    start = round(beat * BEAT * RATE)
    positions = (start + np.arange(len(signal))) % FRAMES
    # Equal-power stereo, including tails wrapped across the loop boundary.
    angle = (pan + 1) * math.pi / 4
    mix[positions, 0] += signal * gain * math.cos(angle)
    mix[positions, 1] += signal * gain * math.sin(angle)


def reed(note, beats, beat, gain=.21):
    duration = beats * BEAT
    t = np.arange(round((duration+.13)*RATE)) / RATE
    vibrato = .002 * np.sin(2*math.pi*4.6*t)
    phase = 2*math.pi*hz(note)*(t+vibrato/(2*math.pi*4.6))
    tone = sum(a*np.sin(h*phase) for h,a in enumerate([1,.38,.19,.1,.055], 1))
    tone += .16*np.sin(phase*1.004)
    env = envelope(t, duration+.12, .026, .14) * (.9+.1*np.exp(-t*8))
    add(tone*env, beat, gain, -.12)


def pluck(note, beat, gain=.11, pan=.36, duration=.5):
    t = np.arange(round(duration*RATE)) / RATE
    tone = sum(np.sin(2*math.pi*hz(note)*h*t)*np.exp(-t*(4.5+h*1.8))/h**1.3 for h in range(1,7))
    tone *= np.minimum(1,t/.004)*np.minimum(1,(duration-t)/.04)
    add(tone,beat,gain,pan)


def bass(note, beat):
    duration = .44
    t = np.arange(round(duration*RATE)) / RATE
    phase = 2*math.pi*hz(note)*t
    tone = np.sin(phase)+.22*np.sin(2*phase)+.06*np.sin(3*phase)
    add(tone*envelope(t,duration,.009,.09)*np.exp(-t*2.6),beat,.22,-.04)


def percussion(beat, kind):
    duration = .14 if kind=='kick' else .075
    t = np.arange(round(duration*RATE)) / RATE
    if kind=='kick':
        tone = np.sin(2*math.pi*(48*t+3*(1-np.exp(-t*35))))*np.exp(-t*32)
        add(tone*np.minimum(1,t/.003),beat,.12)
    else:
        noise = rng.normal(0,1,len(t))
        noise = np.concatenate(([0],np.diff(noise)))
        tone = noise*np.exp(-t*(65 if kind=='shaker' else 90))*np.minimum(1,t/.001)
        add(tone,beat,.018 if kind=='shaker' else .034,.45 if kind=='shaker' else -.4)


# C-major / pentatonic melody with breathing spaces and a contrasting second section.
A = [
 [(64,0,.8),(67,1,.36),(69,1.5,.36),(67,2,.8),(64,3,.7)],
 [(64,0,.38),(62,.5,.38),(60,1,.8),(64,2,.38),(67,2.5,.38),(69,3,.7)],
 [(69,0,1.25),(67,1.5,.35),(64,2,.7),(62,3,.65)],
 [(62,0,.65),(64,1,.35),(67,1.5,.35),(69,2,.65),(67,3,.7)],
 [(72,0,.8),(69,1,.35),(67,1.5,.35),(64,2,1.3)],
 [(69,.5,.65),(67,1.5,.35),(64,2,.65),(60,3,.7)],
 [(62,0,.38),(64,.5,.38),(65,1,.65),(64,2,.65),(62,3,.7)],
 [(67,0,.8),(69,1,.35),(67,1.5,.35),(62,2,.7)],
]
B = [
 [(67,0,.8),(72,1,.7),(74,2,.38),(72,2.5,.38),(69,3,.7)],
 [(72,0,.65),(69,1,.65),(67,2,1.2)],
 [(69,0,.38),(72,.5,.38),(69,1,.65),(67,2,.65),(64,3,.7)],
 [(67,0,1.2),(64,1.5,.35),(62,2,1.2)],
 [(64,0,.65),(67,1,.65),(72,2,.65),(69,3,.7)],
 [(69,0,.65),(67,1,.35),(64,1.5,.35),(60,2,1.2)],
 [(62,.5,.65),(65,1.5,.35),(64,2,.65),(62,3,.7)],
 [(67,0,.65),(64,1,.35),(62,1.5,.35),(60,2,.9)],
]
chords = [(48,[60,64,67]),(45,[57,60,64]),(41,[57,60,65]),(43,[55,59,62]),
          (48,[60,64,67]),(45,[57,60,64]),(38,[57,62,65]),(43,[55,59,62])]
for bar in range(BARS):
    base = bar*4
    root, chord = chords[bar%8]
    melody = (A if bar<8 or 16<=bar<24 else B)[bar%8]
    for note,onset,length in melody:
        reed(note,length,base+onset,.19 if bar<16 else .17)
        if bar>=16 and onset%1==0:
            pluck(note+12,base+onset,.027,-.25,.36)
    bass(root-12,base);bass(root-5,base+2)
    for offset in [1,3]:
        for j,note in enumerate(chord):
            pluck(note,base+offset+j*.025,.095,(-.4,.3,.45)[j],.43)
    if bar%2:
        pluck(chord[1]+12,base+2.55,.04,.5,.31)
    for beat in range(4):
        percussion(base+beat+.56,'shaker')
        if beat in (0,2):percussion(base+beat,'kick')
        else:percussion(base+beat,'wood')

# Circular short-room reflections avoid a dry electronic texture without a loop gap.
dry = mix.copy()
for delay,gain in [(.083,.13),(.147,.09),(.223,.055)]:
    mix += np.roll(dry[:,::-1],round(delay*RATE),axis=0)*gain
mix -= mix.mean(axis=0)
mix = np.tanh(mix*.85)
mix *= .56/np.max(np.abs(mix))
OUT.mkdir(parents=True,exist_ok=True)
target = OUT/'table-loop.mp3'
ffmpeg = shutil.which('ffmpeg')
if not ffmpeg:raise SystemExit('ffmpeg is required')
with tempfile.TemporaryDirectory(prefix='guandan-music-') as folder:
    wav = Path(folder)/'table-loop.wav'
    with wave.open(str(wav),'wb') as w:
        w.setnchannels(2);w.setsampwidth(2);w.setframerate(RATE)
        w.writeframes((mix*32767).astype('<i2').tobytes())
    subprocess.run([ffmpeg,'-hide_banner','-loglevel','error','-y','-i',str(wav),
                    '-codec:a','libmp3lame','-b:a','160k',str(target)],check=True)
manifest = {'title':'牌桌小调','original':True,'bpm':BPM,'bars':BARS,'sampleRate':RATE,
            'durationSeconds':FRAMES/RATE,'channels':2,'peak':float(np.max(np.abs(mix))),
            'rms':float(np.sqrt(np.mean(mix**2))),
            'loopBoundaryStep':float(np.max(np.abs(mix[-1]-mix[0]))),
            'sha256':hashlib.sha256(target.read_bytes()).hexdigest(),
            'source':'tools/build-music.py; original score and synthesis, no sampled recordings'}
(OUT/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
print(json.dumps(manifest,ensure_ascii=False))
