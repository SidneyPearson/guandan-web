"""Audition a licensed dialect reference locally; never installs a game pack.

Keep the recording's author, location and license with the request. Its accent
must be heard and checked before a complete pack can be registered.
"""
import argparse
import hashlib
import json
import time
import wave
from pathlib import Path

import mlx.core as mx
import numpy as np
from mlx_audio.tts.utils import load_model

parser = argparse.ArgumentParser()
parser.add_argument('request')
args = parser.parse_args()
request = json.loads(Path(args.request).read_text())
if not all(request.get(key) for key in ['source', 'author', 'license', 'reference', 'model']):
    raise ValueError('Reference attribution and license are required.')
destination = Path(request['output'])
destination.mkdir(parents=True, exist_ok=True)
model = load_model(request['model'])
started = time.monotonic()
for index, job in enumerate(request['jobs']):
    reference = job.get('reference', request['reference'])
    transcript = job.get('transcript', request.get('transcript'))
    reference_hash = hashlib.sha256(Path(reference).read_bytes()).hexdigest()
    if job.get('referenceSha256') and job['referenceSha256'] != reference_hash:
        raise ValueError('Reference audio does not match its provenance.')
    if not job['id'].replace('-', '').replace('_', '').isalnum():
        raise ValueError('Invalid audition identifier.')
    target = destination / (job['id'] + '.wav')
    key = hashlib.sha256(json.dumps(dict(job, referenceSha256=reference_hash,
        model=request['model'], revision=2), ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    if request.get('cache') and target.exists() and target.with_suffix('.json').exists():
        saved = json.loads(target.with_suffix('.json').read_text())
        if saved.get('key') == key:
            print('Cached:', job['id'], flush=True)
            continue
    mx.random.seed(job.get('seed', 47000 + index))
    kwargs = dict(text=job['text'], max_tokens=job.get('maxTokens', 150),
                  inference_timesteps=job.get('inferenceTimesteps', 10),
                  cfg_value=job.get('cfgValue', 2.0))
    if job.get('mode') in ['continuation', 'combined']:
        if not transcript:
            raise ValueError('Continuation requires the matching transcript.')
        kwargs.update(prompt_audio=reference, prompt_text=transcript)
        if job.get('mode') == 'combined':
            kwargs['ref_audio'] = job['speakerReference']
    else:
        kwargs['ref_audio'] = reference
    if job.get('instruct'):
        kwargs['instruct'] = job['instruct']
    result = next(model.generate(**kwargs))
    audio = np.asarray(result.audio).reshape(-1)
    if not len(audio) or not np.isfinite(audio).all():
        raise ValueError('Invalid generated audio.')
    if np.max(np.abs(audio)) > .98:
        audio = audio * (.98 / np.max(np.abs(audio)))
    with wave.open(str(target), 'wb') as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(result.sample_rate)
        file.writeframes((np.clip(audio, -1, 1) * 32767).astype('<i2').tobytes())
    target.with_suffix('.json').write_text(json.dumps(dict(job,
        key=key, referenceSha256=reference_hash, seconds=len(audio) / result.sample_rate,
        sampleRate=result.sample_rate), ensure_ascii=False, indent=2))
    print(job['id'], round(len(audio) / result.sample_rate, 2), 'seconds;',
          round(time.monotonic() - started), 'seconds elapsed', flush=True)
    mx.clear_cache()
(destination / 'provenance.json').write_text(json.dumps(request, ensure_ascii=False, indent=2))
