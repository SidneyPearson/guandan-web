/* Local listening sheet. Uses actual game calls and never claims accent approval. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const shared=require('./voice-pack-utils.cjs'),root=path.resolve(__dirname,'..');
const output=path.join(root,'test/voice-settings-evidence/voice-review-2026-10-26');
fs.mkdirSync(output,{recursive:true});
const ids=['pass-0','fullhouse','bomb-4','last2','jiefeng-handoff'];
const manifest=JSON.parse(fs.readFileSync(path.join(root,'audio/voice/dialect-manifest.json')));
const version=fs.readFileSync(path.join(root,'js/version.js'),'utf8').match(/GD\.VERSION\s*=\s*"([^"]+)"/)[1];
const samples=[];
for(const [profile,file]of [['calm','mandarin-male.mp3'],['sichuan-male','sichuan-male-eric.mp3'],['sichuan-female','sichuan-female-natural.mp3']]){
  if(profile!=='calm'&&!manifest.packs[profile]?.ready)continue;
  const pcm=[];
  ids.forEach((id,index)=>{
    const source=path.join(root,'audio/voice',profile,id+'.mp3');
    pcm.push(execFileSync(shared.ffmpeg,['-v','error','-i',source,'-f','s16le','-ac','1','-ar','32000','-']));
    if(index<ids.length-1)pcm.push(Buffer.alloc(Math.round(32000*.3)*2));
  });
  execFileSync(shared.ffmpeg,['-v','error','-y','-f','s16le','-ar','32000','-ac','1','-i','-','-b:a','64k','-map_metadata','-1',path.join(output,file)],{input:Buffer.concat(pcm)});
  samples.push({profile,file,parts:ids,sha256:shared.sha256(path.join(output,file)),
    status:profile==='calm'?'Mandarin Uncle_Fu, replacing the misclassified Sichuan Eric speaker':'new audition; not pronunciation-approved',
    engine:manifest.packs[profile]?.engine||'Qwen3-TTS-12Hz-1.7B-CustomVoice'});
}
// Auditions are tracked fixtures, so a fresh checkout can reproduce the sheet.
// They are deliberately separate from runtime packs and never registered here.
const auditionDirectory=path.join(root,'test/fixtures/voice-auditions/2026-10-27');
const auditions=JSON.parse(fs.readFileSync(path.join(auditionDirectory,'samples.json'))).samples;
const escapeHtml=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const directions=[
  ['sichuan-female-xiaoxiao-dialects','四川女声 · 待更换来源','晓晓方言的新小样仍未通过你的试听，已停用。游戏内四川女声继续保持待补充。'],
  ['shanghai-female-xiaotong','沪语女声 A · 晓彤','微软专用沪语女声。五句：不要、三带二、四张炸弹、我还剩两张、队友交给你。'],
  ['shanghai-male-yunzhe','沪语男声 · 云哲','微软专用沪语男声。与女声 A 使用相同五句，默认语速和音调。'],
  ['shanghai-female-xiaoxiao-dialects','沪语女声 B · 晓晓方言','另一款声线的上海话模式。与女声 A 使用相同五句，可比较声调和腔调。']
];
const auditionCards=directions.map(([id,title,description])=>{
  const sample=auditions.find(item=>item.id===id);
  if(!sample||!['unreviewed','accepted','rejected'].includes(sample.reviewStatus)||sample.installed!==false)throw Error('Invalid audition status: '+id);
  const excluded=sample.sourceStatus?.startsWith('excluded-');
  const retired=sample.reviewStatus==='rejected'||excluded;
  if(!retired){
    const source=path.join(auditionDirectory,sample.file);
    if(path.basename(sample.file)!==sample.file||shared.sha256(source)!==sample.sha256)throw Error('Invalid audition file: '+id);
  }
  const profile=sample.language+'-'+sample.gender;
  const installed=sample.reviewStatus==='accepted'&&manifest.packs[profile]?.ready&&manifest.packs[profile].voice===sample.voice;
  let file=sample.file,tag=sample.reviewStatus==='accepted'?'小样已通过 · 正在制作完整包':'备选小样 · 未采用';
  if(installed){
    file=profile+'-installed.mp3';
    const pcm=[];
    ids.forEach((clip,index)=>{
      pcm.push(execFileSync(shared.ffmpeg,['-v','error','-i',path.join(root,'audio/voice',profile,clip+'.mp3'),'-f','s16le','-ac','1','-ar','32000','-']));
      if(index<ids.length-1)pcm.push(Buffer.alloc(Math.round(32000*.3)*2));
    });
    execFileSync(shared.ffmpeg,['-v','error','-y','-f','s16le','-ar','32000','-ac','1','-i','-','-b:a','64k','-map_metadata','-1',path.join(output,file)],{input:Buffer.concat(pcm)});
    tag='已采用 · 完整包已接入游戏';
    description='试听拼接游戏内实际报牌：不要、三带二、四张炸弹、我还剩两张、队友交给你。设置里选择“沪语 / '+(sample.gender==='female'?'女声':'男声')+'”。';
  }else if(!retired)fs.copyFileSync(path.join(auditionDirectory,sample.file),path.join(output,file));
  samples.push({...sample,profile,file:retired?null:file,installed,sha256:retired?sample.sha256:shared.sha256(path.join(output,file)),status:installed?'complete game pack; source audition approved':sample.reviewStatus+' source audition'});
  const player=sample.reviewStatus==='rejected'||excluded?'<div class="unavailable">'+(excluded?'来源待核验 · 暂停试听':'未通过 · 待补充合格素材')+'</div>':'<audio aria-label="'+escapeHtml(title)+'" controls preload="metadata" src="'+escapeHtml(file)+'"></audio>';
  if(sample.reviewStatus==='rejected')tag='本轮试听未通过 · 已停用';
  if(excluded){tag='区域效果待核验 · 暂不采用';description='与另一方言模式的导出波形几乎一致，暂无法确认区域切换生效，停止提供这段备选试听。';}
  return '<section class="card"><span class="tag">'+tag+'</span><h2>'+escapeHtml(title)+'</h2><p>'+escapeHtml(description)+'</p>'+player+'</section>';
}).join('\n');
const regionalDirectory=path.join(root,'test/fixtures/voice-auditions/henan-dongbei-2026-10-27');
const regionalManifest=JSON.parse(fs.readFileSync(path.join(regionalDirectory,'samples.json')));
const candidateCards=[];
const regionalCards=['henan','dongbei'].flatMap(language=>['female','male'].map(gender=>{
  const name=(language==='henan'?'河南':'东北')+(gender==='female'?'女声':'男声');
  const sample=regionalManifest.samples.find(item=>item.language===language&&item.gender===gender);
  if(!sample||sample.sourceStatus?.startsWith('excluded-')){
    const candidate=regionalManifest.sourceCandidates?.find(item=>item.language===language&&item.gender===gender);
    if(regionalManifest.remainingVoiceWork?.status==='deferred'){
      if(candidate)candidateCards.push({...candidate,workStatus:'deferred'});
      return '<section class="card"><span class="tag">本轮暂不继续补充</span><h2>'+name+'</h2><p>原素材未通过口音验收。后续来源的下载、授权和效果仍需核验，本轮保留已有合格声线。</p><div class="unavailable">游戏内保持不可用</div></section>';
    }
    if(!candidate)return '<section class="card"><span class="tag">旧版未通过 · 新来源待取得</span><h2>'+name+'</h2><p>原完整包已撤下，仍待取得可核验的新来源报牌音频。</p><div class="unavailable">待补充新来源小样</div></section>';
    if(candidate.installed!==false||candidate.reviewStatus!=='unreviewed'||!['live-web','provider-demo'].includes(candidate.auditionType))throw Error('Invalid source candidate: '+candidate.id);
    const source=new URL(candidate.sourceUrl);
    if(source.protocol!=='https:')throw Error('Invalid candidate source URL');
    candidateCards.push(candidate);
    const title=escapeHtml(name+' · '+candidate.voiceLabel),link='<a href="'+escapeHtml(source.href)+'" target="_blank" rel="noopener noreferrer">打开供应方试听页</a>';
    if(candidate.auditionType==='provider-demo'){
      const demo=new URL(candidate.audioSampleUrl);
      if(demo.protocol!=='https:')throw Error('Invalid provider demo URL');
      return '<section class="card"><span class="tag">供应方演示 · 非报牌 · 未接入游戏</span><h2>'+title+'</h2><p>找到新的东北男声声线。下方为供应方公开演示，需联网；实际报牌生成受登录/测试额度限制，尚未取得。</p><audio aria-label="东北男声大林供应方演示" controls preload="none" src="'+escapeHtml(demo.href)+'"></audio><p style="margin:14px 0 0">'+link+'</p></section>';
    }
    return '<section class="card"><span class="tag">官网报牌已合成 · 未导出 · 未接入游戏</span><h2>'+title+'</h2><p>已在讯飞官网合成“不要、三带二、四张炸弹、我还剩两张、队友交给你”。官网可重播，暂未取得可下载文件。</p><div class="unavailable">本地没有这段音频</div><p style="margin:14px 0 0">'+link+'，选择“'+escapeHtml(candidate.voiceLabel)+'”可现场试读。</p></section>';
  }
  const source=path.join(regionalDirectory,sample.file);
  if(path.basename(sample.file)!==sample.file||shared.sha256(source)!==sample.sha256||sample.installed!==false)throw Error('Invalid regional audition: '+sample.id);
  const profile=language+'-'+gender,installed=sample.reviewStatus==='accepted'&&manifest.packs[profile]?.ready&&manifest.packs[profile].voice===sample.voice;
  let file=sample.file;
  if(installed){
    file=profile+'-installed.mp3';
    const pcm=[];
    ids.forEach((clip,index)=>{
      pcm.push(execFileSync(shared.ffmpeg,['-v','error','-i',path.join(root,'audio/voice',profile,clip+'.mp3'),'-f','s16le','-ac','1','-ar','32000','-']));
      if(index<ids.length-1)pcm.push(Buffer.alloc(Math.round(32000*.3)*2));
    });
    execFileSync(shared.ffmpeg,['-v','error','-y','-f','s16le','-ar','32000','-ac','1','-i','-','-b:a','64k','-map_metadata','-1',path.join(output,file)],{input:Buffer.concat(pcm)});
  }else fs.copyFileSync(source,path.join(output,file));
  samples.push({...sample,profile,file,installed,sha256:shared.sha256(path.join(output,file)),status:installed?'complete game pack; source audition approved':'source audition only; not installed'});
  const tempo=installed&&manifest.packs[profile]?.postProcessing?.tempo;
  return '<section class="card"><span class="tag">'+(installed?'已采用 · 完整包已接入游戏':sample.reviewStatus==='accepted'?'来源小样已通过 · 正在制作完整包':'新来源小样 · 待口音验收')+'</span><h2>'+name+' · 晓晓方言</h2><p>'+(installed?'试听来自游戏内实际报牌。'+(tempo?'语速已调到原来的 '+Math.round(tempo*100)+'%，保持音调。':'')+'设置里选择“河南话 / 女声”。':'当前只提供独立来源小样。')+'</p><audio aria-label="新'+name+'小样" controls preload="metadata" src="'+escapeHtml(file)+'"></audio></section>';
})).join('\n');
fs.writeFileSync(path.join(output,'listening-samples.json'),JSON.stringify({version,samples,sourceCandidates:candidateCards},null,2)+'\n');
fs.writeFileSync(path.join(output,'index.html'),`<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>掼蛋报牌试听对比</title>
<style>
:root{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:#eaf3ee;background:#122a23;color-scheme:dark}
*{box-sizing:border-box}body{margin:0;padding:36px 20px 48px}main{max-width:920px;margin:auto}h1{font-size:30px;margin:12px 0}p{line-height:1.75;color:#bcd0c6;margin:10px 0 20px}.eyebrow{font-size:13px;letter-spacing:2px;color:#c3d991}.grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}.card{background:#1b382e;border:1px solid #3d584b;border-radius:16px;padding:22px}.card h2{font-size:20px;margin:0 0 10px}.card p{min-height:56px;font-size:14px;margin:0 0 18px}.tag{display:inline-block;color:#f1d89a;font-size:12px;margin-bottom:14px}audio{width:100%;height:42px}.unavailable{height:42px;display:flex;align-items:center;justify-content:center;border:1px dashed #637864;border-radius:10px;color:#bcd0c6;font-size:14px}.note{margin:24px 0;padding:18px 22px;border-left:3px solid #c3d991;background:#1b382e;border-radius:0 12px 12px 0}.note p{margin:0}a{color:#e3eec3;text-underline-offset:4px}.back{display:inline-block;padding:12px 18px;border:1px solid #637864;border-radius:10px;text-decoration:none}@media(max-width:620px){body{padding:24px 16px}.grid{grid-template-columns:1fr}h1{font-size:25px}.card p{min-height:0}}
</style><main><div class="eyebrow">单机掼蛋 · 语音试听</div><h1>报牌语音试听对比</h1>
<p>河南女声已放慢到原语速的 85%，保持音调。已有合格声线继续使用，剩余口音的素材工作本轮暂不继续。</p>
<div class="grid">${regionalCards}</div>
<h2 style="margin-top:32px">其他语言与已通过的声线</h2>
<div class="grid">
<section class="card"><span class="tag">已修正普通话男声</span><h2>普通话男声 · Uncle_Fu</h2><p>你与西家的普通话男声，已换出之前带四川腔的 Eric。游戏中选择“普通话 / 男声”。</p><audio aria-label="普通话男声 Uncle_Fu" controls preload="metadata" src="mandarin-male.mp3"></audio></section>
<section class="card"><span class="tag">新版 · 等待试听反馈</span><h2>四川男声 · Eric</h2><p>沿用同一男声音色，重新按成都话指令报牌。游戏中选择“四川话 / 男声”。</p><audio aria-label="新版四川男声 Eric" controls preload="metadata" src="sichuan-male-eric.mp3"></audio></section>
${auditionCards}
</div><div class="note"><p>本轮收尾：保留已通过的河南女声、粤语和沪语，以及现有四川男声。河南男声、东北男女声、四川女声和阜宁话本轮不再继续补充，设置偏好继续保存。</p></div>
<a class="back" href="../funing-preview-app/index.html">返回本地游戏 · v${version}</a>
<p style="font-size:12px;margin-top:24px">小样来源：<a href="https://fuym.cn/" target="_blank" rel="noopener noreferrer">浮云梦配音 · 沪语晓彤 / 云哲</a>、<a href="https://aitts.cc/multi-voice-tts" target="_blank" rel="noopener noreferrer">AITTS · 晓晓方言</a>。逐文件来源、参数和校验值保留在项目中。</p>
</main><script>
const samples=Array.from(document.querySelectorAll('audio'));
samples.forEach(sample=>sample.addEventListener('play',()=>samples.forEach(other=>{if(other!==sample)other.pause();})));
</script></html>`);
console.log('Listening sheet: '+path.join(output,'index.html'));
