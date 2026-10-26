/* Render a complete, licensed recorded-reference candidate into test evidence.
 * This deliberately does not register it as an installed game voice.
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const shared=require('./voice-pack-utils.cjs');
const root=path.resolve(__dirname,'..');
function build(){
  const recipeFile=process.argv[2];
  if(!recipeFile)throw Error('Usage: node tools/build-recorded-dialect-candidate.cjs recipe.json');
  const recipe=JSON.parse(fs.readFileSync(recipeFile,'utf8'));
  if(!recipe.source||!recipe.author||!recipe.license||!recipe.licenseUrl||!recipe.referenceSha256)throw Error('Licensed source provenance is required.');
  if(shared.sha256(recipe.reference)!==recipe.referenceSha256)throw Error('Reference SHA-256 mismatch.');
  const destination=path.join(root,'test/voice-settings-evidence',recipe.candidateId);
  if(!/^[a-z0-9-]+$/.test(recipe.candidateId))throw Error('Invalid candidate identifier.');
  const raw=path.join(destination,'raw'),audio=path.join(destination,'audio');
  fs.mkdirSync(raw,{recursive:true});fs.mkdirSync(audio,{recursive:true});
  const jobs=shared.ids.filter(id=>id!=='preview').map(id=>({id,mode:'continuation',
    text:shared.GD.VOICE_LINES[id].replace(/[。！]$/,'！'),seed:recipe.seed,
    referenceSha256:recipe.referenceSha256,inferenceTimesteps:recipe.inferenceTimesteps,
    cfgValue:recipe.cfgValue,maxTokens:50}));
  const request={...recipe,output:raw,jobs,cache:true};
  const requestPath=path.join(destination,'generation-request.json');fs.writeFileSync(requestPath,JSON.stringify(request,null,2));
  execFileSync(process.env.GUANDAN_VOICE_PYTHON||'python3',[path.join(__dirname,'audition-recorded-dialect.py'),requestPath],{stdio:'inherit'});
  const clips={};
  for(const job of jobs){
    const file=path.join(audio,job.id+'.mp3');
    shared.run(['-i',path.join(raw,job.id+'.wav'),'-af',
      'silenceremove=start_periods=1:start_threshold=-48dB,areverse,silenceremove=start_periods=1:start_threshold=-48dB,areverse,loudnorm=I=-16:TP=-2:LRA=6',
      '-ac','1','-ar','32000','-b:a','64k','-map_metadata','-1',file]);
    const seconds=shared.duration(file),maximum=Math.max(3.5,job.text.length*.55);
    if(seconds<.12||seconds>maximum||fs.statSync(file).size<1000)throw Error('Candidate needs duration review: '+job.id+' '+seconds);
    shared.run(['-i',file,'-f','null','-']);
    clips[job.id]={text:job.text,durationMs:Math.round(seconds*1000),sha256:shared.sha256(file)};
  }
  const parts=shared.makePreview(audio),preview=path.join(audio,'preview.mp3');
  shared.run(['-i',preview,'-f','null','-']);
  clips.preview={parts,durationMs:Math.round(shared.duration(preview)*1000),sha256:shared.sha256(preview)};
  const reviewParts=['pass-0','pair-8','fullhouse','bomb-4','bomb-10','last2'];
  const reviewFilter=reviewParts.map((_,i)=>'['+i+':a]apad=pad_dur=0.18[p'+i+']').join(';')+';'+
    reviewParts.map((_,i)=>'[p'+i+']').join('')+'concat=n='+reviewParts.length+':v=0:a=1[out]';
  shared.run([...reviewParts.flatMap(id=>['-i',path.join(audio,id+'.mp3')]),'-filter_complex',reviewFilter,
    '-map','[out]','-b:a','64k','-map_metadata','-1',path.join(destination,'review.mp3')]);
  const manifest={...recipe,model:undefined,reference:undefined,quality:'candidate-pending-accent-review',runtimeInstalled:false,reviewParts,clips};
  fs.writeFileSync(path.join(destination,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  fs.writeFileSync(path.join(destination,'README.md'),
    '# 阜宁男声候选素材\n\n共 72 条报牌和 1 条真实片段拼接试听。当前发音、节奏仍待母语者确认，未登记为游戏可用语音。\n\n'+
    '这是 AI 合成改编，原参考录音：'+recipe.author+'，'+recipe.source+'。\n\n'+
    '许可：'+recipe.license+'（'+recipe.licenseUrl+'），仅限非商业用途，保留署名和相同方式共享要求。\n');
  fs.writeFileSync(path.join(destination,'audit-request.json'),JSON.stringify({
    output:path.join(destination,'content-review.json'),clips:jobs.map(job=>({id:job.id,audio:path.join(audio,job.id+'.mp3'),expected:job.text}))},null,2));
  console.log('Complete candidate rendered: '+shared.ids.length+' clips. No runtime registration. '+destination);
}
if(require.main===module)build();module.exports=build;
