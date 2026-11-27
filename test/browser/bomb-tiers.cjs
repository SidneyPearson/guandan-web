/* Five real bomb sizes, rendering stages, reduced modes and cancellation.
 * Uses disposable Chrome storage; never reads the player's progress.
 * node test/browser/bomb-tiers.cjs [file-or-http-url]
 */
const fs = require('node:fs');
const path = require('node:path');
const { launch, waitFor } = require('./cdp.cjs');
const url = new URL((require.main === module && process.argv[2]) || 'file://' + path.resolve(__dirname, '../../index.html')).href;
const out = path.resolve(__dirname, '../bomb-tiers-evidence');
fs.mkdirSync(out,{recursive:true});
let serial=0;
const fixture = `(size) => {
  GD.wait=()=>new Promise(()=>{});GD.sound.play=()=>{};GD.fx.__setRng(GD.mulberry32(971));
  const pool=GD.buildDeck(),bomb=[];
  const combinations={straight:[6,7,8,9,10],dpairs:[6,6,7,7,8,8],steel:[6,6,6,7,7,7]};
  if(combinations[size])for(const [i,rank] of combinations[size].entries())bomb.push(pool.splice(pool.findIndex(c=>c.rank===rank&&(size!=='straight'||c.suit===GD.SUITS[i%4])),1)[0]);
  else if(size==='jokers')for(let i=0;i<4;i++)bomb.push(pool.splice(pool.findIndex(c=>c.rank>=16),1)[0]);
  else for(let i=0;i<size;i++)bomb.push(pool.splice(pool.findIndex(c=>c.rank===9),1)[0]);
  const rest=GD.shuffle(pool,GD.mulberry32(182)),s=GD.game.newMatch('easy',{leader:0});
  s.hands=[bomb.concat(rest.splice(0,27-bomb.length)),rest.splice(0,27),rest.splice(0,27),rest];s.organize=true;
  if(!GD.game.validateState(s))throw Error('invalid bomb fixture');
  window.__bombIds=bomb.map(c=>c.id);GD.store.save(s);document.getElementById("btnStart").click();document.getElementById("btnConfirmYes").click();
  const original=GD.fx.act;GD.fx.act=req=>{window.__lastFX={...req,started:performance.now()};return original(req);};
}`;
const snapshot = `() => {
  const root=document.querySelector('.fx-burst'),L=document.getElementById('fxLayer');
  if(!root)return {root:false,statics:document.querySelectorAll('.fx-static').length,nodes:L?.children.length||0,perf:GD.fx.getPerf()};
  const r=root.getBoundingClientRect(),req=window.__lastFX;
  return {root:true,tier:Number(root.dataset.bombTier),size:Number(root.dataset.bombSize),variant:root.dataset.variant,
    reach:parseFloat(root.style.getPropertyValue('--blast-reach')),duration:parseFloat(root.style.getPropertyValue('--d')),
    rings:root.querySelectorAll('.fx-rings i').length,rays:root.querySelectorAll('.fx-blast-rays i').length,
    sigil:[...root.querySelectorAll('.fx-blast-sigil path')].map(p=>p.getAttribute('d')).join('|'),
    coreOpacity:parseFloat(getComputedStyle(root.querySelector('.fx-blast-core')).opacity),
    ringOpacity:Math.max(...[...root.querySelectorAll('.fx-rings i')].map(p=>parseFloat(getComputedStyle(p).opacity))),
    sparks:document.querySelectorAll('.fx-spark').length,smoke:document.querySelectorAll('.fx-smoke').length,
    color:root.style.getPropertyValue('--blast-color'),x:r.x,y:r.y,
    pointerPasses:getComputedStyle(L).pointerEvents==='none',reqSize:req.size,perf:GD.fx.getPerf()};
}`;
const settle=cdp=>cdp.eval('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))',true);
async function enter(cdp,entry,size,settings={},autoPlay=true) {
  await cdp.eval('GD.store.saveSettings('+JSON.stringify({difficulty:'easy',sound:false,fx:'full',speed:'std',reduceMotion:false,...settings})+')');
  const target=new URL(entry);target.searchParams.set('bomb-case',String(++serial));
  await cdp.send('Page.navigate',{url:target.href});
  await waitFor(()=>cdp.eval('location.href==='+JSON.stringify(target.href)+'&&document.readyState==="complete"&&!!window.GD?.fx'));
  await cdp.eval('('+fixture+')('+JSON.stringify(size)+')');await settle(cdp);
  const ids=await cdp.eval('window.__bombIds');
  for(const id of ids) {
    const selector='#handCards .card[data-id="'+id+'"]';
    await cdp.eval('document.querySelector('+JSON.stringify(selector)+').scrollIntoView({block:"nearest",inline:"center"})');
    await settle(cdp);await cdp.click(selector+' .corner .r');
  }
  if(await cdp.eval('document.getElementById("btnPlay").disabled'))throw Error('bomb selection invalid');
  if(autoPlay)await cdp.click('#btnPlay');
}
async function phase(cdp,fraction) {
  await cdp.eval('new Promise(r=>{const b=document.querySelector(".fx-burst"),d=parseFloat(b.style.getPropertyValue("--d"));setTimeout(r,Math.max(0,d*'+fraction+'-(performance.now()-window.__lastFX.started)));})',true);
}
async function edition(entry,mobile) {
  const cdp=await launch(entry,{width:mobile?844:1512,height:mobile?390:823}),scenes=[];
  try {
    for(const size of [4,5,6,7,8]) {
      await enter(cdp,entry,size);
      await phase(cdp,.17);
      const charge=await cdp.eval('('+snapshot+')()');
      await phase(cdp,.43);
      const burst=await cdp.eval('('+snapshot+')()');
      const name=(mobile?'mobile':'desktop')+'-bomb-'+size;
      await cdp.screenshot(path.join(out,name+'.png'));
      const checks={realSizePassed:burst.reqSize===size&&burst.size===size&&burst.tier===size,
        chargeVisible:charge.coreOpacity>0,explosionVisible:burst.ringOpacity>0,
        correctRingCount:burst.rings===[1,2,3,3,4][size-4],
        boundedParticles:burst.sparks>0&&burst.sparks+burst.smoke<=40,
        pointerPasses:burst.pointerPasses,oneRealTrigger:burst.perf.plays===1&&burst.perf.bursts===1,
        genuineCardsPlayed:await cdp.eval('(()=>{const s=GD.store.load();return s.trick.target.type==="bomb"&&s.trick.target.size==='+size+'&&s.hands[0].length===27-'+size+'&&GD.game.validateState(s);})()')};
      // Duplicate notifications must not restart this real action.
      await cdp.eval('GD.fx.act(window.__lastFX)');
      checks.duplicateIgnored=await cdp.eval('GD.fx.getPerf().bursts===1');
      await cdp.eval('new Promise(r=>setTimeout(r,'+(burst.duration+400)+'))',true);
      checks.cleanedUp=await cdp.eval('document.getElementById("fxLayer").children.length===0&&!GD.fx.getPerf().active');
      scenes.push({name,size,charge,burst,checks});
      console.log(name+': '+(Object.entries(checks).filter(([,ok])=>!ok).map(([n])=>n).join(', ')||'PASS'));
    }
    const levels=scenes.map(s=>s.burst);
    const progression={uniqueVariants:new Set(levels.map(s=>s.variant)).size===5,
      increasingReach:levels.every((s,i)=>!i||s.reach>levels[i-1].reach),
      increasingDuration:levels.every((s,i)=>!i||s.duration>levels[i-1].duration),
      increasingSparks:levels.every((s,i)=>!i||s.sparks>levels[i-1].sparks),
      uniqueColors:new Set(levels.map(s=>s.color)).size===5,
      distinctLargeShapes:new Set(levels.slice(2).map(s=>s.sigil)).size===3};
    const modes=[];
    for(const [name,settings]of [['simple',{fx:'simple'}],['off',{fx:'off'}],['reduced',{reduceMotion:true}],['fast',{speed:'fast'}]]){
      await enter(cdp,entry,8,settings);
      if(name==='simple'||name==='fast')await phase(cdp,.43);
      const state=await cdp.eval('('+snapshot+')()');
      const ok=name==='off'? !state.root&&state.nodes===0 : name==='reduced' ? !state.root&&state.statics===1&&state.perf.bursts===0
        : name==='simple' ? state.root&&state.rings===2&&state.sparks<=9&&state.smoke===0
          : state.root&&state.duration===Math.round(1080*.62)&&state.sparks<levels[4].sparks;
      await cdp.click('#btnPause');
      const cleared=await cdp.eval('(!document.getElementById("fxLayer")||document.getElementById("fxLayer").children.length===0)&&!GD.fx.getPerf().active');
      modes.push({name,state,checks:{modeRespected:ok,pauseClears:cleared}});
      console.log((mobile?'mobile':'desktop')+'-'+name+': '+(ok&&cleared?'PASS':'FAIL'));
    }
    await enter(cdp,entry,4);
    await cdp.eval('GD.fx.act({...window.__lastFX,key:"replacement-bomb-eight",kind:"bomb-lg",size:8});');
    const replaced=await cdp.eval('document.querySelectorAll(".fx-burst").length===1&&document.querySelector(".fx-burst").dataset.bombTier==="8"');
    await cdp.eval('GD.fx.cancel()');
    const cancelled=await cdp.eval('document.getElementById("fxLayer").children.length===0&&!GD.fx.getPerf().active');
    return {version:await cdp.eval('GD.VERSION'),scenes,progression,modes,preemption:{replaced,cancelled},exceptions:cdp.exceptions,consoleErrors:cdp.consoleErrors};
  } finally {cdp.close();await cdp.shutdown();}
}
async function main(){
  const report={desktop:await edition(url,false),mobile:await edition(new URL('mobile/index.html',url).href,true)};
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');
  const failures=Object.entries(report).flatMap(([edition,r])=>[
    ...r.scenes.flatMap(s=>Object.entries(s.checks).filter(([,ok])=>!ok).map(([n])=>s.name+': '+n)),
    ...Object.entries(r.progression).filter(([,ok])=>!ok).map(([n])=>edition+': '+n),
    ...r.modes.flatMap(s=>Object.entries(s.checks).filter(([,ok])=>!ok).map(([n])=>edition+'-'+s.name+': '+n)),
    ...Object.entries(r.preemption).filter(([,ok])=>!ok).map(([n])=>edition+': '+n),
    ...(r.exceptions.length||r.consoleErrors.length?[edition+': browser errors']:[])]);
  console.log('Bomb tiers: '+failures.length+' failures. Evidence: '+out);
  if(failures.length){console.error(failures.join('\n'));process.exitCode=1;}
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={enter,phase};
