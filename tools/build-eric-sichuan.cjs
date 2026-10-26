/* Reuse the original West-seat Eric speaker with its native Sichuan direction.
 * Samples never install. A complete pack uses the shared validation pipeline.
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const shared=require('./voice-pack-utils.cjs');
function build(){
  const samples=process.argv.includes('--samples'),model=process.env.GUANDAN_VOICE_MODEL;
  if(!model||!fs.existsSync(path.join(model,'model.safetensors')))throw Error('Set GUANDAN_VOICE_MODEL to the Qwen3-TTS 1.7B CustomVoice model directory.');
  const original=JSON.parse(fs.readFileSync(path.join(__dirname,'voice-characters.json'))).calm;
  const profile='sichuan-male',config={...original,voice:'Eric',locale:'zh-CN-sichuan',dialect:'四川成都话',
    instruct:'沿用 Eric 爽朗、略带沙哑、有共鸣的成年男声音色。用自然成都话报牌，语气利落随和，像朋友打牌，声音饱满，避免播音腔和夸张喊叫。'};
  const ids=samples?['pass-unable-0','beat-0','straight','jokers','fullhouse','bomb-4','last2']:shared.ids.filter(id=>id!=='preview');
  const previewIds=samples?ids:['pass-unable-0','beat-0','straight','jokers'];
  const cache=process.env.GUANDAN_VOICE_CACHE||path.join(os.tmpdir(),'guandan-eric-sichuan-v1');fs.mkdirSync(cache,{recursive:true});
  const output=samples?path.resolve(__dirname,'../test/voice-settings-evidence/sichuan-eric-v1'):path.join(cache,'complete');
  const jobs=ids.map(id=>({profile,id,text:config.lines[id]||shared.GD.VOICE_LINES[id].replace(/[！。]$/,'。')}));
  if(jobs.some(j=>!j.text))throw Error('Unknown voice line in Eric request.');
  const request=path.join(cache,samples?'sample-request.json':'production-request.json');
  fs.writeFileSync(request,JSON.stringify({model,output,cache,profiles:{[profile]:config},jobs,previewIds},null,2));
  execFileSync(process.env.GUANDAN_VOICE_PYTHON||'python3',[path.join(__dirname,'synth-character-voices.py'),request],{stdio:'inherit'});
  if(samples){console.log('Eric Sichuan audition: '+path.join(output,profile,'preview.mp3'));return;}
  const manifest=JSON.parse(fs.readFileSync(path.join(output,'manifest.json'))),records={};
  for(const id of shared.ids)records[id]={...manifest.clips[profile+'/'+id]};
  shared.install(path.join(output,profile),{language:'sichuan',gender:'male',voice:'Eric',engine:manifest.engine,
    backend:manifest.backend,quantizationBits:4,modelSha256:manifest.modelSha256,tokenizerSha256:manifest.tokenizerSha256,
    dialect:'Sichuan, Chengdu',delivery:'natural native-dialect game calls',reviewStatus:'unreviewed',
    sourceUrl:'https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice',
    license:'Apache-2.0',licenseUrl:'https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice/blob/main/LICENSE',
    instruct:config.instruct},records);
}
if(require.main===module)build();module.exports=build;
