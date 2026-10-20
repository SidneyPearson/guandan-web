"""Build original acting auditions using Qwen's public demo or a local MLX model.
Auditions only: does not replace production recordings or publish a release.
Cached generated WAVs are reused; service errors stop the run.
"""
from pathlib import Path
import argparse,array,hashlib,json,re,urllib.request,urllib.parse,subprocess,time,wave
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--local-model',type=Path,help='Local Qwen3-TTS 1.7B CustomVoice MLX model directory')
args=parser.parse_args()
local_model=None
base='https://qwen-qwen3-tts.hf.space/gradio_api'
out=Path(__file__).resolve().parents[1]/'test/voice-emotive-evidence'
out.mkdir(parents=True,exist_ok=True)
characters=json.loads((Path(__file__).resolve().parent/'voice-characters.json').read_text())
roles=[(profile,character['voice'],character['instruct'])for profile,character in characters.items()]
seats=['你','东家','对家','西家']
genders=[character['gender']for character in characters.values()]
text='钢板！三连对！八张炸弹！四大天王！'
def fetch(request, timeout=60):
    for attempt in range(3):
        try:return urllib.request.urlopen(request,timeout=timeout)
        except (urllib.error.URLError,TimeoutError):
            if attempt==2:raise
            time.sleep(attempt+1)
records=[]
for seat,(profile,speaker,character) in enumerate(roles):
    target=out/(profile+'-角色报牌.wav')
    instruction=character+'用兴奋激动的语气说话，充满热情和活力。棋牌竞技游戏角色报牌，大声、短促、有爆发力，每个牌型分开喊，炸弹和天王重读，句尾干脆下落，标准普通话，只读提供的台词。'
    if not target.exists() and args.local_model:
        import mlx.core as mx
        import numpy as np
        from mlx_audio.tts.utils import load_model
        if local_model is None:
            print('Loading local model',args.local_model,flush=True)
            local_model=load_model(str(args.local_model))
            assert local_model.config.tts_model_type=='custom_voice'
            assert local_model.config.tts_model_size=='1b7'
            assert local_model.tokenizer is not None and local_model.speech_tokenizer is not None
        print('Generating locally',profile,speaker,flush=True)
        mx.random.seed(20261019+seat)
        results=list(local_model.generate_custom_voice(text=text,speaker=speaker,
            language='Chinese',instruct=instruction,max_tokens=192,verbose=True))
        assert results and all(r.sample_rate==results[0].sample_rate for r in results)
        samples=np.concatenate([np.asarray(r.audio).reshape(-1)for r in results])
        assert np.isfinite(samples).all() and len(samples)>results[0].sample_rate
        peak=float(np.max(np.abs(samples)))
        if peak>.98:samples=samples*(.98/peak)
        temporary=target.with_suffix('.partial.wav')
        with wave.open(str(temporary),'wb')as output:
            output.setnchannels(1);output.setsampwidth(2);output.setframerate(results[0].sample_rate)
            output.writeframes((np.clip(samples,-1,1)*32767).astype('<i2').tobytes())
        temporary.replace(target)
        (out/(profile+'-generation.json')).write_text(json.dumps(dict(backend='mlx-local',
            model=str(args.local_model),speaker=speaker,text=text,instruct=instruction),ensure_ascii=False,indent=2))
    elif not target.exists():
        payload=json.dumps({'data':[text,'Chinese',speaker,instruction,'1.7B']},ensure_ascii=False).encode()
        request=urllib.request.Request(base+'/call/generate_custom_voice',data=payload,headers={'Content-Type':'application/json'})
        print('Requesting',profile,speaker,flush=True)
        with fetch(request,timeout=45)as response:job=json.load(response)
        event_id=job['event_id'];(out/(profile+'-generation.json')).write_text(json.dumps({**job,'speaker':speaker,'text':text,'instruct':instruction},ensure_ascii=False));event=None;data=None
        with fetch(base+'/call/generate_custom_voice/'+event_id,timeout=100)as response:
            for raw in response:
                line=raw.decode().strip()
                if line.startswith('event:'):event=line[6:].strip()
                elif line.startswith('data:'):
                    value=json.loads(line[5:].strip())
                    if event=='error':raise RuntimeError('Public demo declined generation: '+str(value))
                    if event=='complete':data=value;break
        if not data or not isinstance(data[0],dict):raise RuntimeError('No generated audio: '+str(data))
        url=data[0].get('url')
        if not url:raise RuntimeError('No audio URL in generation response')
        with fetch(url,timeout=60)as response:target.write_bytes(response.read())
    processed=out/(profile+'-角色报牌.mp3')
    subprocess.run(['/opt/homebrew/bin/ffmpeg','-v','error','-y','-i',str(target),'-af','silenceremove=start_periods=1:start_threshold=-48dB,areverse,silenceremove=start_periods=1:start_threshold=-48dB,areverse,highpass=f=70,loudnorm=I=-16:TP=-2:LRA=6,apad=pad_dur=0.03','-ac','1','-ar','32000','-b:a','96k',str(processed)],check=True)
    duration=float(subprocess.check_output(['/opt/homebrew/bin/ffprobe','-v','error','-show_entries','format=duration','-of','default=nw=1:nk=1',str(processed)]))
    records.append(dict(seat=seat,seatLabel=seats[seat],gender=genders[seat],profile=profile,speaker=speaker,text=text,instruct=instruction,file=str(processed),duration=duration))
    print('Generated',profile,round(duration,2),'seconds',flush=True)
# A four-player game must never publish a three-person audition as a complete set.
voice_source=(Path(__file__).resolve().parents[1]/'js/voice-lines.js').read_text()
seat_profiles=json.loads(re.search(r'GD.VOICE_SEATS = Object.freeze\((\[[^\]]+\])\)',voice_source).group(1))
assert len(records)==4 and [r['profile']for r in records]==seat_profiles
assert len({r['speaker'].lower()for r in records})==4
assert [r['gender']for r in records].count('female')==2
assert [r['gender']for r in records].count('male')==2
pieces=[];measurements=[];offset=0
for row in records:
    raw=subprocess.check_output(['/opt/homebrew/bin/ffmpeg','-v','error','-i',row['file'],'-f','s16le','-ar','32000','-ac','1','-'])
    samples=array.array('h',raw);duration=len(samples)/32000
    peak=max(abs(v)for v in samples)/32768
    assert 2<=duration<=12 and peak<.98,(row['seatLabel'],duration,peak)
    measurements.append({**{k:row[k]for k in ('seat','seatLabel','gender','profile','speaker')},
        'startSeconds':round(offset,3),'durationSeconds':round(duration,3),'peak':round(peak,3),
        'sha256':hashlib.sha256(Path(row['file']).read_bytes()).hexdigest()})
    pieces.append(raw);offset+=duration
    if row['seat']<3:pieces.append(b'\0'*(int(32000*.45)*2));offset+=.45
assert len({r['sha256']for r in measurements})==4
preview=out/'四家角色配音试听.mp3';partial=out/'四家角色配音试听.partial.mp3'
subprocess.run(['/opt/homebrew/bin/ffmpeg','-v','error','-y','-f','s16le','-ar','32000','-ac','1','-i','-','-b:a','96k','-map_metadata','-1',str(partial)],input=b''.join(pieces),check=True)
partial.replace(preview)
(out/'棋牌角色配音新方向.mp3').write_bytes(preview.read_bytes())
(out/'sample-manifest.json').write_text(json.dumps(records,ensure_ascii=False,indent=2))
report=dict(engine='Qwen3-TTS-12Hz-1.7B-CustomVoice',status='audition; production pack unchanged',
    reference='https://www.bilibili.com/video/BV1R94y1k7Fj/',voices=4,twoMaleTwoFemale=True,
    measurements=measurements,order=seats,file=str(preview))
(out/'direction-report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2))
print('Four distinct speakers validated: 你 → 东家 → 对家 → 西家. Preview: '+str(preview),flush=True)
