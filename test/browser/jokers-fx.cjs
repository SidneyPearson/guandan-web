/* Four genuine jokers submitted through the UI in disposable Chrome storage. */
const fs=require('node:fs');
const path=require('node:path');
const {launch}=require('./cdp.cjs');
const {enter,phase}=require('./bomb-tiers.cjs');
const url=new URL(process.argv[2]||'file://'+path.resolve(__dirname,'../../index.html')).href;
const out=path.resolve(__dirname,'../bomb-tiers-evidence');
const snapshot=`(()=>{
  const L=document.getElementById('fxLayer'),root=L?.querySelector('.fx-burst'),statics=[...document.querySelectorAll('.fx-static')];
  if(!root)return{root:false,nodes:L?.children.length||0,statics:statics.map(e=>e.textContent),perf:GD.fx.getPerf()};
  const box=e=>{const r=e.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height,cx:r.x+r.width/2,cy:r.y+r.height/2};};
  const crown=root.querySelector('.fx-royal-crown');
  return{root:true,variant:root.dataset.variant,bombTier:root.dataset.bombTier,
    rings:root.querySelectorAll('.fx-rings i').length,royalCards:root.querySelectorAll('.fx-royal-card').length,
    cardsVisible:[...root.querySelectorAll('.fx-royal-card')].every(e=>parseFloat(getComputedStyle(e).opacity)>0),
    gatheringVisible:getComputedStyle(root.querySelector('.fx-royal-gather')).display!=='none',
    crown:box(crown),crownVisible:parseFloat(getComputedStyle(crown).opacity)>.5,crownPaths:crown.querySelectorAll('path').length,
    title:root.querySelector('.fx-title b').textContent,caption:box(root.querySelector('.fx-title')),
    rootBox:box(root),active:box(document.getElementById('activePlay')),
    duration:parseFloat(root.style.getPropertyValue('--d')),reach:parseFloat(root.style.getPropertyValue('--blast-reach')),
    sparks:L.querySelectorAll('.fx-spark').length,smoke:L.querySelectorAll('.fx-smoke').length,
    pointerPasses:getComputedStyle(L).pointerEvents==='none',perf:GD.fx.getPerf()};
})()`;
async function edition(name,entry,width,height,fullOnly=false){
  const cdp=await launch(entry,{width,height}),scenes=[];
  try{
    for(const [mode,settings] of fullOnly?[['full',{}]]:[['full',{}],['simple',{fx:'simple'}],['off',{fx:'off'}],['reduced',{reduceMotion:true}],['fast',{speed:'fast'}]]){
      await enter(cdp,entry,'jokers',settings);
      let charge=null;
      if(mode==='full'){
        await phase(cdp,.14);charge=await cdp.eval(snapshot);
        await cdp.screenshot(path.join(out,name+'-jokers-charge.png'));
      }
      if(!['off','reduced'].includes(mode))await phase(cdp,.43);
      const state=await cdp.eval(snapshot),checks={
        realJokersPlayed:await cdp.eval('(()=>{const s=GD.store.load();return s.trick.target.type==="jokers"&&s.trick.target.size===4&&s.hands[0].length===23&&GD.game.validateState(s);})()')};
      if(mode==='off')checks.settingRespected=!state.root&&state.nodes===0;
      else if(mode==='reduced')checks.settingRespected=!state.root&&state.statics.some(t=>t.includes('四大天王'))&&state.perf.bursts===0;
      else{
        checks.royalEffect=state.variant==='royal'&&!state.bombTier&&state.title==='四大天王'&&state.crownPaths===3;
        checks.strongerThanEight=state.reach>244*Math.min(1,width/1200,height/740)&&state.duration>(mode==='fast'?670:1080);
        checks.crownVisible=state.crownVisible;
        checks.centeredOnRealCards=Math.hypot(state.rootBox.cx-state.active.cx,state.rootBox.cy-state.active.cy)<2;
        checks.captionFits=state.caption.x>=0&&state.caption.y>=0&&state.caption.x+state.caption.w<=width&&state.caption.y+state.caption.h<=height;
        checks.crownFits=state.crown.x>=0&&state.crown.y>=0&&state.crown.x+state.crown.w<=width&&state.crown.y+state.crown.h<=height;
        checks.boundedParticles=state.sparks>0&&state.sparks+state.smoke<=40;
        checks.inputPasses=state.pointerPasses;
        checks.modeRespected=mode==='simple'?state.rings===2&&!state.gatheringVisible&&state.sparks<=10&&state.smoke===0
          :state.rings===5&&state.royalCards===4&&state.duration===(mode==='fast'?856:1380);
      }
      if(mode==='full'){
        checks.fourKingsGather=charge.royalCards===4&&charge.cardsVisible;
        await cdp.screenshot(path.join(out,name+'-jokers-burst.png'));
        await cdp.eval('GD.fx.act(window.__lastFX)');
        checks.deduplicated=await cdp.eval('GD.fx.getPerf().bursts===1');
        await cdp.eval('new Promise(r=>setTimeout(r,Math.max(0,window.__lastFX.started+1750-performance.now())))',true);
        checks.naturallyCleared=await cdp.eval('document.getElementById("fxLayer").children.length===0&&!GD.fx.getPerf().active');
        await cdp.eval('(()=>{const royal=window.__lastFX;GD.fx.act({...royal,key:"prior-eight",kind:"bomb-lg",size:8});GD.fx.act({...royal,key:"royal-replacement"});})()');
        checks.preemptsEight=await cdp.eval('document.querySelectorAll(".fx-burst").length===1&&document.querySelector(".fx-burst").dataset.variant==="royal"');
      }
      await cdp.click('#btnPause');
      checks.pauseClears=await cdp.eval('(!document.getElementById("fxLayer")||document.getElementById("fxLayer").children.length===0)&&!GD.fx.getPerf().active');
      scenes.push({mode,charge,state,checks});console.log(name+'-'+mode+': '+(Object.entries(checks).filter(([,v])=>!v).map(([n])=>n).join(', ')||'PASS'));
    }
    return{version:await cdp.eval('GD.VERSION'),scenes,exceptions:cdp.exceptions,consoleErrors:cdp.consoleErrors};
  }finally{cdp.close();await cdp.shutdown();}
}
(async()=>{
  fs.mkdirSync(out,{recursive:true});
  const mobile=new URL('mobile/index.html',url).href;
  const report={desktop:await edition('desktop',url,1512,823),mobile:await edition('mobile',mobile,844,390),short:await edition('short',mobile,667,240,true)};
  fs.writeFileSync(path.join(out,'jokers-report.json'),JSON.stringify(report,null,2)+'\n');
  const failures=Object.entries(report).flatMap(([name,r])=>[
    ...r.scenes.flatMap(s=>Object.entries(s.checks).filter(([,v])=>!v).map(([n])=>name+'-'+s.mode+': '+n)),
    ...(r.exceptions.length||r.consoleErrors.length?[name+': browser errors']:[])]);
  console.log('Four kings: '+failures.length+' failures. Evidence: '+out);
  if(failures.length){console.error(failures.join('\n'));process.exitCode=1;}
})().catch(e=>{console.error(e);process.exitCode=1;});
