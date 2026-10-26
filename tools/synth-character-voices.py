"""Render and validate offline game calls with four stock Qwen character speakers."""
from pathlib import Path
import array
import hashlib
import json
import os
import re
import subprocess
import sys
import time
import wave

import mlx.core as mx
import numpy as np
from mlx_audio.tts.utils import load_model

request = json.loads(Path(sys.argv[1]).read_text())
model_path = Path(request['model'])
output = Path(request['output'])
cache = Path(request['cache'])
cache.mkdir(parents=True, exist_ok=True)
output.mkdir(parents=True, exist_ok=True)
ffmpeg = os.environ.get('GUANDAN_FFMPEG', '/opt/homebrew/bin/ffmpeg')
ffprobe = os.environ.get('GUANDAN_FFPROBE', '/opt/homebrew/bin/ffprobe')
engine = 'Qwen3-TTS-12Hz-1.7B-CustomVoice'


def sha256(path):
    digest = hashlib.sha256()
    with Path(path).open('rb') as source:
        while data := source.read(1024 * 1024):
            digest.update(data)
    return digest.hexdigest()


def run(args, **kwargs):
    return subprocess.run([ffmpeg, '-v', 'error', '-y', *args], check=True, **kwargs)


def duration(path):
    return float(subprocess.check_output([ffprobe, '-v', 'error', '-show_entries',
        'format=duration', '-of', 'default=nw=1:nk=1', str(path)]))


def instruction(job):
    ident = job['id']
    config = request['profiles'][job['profile']]
    if config.get('dialect'):
        return (config['instruct'] + '全程使用' + config['dialect'] + '的本地方言发音。'
            '像和朋友打牌时自然报牌，句尾干脆，只读台词，不加字，不重复，不拖长尾音。')
    if ident.startswith('bomb-'):
        size = int(ident[5:])
        delivery = ('亮出炸弹，兴奋自信，重音扎实，短促有力。' if size < 6 else
            '亮出大炸弹，气势强烈，声音饱满有爆发力，重读炸弹。' if size < 8 else
            '大招爆发，充满胜券在握的兴奋，强重读，大声有力喊出来。')
    elif ident == 'jokers':
        delivery = '全场最大的牌，豪气十足，兴奋又得意，一口气有力喊出来。'
    elif ident in ('steel', 'dpairs', 'sflush'):
        delivery = '用兴奋激动的语气说话，充满热情和活力。亮出大牌，大声、短促、有爆发力，重读牌型。'
    elif ident == 'jiefeng-handoff':
        delivery = '热情地招呼对面的队友接风，像牌友当面喊话，信任又得意。'
    elif ident == 'jiefeng-reply':
        delivery = '爽快地回应队友，兴奋自信，像真的接上了队友的话，干脆有力。'
    elif ident.startswith('beat-'):
        delivery = '像真实牌友压过对手时脱口而出的短句，兴奋得意，爽快有力，俏皮地接话。'
    elif ident.startswith('pass-unable-'):
        delivery = '接不上对手的牌，轻松坦然地告诉牌友，声音清楚有精神，像真人说话，干脆收尾。'
    elif ident.startswith('pass-'):
        delivery = '轻松果断地过牌，声音清楚有精神，短促收尾。'
    else:
        delivery = '棋牌竞技游戏角色报牌，自信有精神，吐字清楚，节奏明快，重音扎实。'
    return (request['profiles'][job['profile']]['instruct'] + delivery +
        '句尾干脆下落，标准普通话，只读提供的台词，不重复，不加字，不拖长任何一个字。')


print('Checking local model identity', flush=True)
model_hash = sha256(model_path / 'model.safetensors')
tokenizer_hash = sha256(model_path / 'speech_tokenizer/model.safetensors')
print('Loading local character model', flush=True)
model = load_model(str(model_path))
assert model.config.tts_model_type == 'custom_voice' and model.config.tts_model_size == '1b7'
assert model.tokenizer is not None and model.speech_tokenizer is not None
assert all(p['voice'].lower() in model.get_supported_speakers() for p in request['profiles'].values())
manifest = dict(engine=engine, backend='mlx-audio', quantizationBits=4,
    modelSha256=model_hash, tokenizerSha256=tokenizer_hash, delivery='character-acting',
    profiles=request['profiles'], clips={})
started = time.monotonic()
for index, job in enumerate(request['jobs']):
    profile, ident, text = job['profile'], job['id'], job['text']
    speaker = request['profiles'][profile]['voice']
    acting = instruction(job)
    source = dict(engine=engine, modelSha256=model_hash, tokenizerSha256=tokenizer_hash,
        speaker=speaker, text=text, instruct=acting, revision=1)
    key = hashlib.sha256(json.dumps(source, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    raw = cache / (key + '.wav')
    generated = cache / (key + '.json')
    chars = len(re.sub(r'[！。，、\s]', '', text))
    maximum = max(1.18, .9 + chars * .38)
    if ident == 'jokers' or ident.startswith('bomb-'):
        maximum += .35
    destination = output / profile / (ident + '.mp3')
    destination.parent.mkdir(parents=True, exist_ok=True)
    for attempt in range(3):
        if not raw.exists():
            seed = (int(key[:8], 16) + attempt) % (2 ** 32)
            mx.random.seed(seed)
            results = list(model.generate_custom_voice(text=text, speaker=speaker,
                language='Chinese', instruct=acting + ('严格缩短收尾，读完立即停。' if attempt else ''),
                max_tokens=max(48, chars * 9), verbose=False))
            assert results and all(r.sample_rate == results[0].sample_rate for r in results)
            samples = np.concatenate([np.asarray(r.audio).reshape(-1) for r in results])
            assert np.isfinite(samples).all() and len(samples)
            peak = float(np.max(np.abs(samples)))
            if peak > .98:
                samples = samples * (.98 / peak)
            temporary = raw.with_suffix('.partial.wav')
            with wave.open(str(temporary), 'wb') as target:
                target.setnchannels(1)
                target.setsampwidth(2)
                target.setframerate(results[0].sample_rate)
                target.writeframes((np.clip(samples, -1, 1) * 32767).astype('<i2').tobytes())
            temporary.replace(raw)
            generated.write_text(json.dumps(dict(**source, seed=seed, attempt=attempt + 1),
                ensure_ascii=False, indent=2))
        strong = ident.startswith('bomb-') or ident in ('jokers', 'sflush', 'steel', 'dpairs')
        run(['-i', str(raw), '-af',
            'silenceremove=start_periods=1:start_threshold=-48dB,areverse,'
            'silenceremove=start_periods=1:start_threshold=-48dB,areverse,highpass=f=70,'
            f'loudnorm=I={-15 if strong else -16}:TP=-2:LRA=6,apad=pad_dur=0.03',
            '-ac', '1', '-ar', '32000', '-b:a', '64k', '-map_metadata', '-1', str(destination)])
        seconds = duration(destination)
        if max(.13, chars * .09) <= seconds <= maximum:
            break
        raw.unlink()
        generated.unlink(missing_ok=True)
        print('Retry duration', profile, ident, round(seconds, 2), 'limit', round(maximum, 2), flush=True)
    else:
        raise RuntimeError(f'Invalid call duration: {profile}/{ident} {seconds:.2f}s')
    manifest['clips'][profile + '/' + ident] = dict(text=text, speaker=speaker,
        durationMs=round(seconds * 1000), tempo=1, playbackRate=1,
        delivery='character-acting', sourceKey=key, sha256=sha256(destination))
    print(f'Voice {index + 1}/{len(request["jobs"])}: {profile}/{ident} {seconds:.2f}s '
        f'({time.monotonic() - started:.0f}s)', flush=True)

# Previews contain the same complete phrases that actual game events play.
for profile in request['profiles']:
    parts = []
    for ident in request['previewIds']:
        result = subprocess.check_output([ffmpeg, '-v', 'error', '-i',
            str(output / profile / (ident + '.mp3')), '-f', 's16le', '-ar', '32000', '-ac', '1', '-'])
        parts.append(result)
        if ident != request['previewIds'][-1]:
            parts.append(b'\0' * (int(32000 * .14) * 2))
    preview = output / profile / 'preview.mp3'
    run(['-f', 's16le', '-ar', '32000', '-ac', '1', '-i', '-', '-b:a', '64k',
        '-map_metadata', '-1', str(preview)], input=b''.join(parts))
    manifest['clips'][profile + '/preview'] = dict(parts=request['previewIds'],
        durationMs=round(duration(preview) * 1000), delivery='actual-game-clips', sha256=sha256(preview))

# Decode every installed clip, including one-word calls, before making it live.
for name, clip in manifest['clips'].items():
    path = output / (name + '.mp3')
    pcm = subprocess.check_output([ffmpeg, '-v', 'error', '-i', str(path), '-f', 's16le', '-ac', '1', '-'])
    samples = array.array('h', pcm)
    peak = max(abs(n) for n in samples) / 32768
    assert len(samples) > 1000 and peak < .99, (name, peak)
    clip['peak'] = round(peak, 4)
assert len(manifest['clips']) == len(request['jobs']) + len(request['profiles'])
(output / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
print('Validated character clips:', len(manifest['clips']), 'MP3 recordings', flush=True)
