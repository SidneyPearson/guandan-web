/* Generate original synthetic dialect characters on Apple Silicon.
 * Auditions stay in ignored test evidence; only validated complete packs ship.
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const shared=require('./voice-pack-utils.cjs');
const configs=JSON.parse(fs.readFileSync(path.join(__dirname,'local-dialect-voices.json'),'utf8'));
function build(){
  const samples=process.argv.includes('--samples');
  const profileAt=process.argv.indexOf('--profile'),selected=profileAt<0?null:process.argv[profileAt+1];
  if(profileAt>=0&&(!selected||!configs[selected]))throw Error('Unknown --profile.');
  const model=process.env.GUANDAN_DIALECT_MODEL,python=process.env.GUANDAN_VOICE_PYTHON||'python3';
  if(!model||!fs.existsSync(path.join(model,'model.safetensors')))throw Error('Set GUANDAN_DIALECT_MODEL to the fully downloaded VoxCPM2-4bit directory.');
  const cache=process.env.GUANDAN_LOCAL_DIALECT_CACHE||path.join(os.tmpdir(),'guandan-local-dialect-wavs');fs.mkdirSync(cache,{recursive:true});
  const profiles={};
  for(const [profile,c]of Object.entries(configs)){
    if((selected&&selected!==profile)||c.enabled===false)continue;
    profiles[profile]={...c,instruct:c.instruct||c.dialect+'，'+(c.gender==='female'?'中青年女性，清亮自然的女声':'中青年男性，厚实爽朗的男声')+
      '，像棋牌玩家报牌，语速自然，吐字清晰，声音有精神。全程使用'+c.dialect+'的本地方言发音。',sampleText:c.sampleText||'不要！三带二！四张炸弹！我还剩两张！队友，交给你！'};
  }
  if(!Object.keys(profiles).length)throw Error('No enabled voice profiles selected; rejected voices must not be regenerated.');
  const jobs=Object.entries(profiles).flatMap(([profile,c])=>shared.ids.filter(id=>id!=='preview')
    .map(id=>({profile,id,text:shared.GD.VOICE_LINES[id].replace(/[。！]$/,c.ending||'！')})));
  const requestFile=path.join(cache,samples?'sample-request.json':'production-request.json');
  fs.writeFileSync(requestFile,JSON.stringify({model,output:cache,profiles,jobs},null,2));
  if(samples){
    execFileSync(python,[path.join(__dirname,'synth-local-dialects.py'),requestFile,'--samples'],{stdio:'inherit'});
    const destination=path.join(__dirname,'../test/voice-settings-evidence/auditions');fs.mkdirSync(destination,{recursive:true});
    for(const profile of Object.keys(profiles)){
      shared.run(['-i',path.join(cache,profile,'speaker.wav'),'-af','loudnorm=I=-16:TP=-2:LRA=6','-ac','1','-ar','32000','-b:a','64k','-map_metadata','-1',path.join(destination,profile+'.mp3')]);
    }
    console.log('Synthetic dialect auditions: '+destination);return;
  }
  for(const [profile,c]of Object.entries(profiles)){
    execFileSync(python,[path.join(__dirname,'synth-local-dialects.py'),requestFile,'--profile',profile],{stdio:'inherit'});
    const stage=fs.mkdtempSync(path.join(os.tmpdir(),'guandan-local-pack-')),records={};
    for(const job of jobs.filter(j=>j.profile===profile)){
      const source=path.join(cache,profile,job.id+'.wav');
      shared.run(['-i',source,'-af','silenceremove=start_periods=1:start_threshold=-48dB,areverse,silenceremove=start_periods=1:start_threshold=-48dB,areverse,loudnorm=I=-16:TP=-2:LRA=6,apad=pad_dur=0.03',
        '-ac','1','-ar','32000','-b:a','64k','-map_metadata','-1',path.join(stage,job.id+'.mp3')]);
      records[job.id]={text:job.text,sourceSha256:shared.sha256(source)};
    }
    records.preview={parts:shared.makePreview(stage)};
    shared.install(stage,{language:c.language,gender:c.gender,voice:'VoxCPM2-original-'+c.seed,engine:'VoxCPM2-4bit',delivery:'AI-generated',
      sourceUrl:'https://huggingface.co/mlx-community/VoxCPM2-4bit',licenseUrl:'https://github.com/OpenBMB/VoxCPM/blob/main/LICENSE',
      seed:c.seed,instruct:c.instruct,generationInstruction:c.generationInstruction||c.dialect.split('，')[0]+(c.gender==='female'?'，女声':'，男声'),generationRevision:c.revision||2,
      syntheticReferenceSha256:shared.sha256(path.join(cache,profile,'speaker.wav'))},records);
  }
}
if(require.main===module)build();module.exports=build;
