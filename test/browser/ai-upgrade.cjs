/* Real HTTP Worker + UI lifecycle smoke; isolated Chrome profile, real engine. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const expectedVersion=fs.readFileSync(path.resolve(__dirname,'../../js/version.js'),'utf8').match(/GD.VERSION = "([^"]+)"/)[1];
const {launch,waitFor}=require('./cdp.cjs');
const base=process.argv[2]||'http://127.0.0.1:8898/';
const transport=new URL(base).protocol==='file:'?'file':'http';
const out=path.resolve(__dirname,'../ai-upgrade-browser-evidence',transport);fs.mkdirSync(out,{recursive:true});
async function edition(url,width,height){
  const c=await launch(url,{width,height,autoplay:false});
  try{
    await waitFor(()=>c.eval('!!window.GD?.ai?.decideAsync'));
    await c.eval(`(()=>{
      GD.store.saveSettings({sound:false,voice:false,music:false});
      window.__calls=[];window.__sent=[];window.__waiters=[];window.__frames=0;
      const tick=()=>{__frames++;requestAnimationFrame(tick)};requestAnimationFrame(tick);
      const W=window.Worker;window.Worker=class extends W{postMessage(data){__sent.push({keys:Object.keys(data),obsKeys:Object.keys(data.obs),tier:data.options.tier});super.postMessage(data)}};
      const original=GD.ai.decideAsync;GD.ai.decideAsync=async(...args)=>{
        const before=__frames;const r=await original(...args);__calls.push({seat:args[1],tier:r.metrics.tier,metrics:r.metrics,frames:__frames-before});return r;
      };
      GD.wait=()=>new Promise(resolve=>__waiters.push(resolve));
      const s=GD.game.newMatch('hard',{leader:0,rand:GD.mulberry32(422),stratSeed:422});
      GD.store.save(s);document.getElementById('btnContinue').classList.remove('hidden');document.getElementById('btnContinue').click();
    })()`);
    await c.click('#btnAuto');await waitFor(()=>c.eval('__waiters.length===1'));
    await c.eval('__waiters.shift()()');await waitFor(()=>c.eval('__calls.length>=1'));
    await waitFor(()=>c.eval('__waiters.length===1'));
    await c.eval('__waiters.shift()()');await waitFor(()=>c.eval('__calls.length>=2'));
    const results=await c.eval(`({calls:__calls,sent:__sent,gen:GD.store.load().gen,valid:GD.game.validateState(GD.store.load()),
      fourSeats:document.querySelectorAll('.seat').length,version:GD.VERSION,
      allSeats:[1,2,3].every(s=>!!document.getElementById('seat-'+s))&&!!document.getElementById('selfStatus'),auto:document.getElementById('autoTag').textContent})`);
    assert(results.valid);assert(results.allSeats);assert.equal(results.calls[0].seat,0);assert.equal(results.calls[1].seat,1);
    assert(results.calls.every(x=>x.tier==='hard'&&x.metrics.worker));
    assert(results.sent.every(x=>!x.obsKeys.includes('hands')&&!x.keys.includes('state')));
    assert(results.calls.some(x=>x.frames>0));assert.equal(results.version,expectedVersion);
    // Cancel autopilot while an AI response is pending: old result must not act.
    await c.click('#btnPause');
    const before=await c.eval('GD.store.load().gen');
    await c.eval('for(const done of __waiters.splice(0))done()');
    await new Promise(r=>setTimeout(r,350));assert.equal(await c.eval('GD.store.load().gen'),before);
    await c.screenshot(path.join(out,width+'x'+height+'.png'));
    assert.equal(c.exceptions.length,0);assert.equal(c.consoleErrors.length,0);
    return {...results,pausedCallbacksIgnored:true,exceptions:c.exceptions,consoleErrors:c.consoleErrors};
  }finally{c.close();await c.shutdown();}
}
(async()=>{
  const report={desktop:await edition(new URL(base).href,1512,823),mobile:await edition(new URL('mobile/index.html',base).href,844,390)};
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(Object.fromEntries(Object.entries(report).map(([k,r])=>[k,{valid:r.valid,allSeats:r.allSeats,
    decisions:r.calls.map(c=>({seat:c.seat,worker:c.metrics.worker,samples:c.metrics.samples||0,fallback:c.metrics.workerFallback,frames:c.frames})),pausedCallbacksIgnored:r.pausedCallbacksIgnored} ])),null,2));
})().catch(e=>{console.error(e);process.exitCode=1;});
