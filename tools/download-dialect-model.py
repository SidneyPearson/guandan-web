"""Resume the public VoxCPM2 model and verify official LFS hashes before loading.

Use a dedicated temporary destination. No account or token is read or required.
"""
from pathlib import Path
from urllib.request import Request, urlopen
import argparse
import hashlib
import json
import time

parser = argparse.ArgumentParser()
parser.add_argument('directory')
parser.add_argument('--host', default='https://huggingface.co')
parser.add_argument('--repo', default='mlx-community/VoxCPM2-4bit')
args = parser.parse_args()
directory = Path(args.directory)
directory.mkdir(parents=True, exist_ok=True)
repo = args.repo
source_file = directory / 'source.json'
if source_file.exists():
    source = json.loads(source_file.read_text())
else:
    with urlopen('https://huggingface.co/api/models/' + repo + '/tree/main?recursive=true', timeout=30) as response:
        source = dict(repo=repo, files=[f for f in json.load(response) if f['type'] == 'file' and f['path'] != '.gitattributes'])
    source_file.write_text(json.dumps(source, indent=2))

for entry in source['files']:
    name, size = entry['path'], entry['size']
    target = directory / name
    if target.exists() and target.stat().st_size == size:
        continue
    target.parent.mkdir(parents=True, exist_ok=True)
    partial = target.with_suffix(target.suffix + '.partial')
    failures = 0
    while not partial.exists() or partial.stat().st_size < size:
        at = partial.stat().st_size if partial.exists() else 0
        before = at
        try:
            headers = {'Range': 'bytes=' + str(at) + '-'} if at else {}
            with urlopen(Request(args.host + '/' + repo + '/resolve/main/' + name, headers=headers), timeout=45) as response:
                if at and (response.status != 206 or not response.headers.get('Content-Range', '').startswith('bytes ' + str(at) + '-')):
                    raise RuntimeError('Server did not honor the resume offset')
                with partial.open('ab' if at else 'wb') as output:
                    last = at // (64 * 1024 * 1024)
                    while data := response.read(1024 * 1024):
                        output.write(data)
                        at += len(data)
                        if at // (64 * 1024 * 1024) > last:
                            last = at // (64 * 1024 * 1024)
                            print(name, round(at / 1024 / 1024), '/', round(size / 1024 / 1024), 'MiB', flush=True)
            if at <= before:
                raise RuntimeError('Download made no progress')
            failures = 0
        except Exception as error:
            failures += 1
            print('Transfer retry', failures, name, type(error).__name__, flush=True)
            if failures >= 10:
                raise
            time.sleep(2)
    if partial.stat().st_size != size:
        raise RuntimeError('Unexpected file size: ' + name)
    partial.replace(target)

for entry in source['files']:
    file = directory / entry['path']
    if 'lfs' in entry:
        digest = hashlib.sha256()
        with file.open('rb') as audio_model:
            while data := audio_model.read(4 * 1024 * 1024):
                digest.update(data)
        if digest.hexdigest() != entry['lfs']['oid']:
            raise RuntimeError('Official SHA-256 mismatch: ' + entry['path'])
        print('Verified official SHA-256:', entry['path'], flush=True)
print('Verified model ready:', directory, flush=True)
