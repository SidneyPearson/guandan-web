'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {Worker}=require('node:worker_threads'),GD=require('./ai-runtime.cjs');
const root=path.resolve(__dirname,'../js');let passed=0;
async function check(name,fn){await fn();passed++;console.log('PASS '+name);}
function client(mode='success',protocol='http:'){
  const box={console,URL,performance,setTimeout,clearTimeout,AbortController,structuredClone,
    document:{currentScript:{src:'http://example.test/sub/js/ai-client.js?v=1.23.0'}},location:{protocol},
    localStorage:{getItem:()=>null,setItem(){},removeItem(){}},sent:[],terminations:0};
  box.window=box;
  class MockWorker{
    constructor(url){assert.equal(url,'http://example.test/sub/js/ai-worker.js?v=1.23.0');}
    terminate(){box.terminations++;}
    postMessage(payload){
      box.sent.push(structuredClone(payload));assert(!('hands'in payload.obs));assert(!('state'in payload));
      const result={action:'play',cards:[payload.obs.hand[0]],metrics:{tier:payload.options.tier,samples:2},candidates:[]};
      if(mode==='hang')return;
      setTimeout(()=>{
        if(mode==='error'){this.onerror({preventDefault(){}});return;}
        if(mode==='backup'){this.onmessage({data:{id:payload.id,kind:'fallback',result}});return;}
        if(mode==='malformed')result.cards=[{id:-1}];
        if(mode==='null-card')result.cards=[null];
        this.onmessage({data:{id:payload.id+1,kind:'result',result:{action:'pass'}}}); // stale message ignored
        this.onmessage({data:{id:payload.id,kind:'result',result}});
      },2);
    }
  }
  box.Worker=MockWorker;vm.createContext(box);
  for(const n of ['util','cards','rules','flow','ai','ai-memory','ai-search','game','ai-client'])
    vm.runInContext(fs.readFileSync(path.join(root,n+'.js'),'utf8'),box);
  return box;
}
(async()=>{
  const state=GD.game.newMatch('hard',{leader:0,rand:GD.mulberry32(222),stratSeed:222});
  const obs=GD.observe.build(state,0);
  await check('file worker payload matches current shared sources',async()=>{
    assert.equal(fs.readFileSync(path.join(root,'ai-worker-source.js'),'utf8'),require('../tools/build-ai-worker.cjs')());
  });
  await check('real worker imports pure engine and returns a validated Monte Carlo action',async()=>{
    const w=new Worker(`const fs=require('node:fs'),path=require('node:path'),{parentPort}=require('node:worker_threads');
      global.self=global;self.location={href:'http://localhost/js/ai-worker.js?v=1.23.0'};
      global.importScripts=(...files)=>{for(const f of files)require(path.join(${JSON.stringify(root)},f.split('?')[0]));};
      self.postMessage=x=>parentPort.postMessage(x);require(${JSON.stringify(path.join(root,'ai-worker.js'))});
      parentPort.on('message',data=>self.onmessage({data}));`,{eval:true});
    try{
      let backup=false;
      const r=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('worker test timeout')),10000);
        w.on('error',reject);w.on('message',m=>{if(m.kind==='fallback')backup=true;if(m.kind==='result'){clearTimeout(timer);resolve(m.result);}if(m.kind==='error')reject(Error(m.message));});
        w.postMessage({id:1,obs:GD.observe.serialize(obs),options:{tier:'hard',budgetMs:800,samples:2,maxCandidates:3,maxPlies:8,seed:88}});
      });
      assert(backup);assert.equal(r.metrics.samples,2);assert(GD.ai.validateDecision(obs,r));
    }finally{await w.terminate();}
  });
  for(const tier of ['easy','normal','hard'])await check('client shares '+tier+' for computer and autopilot',async()=>{
    const box=client();state.difficulty=tier;
    const r=await box.GD.ai.decideAsync(state,0);assert.equal(r.metrics.tier,tier);assert.equal(r.metrics.worker,true);
    assert.equal(box.terminations,1);assert(!r.metrics.fallback);
  });
  for(const [mode,reason]of [['error','worker-error'],['hang','worker-timeout'],['malformed','invalid-worker-action'],['null-card','invalid-worker-action'],['backup','worker-timeout']])
    await check(mode+' worker recovers with legal rule decision',async()=>{
      const box=client(mode),r=await box.GD.ai.recommendAsync(obs,{tier:'hard',budgetMs:1});
      assert.equal(r.metrics.workerFallback,reason);assert(r.metrics.fallback);assert(GD.ai.validateDecision(obs,r));assert.equal(box.terminations,1);
    });
  await check('cancellation terminates worker and produces an inert legal response',async()=>{
    const box=client('hang'),controller=new AbortController();
    const promise=box.GD.ai.recommendAsync(obs,{tier:'hard',signal:controller.signal});controller.abort();
    const r=await promise;assert.equal(r.metrics.workerFallback,'cancelled');assert.equal(box.terminations,1);
  });
  await check('file URL falls back without constructing a worker',async()=>{
    const box=client('success','file:'),r=await box.GD.ai.recommendAsync(obs,{tier:'hard'});
    assert.equal(r.metrics.workerFallback,'worker-unavailable');assert.equal(box.sent.length,0);assert(GD.ai.validateDecision(obs,r));
  });
  await check('simulation uses actual 接风 floor and pending transitions',async()=>{
    const s=GD.game.newMatch('hard',{leader:0}),o=GD.observe.build(s,0),h=GD.aiMemory.sample(o,GD.mulberry32(3)),a=GD.simulation.create(o,h),b=GD.simulation.create(o,h);
    const ac=[a.hands[0][0]];assert(GD.simulation.act(a,0,ac).ok);assert(GD.game.act(b,0,ac).ok);
    for(let i=0;i<3;i++){assert(GD.simulation.act(a,a.awaiting.seat,null).ok);assert(GD.game.act(b,b.awaiting.seat,null).ok);}
    assert.deepEqual(a.trick,b.trick);assert.deepEqual(a.awaiting,b.awaiting);
  });
  console.log(passed+' worker checks passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
