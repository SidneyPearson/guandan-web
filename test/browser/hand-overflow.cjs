/* Long-hand edge, navigation and selection regression with disposable storage.
 * node test/browser/hand-overflow.cjs [file-or-http-url]
 */
const fs = require('node:fs');
const path = require('node:path');
const { launch, waitFor } = require('./cdp.cjs');
const url = new URL(process.argv[2] || 'file://' + path.resolve(__dirname, '../../index.html')).href;
const out = path.resolve(__dirname, '../hand-overflow-evidence');
fs.mkdirSync(out, { recursive: true });
const fixture = `(organized) => {
  GD.wait=()=>new Promise(()=>{}); GD.sound.play=()=>{};
  const pool=GD.buildDeck(),take=(rank,suit)=>pool.splice(pool.findIndex(c=>c.rank===rank&&(suit===undefined||c.suit===suit)),1)[0];
  const own=Array.from({length:13},(_,i)=>take(i+2,i===1?'C':'D')).concat(take(16),take(17),Array.from({length:11},(_,i)=>take(i+4,'H')),take(17));
  const s=GD.game.newMatch('easy',{leader:0});
  s.hands=[own,pool.splice(0,27),pool.splice(0,27),pool]; s.organize=organized;
  if(!GD.game.validateState(s))throw Error('invalid overflow fixture');
  GD.store.save(s); document.getElementById("btnStart").click();document.getElementById("btnConfirmYes").click();
}`;
const inspect = `() => {
  const box=document.getElementById('handCards'),cards=[...box.children],first=cards[0],last=cards.at(-1);
  const b=box.getBoundingClientRect(),a=last.getBoundingClientRect();
  const visible=id=>!document.getElementById(id).classList.contains('hidden');
  return {width:box.clientWidth,max:box.scrollWidth-box.clientWidth,scroll:box.scrollLeft,
    count:cards.length,lastId:last.dataset.id,lastLeft:a.left,lastRight:a.right,left:b.left,right:b.right,
    firstLeft:first.getBoundingClientRect().left,canLeft:visible('btnHandLeft'),canRight:visible('btnHandRight')};
}`;
const settle = cdp => cdp.eval('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))',true);
async function navigateToEnd(cdp) {
  for(let i=0;i<10;i++) {
    const before=await cdp.eval('('+inspect+')()');
    if(!before.canRight)return;
    const target=Math.min(before.max,before.scroll+before.width*.75);
    await cdp.click('#btnHandRight');
    await waitFor(()=>cdp.eval('document.getElementById("handCards").scrollLeft>='+Math.max(0,target-1)));
    await settle(cdp);
  }
  throw Error('hand navigation did not reach its end');
}
async function exercise(entry,mobile) {
  const cdp=await launch(entry,{width:1512,height:823}),scenes=[];
  try {
    const sizes=mobile?[[844,390],[852,280],[667,240]]:[[1512,823],[1366,768],[1024,823],[1024,560],[667,375]];
    for(const [w,h] of sizes)for(const organized of [false,true]) {
      const name=(mobile?'mobile':'desktop')+'-'+w+'x'+h+'-'+(organized?'organized':'restored');
      await cdp.setMetrics(w,h); await cdp.eval('('+fixture+')('+organized+')'); await settle(cdp);
      const initial=await cdp.eval('('+inspect+')()');
      const checks={allCardsPresent:initial.count===27,
        overflowClearlyIndicated:initial.canRight===(initial.max>2),
        fittingHandHasFullLastCard:initial.max>2 || initial.lastRight<=initial.right-6,
        normalDesktopFits:w!==1512 || initial.max<=2};
      if(initial.max>2)await cdp.screenshot(path.join(out,name+'-start.png'));
      const interiorId=await cdp.eval('[...document.querySelectorAll(\'#handCards .card[data-rank="10"]\')].at(-1).dataset.id');
      const interior='#handCards .card[data-id="'+interiorId+'"]';
      await cdp.eval('document.querySelector('+JSON.stringify(interior)+').scrollIntoView({block:"nearest",inline:"center"})');
      await settle(cdp); await cdp.click(interior+' .corner .r');
      await cdp.eval('Promise.all(document.getAnimations().filter(a=>Number.isFinite(a.effect.getComputedTiming().endTime)).map(a=>a.finished.catch(()=>{})))',true);
      checks.selectedInteriorCornerClear=await cdp.eval('(()=>{const c=document.querySelector('+JSON.stringify(interior)+'),r=c.querySelector(".corner .s").getBoundingClientRect();return document.elementFromPoint(r.right-1,r.y+r.height/2)?.closest(".card")===c;})()');
      await cdp.click(interior+' .corner .r');
      // Check every exposed rank and suit, including headers beside the arrows.
      const blocked=await cdp.eval(`(()=>{
        const box=document.getElementById('handCards'),bad=[];
        for(const card of box.children){card.scrollIntoView({block:'nearest',inline:'center'});
          for(const part of ['.corner .r','.corner .s']){const e=card.querySelector(part);if(!e)continue;
            const r=e.getBoundingClientRect();if(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('.card')!==card)bad.push({id:card.dataset.id,part});}}
        box.scrollLeft=0;return bad;
      })()`);
      await settle(cdp); checks.allCornersClickable=blocked.length===0;
      await navigateToEnd(cdp);
      const end=await cdp.eval('('+inspect+')()');
      checks.lastCardFullyVisible=end.lastLeft>=end.left && end.lastRight<=end.right-6;
      checks.endArrowHidden=!end.canRight;
      await cdp.click('#handCards .card[data-id="'+end.lastId+'"] .corner .r');
      await cdp.eval('Promise.all(document.getAnimations().filter(a=>Number.isFinite(a.effect.getComputedTiming().endTime)).map(a=>a.finished.catch(()=>{})))',true);
      const selected=await cdp.eval('('+inspect+')()');
      checks.selectedLastCardClearEdge=selected.lastRight<=selected.right-4;
      checks.selectedLastCard=await cdp.eval('document.querySelector(\'#handCards .card[data-id="'+end.lastId+'"]\').classList.contains("selected")');
      await cdp.screenshot(path.join(out,name+'-end.png'));
      if(end.max>2) {
        const target=Math.max(0,end.scroll-end.width*.75);
        await cdp.eval('document.getElementById("btnHandLeft").focus()');
        await cdp.key(' ','Space',32);
        await waitFor(()=>cdp.eval('document.getElementById("handCards").scrollLeft<='+Math.min(end.max,target+1)));
        checks.leftArrowWorks=await cdp.eval('document.getElementById("handCards").scrollLeft<'+(end.scroll-1));
        await navigateToEnd(cdp);
      }
      await cdp.click('#btnPlay'); await settle(cdp);
      checks.edgeCardActuallySubmitted=await cdp.eval('(()=>{const s=GD.store.load();return s.hands[0].length===26&&s.log.at(-1).ids.includes('+Number(end.lastId)+')&&GD.game.validateState(s);})()');
      scenes.push({name,initial,end,selected,blocked,checks});
      console.log(name+': '+(Object.entries(checks).filter(([,ok])=>!ok).map(([name])=>name).join(', ')||'PASS'));
    }
    return {version:await cdp.eval('GD.VERSION'),scenes,exceptions:cdp.exceptions,consoleErrors:cdp.consoleErrors};
  } finally {cdp.close();await cdp.shutdown();}
}
(async()=>{
  const report={desktop:await exercise(url,false),mobile:await exercise(new URL('mobile/index.html',url).href,true)};
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');
  const failures=Object.values(report).flatMap(r=>r.scenes.flatMap(s=>Object.entries(s.checks).filter(([,ok])=>!ok).map(([name])=>s.name+': '+name)));
  if(Object.values(report).some(r=>r.exceptions.length||r.consoleErrors.length))failures.push('browser errors');
  console.log('16 scenes, '+failures.length+' failures. Evidence: '+out);
  if(failures.length)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1;});
