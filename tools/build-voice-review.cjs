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
const shanghai=path.join(root,'test/voice-settings-evidence/native-shanghai-2026-10-26/shanghai-female-xiaoxiao-dialects.mp3');
if(fs.existsSync(shanghai)){
  fs.copyFileSync(shanghai,path.join(output,'shanghai-female-audition.mp3'));
  samples.push({profile:'shanghai-female',file:'shanghai-female-audition.mp3',voice:'zh-CN-XiaoxiaoDialectsNeural',locale:'wuu-CN',
    sourceUrl:'https://aitts.cc/multi-voice-tts',status:'new source audition only; not installed or pronunciation-approved',sha256:shared.sha256(shanghai)});
}
const newSichuan=path.join(root,'test/voice-settings-evidence/native-sichuan-2026-10-26/sichuan-female-xiaoxiao-dialects.mp3');
if(fs.existsSync(newSichuan)){
  fs.copyFileSync(newSichuan,path.join(output,'sichuan-female-new-source.mp3'));
  samples.push({profile:'sichuan-female',file:'sichuan-female-new-source.mp3',voice:'zh-CN-XiaoxiaoDialectsNeural',locale:'zh-CN-sichuan',
    sourceUrl:'https://aitts.cc/multi-voice-tts',status:'three-phrase audition only; not installed or pronunciation-approved',sha256:shared.sha256(newSichuan)});
}
fs.writeFileSync(path.join(output,'listening-samples.json'),JSON.stringify({version,samples},null,2)+'\n');
const femaleCard=manifest.packs['sichuan-female']?.ready?
  '<section class="card"><span class="tag">新版 · 等待试听反馈</span><h2>四川女声</h2><p>游戏中选择“四川话 / 女声”试听。</p><audio aria-label="新版四川女声" controls preload="metadata" src="sichuan-female-natural.mp3"></audio></section>':
  fs.existsSync(newSichuan)?
  '<section class="card"><span class="tag">换来源 · 三句小样，未接入游戏</span><h2>四川女声 · 微软方言模式</h2><p>旧版已撤下。这次换用微软四川话模式，仅试“三带二、四张炸弹、我还剩两张”，待听感确认后再做完整包。</p><audio aria-label="新来源四川女声三句试听" controls preload="metadata" src="sichuan-female-new-source.mp3"></audio></section>':
  '<section class="card"><span class="tag">未通过试听 · 已撤下</span><h2>四川女声</h2><p>新版仍未达到地道口音的要求。已停用这版，等待更换声线来源。</p><div class="unavailable">待补充合格素材</div></section>';
const shanghaiCard=fs.existsSync(shanghai)?
  '<section class="card"><span class="tag">新来源小样 · 未接入完整包</span><h2>沪语女声 · 上海话模式</h2><p>微软晓晓方言声线，明确选择上海话模式。台词为“不要、三带二、四张炸弹、我还剩两张、队友交给你”。</p><audio aria-label="新沪语女声小样" controls preload="metadata" src="shanghai-female-audition.mp3"></audio></section>':
  '<section class="card"><span class="tag">旧素材未通过 · 待补充</span><h2>沪语女声</h2><p>找到新来源并通过少量报牌试听后，再制作完整包。</p><div class="unavailable">本机没有可试听的新素材</div></section>';
fs.writeFileSync(path.join(output,'index.html'),`<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>掼蛋报牌试听对比</title>
<style>
:root{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:#eaf3ee;background:#122a23;color-scheme:dark}
*{box-sizing:border-box}body{margin:0;padding:36px 20px 48px}main{max-width:920px;margin:auto}h1{font-size:30px;margin:12px 0}p{line-height:1.75;color:#bcd0c6;margin:10px 0 20px}.eyebrow{font-size:13px;letter-spacing:2px;color:#c3d991}.grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}.card{background:#1b382e;border:1px solid #3d584b;border-radius:16px;padding:22px}.card h2{font-size:20px;margin:0 0 10px}.card p{min-height:56px;font-size:14px;margin:0 0 18px}.tag{display:inline-block;color:#f1d89a;font-size:12px;margin-bottom:14px}audio{width:100%;height:42px}.unavailable{height:42px;display:flex;align-items:center;justify-content:center;border:1px dashed #637864;border-radius:10px;color:#bcd0c6;font-size:14px}.note{margin:24px 0;padding:18px 22px;border-left:3px solid #c3d991;background:#1b382e;border-radius:0 12px 12px 0}.note p{margin:0}a{color:#e3eec3;text-underline-offset:4px}.back{display:inline-block;padding:12px 18px;border:1px solid #637864;border-radius:10px;text-decoration:none}@media(max-width:620px){body{padding:24px 16px}.grid{grid-template-columns:1fr}h1{font-size:25px}.card p{min-height:0}}
</style><main><div class="eyebrow">单机掼蛋 · 语音试听</div><h1>报牌语音试听对比</h1>
<p>普通话和四川话男声已分开。下方拼接各自的实际报牌，点播放即可比较。四川女声未通过的版本已停用。</p>
<div class="grid">
<section class="card"><span class="tag">已修正普通话男声</span><h2>普通话男声 · Uncle_Fu</h2><p>你与西家的普通话男声，已换出之前带四川腔的 Eric。游戏中选择“普通话 / 男声”。</p><audio aria-label="普通话男声 Uncle_Fu" controls preload="metadata" src="mandarin-male.mp3"></audio></section>
<section class="card"><span class="tag">新版 · 等待试听反馈</span><h2>四川男声 · Eric</h2><p>沿用同一男声音色，重新按成都话指令报牌。游戏中选择“四川话 / 男声”。</p><audio aria-label="新版四川男声 Eric" controls preload="metadata" src="sichuan-male-eric.mp3"></audio></section>
${femaleCard}
${shanghaiCard}
</div><div class="note"><p>粤语保留你已通过的版本。四川女声、沪语男女声和阜宁话未通过的素材已经撤下，设置偏好继续保存。沪语新女声仅供单独试听，新来源先验收少量报牌后再制作完整包。</p></div>
<a class="back" href="../funing-preview-app/index.html">返回本地游戏 · v${version}</a>
<p style="font-size:12px;margin-top:24px">四川、沪语新来源小样：<a href="https://aitts.cc/multi-voice-tts" target="_blank" rel="noopener noreferrer">AITTS 公开配音工具</a>。语音素材来源与试听状态保留在项目说明中。</p>
</main><script>
const samples=Array.from(document.querySelectorAll('audio'));
samples.forEach(sample=>sample.addEventListener('play',()=>samples.forEach(other=>{if(other!==sample)other.pause();})));
</script></html>`);
console.log('Listening sheet: '+path.join(output,'index.html'));
