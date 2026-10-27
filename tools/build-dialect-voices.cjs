/* Construction only: render real stock dialect speakers, validate the whole pack,
 * then install offline MP3s. The game never contacts a speech service.
 * GUANDAN_VOICE_PYTHON must have edge-tts installed. No pitch/gender tricks.
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),context={self:{}};
for(const name of ['voice-lines','voice-config'])vm.runInNewContext(fs.readFileSync(path.join(root,'js',name+'.js'),'utf8'),context);
const GD=context.self.GD,configs=JSON.parse(fs.readFileSync(path.join(__dirname,'dialect-voices.json'),'utf8'));
const ffmpeg=process.env.GUANDAN_FFMPEG||'ffmpeg',ffprobe=process.env.GUANDAN_FFPROBE||'ffprobe';
const sourceUrl='https://learn.microsoft.com/en-us/azure/ai-services/speech-service/language-support?tabs=tts';
const sha256=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function cantonese(){
  const lines={...GD.VOICE_LINES,straight:'順子！',dpairs:'三連對！',steel:'鋼板！',fullhouse:'三帶二！',sflush:'同花順！',
    jokers:'四大天王！',jiefeng:'對家接風！','jiefeng-handoff':'隊友，交畀你！','jiefeng-reply':'接風，等我嚟！',
    'pass-0':'唔要！','pass-1':'過！','pass-2':'呢手先過！','pass-3':'你哋先出！','pass-4':'呢鋪先過！','pass-5':'等陣先！',
    'pass-unable-0':'要唔起！','pass-unable-1':'呢手跟唔到！','beat-0':'大你！','beat-1':'壓住！','beat-2':'我大啲！',
    last1:'得返一張！',last2:'得返兩張！'};
  const ranks={2:'二',3:'三',4:'四',5:'五',6:'六',7:'七',8:'八',9:'九',10:'十',11:'J',12:'Q',13:'K',14:'A',16:'細王',17:'大王'};
  for(const [rank,label]of Object.entries(ranks)){
    lines['single-'+rank]=label+'！';lines['pair-'+rank]='一對'+label+'！';
    if(Number(rank)<=14)lines['triple-'+rank]='三隻'+label+'！';
  }
  for(const [size,label]of Object.entries({4:'四',5:'五',6:'六',7:'七',8:'八',9:'九',10:'十'}))lines['bomb-'+size]=label+'張炸彈！';
  return lines;
}
function build(){
  const enabled=Object.entries(configs).filter(([,config])=>config.enabled!==false);
  if(!enabled.length)throw Error('No enabled stock dialect voices; rejected sources must not be regenerated.');
  const cache=process.env.GUANDAN_DIALECT_CACHE||path.join(os.tmpdir(),'guandan-dialect-cache');fs.mkdirSync(cache,{recursive:true});
  const staging=fs.mkdtempSync(path.join(os.tmpdir(),'guandan-dialect-pack-')),jobs=[];
  const ids=Object.keys(GD.VOICE_LINES),packs={};
  for(const [profile,config]of enabled){
    if(!GD.voicePreferences.languages.some(v=>v.id===config.language)||!['male','female'].includes(config.gender)||profile!==config.language+'-'+config.gender)
      throw Error('Invalid dialect configuration: '+profile);
    const lines=config.language==='cantonese'?cantonese():{...GD.VOICE_LINES};
    packs[profile]={...config,lines};
    for(const id of ids.filter(id=>id!=='preview')){
      const key=crypto.createHash('sha256').update(JSON.stringify([config.voice,lines[id],'+0%','+0Hz'])).digest('hex');
      jobs.push({profile,id,text:lines[id],voice:config.voice,rate:'+0%',pitch:'+0Hz',target:path.join(cache,key+'.mp3')});
    }
  }
  const request=path.join(staging,'jobs.json');fs.writeFileSync(request,JSON.stringify(jobs));
  console.log('Rendering '+jobs.length+' calls; source cache: '+cache);
  execFileSync(process.env.GUANDAN_VOICE_PYTHON||'python3',[path.join(__dirname,'synth-voices.py'),request],{stdio:'inherit'});
  const manifest={schema:1,engine:'Microsoft stock neural speech',sourceUrl,packs:{},clips:{}};
  const run=args=>execFileSync(ffmpeg,['-v','error','-y',...args],{stdio:['ignore','pipe','pipe']});
  for(const [profile,config]of Object.entries(packs)){
    const directory=path.join(staging,profile);fs.mkdirSync(directory,{recursive:true});
    for(const job of jobs.filter(j=>j.profile===profile)){
      const target=path.join(directory,job.id+'.mp3');
      run(['-i',job.target,'-af','silenceremove=start_periods=1:start_threshold=-48dB,areverse,silenceremove=start_periods=1:start_threshold=-48dB,areverse,loudnorm=I=-16:TP=-2:LRA=6,apad=pad_dur=0.03',
        '-ac','1','-ar','32000','-b:a','64k','-map_metadata','-1',target]);
      manifest.clips[profile+'/'+job.id]={text:job.text,voice:config.voice,rate:1,pitchHz:0};
    }
    // Preview is assembled from the exact recordings used in play.
    const previewIds=['pass-unable-0','beat-0','straight','jokers'];
    const inputs=previewIds.flatMap(id=>['-i',path.join(directory,id+'.mp3')]);
    run([...inputs,'-filter_complex','[0:a][1:a][2:a][3:a]concat=n=4:v=0:a=1[out]','-map','[out]','-b:a','64k','-map_metadata','-1',path.join(directory,'preview.mp3')]);
    manifest.clips[profile+'/preview']={parts:previewIds,voice:config.voice,rate:1,pitchHz:0};
    for(const id of ids){
      const file=path.join(directory,id+'.mp3');
      const seconds=Number(execFileSync(ffprobe,['-v','error','-show_entries','format=duration','-of','default=nw=1:nk=1',file],{encoding:'utf8'}));
      if(fs.statSync(file).size<1000||!Number.isFinite(seconds)||seconds<.12||seconds>18)throw Error('Invalid call: '+profile+'/'+id);
      // Decode all clips before publishing a ready profile.
      run(['-i',file,'-f','null','-']);
      Object.assign(manifest.clips[profile+'/'+id],{durationMs:Math.round(seconds*1000),sha256:sha256(file)});
    }
    manifest.packs[profile]={language:config.language,gender:config.gender,voice:config.voice,locale:config.locale,ready:true,clipCount:ids.length};
  }
  // Rendering/validation failures above leave all installed packs untouched.
  const shared=require('./voice-pack-utils.cjs');
  for(const [profile,config]of enabled){
    const records=Object.fromEntries(ids.map(id=>[id,manifest.clips[profile+'/'+id]]));
    shared.install(path.join(staging,profile),{...config,engine:manifest.engine,sourceUrl,delivery:'AI-generated'},records);
  }
  console.log('Installed '+Object.keys(packs).length+' verified dialect packs ('+Object.keys(manifest.clips).length+' clips).');
}
if(require.main===module)build();
module.exports={cantonese,build};
