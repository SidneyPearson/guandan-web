"""Transcribe local auditions for content review, never rate accent authenticity.

Expected text is only used after transcription, never sent to the ASR model.
Homophones and dialect spellings can still cause false mismatches.
"""
import argparse
import json
import re
from pathlib import Path

import mlx.core as mx
from mlx_audio.stt.utils import load_model


def normalize(text):
    digits = str.maketrans('0123456789兩張對帶彈還', '零一二三四五六七八九两张对带弹还')
    return re.sub(r'[^\w]', '', text.translate(digits)).lower()


def distance(left, right):
    previous = list(range(len(right) + 1))
    for i, a in enumerate(left, 1):
        current = [i]
        for j, b in enumerate(right, 1):
            current.append(min(current[-1] + 1, previous[j] + 1, previous[j - 1] + (a != b)))
        previous = current
    return previous[-1]


parser = argparse.ArgumentParser()
parser.add_argument('request')
parser.add_argument('--model', required=True)
args = parser.parse_args()
request = json.loads(Path(args.request).read_text())
missing = [job['audio'] for job in request['clips'] if not Path(job['audio']).is_file()]
if missing:
    raise ValueError('Finish source generation before transcription: ' + ', '.join(missing))
model = load_model(args.model)
results = []
for job in request['clips']:
    result = model.generate(job['audio'], language='Chinese', temperature=0.0, max_tokens=128)
    expected, actual = normalize(job['expected']), normalize(result.text)
    record = dict(id=job['id'], expected=job['expected'], transcript=result.text,
                  normalizedEditDistance=distance(expected, actual),
                  expectedCharacters=len(expected), needsContentReview=expected != actual)
    results.append(record)
    print(json.dumps(record, ensure_ascii=False), flush=True)
    mx.clear_cache()
Path(request['output']).write_text(json.dumps(dict(
    model=args.model, scope='content diagnostic only; no accent authenticity verdict',
    results=results), ensure_ascii=False, indent=2))
