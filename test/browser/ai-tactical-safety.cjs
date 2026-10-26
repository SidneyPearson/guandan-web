/* Real teammate AI and generated file:// Worker regressions; disposable storage. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const expectedVersion=fs.readFileSync(path.resolve(__dirname,'../../js/version.js'),'utf8').match(/GD.VERSION = "([^"]+)"/)[1];
const {launch,waitFor}=require('./cdp.cjs');
const entry=process.argv[2]||'file://'+path.resolve(__dirname,'../../index.html');
const out=path.resolve(__dirname,'../ai-tactical-browser-evidence');fs.mkdirSync(out,{recursive:true});
function setup(kind){
  const pool=GD.buildDeck(),take=items=>items.flatMap(([rank,n=1,suit])=>Array.from({length:n},()=>{
    const at=pool.findIndex(c=>c.rank===rank&&(!suit||c.suit===suit));if(at<0)throw Error('fixture exhausted');return pool.splice(at,1)[0];
  }));
  const spec=kind==='five'?[[3,3],[4,2],[8,1],[10,1]]:kind==='natural'?[[7,5],[10,5],[3,1],[5,1]]:
    ['S','D','C'].slice(0,kind==='two-flushes'?2:3).flatMap(suit=>Array.from({length:5},(_,i)=>[3+i,1,suit])).concat([[12,1,'H'],[14,1,'H']]);
  const own=take(spec),s=GD.game.newMatch('hard',{leader:2,rand:GD.mulberry32(88),stratSeed:88});
  s.hands=[pool.splice(0,12),pool.splice(0,12),own,pool.splice(0,kind==='five'?5:12)];s.pile=pool;
  GD.game.beginHandPlay(s,2);if(!GD.game.validateState(s))throw Error('invalid fixture');
  GD.store.saveSettings({sound:false,voice:false,music:false});GD.wait=()=>new Promise(resolve=>(window.__waiters||=[]).push(resolve));
  window.__captured=[];const original=GD.ai.decideAsync;GD.ai.decideAsync=async(...args)=>{
    const r=await original(...args);__captured.push({seat:args[1],type:r.play?.type,cards:r.cards,metrics:r.metrics});return r;
  };
  GD.store.save(s);document.getElementById('btnContinue').classList.remove('hidden');document.getElementById('btnContinue').click();
}
async function edition(url,width,height){
  const c=await launch(url,{width,height,autoplay:false}),cases=[];
  try{
    for(const kind of ['five','natural','two-flushes','three-flushes']){
      const next=new URL(url);next.searchParams.set('tactic',kind);await c.send('Page.navigate',{url:next.href});
      await waitFor(()=>c.eval('document.readyState==="complete"&&!!window.GD?.ai?.guardActions'));
      await c.eval('('+setup.toString()+')('+JSON.stringify(kind)+')');
      await waitFor(()=>c.eval('__waiters.length===1'));await c.eval('__waiters.shift()()');
      await waitFor(()=>c.eval('__captured.length===1&&GD.store.load().gen===1'));
      const r=await c.eval('({decision:__captured[0],valid:GD.game.validateState(GD.store.load()),version:GD.VERSION})');
      assert(r.valid);assert.equal(r.version,expectedVersion);assert.equal(r.decision.seat,2);assert.equal(r.decision.type,'single');
      assert(r.decision.metrics.worker);if(kind==='five')assert(r.decision.metrics.exitLanesRejected>0);
      else assert.equal(r.decision.metrics.bombPlan,'clear-loose-first');
      if(kind.endsWith('flushes'))assert.equal(r.decision.cards[0].suit,'H');
      cases.push({kind,...r});console.log(width+'x'+height+' '+kind+': PASS');
    }
    assert.equal(c.exceptions.length,0);assert.equal(c.consoleErrors.length,0);
    return {cases,exceptions:c.exceptions,consoleErrors:c.consoleErrors};
  }finally{c.close();await c.shutdown();}
}
(async()=>{
  const report={desktop:await edition(entry,1512,823),mobile:await edition(new URL('mobile/index.html',entry).href,844,390)};
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');
})().catch(e=>{console.error(e);process.exitCode=1;});
