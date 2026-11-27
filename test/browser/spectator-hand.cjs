/* Finish through the real Play button, watch the partner, then exercise live AI / restore.
 * node test/browser/spectator-hand.cjs [desktop-entry-url]
 */
const fs=require('node:fs'),path=require('node:path');
const {launch,waitFor}=require('./cdp.cjs');
const {sizes,settle}=require('./mobile-layout.cjs');
const entry=process.argv[2]||'file://'+path.resolve(__dirname,'../../index.html');
const out=path.resolve(__dirname,'../spectator-hand-evidence');fs.mkdirSync(out,{recursive:true});

function fixture(kind='large') {
  GD.store.saveSettings({...GD.store.loadSettings(),sound:false,reduceMotion:true});
  window.__waiters=[];GD.wait=()=>new Promise(resolve=>__waiters.push(resolve));
  const pool=GD.buildDeck(),take=rank=>pool.splice(pool.findIndex(c=>c.rank===rank),1)[0];
  const own=[take(3)];
  const partner=kind==='large' ? Array.from({length:8},()=>take(8)).concat(GD.shuffle(pool.splice(0,19),GD.mulberry32(143)))
    : (kind==='last'?[5]:[5,6]).map(take);
  const s=GD.game.newMatch('normal',{leader:0,stratSeed:143});
  s.hands=kind==='large' ? [own,pool.splice(0,27),partner,pool.splice(0,27)] : [own,[4,8].map(take),partner,[7,9].map(take)];
  s.pile=pool;GD.game.beginHandPlay(s,0);
  if(!GD.game.validateState(s))throw Error('Invalid spectator scene');
  GD.store.save(s);document.getElementById("btnStart").click();document.getElementById("btnConfirmYes").click();
}

function inspect() {
  const $=selector=>document.querySelector(selector),s=GD.store.load();
  const visible=e=>!!e?.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
  const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom};};
  const overlap=(a,b)=>a.x<b.right-.5&&a.right>b.x+.5&&a.y<b.bottom-.5&&a.bottom>b.y+.5;
  const hand=$('#handCards'),viewing=Number(hand.dataset.seat),cards=[...hand.children],target=rect($('#tableCenter')),frame=rect(hand);
  const expected=s.hands[s.phase==='play'&&s.finished.includes(0)&&!s.finished.includes(2)&&s.hands[2].length?2:0];
  const ids=xs=>xs.map(c=>Number(c.dataset ? c.dataset.id : c.id)).sort((a,b)=>a-b).join(',');
  const spectator=viewing===2,context=$('#actionContext'),contextBox=rect(context),unreadable=[];
  for(const card of cards){
    card.scrollIntoView({block:'nearest',inline:'center'});
    for(const part of ['.corner .r','.corner .s']){
      const label=card.querySelector(part);if(!label)continue;
      const r=rect(label);
      if(document.elementFromPoint(r.x+r.w/2,r.y+r.h/2)?.closest('.card')!==card)unreadable.push(card.dataset.id+part);
    }
  }
  hand.scrollLeft=0;hand.scrollTop=0;
  const faceBoxes=cards.map(rect).map(r=>({...r,y:Math.max(r.y,frame.y),bottom:Math.min(r.bottom,frame.bottom)})).filter(r=>r.bottom>r.y);
  return {viewing,cards:cards.length,partnerCards:s.hands[2].length,unreadable,context:context.textContent,
    checks:{
      genuineState:GD.game.validateState(s),
      correctHand:ids(cards)===ids(expected),
      noEnemyCards:cards.every(card=>!s.hands[1].concat(s.hands[3]).some(c=>c.id===Number(card.dataset.id))),
      correctViewLabel:spectator ? hand.getAttribute('role')==='list'&&/仅供观战/.test(hand.getAttribute('aria-label'))&&/观战.*对家手牌/.test(context.textContent)&&visible(context) : hand.getAttribute('role')==='listbox'&&!/观战/.test(context.textContent),
      ownFinishedPreserved:!spectator||(s.hands[0].length===0&&$('#selfStatus .count').textContent==='0'),
      readOnly:spectator ? ['#btnPlay','#btnPass','#btnHint','#btnClear','#btnOrganize'].every(sel=>$(sel).disabled)&&(s.autoPilot||$('#btnAuto').disabled)&&cards.every(c=>c.classList.contains('disabled'))&&!$('#handCards .selected') : true,
      labelClearCards:!spectator||faceBoxes.every(r=>!overlap(r,contextBox)),
      labelClearButtons:!spectator||['.action-bar','.secondary-actions'].every(sel=>!overlap(rect($(sel)),contextBox)),
      labelInsideWindow:!spectator||(contextBox.x>=0&&contextBox.right<=innerWidth&&contextBox.y>=0&&contextBox.bottom<=innerHeight),
      centerClearHand:!overlap(target,frame),
      cardsReadable:unreadable.length===0,
      noPageOverflow:document.documentElement.scrollWidth<=innerWidth,
    }};
}

async function finish(c) {
  await c.click('#handCards .card .corner .r');
  await waitFor(()=>c.eval('!document.getElementById("btnPlay").disabled'),2000,25);
  await c.click('#btnPlay');await settle(c);
}
async function advanceAI(c) {
  await waitFor(()=>c.eval('__waiters.length>0'),2000,25);
  const gen=await c.eval('GD.store.load().gen');
  await c.eval('__waiters.shift()()');
  await waitFor(()=>c.eval('GD.store.load().gen>'+gen),2000,25);await settle(c);
}
async function exercise(url,mobile,dimensions) {
  const c=await launch(url,{width:852,height:393}),report={url,scenes:[]};
  try{
    report.version=await c.eval('GD.VERSION');
    const capture=async name=>{const result=await c.eval('('+inspect+')()');result.name=name;report.scenes.push(result);await c.screenshot(path.join(out,name+'.png'));console.log(name+': '+(Object.entries(result.checks).filter(([,ok])=>!ok).map(([key])=>key).join(', ')||'PASS'));return result;};
    for(const [name,w,h,left=0,right=0,bottom=0]of dimensions){
      await c.setMetrics(w,h,1,mobile);
      await c.eval(`document.documentElement.style.setProperty('--mobile-safe-left','${left}px');document.documentElement.style.setProperty('--mobile-safe-right','${right}px');document.documentElement.style.setProperty('--mobile-safe-bottom','${bottom}px');`);
      await c.eval('('+fixture+')()');await settle(c);
      const before=await capture(name+'-before-finish');before.checks.partnerStillHidden=before.viewing===0&&before.cards===1;
      await finish(c);const after=await capture(name+'-watch-partner');after.checks.automaticallyRevealed=after.viewing===2&&after.cards===27;
      const unchanged=await c.eval('JSON.stringify(GD.store.load())');
      await c.click('#handCards .card .corner .r');await c.eval('document.getElementById("handCards").focus()');
      await c.key(' ','Space',32);await c.key('Enter','Enter',13);await settle(c);
      after.checks.clickAndKeyboardCannotPlay=await c.eval('JSON.stringify(GD.store.load())')===unchanged&&await c.eval('document.querySelectorAll("#handCards .selected,.kb-focus").length===0');
      await c.click('#btnRecorder');await settle(c);
      after.checks.recorderExcludesVisiblePartner=await c.eval(`(()=>{const s=GD.store.load(),expected=s.hands[1].length+s.hands[3].length;return document.getElementById('recorderTotal').textContent===String(expected)&&document.getElementById('recorderNote').textContent==='不含对家手牌和已出牌';})()`);
      await c.click('#btnRecorderClose');
      if(['island','toolbar-small','tablet','desktop'].includes(name)){
        await c.eval('('+fixture+")('live')");await settle(c);await finish(c);
        await advanceAI(c);await advanceAI(c);
        const live=await capture(name+'-partner-played');live.checks.realPartnerPlayUpdated=live.viewing===2&&live.cards===1;
        await c.eval('(()=>{const s=GD.store.load();s.autoPilot=true;GD.store.save(s);document.getElementById("btnStart").click();document.getElementById("btnConfirmYes").click();})()');await settle(c);
        const gen=await c.eval('GD.store.load().gen');
        live.checks.canCancelEarlierAutopilot=await c.eval('!document.getElementById("btnAuto").disabled');
        await c.click('#btnAuto');await settle(c);
        live.checks.cancelDoesNotPlayPartner=await c.eval('!GD.store.load().autoPilot&&GD.store.load().gen==='+gen+'&&document.getElementById("handCards").dataset.seat==="2"');
        await c.eval('window.__beforeWatchReload=true');
        await c.send('Page.reload',{ignoreCache:true});
        await waitFor(()=>c.eval('!window.__beforeWatchReload&&document.readyState==="complete"&&!!window.GD?.tableView'),30000,100);
        await c.eval('window.__waiters=[];GD.wait=()=>new Promise(resolve=>__waiters.push(resolve));document.getElementById("btnStart").click();document.getElementById("btnConfirmYes").click()');await settle(c);
        const restored=await capture(name+'-restored');restored.checks.restoresPartnerView=restored.viewing===2&&restored.cards===1;
        await c.eval('('+fixture+")('last')");await settle(c);await finish(c);await advanceAI(c);await advanceAI(c);
        const ended=await capture(name+'-partner-finished');ended.checks.stopsWhenPartnerFinishes=ended.viewing===0&&ended.partnerCards===0&&ended.cards===0;
        const oldMatch=await c.eval('GD.store.load().matchId');
        await c.click('#btnPause');
        await c.eval('document.getElementById("btnNew").scrollIntoView({block:"nearest"})');await settle(c);
        await c.click('#btnNew');
        await waitFor(()=>c.eval('!document.getElementById("confirmOverlay").classList.contains("hidden")'),2000,25);
        await c.eval('document.getElementById("btnConfirmYes").scrollIntoView({block:"nearest"})');await settle(c);
        await c.click('#btnConfirmYes');
        await waitFor(()=>c.eval('GD.store.load().matchId!=='+JSON.stringify(oldMatch)),3000,25);await settle(c);
        const next=await capture(name+'-new-match');next.checks.ownHandRestored=next.viewing===0&&next.cards===27;
        next.checks.recorderNoteRestored=await c.eval('document.getElementById("recorderNote").textContent==="不含你的手牌和已出牌"');
      }
    }
    report.exceptions=c.exceptions;report.consoleErrors=c.consoleErrors;return report;
  }finally{c.close();await c.shutdown();}
}

module.exports={fixture,inspect,finish,advanceAI};

if(require.main===module)(async()=>{
  const report={mobile:await exercise(new URL('mobile/index.html',entry).href,true,sizes),desktop:await exercise(entry,false,[['desktop',1512,823],['desktop-small',1024,560]])};
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');
  const failed=Object.values(report).flatMap(r=>r.scenes.flatMap(scene=>Object.entries(scene.checks).filter(([,ok])=>!ok).map(([key])=>scene.name+': '+key)));
  if(Object.values(report).some(r=>r.exceptions.length||r.consoleErrors.length))failed.push('browser errors');
  console.log(Object.values(report).reduce((n,r)=>n+r.scenes.length,0)+' scenes, '+failed.length+' failures.');if(failed.length)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1;});
