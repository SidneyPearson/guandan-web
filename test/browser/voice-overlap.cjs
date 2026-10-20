/* Actual human submission + AI pass through the UI, with real overlapping media clocks. */
const fs=require('node:fs'),path=require('node:path');
const {launch,waitFor}=require('./cdp.cjs');
const {enter}=require('./bomb-tiers.cjs');
const entry=new URL(process.argv[2]||'file://'+path.resolve(__dirname,'../../index.html')).href;
const out=path.resolve(__dirname,'../combo-evidence');fs.mkdirSync(out,{recursive:true});
async function edition(url,width,height){
  const cdp=await launch(url,{width,height,autoplay:false}),checks={};
  try{
    await enter(cdp,url,'jokers',{sound:true,voice:true,voiceStyle:'roles'},false);
    await cdp.eval(`window.__voiceMedia=[];window.__aiWaiters=[];
      const nativePlay=HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play=function(){
        if(!window.__voiceMedia.includes(this))window.__voiceMedia.push(this);
        return nativePlay.apply(this,arguments);
      };
      GD.wait=()=>new Promise(resolve=>window.__aiWaiters.push(resolve));
      GD.ai.decide=()=>({cards:null});`);
    await cdp.click('#btnPlay');
    await waitFor(()=>cdp.eval('window.__voiceMedia.length===1&&__voiceMedia[0].currentTime>.02&&window.__aiWaiters.length===1'),8000,15);
    await cdp.eval('window.__aiWaiters.shift()()');
    await waitFor(()=>cdp.eval('window.__voiceMedia.length===2&&__voiceMedia[1].currentTime>.02&&!__voiceMedia[0].paused'),8000,15);
    const overlap=await cdp.eval(`(async()=>{
      const before=__voiceMedia.map(a=>a.currentTime);
      await new Promise(r=>setTimeout(r,90));
      return __voiceMedia.map((a,i)=>({src:a.src,before:before[i],after:a.currentTime,paused:a.paused,duration:a.duration}));
    })()`,true);
    checks.twoClocksAdvanceTogether=overlap.length===2&&overlap.every(a=>!a.paused&&a.after>a.before+.025&&a.duration>.1);
    checks.humanAndAiHaveDifferentVoices=overlap[0].src.includes('/bright/jokers.mp3?')&&overlap[1].src.includes('/bold/pass-');
    checks.realEngineActions=await cdp.eval('GD.store.load().hands[0].length===23&&GD.store.load().table[1]==="pass"&&GD.game.validateState(GD.store.load())');
    for(let seat=2;seat<4;seat++){
      await waitFor(()=>cdp.eval('window.__aiWaiters.length===1'));
      await cdp.eval('window.__aiWaiters.shift()()');
      await waitFor(()=>cdp.eval('window.__voiceMedia.length==='+String(seat+1)+'&&Number.isFinite(__voiceMedia['+seat+'].duration)&&__voiceMedia['+seat+'].currentTime>.01'),8000,15);
    }
    checks.fourActualSeatsDecodeDifferentVoices=await cdp.eval('__voiceMedia.every((a,i)=>new URL(a.src).pathname.includes("/"+GD.VOICE_SEATS[i]+"/"))');
    await cdp.click('#btnPause');
    checks.pauseStopsAll=await cdp.eval('!GD.sound.getVoiceState().active&&__voiceMedia.every(a=>a.paused)');
    await cdp.click('#btnSettings');
    await cdp.eval('document.getElementById("btnVoicePreview").scrollIntoView({block:"center"});window.__previewSamples=[];const play=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(){window.__previewSamples.push(this.src);return play.apply(this,arguments);};');
    await cdp.click('#btnVoicePreview');
    await waitFor(()=>cdp.eval('window.__previewSamples.length===4&&!GD.sound.getVoiceState().active'),15000,25);
    checks.previewAuditionsFour=await cdp.eval('document.getElementById("btnVoicePreview").textContent==="试听四家"&&__previewSamples.every((src,i)=>new URL(src).pathname.includes("/"+GD.VOICE_SEATS[i]+"/"))');
    const report={version:await cdp.eval('GD.VERSION'),checks,overlap,exceptions:cdp.exceptions,consoleErrors:cdp.consoleErrors};
    console.log(width+'×'+height+': '+JSON.stringify(checks));return report;
  }catch(error){
    console.error(await cdp.eval('JSON.stringify({url:location.href,voice:GD.sound.getVoiceState(),media:window.__voiceMedia?.map(a=>({src:a.src,time:a.currentTime,duration:a.duration,paused:a.paused})),waiters:window.__aiWaiters?.length,preview:window.__previewSamples})'));
    throw error;
  }finally{cdp.close();await cdp.shutdown();}
}
(async()=>{
  const report={desktop:await edition(entry,1512,823),mobile:await edition(new URL('mobile/index.html',entry).href,844,390)};
  fs.writeFileSync(path.join(out,'voice-overlap-report.json'),JSON.stringify(report,null,2)+'\n');
  if(Object.values(report).some(r=>Object.values(r.checks).some(ok=>!ok)||r.exceptions.length||r.consoleErrors.length))process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1;});
