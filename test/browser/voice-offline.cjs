/* Real service-worker cache and media playback with the network disabled. */
const fs=require('node:fs'),path=require('node:path');
const {launch,waitFor}=require('./cdp.cjs');
const url=process.argv[2]||'http://127.0.0.1:8148/mobile/index.html';
const out=path.resolve(__dirname,'../combo-evidence');fs.mkdirSync(out,{recursive:true});
(async()=>{
  const cdp=await launch(url,{width:844,height:390,autoplay:false}),checks={};
  try{
    await waitFor(()=>cdp.eval('!!navigator.serviceWorker.controller'),45000,100);
    checks.voiceCacheComplete=await cdp.eval(`(async()=>{
      const key=(await caches.keys()).find(k=>k.endsWith(':'+GD.VERSION));const cache=await caches.open(key);
      for(const profile of GD.voicePreferences.installedProfiles())for(const id of Object.keys(GD.VOICE_LINES)){
        const r=await cache.match(new URL('../audio/voice/'+profile+'/'+id+'.mp3?v='+GD.VERSION,location.href).href);
        if(!r||!(await r.arrayBuffer()).byteLength)return false;
      }return true;
    })()`,true);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    const target=new URL(url);target.searchParams.set('offline-voices','1');
    await cdp.send('Page.navigate',{url:target.href});
    await waitFor(()=>cdp.eval('location.href==='+JSON.stringify(target.href)+'&&document.readyState==="complete"&&!!window.GD?.sound'));
    checks.offlinePageWorks=await cdp.eval('!!navigator.serviceWorker.controller&&GD.VOICE_PROFILES.length===4');
    await cdp.click('#btnHomeSettings');
    await cdp.eval('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))',true);
    await cdp.eval('document.getElementById("setVoiceStyle").value="calm";document.getElementById("setVoiceStyle").dispatchEvent(new Event("change",{bubbles:true}));window.__media=null;const nativePlay=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(){window.__media=this;return nativePlay.apply(this,arguments);};document.getElementById("btnVoicePreview0").scrollIntoView({block:"center"});');
    await cdp.click('#btnVoicePreview0');
    await waitFor(()=>cdp.eval('window.__media&&new URL(__media.src).pathname.endsWith("/calm/preview.mp3")&&Number.isFinite(__media.duration)&&__media.currentTime>.02'),8000,20);
    checks.offlinePreviewDecoded=true;
    await cdp.screenshot(path.join(out,'voice-settings.png'));
    await cdp.eval('document.getElementById("setSound").scrollIntoView({block:"center"})');
    await cdp.click('#setSound');
    checks.muteStopsAndDisables=await cdp.eval('!GD.sound.getVoiceState().active&&!GD.store.loadSettings().sound&&document.getElementById("btnVoicePreview").disabled');
    target.searchParams.set('offline-voices','2');
    await cdp.send('Page.navigate',{url:target.href});
    await waitFor(()=>cdp.eval('location.href==='+JSON.stringify(target.href)+'&&document.readyState==="complete"&&!!window.GD?.sound'));
    checks.settingsPersist=await cdp.eval('!GD.store.loadSettings().sound&&GD.store.loadSettings().voiceStyle==="calm"&&!GD.sound.getVoiceState().active');
    const report={checks,exceptions:cdp.exceptions,consoleErrors:cdp.consoleErrors};
    fs.writeFileSync(path.join(out,'offline-report.json'),JSON.stringify(report,null,2)+'\n');
    console.log(JSON.stringify(checks));
    if(Object.values(checks).some(v=>!v)||cdp.exceptions.length)process.exitCode=1;
  }catch(error){
    await cdp.screenshot(path.join(out,'voice-offline-failure.png'));
    console.log(await cdp.eval('JSON.stringify({url:location.href,secure:isSecureContext,voice:GD.sound.getVoiceState(),settings:GD.store.loadSettings(),media:window.__media&&{src:__media.src,time:__media.currentTime,duration:__media.duration,paused:__media.paused,error:__media.error&&{code:__media.error.code,message:__media.error.message}},button:document.getElementById("btnVoicePreview").getBoundingClientRect().toJSON(),disabled:document.getElementById("btnVoicePreview").disabled})'));
    console.log(JSON.stringify({exceptions:cdp.exceptions,consoleErrors:cdp.consoleErrors}));
    throw error;
  }finally{cdp.close();await cdp.shutdown();}
})().catch(e=>{console.error(e);process.exitCode=1;});
