/* Build a clearly labelled audition game separately from the working release.
 * Experimental audio is never added to the root game's installed registry.
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const shared=require('./voice-pack-utils.cjs'),root=path.resolve(__dirname,'..');
const base=path.join(root,'dist/单机掼蛋'),candidate=path.join(root,'test/voice-settings-evidence/funing-candidate-v2');
const destination=path.join(root,'test/voice-settings-evidence/funing-preview-app'),marker='.generated-funing-preview';
if(!fs.existsSync(path.join(base,'index.html')))throw Error('Build the working release first.');
const manifest=JSON.parse(fs.readFileSync(path.join(candidate,'manifest.json'),'utf8'));
const installed=JSON.parse(fs.readFileSync(path.join(root,'audio/voice/dialect-manifest.json'),'utf8'));
if(installed.rejectedPacks?.['funing-male']?.some(p=>p.clipSetSha256===shared.fingerprint(manifest.clips)))
  throw Error('This Funing audition was rejected by the user. Produce a new native dialect source before rebuilding.');
for(const id of shared.ids){
  const record=manifest.clips[id],file=path.join(candidate,'audio',id+'.mp3');
  if(!record||shared.sha256(file)!==record.sha256)throw Error('Unverified candidate file: '+id);
}
if(fs.existsSync(destination)){
  if(!fs.existsSync(path.join(destination,marker)))throw Error('Refusing to replace an unrelated directory.');
  fs.rmSync(destination,{recursive:true});
}
fs.cpSync(base,destination,{recursive:true});fs.writeFileSync(path.join(destination,marker),'audition build only\n');
const version='1.24.2-test.1',profile='funing-male',audioRoot=path.join(destination,'audio/voice');
fs.cpSync(path.join(candidate,'audio'),path.join(audioRoot,profile),{recursive:true});
const pack={language:'funing',gender:'male',voice:'VoxCPM2-Funing-B-reference-audition',engine:'VoxCPM2-4bit',
  ready:true,clipCount:shared.ids.length,dialectQuality:'approximate',reviewStatus:'unreviewed',
  delivery:'AI-generated audition, pronunciation not accepted',author:'老干部',sourceTitle:'阜宁县的一個故事',sourceYear:2014,
  sourceUrl:'https://phonemica.net/x/5437483c2bd553180882ab7a/0',
  license:'CC-BY-NC-SA-4.0',licenseUrl:'https://creativecommons.org/licenses/by-nc-sa/4.0/',
  sourceRecordingSha256:'9309a9529bab5d0bf743860ea179136037f7ca653b2f77db1c5e3059ef2729fc',
  referenceSha256:manifest.referenceSha256,referenceRangeSeconds:manifest.referenceRangeSeconds,
  seed:manifest.seed,inferenceTimesteps:manifest.inferenceTimesteps,cfgValue:manifest.cfgValue};
const dialect=JSON.parse(fs.readFileSync(path.join(audioRoot,'dialect-manifest.json'),'utf8'));
dialect.packs[profile]=pack;
for(const [id,record]of Object.entries(manifest.clips))dialect.clips[profile+'/'+id]={...record,voice:pack.voice,rate:1,pitchHz:0};
fs.writeFileSync(path.join(audioRoot,'dialect-manifest.json'),JSON.stringify(dialect,null,2)+'\n');
fs.writeFileSync(path.join(destination,'js/voice-packs.js'),
  '/* Audition-only registry; this build is not pronunciation-approved. */\n(function(){const root=typeof window!=="undefined"?window:self,GD=root.GD=root.GD||{};GD.VOICE_PACKS=Object.freeze('+JSON.stringify(dialect.packs,null,2)+');})();\n');
const versionFile=path.join(destination,'js/version.js'),oldVersion=fs.readFileSync(versionFile,'utf8').match(/GD\.VERSION\s*=\s*"([^"]+)"/)[1];
fs.writeFileSync(versionFile,fs.readFileSync(versionFile,'utf8').replace(oldVersion,version));
for(const entry of ['index.html','mobile/index.html']){
  const file=path.join(destination,entry);
  fs.writeFileSync(file,fs.readFileSync(file,'utf8').replaceAll('?v='+oldVersion,'?v='+version)
    .replace('<title>单机掼蛋','<title>阜宁试音版 · 单机掼蛋'));
}
const uiFile=path.join(destination,'js/ui.js');let ui=fs.readFileSync(uiFile,'utf8');
const status="const status=$('voiceStatus'+seat);status.textContent=route.ready?'已内置，可离线播放':'待补充该语言的'+route.genderName+'素材';";
if(!ui.includes(status))throw Error('Voice status implementation changed; review the preview patch.');
ui=ui.replace(status,"const trial=GD.VOICE_PACKS?.[route.profile]?.reviewStatus==='unreviewed';\n      const status=$('voiceStatus'+seat);status.textContent=route.ready?(trial?'试音素材，读音待校对':'已内置，可离线播放'):'待补充该语言的'+route.genderName+'素材';");
const hint='    $("voiceRoleHint").classList.remove(\'hidden\');';
if(!ui.includes(hint))throw Error('Voice hint implementation changed.');
ui=ui.replace(hint,`    if (GD.voicePreferences.normalize(s.seatVoices,s.voiceStyle).some(v=>v.language==='funing'&&v.gender==='male')) {
      const hint=$('voiceRoleHint');hint.appendChild(document.createTextNode(' 阜宁为 AI 试音，参考老干部（2014）的录音，读音尚待校对。'));
      for(const [label,url]of [['原录音',${JSON.stringify(pack.sourceUrl)}],['CC BY-NC-SA 4.0',${JSON.stringify(pack.licenseUrl)}]]) {
        hint.appendChild(document.createTextNode(' '));const link=document.createElement('a');link.textContent=label;link.href=url;link.target='_blank';link.rel='noopener noreferrer';link.style.color='inherit';hint.appendChild(link);
      }
    }
`+hint);
fs.writeFileSync(uiFile,ui);
const notice='阜宁男声为 AI 合成改编试音，尚未通过方言发音验收。\n参考：老干部（2014）《阜宁县的一個故事》，乡音苑。\n'+pack.sourceUrl+'\n许可：CC BY-NC-SA 4.0（非商业、署名、相同方式共享）。\n'+pack.licenseUrl+'\n';
fs.writeFileSync(path.join(audioRoot,profile,'NOTICE.txt'),notice);
fs.writeFileSync(path.join(destination,'阜宁试音说明.txt'),
  '本包用于实际对局听辨，不是正式方言成品。\n设置中选择“盐城阜宁话”和“男声”，可逐家试听。\n该声线存在待校对读音；女声和扬州话仍未补齐。\n桌面与手机共用现有规则、AI和布局。\n\n'+notice);
for(const relative of ['README.md','docs/voice-system.md']){
  const file=path.join(destination,relative);
  fs.writeFileSync(file,'> 本目录为独立阜宁试音版：73 条男声素材仅供对局听辨，字音与节奏尚未验收。设置中选「盐城阜宁话」和「男声」体验；女声待补。以下正式版说明仍适用于其他功能。\n\n'+fs.readFileSync(file,'utf8'));
}
for(const [name,relative]of [['B原始小样.mp3','auditions/funing-reference/male-continuation.mp3'],['B对齐对照小样.mp3','auditions/funing-v2/b-aligned.mp3']])
  fs.copyFileSync(path.join(root,'test/voice-settings-evidence',relative),path.join(destination,name));
fs.copyFileSync(path.join(candidate,'content-review.json'),path.join(destination,'阜宁内容复核.json'));
fs.copyFileSync(path.join(candidate,'review.mp3'),path.join(destination,'阜宁重点报牌试听.mp3'));
const zip=path.join(root,'dist/guandan-funing-preview.zip');
execFileSync('python3',['-I','-c',
  'import sys,os,zipfile; archive,folder=sys.argv[1:]; z=zipfile.ZipFile(archive,"w",zipfile.ZIP_DEFLATED); [(z.write(os.path.join(p,f),os.path.join("单机掼蛋-阜宁试音版",os.path.relpath(os.path.join(p,f),folder)))) for p,ds,fs in os.walk(folder) for f in sorted(fs) if not f.startswith(".generated-")]; z.close()',zip,destination]);
console.log(JSON.stringify({version,app:destination,zip,clips:shared.ids.length,pronunciationApproved:false,formalRegistryChanged:false},null,2));
