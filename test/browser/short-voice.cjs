/* Native media playback after real human / AI submissions, in disposable storage.
 * node test/browser/short-voice.cjs [desktop-entry-url]
 */
const fs=require('node:fs'),path=require('node:path');
const {launch,waitFor}=require('./cdp.cjs');
const entry=process.argv[2]||'file://'+path.resolve(__dirname,'../../index.html');
const out=path.resolve(__dirname,'../short-voice-evidence');fs.mkdirSync(out,{recursive:true});
const settle=c=>c.eval('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))',true);

function fixture(remaining) {
  GD.sound.cancel();GD.sound.setMuted(false);GD.sound.setVoice(true,'roles');
  window.__waiters=[];GD.wait=()=>new Promise(resolve=>__waiters.push(resolve));
  const pool=GD.buildDeck(),take=ranks=>ranks.map(rank=>pool.splice(pool.findIndex(c=>c.rank===rank),1)[0]);
  const own=take([13,13,...(remaining===1?[3]:remaining===2?[3,4]:[9,9,11,11,3])]);
  const east=take([14,14,6,7,8,9,10]),target=take([12,12]);
  const s=GD.game.newMatch('normal',{leader:3,stratSeed:145});
  s.hands=[own,east,pool.splice(0,27),target.concat(pool.splice(0,25))];s.pile=pool;
  GD.game.beginHandPlay(s,3);if(!GD.game.act(s,3,target).ok||!GD.game.validateState(s))throw Error('Invalid voice fixture');
  GD.ai.decide=(state,seat)=>({cards:state.hands[seat].filter(c=>c.rank===14)});
  GD.store.save(s);document.getElementById("btnStart").click();document.getElementById("btnConfirmYes").click();
}
async function waitForVoice(c) {
  await waitFor(()=>c.eval('window.__lastVoiceMedia&&Number.isFinite(__lastVoiceMedia.duration)&&__lastVoiceMedia.currentTime>.01'),15000,20);
  const during=await c.eval('({queue:GD.sound.getVoiceState().ids.slice(),src:__lastVoiceMedia.src,duration:__lastVoiceMedia.duration,rate:__lastVoiceMedia.playbackRate})');
  await waitFor(()=>c.eval('!GD.sound.getVoiceState().active'),10000,25);
  return {...during,history:await c.eval('__voiceHistory.slice()')};
}
async function edition(url,width,height) {
  const c=await launch(url,{width,height,autoplay:false}),report={url,scenes:[]};
  try{
    report.version=await c.eval('GD.VERSION');
    await c.eval(`window.__voiceHistory=[];window.__lastVoiceMedia=null;
      const nativePlay=HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play=function(){
        if(this.src.includes('/audio/voice/')){__voiceHistory.push(this.src);__lastVoiceMedia=this;}
        return nativePlay.apply(this,arguments);
      };`);
    for(const [name,remaining,expected]of [['reply-one',5,'beat-0'],['reply-two',5,'beat-1'],['occasional-card',5,'pair-13'],['one-left',1,'last1'],['two-left',2,'last2']]){
      await c.eval('('+fixture+')('+remaining+')');await settle(c);
      const ids=await c.eval('GD.store.load().hands[0].filter(card=>card.rank===13).map(card=>card.id)');
      for(const id of ids)await c.click('#handCards .card[data-id="'+id+'"] .corner .r');
      await waitFor(()=>c.eval('!document.getElementById("btnPlay").disabled'),2000,25);
      await c.eval('window.__voiceHistory=[];window.__lastVoiceMedia=null');
      await c.click('#btnPlay');
      const media=await waitForVoice(c);
      const checks={oneClipOnly:media.queue.length===1&&media.history.length===1,
        expectedLine:media.queue[0]===expected&&new URL(media.src).pathname.endsWith('/bright/'+expected+'.mp3'),
        naturalSpeed:media.rate===1&&media.duration>.1,
        actualLegalPlay:await c.eval('GD.store.load().hands[0].length==='+remaining+'&&GD.game.validateState(GD.store.load())')};
      report.scenes.push({name,media,checks});console.log(width+'x'+height+' '+name+': '+JSON.stringify(checks));
      if(name==='reply-one'){
        await c.eval('window.__voiceHistory=[];window.__lastVoiceMedia=null;__waiters.shift()()');
        const ai=await waitForVoice(c),aiChecks={oneClipOnly:ai.queue.length===1&&ai.history.length===1,
          actualOpponentReply:await c.eval('GD.store.load().table[1].play.type==="pair"&&GD.store.load().hands[1].length===5&&GD.game.validateState(GD.store.load())'),
          differentRoleAndShortLine:new URL(ai.src).pathname.endsWith('/bold/beat-1.mp3')&&ai.queue[0]==='beat-1',naturalSpeed:ai.rate===1};
        report.scenes.push({name:'computer-reply',media:ai,checks:aiChecks});console.log(width+'x'+height+' computer-reply: '+JSON.stringify(aiChecks));
      }
    }
    report.exceptions=c.exceptions;report.consoleErrors=c.consoleErrors;return report;
  }finally{c.close();await c.shutdown();}
}
(async()=>{
  const report={desktop:await edition(entry,1512,823),mobile:await edition(new URL('mobile/index.html',entry).href,852,393)};
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');
  if(Object.values(report).some(r=>r.scenes.some(s=>Object.values(s.checks).some(ok=>!ok))||r.exceptions.length||r.consoleErrors.length))process.exitCode=1;
})().catch(error=>{console.error(error);process.exitCode=1;});
