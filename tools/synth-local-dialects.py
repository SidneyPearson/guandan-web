"""Create synthetic dialect voices with the Apache-2.0 VoxCPM2 model.

Construction only. A generated, original anchor keeps each speaker consistent;
no third-party person's voice is cloned. Interrupted builds reuse source WAVs.
"""
from pathlib import Path
import argparse
import hashlib
import json
import time
import wave

import mlx.core as mx
import numpy as np
from mlx_audio.tts.utils import load_model

parser = argparse.ArgumentParser()
parser.add_argument('request')
parser.add_argument('--samples', action='store_true')
parser.add_argument('--profile')
args = parser.parse_args()
request = json.loads(Path(args.request).read_text())
output = Path(request['output'])
output.mkdir(parents=True, exist_ok=True)
print('Loading VoxCPM2 from', request['model'], flush=True)
model = load_model(request['model'])
started = time.monotonic()


def write(path, audio, sample_rate):
    samples = np.asarray(audio).reshape(-1)
    if not len(samples) or not np.isfinite(samples).all():
        raise RuntimeError('Invalid generated samples: ' + str(path))
    peak = np.max(np.abs(samples))
    if peak > .97:
        samples = samples * (.97 / peak)
    # Some stop-head failures leave a quiet tail. Remove only edge silence,
    # keeping a short margin around the entire spoken phrase.
    hop = max(1, sample_rate // 200)
    frames = len(samples) // hop
    if frames:
        rms = np.sqrt(np.mean(samples[:frames * hop].reshape(frames, hop) ** 2, axis=1))
        active = np.flatnonzero(rms > max(float(rms.max()) / 75, .0001))
        if len(active):
            start = max(0, int(active[0]) * hop - int(sample_rate * .04))
            end = min(len(samples), (int(active[-1]) + 1) * hop + int(sample_rate * .08))
            samples = samples[start:end]
    with wave.open(str(path.with_suffix('.partial.wav')), 'wb') as target:
        target.setnchannels(1)
        target.setsampwidth(2)
        target.setframerate(sample_rate)
        target.writeframes((np.clip(samples, -1, 1) * 32767).astype('<i2').tobytes())
    path.with_suffix('.partial.wav').replace(path)
    return len(samples) / sample_rate


for profile, config in request['profiles'].items():
    if args.profile and args.profile != profile:
        continue
    directory = output / profile
    directory.mkdir(parents=True, exist_ok=True)
    anchor = directory / 'speaker.wav'
    anchor_meta = directory / 'speaker.json'
    if anchor.exists():
        saved = json.loads(anchor_meta.read_text())
        if any(saved.get(key) != config.get(key) for key in ['instruct', 'seed', 'sampleText']):
            raise RuntimeError('Speaker settings changed; use a fresh source cache for ' + profile)
    # References are synthetic and reproducible; retain the request for provenance.
    if not anchor.exists():
        mx.random.seed(config['seed'])
        result = next(model.generate(text=config['sampleText'], instruct=config['instruct'],
            max_tokens=240, inference_timesteps=10, cfg_value=2.5))
        seconds = write(anchor, result.audio, result.sample_rate)
        anchor_meta.write_text(json.dumps(dict(config, seconds=seconds,
            engine='VoxCPM2', license='Apache-2.0',
            modelSource='https://huggingface.co/mlx-community/VoxCPM2-4bit'), ensure_ascii=False, indent=2))
        print('Original synthetic speaker:', profile, round(seconds, 2), 'seconds', flush=True)
    if args.samples:
        continue
    complete = 0
    for job in request['jobs']:
        if job['profile'] != profile:
            continue
        path = directory / (job['id'] + '.wav')
        # A full voice-design caption is useful for the original speaker, but
        # overwhelms very short calls. The fixed synthetic reference carries
        # timbre; a short caption carries the dialect and requested gender.
        acting = config.get('generationInstruction') or config['dialect'].split('，')[0] + ('，女声' if config['gender'] == 'female' else '，男声')
        revision = config.get('revision', 2)
        record = path.with_suffix('.json')
        key = hashlib.sha256(json.dumps(dict(job, instruct=acting, seed=config['seed'], revision=revision,
            duration=config.get('durationLimit')),
            ensure_ascii=False, sort_keys=True).encode()).hexdigest()
        cached_key = json.loads(record.read_text()).get('key') if record.exists() else None
        if not path.exists() or cached_key != key:
            for attempt in range(5):
                mx.random.seed((int(key[:8], 16) + attempt) % (2 ** 32))
                result = next(model.generate(text=job['text'], instruct=acting,
                    ref_audio=str(anchor), max_tokens=50, inference_timesteps=7, cfg_value=2.0))
                seconds = write(path, result.audio, result.sample_rate)
                limit = config.get('durationLimit')
                chars = len(job['text'].strip('。！，、 '))
                maximum = max(limit['minimum'], limit['base'] + chars * limit['perCharacter']) if limit else max(3.5, len(job['text']) * .65)
                if .16 <= seconds <= maximum:
                    record.write_text(json.dumps(dict(key=key, instruct=acting, seed=(int(key[:8], 16) + attempt) % (2 ** 32),
                        attempt=attempt + 1, seconds=seconds, revision=revision), ensure_ascii=False, indent=2))
                    break
                path.unlink()
                print('Retry length:', profile, job['id'], round(seconds, 2), flush=True)
            else:
                raise RuntimeError('Unreliable generated duration: ' + profile + '/' + job['id'])
        complete += 1
        if complete % 10 == 0 or complete == sum(j['profile'] == profile for j in request['jobs']):
            print(profile, complete, 'calls ready;', round(time.monotonic() - started), 'seconds elapsed', flush=True)
        mx.clear_cache()

print('VoxCPM2 generation complete.', flush=True)
