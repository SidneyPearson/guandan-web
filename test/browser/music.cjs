/* Actual looping audio, UI preferences, voice ducking, background tabs and offline start. */
const fs=require('node:fs'),path=require('node:path');
const {launch,waitFor}=require('./cdp.cjs');
const entry=process.argv[2]||'file://'+path.resolve(__dirname,'../../index.html');
const out=path.resolve(__dirname,'../music-evidence');fs.mkdirSync(out,{recursive:true});
const settle=c=>c.eval('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))',true);
const hook=`window.__musicMedia=null;window.__musicStarts=0;
  const originalPlay=HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play=function(){
    if(this.src.includes('/audio/music/')){__musicMedia=this;__musicStarts++;}
    return originalPlay.apply(this,arguments);
  };`;
async function musicPlaying(c){await waitFor(()=>c.eval('!!window.__musicMedia&&!__musicMedia.paused&&Number.isFinite(__musicMedia.duration)&&__musicMedia.currentTime>.05'),15000,25);}
async function click(c,selector){await c.eval('document.querySelector('+JSON.stringify(selector)+').scrollIntoView({block:"nearest"})');await settle(c);await c.click(selector);await settle(c);}
async function edition(url,width,height,offline=false){
 const c=await launch(url,{width,height,autoplay:false}),report={url,checks:{}};
 try{
  report.version=await c.eval('GD.VERSION');
  report.checks.waitsForGesture=await c.eval('!GD.music.getState().playing&&!GD.music.getState().unlocked');
  await c.eval(hook);await click(c,'#btnHomeSettings');await musicPlaying(c);
  // 按首次离线安装的正常流程，等完整缓存后再验证刷新和后台切换。
  if(offline)await waitFor(()=>c.eval('!!navigator.serviceWorker.controller&&[...document.querySelectorAll("[data-offline-status]")].some(e=>e.dataset.state==="ready")'),120000,500);
  report.initial=await c.eval('GD.music.getState()');
  report.checks.correctLoop=report.initial.loop&&report.initial.duration>60&&report.initial.duration<90&&report.initial.src.includes('?v='+report.version);
  report.checks.correctVolumePath=url.startsWith('file:')?!report.initial.viaWebAudio:report.initial.viaWebAudio;
  const time=await c.eval('__musicMedia.currentTime');await c.eval('new Promise(r=>setTimeout(r,300))',true);
  report.checks.clockAdvances=await c.eval('__musicMedia.currentTime')>time+.15;
  const normal=await c.eval('GD.music.getState().level');
  await c.eval('GD.sound.preview()');await waitFor(()=>c.eval('GD.sound.getVoiceState().active'),3000,25);
  report.checks.voiceDucksWithoutStopping=await c.eval('GD.music.getState().ducked&&GD.music.getState().level<'+normal+'*.5&&!__musicMedia.paused');
  await waitFor(()=>c.eval('!GD.sound.getVoiceState().active'),15000,25);
  report.checks.musicRecoversAfterVoice=await c.eval('!GD.music.getState().ducked&&GD.music.getState().level==='+normal);
  // 报牌开关已从设置面板移除，改由 API 关闭/恢复，验证音乐不受影响。
  await c.eval('GD.sound.setVoice(false)');report.checks.voiceSwitchKeepsMusic=await c.eval('!__musicMedia.paused');
  await c.eval('GD.sound.setVoice(true,GD.store.loadSettings().voiceStyle,GD.store.loadSettings().seatVoices)');
  const beforeGame=await c.eval('__musicMedia.currentTime');
  await click(c,'#btnSettingsClose');await c.eval('GD.wait=()=>new Promise(()=>{})');await click(c,'#btnStart');
  report.checks.newGameKeepsSameLoop=await c.eval('__musicStarts===1&&__musicMedia.currentTime>='+beforeGame+'&&!__musicMedia.paused');
  await click(c,'#btnPause');await c.eval('new Promise(r=>setTimeout(r,200))',true);
  report.checks.menuKeepsAmbientMusic=await c.eval('!__musicMedia.paused');
  await c.eval('__musicMedia.currentTime=__musicMedia.duration-.18');
  await waitFor(()=>c.eval('__musicMedia.currentTime<2&&!__musicMedia.paused'),4000,25);
  report.checks.nativeLoopWraps=await c.eval('__musicMedia.loop&&__musicStarts===1');
  const own=(await c.send('Target.getTargetInfo')).targetInfo.targetId;
  const other=(await c.send('Target.createTarget',{url:'about:blank'})).targetId;
  await c.send('Target.activateTarget',{targetId:other});
  await waitFor(()=>c.eval('document.hidden'),3000,50);
  report.checks.backgroundPauses=await c.eval('__musicMedia.paused&&!GD.music.getState().visible');
  await c.send('Target.activateTarget',{targetId:own});await c.send('Target.closeTarget',{targetId:other});await musicPlaying(c);
  report.checks.foregroundResumes=await c.eval('!__musicMedia.paused&&GD.music.getState().visible');
  await click(c,'#btnSettings');
  await c.eval('document.getElementById("setMusicVolume").value="0.55";document.getElementById("setMusicVolume").dispatchEvent(new Event("input",{bubbles:true}))');
  report.checks.independentVolume=await c.eval('GD.store.loadSettings().musicVolume===.55&&GD.music.getState().volume===.55&&GD.store.loadSettings().volume===.6');
  await click(c,'#setSound');report.checks.masterMuteStopsMusic=await c.eval('__musicMedia.paused&&document.getElementById("setMusic").disabled');
  await click(c,'#setSound');await musicPlaying(c);
  await click(c,'#setMusic');report.checks.musicSwitchStopsOnlyMusic=await c.eval('__musicMedia.paused&&!GD.store.loadSettings().music&&GD.store.loadSettings().sound&&GD.store.loadSettings().voice');
  await c.eval('window.__beforeMusicReload=true');await c.send('Page.reload');
  await waitFor(()=>c.eval('!window.__beforeMusicReload&&document.readyState==="complete"&&!!window.GD?.music'),30000,100);
  await c.eval(hook);await click(c,'#btnHomeSettings');
  report.checks.preferencesRestored=await c.eval('!document.getElementById("setMusic").checked&&document.getElementById("setMusicVolume").value==="0.55"&&!GD.music.getState().playing');
  if(offline){
   await click(c,'#setMusic');await musicPlaying(c);
   await waitFor(()=>c.eval('!!navigator.serviceWorker.controller&&[...document.querySelectorAll("[data-offline-status]")].some(e=>e.dataset.state==="ready")'),120000,500);
   report.checks.musicCached=await c.eval('(async()=>{const key=(await caches.keys()).find(k=>k.endsWith(":"+GD.VERSION)),cache=await caches.open(key);return !!(await cache.match(new URL("../audio/music/table-loop.mp3?v="+GD.VERSION,location.href).href));})()',true);
   await c.send('Network.enable');await c.send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:-1,uploadThroughput:-1});
   await c.eval('window.__beforeMusicReload=true');await c.send('Page.reload');
   await waitFor(()=>c.eval('!window.__beforeMusicReload&&document.readyState==="complete"&&!!window.GD?.music'),30000,100);
   await c.eval(hook);await click(c,'#btnHomeSettings');await musicPlaying(c);
   report.checks.offlineMusicActuallyPlays=await c.eval('!navigator.onLine&&!__musicMedia.paused&&__musicMedia.currentTime>.05&&GD.music.getState().viaWebAudio');
  }
  await c.screenshot(path.join(out,width+'x'+height+(url.startsWith('file:')?'-file':'')+'.png'));
  report.exceptions=c.exceptions;report.consoleErrors=c.consoleErrors;
  console.log(width+'x'+height+': '+JSON.stringify(report.checks));return report;
 }catch(error){await c.screenshot(path.join(out,'failure-'+width+'x'+height+'.png'));console.error(await c.eval('(async()=>JSON.stringify({music:GD.music?.getState(),voice:GD.sound?.getVoiceState(),visibility:document.visibilityState,status:document.querySelector("[data-offline-status]")?.textContent,registrations:navigator.serviceWorker?(await navigator.serviceWorker.getRegistrations()).map(r=>({scope:r.scope,installing:r.installing?.state,active:r.active?.state})):[]}))()',true));throw error;}
 finally{c.close();await c.shutdown();}
}
(async()=>{
 const report={};
 const runs=[['desktop',entry,1512,823],['phone',new URL('mobile/index.html',entry).href,852,393,!entry.startsWith('file:')],
  ['compact',new URL('mobile/index.html',entry).href,667,280],['file','file://'+path.resolve(__dirname,'../../index.html'),1024,650]];
 for(const [name,url,w,h,offline]of runs)if(!process.env.GD_MUSIC_EDITION||process.env.GD_MUSIC_EDITION===name)report[name]=await edition(url,w,h,offline);
 fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');
 if(Object.values(report).some(r=>Object.values(r.checks).some(ok=>!ok)||r.exceptions.length||r.consoleErrors.length))process.exitCode=1;
})().catch(error=>{console.error(error);process.exitCode=1;});
