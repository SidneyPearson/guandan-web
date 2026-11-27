/* Real browser regression for the reported five-card stack and selection ticks.
 * Uses real engine actions and disposable Chrome storage, never player saves.
 * node test/browser/five-card-stack.cjs [file-or-http-url] [--straight-flush]
 */
const fs = require('node:fs');
const path = require('node:path');
const { launch, waitFor } = require('./cdp.cjs');
const straightFlush = process.argv.includes('--straight-flush');
const url = new URL(process.argv.slice(2).find(arg => !arg.startsWith('--')) || 'file://' + path.resolve(__dirname, '../../index.html')).href;
const out = path.resolve(__dirname, straightFlush ? '../straight-flush-stack-evidence' : '../v1.10.2-five-stack-evidence');
fs.mkdirSync(out, { recursive: true });
const fixture = `(count, organized, straightFlush) => {
  const pool = GD.buildDeck();
  const take = requests => requests.flatMap(([rank,suit,n=1]) => Array.from({length:n}, () => {
    const i=pool.findIndex(c=>c.rank===rank && c.suit===suit);
    if(i<0) throw Error('missing fixture card');
    return pool.splice(i,1)[0];
  }));
  const own = take(straightFlush ? [[14,'D'],[14,'H'],[14,'S'],[6,'H'],
    [6,'C'],[8,'C'],[7,'C'],[5,'C'],[4,'C'],[16,null,2],[13,'D'],
    [12,'C'],[12,'D'],[12,'S'],[11,'C',2],[11,'S'],[10,'D'],[10,'H'],[10,'S'],[8,'D']]
    : [[8,'C'],[8,'D',2],[8,'H',2],[14,'D'],[14,'H',2],
    [3,'H'],[16,null],[13,'D',2],[13,'H'],[12,'C'],[12,'S',2],
    [11,'C'],[11,'S'],[6,'H',2],[5,'D',2]]);
  window.__stackTestIds = own.filter(c => straightFlush ? c.suit==='C' && c.rank>=4 && c.rank<=8 : c.rank===8).map(c=>c.id);
  const first = take(straightFlush ? [[9,'D',2],[9,'H'],[3,'S',2]] : [[9,'D',2],[9,'C'],[10,'D'],[10,'S']]);
  own.push(...first);
  const partner = take([[11,'H',2],[11,'D'],[12,'H',2]]);
  const rest=GD.shuffle(pool,GD.mulberry32(82));
  const s=GD.game.newMatch('normal',{leader:count===22?0:2,stratSeed:82});
  s.currentLevel=straightFlush?6:3; s.levels=[s.currentLevel,2];
  s.hands=[own,rest.splice(0,27),partner.concat(rest.splice(0,22)),rest];
  GD.game.beginHandPlay(s,count===22?0:2);
  const act=(seat,cards)=>{if(!GD.game.act(s,seat,cards).ok)throw Error('fixture action rejected');};
  if(count===22){act(0,first);act(1,null);}
  act(2,partner);act(3,null);
  s.organize=organized;
  if(!GD.game.validateState(s))throw Error('invalid engine fixture');
  GD.store.save(s); document.getElementById("btnStart").click();document.getElementById("btnConfirmYes").click();
}`;
const inspect = `() => {
  const $=s=>document.querySelector(s), rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,w:r.width,h:r.height};};
  const cards=[...document.querySelectorAll('#handCards .card')],fives=cards.filter(e=>window.__stackTestIds.includes(Number(e.dataset.id)));
  const boxes=fives.map(rect), buttons=[...document.querySelectorAll('.action-bar .btn')].map(rect);
  const hand=rect($('#handCards')),dock=rect($('.hand-dock')),arena=rect($('.table-arena'));
  const center=['#centerHint','#activePlay','#turnIndicator','#trickEmpty'].map($).filter(e=>e.getClientRects().length && getComputedStyle(e).display!=='none').map(rect);
  const players=['#seat-1 .seat-info','#seat-2 .seat-info','#seat-3 .seat-info'].map(s=>rect($(s)));
  const overlaps=(a,b)=>a.x<b.right-.5&&a.right>b.x+.5&&a.y<b.bottom-.5&&a.bottom>b.y+.5;
  const mobileLayout=document.documentElement.classList.contains('mobile-landscape');
  const visibleCards=cards.map(e=>{const r=rect(e);return {...r,x:Math.max(r.x,hand.x),right:Math.min(r.right,hand.right)};}).filter(r=>r.x<r.right);
  const blocked=[];
  for(const card of cards){
    const box=$('#handCards'); box.scrollLeft=parseFloat(card.style.left)-30;
    for(const part of ['.corner .r','.corner .s']){
      const e=card.querySelector(part);if(!e)continue;
      const r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      if(hit?.closest('.card')!==card)blocked.push({id:card.dataset.id,part});
    }
  }
  $('#handCards').scrollLeft=0;
  return {cardCount:cards.length,boxes,buttons,hand,dock,arena,center,blocked,
    selected:cards.filter(e=>e.classList.contains('selected')).length,
    checks:{
      exactlyFive:fives.length===5,
      sameColumn:new Set(fives.map(e=>e.style.left)).size===1,
      sameSelectedX:boxes.every(r=>Math.abs(r.x-boxes[0].x)<.1),
      fiveDistinctRows:new Set(boxes.map(r=>r.y)).size===5,
      noSelectionTick:fives.every(e=>getComputedStyle(e,'::after').content==='none'&&getComputedStyle(e,'::after').display==='none'),
      allCornersClickable:blocked.length===0,
      buttonsClearHand:mobileLayout ? buttons.every(b=>visibleCards.every(c=>!overlaps(b,c))) : Math.max(...buttons.map(r=>r.bottom))+7<=Math.min(...cards.map(e=>rect(e).y)),
      centralContentClearButtons:center.every(a=>buttons.every(b=>!overlaps(a,b))),
      centralContentClearHand:center.every(r=>r.bottom<=dock.y+1),
      centralContentClearPlayers:center.every(a=>players.every(b=>!overlaps(a,b))),
      regionsInsideWindow:[dock,arena,...buttons,...center].every(r=>r.y>=-1&&r.bottom<=innerHeight+1),
      oneAuthoritativeTarget:document.querySelectorAll('.is-target').length===1&&$('#activePlay').children.length===5,
      playEnabled:!$('#btnPlay').disabled,
      fiveSelected:fives.every(e=>e.classList.contains('selected'))
    }};
}`;
const settle = cdp => cdp.eval('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))', true);
async function exercise(entry, mobile) {
  const cdp = await launch(entry,{width:1512,height:823});
  const scenes=[];
  try {
    await cdp.eval('GD.wait=()=>new Promise(()=>{});GD.store.saveSettings({...GD.store.loadSettings(),sound:false});');
    const sizes=mobile?(straightFlush?[[844,390],[740,360],[852,280],[667,240]]:[[844,390],[740,360]]):[[1512,823],[1366,768],[1024,560],[667,375]];
    for(const [w,h] of sizes)for(const count of [22,27])for(const organized of (straightFlush?[true]:[true,false])){
      const name=(mobile?'mobile':'desktop')+'-'+w+'x'+h+'-'+count+'-'+(organized?'organized':'restored');
      await cdp.setMetrics(w,h);
      await cdp.eval('('+fixture+')('+count+','+organized+','+straightFlush+')');
      await settle(cdp);
      if (straightFlush) {
        await cdp.click('#btnOrganize'); await settle(cdp);
        const restored = await cdp.eval('(()=>{const cards=[...document.querySelectorAll("#handCards .card")].filter(e=>window.__stackTestIds.includes(Number(e.dataset.id)));return new Set(cards.map(e=>e.style.left)).size===5&&!document.querySelector(".g-sflush");})()');
        if (!restored) throw Error('restoring rank order did not separate the straight flush');
        await cdp.click('#btnOrganize'); await settle(cdp);
      }
      const ids=await cdp.eval('window.__stackTestIds');
      for(const id of ids){
        const selector='#handCards .card[data-id="'+id+'"]';
        await cdp.eval('document.querySelector('+JSON.stringify(selector)+').scrollIntoView({block:"nearest",inline:"center"})');
        await settle(cdp);
        await cdp.click(selector+' .corner .r');
      }
      await settle(cdp);
      await cdp.eval('Promise.all(document.getAnimations().filter(a=>Number.isFinite(a.effect.getComputedTiming().endTime)).map(a=>a.finished.catch(()=>{})))',true);
      const result=await cdp.eval('('+inspect+')()');
      result.name=name;result.checks.correctHandCount=result.cardCount===count;
      if(straightFlush)result.checks.groupLabelPreserved=await cdp.eval('document.querySelectorAll("#handCards .g-sflush").length===1&&document.querySelector("#handCards .g-sflush").textContent==="同花顺"');
      await settle(cdp);
      await cdp.screenshot(path.join(out,name+'.png'));
      // Submit the entire stack through the real UI and rule engine.
      await cdp.click('#btnPlay');
      await waitFor(()=>cdp.eval('document.getElementById("activePlay").dataset.seat==="0"'));
      result.checks.realFiveCardSubmission=await cdp.eval('(()=>{const s=GD.store.load();return s.hands[0].length==='+count+'-5&&s.trick.target.cards.length===5&&s.trick.target.type==="'+(straightFlush?'sflush':'bomb')+'"&&document.querySelectorAll("#handCards .selected").length===0;})()');
      scenes.push(result);
      console.log(name+': '+(Object.entries(result.checks).filter(([,ok])=>!ok).map(([key])=>key).join(', ')||'PASS'));
    }
    return {entry,version:await cdp.eval('GD.VERSION'),scenes,exceptions:cdp.exceptions,consoleErrors:cdp.consoleErrors};
  } finally {cdp.close();await cdp.shutdown();}
}
(async()=>{
  const desktop=await exercise(url,false);
  const mobile=await exercise(new URL('mobile/index.html',url).href,true);
  const report={desktop,mobile};
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');
  const failures=[desktop,mobile].flatMap(r=>r.scenes.flatMap(s=>Object.entries(s.checks).filter(([,ok])=>!ok).map(([key])=>s.name+': '+key)));
  if([desktop,mobile].some(r=>r.exceptions.length))failures.push('browser exception');
  console.log('Total '+(desktop.scenes.length+mobile.scenes.length)+' scenes, '+failures.length+' failures. Evidence: '+out);
  if(failures.length)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1;});
