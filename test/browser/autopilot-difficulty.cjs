/* Trusted autoplay toggle, real AI decisions and legacy settings in isolated Chrome. */
const fs=require('node:fs'),path=require('node:path');
const {launch,waitFor}=require('./cdp.cjs');
const entry=new URL(process.argv[2]||'file://'+path.resolve(__dirname,'../../index.html')).href;
const out=path.resolve(__dirname,'../ai-bomb-evidence');fs.mkdirSync(out,{recursive:true});
let serial=0;
function fixture(tier,bomb){
  const pool=GD.buildDeck();
  const take=ranks=>ranks.map(rank=>pool.splice(pool.findIndex(c=>c.rank===rank),1)[0]);
  const s=GD.game.newMatch(tier,{leader:bomb?3:0,rand:GD.mulberry32(138),stratSeed:138});
  if(bomb){
    const own=take([9,9,9,9,9,12,12,7,11]),target=take([8,8,8,5,5]);
    s.hands=[own,pool.splice(0,7),pool.splice(0,20),target.concat(pool.splice(0,7))];s.pile=pool;
    GD.game.beginHandPlay(s,3);if(!GD.game.act(s,3,target).ok)throw Error('invalid target');
  }else{
    s.hands=[[3,9],[4,10],[5,11],[6,12]].map(take);s.pile=pool;GD.game.beginHandPlay(s,0);
  }
  if(!GD.game.validateState(s))throw Error('invalid real-deck fixture');
  window.__calls=[];window.__waiters=[];GD.wait=()=>new Promise(resolve=>__waiters.push(resolve));
  const original=GD.ai.decide;GD.ai.decide=(state,seat,opts)=>{
    const r=original(state,seat,opts);__calls.push({seat,tier:r.metrics.tier,override:opts?.tier,pass:!!r.pass});return r;
  };
  GD.store.save(s);const button=document.getElementById('btnContinue');button.classList.remove('hidden');button.click();
}
async function edition(url,width,height){
  const cdp=await launch(url,{width,height,autoplay:false}),cases=[];
  try{
    for(const [tier,bomb]of [['easy',false],['normal',false],['hard',false],['hard',true]]){
      await cdp.eval('GD.store.saveSettings({difficulty:"hard",autoStrategy:"hard",sound:false,voice:false,speed:"fast",fx:"off"})');
      const next=new URL(url);next.searchParams.set('ai-case',String(++serial));
      await cdp.send('Page.navigate',{url:next.href});
      await waitFor(()=>cdp.eval('location.href==='+JSON.stringify(next.href)+'&&document.readyState==="complete"&&!!window.GD?.ai'));
      await cdp.eval('('+fixture.toString()+')('+JSON.stringify(tier)+','+bomb+')');
      await cdp.click('#btnAuto');
      await waitFor(()=>cdp.eval('__waiters.length===1'));
      await cdp.eval('__waiters.shift()()');
      await waitFor(()=>cdp.eval('__calls.length===1'));
      if(!bomb){await waitFor(()=>cdp.eval('__waiters.length===1'));await cdp.eval('__waiters.shift()()');await waitFor(()=>cdp.eval('__calls.length===2'));}
      const live=await cdp.eval('({calls:__calls,tag:document.getElementById("autoTag").textContent,valid:GD.game.validateState(GD.store.load()),preserved:GD.store.load().table[0]==="pass"&&GD.store.load().hands[0].filter(c=>c.rank===9).length===5})');
      const checks={sameTier:live.calls.every(c=>c.tier===tier&&!c.override),
        correctSeats:live.calls[0].seat===0&&(bomb||live.calls[1].seat===1),
        label:live.tag==='托管 · '+({easy:'简单',normal:'普通',hard:'困难'}[tier]),stateValid:live.valid};
      if(bomb)checks.preserveBombInRealAutopilot=live.preserved&&live.calls[0].pass;
      await cdp.click('#btnPause');await cdp.click('#btnSettings');
      checks.noSeparateStrategy=await cdp.eval('!document.querySelector("input[name=setAuto]")&&!("autoStrategy" in GD.store.loadSettings())');
      cases.push({tier,bomb,checks});console.log(width+'×'+height+' '+tier+(bomb?' bomb':'')+': '+JSON.stringify(checks));
    }
    return {cases,exceptions:cdp.exceptions,consoleErrors:cdp.consoleErrors};
  }finally{cdp.close();await cdp.shutdown();}
}
(async()=>{
  const report={desktop:await edition(entry,1512,823),mobile:await edition(new URL('mobile/index.html',entry).href,844,390)};
  fs.writeFileSync(path.join(out,'browser-report.json'),JSON.stringify(report,null,2)+'\n');
  if(Object.values(report).some(r=>r.cases.some(c=>Object.values(c.checks).some(v=>!v))||r.exceptions.length||r.consoleErrors.length))process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1;});
