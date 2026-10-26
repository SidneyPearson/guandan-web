/* Seed-paired, seat-swapped evaluation against the frozen pre-upgrade hard AI.
 * Root and rollout policy never receive opponents' real cards.
 * Node worker threads parallelize games, not agents or search information.
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');
const root=path.resolve(__dirname,'..');
const arg=(name,def)=>{const i=process.argv.indexOf('--'+name);return i<0?def:process.argv[i+1];};
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex');

function loadBaseline(which){
  const box={console};box.window=box;vm.createContext(box);
  const files=which==='v123'?['js/util.js','js/cards.js','js/rules.js','js/flow.js',
    'test/fixtures/ai-v123/ai.js','js/ai-memory.js','test/fixtures/ai-v123/ai-search.js','js/ai-client.js','js/game.js']
    :['js/util.js','js/cards.js','test/fixtures/ai-v1/rules.js','test/fixtures/ai-v1/ai.js'];
  for(const file of files)
    vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),box,{filename:file});
  return box.GD.ai;
}
function runPairs(config){
  const GD=require('./ai-runtime.cjs'),old=loadBaseline(config.baselineId),records=[];
  for(const seed of config.seeds){
    for(const swap of [false,true]){
      const level=2+(seed%13),leader=seed%4,newTeam=swap?1:0;
      const state=GD.game.newMatch('hard',{rand:GD.mulberry32(seed),stratSeed:seed,leader,startLevel:level});
      const deal=state.hands.map(h=>h.map(c=>c.id));
      const metrics={new:{times:[],illegal:0,fallback:0,timeouts:0,samples:0,rollouts:0,changed:0},old:{times:[],illegal:0,fallback:0,timeouts:0,samples:0}};
      const actions=[];let guard=0;
      while(state.phase==='play'&&guard++<800){
        const seat=state.awaiting.seat,isNew=seat%2===newTeam,b=metrics[isNew?'new':'old'];
        const obs=GD.observe.build(state,seat),start=performance.now();
        const decision=isNew?GD.ai.recommend(obs,{tier:'hard',...config.options}):old.recommend(obs,{tier:'hard',rng:GD.mulberry32((seed^seat^state.gen)>>>0)});
        b.times.push(performance.now()-start);
        const m=decision.metrics;b.fallback+=m?.fallback?1:0;b.timeouts+=m?.timedOut?1:0;
        b.samples+=m?.samples||0;b.rollouts=(b.rollouts||0)+(m?.rollouts||0);b.changed=(b.changed||0)+(m?.searchChanged?1:0);
        let r=GD.game.act(state,seat,decision.action==='pass'?null:decision.cards);
        if(!r.ok){
          b.illegal++;
          const fallback=state.trick.target?null:[state.hands[seat][0]];
          r=GD.game.act(state,seat,fallback);
          if(!r.ok)throw Error('unrecoverable illegal action: '+r.reason);
        }
        actions.push([seat,r.kind==='pass'?[]:decision.cards.map(c=>c.id)]);
      }
      if(state.phase!=='handEnd'||!GD.game.validateState(state))throw Error('unfinished/invalid seed '+seed);
      const ranks=state.finished.map((s,i)=>s%2===newTeam?i+1:null).filter(Boolean).sort();
      records.push({seed,swap,level,leader,newTeam,deal,order:state.finished.slice(),ranks,
        won:state.handResult.winTeam===newTeam,delta:(state.handResult.winTeam===newTeam?1:-1)*state.handResult.delta,
        metrics,actionHash:crypto.createHash('sha256').update(JSON.stringify(actions)).digest('hex'),actions});
    }
    parentPort?.postMessage({progress:2});
  }
  return records;
}
function summarize(records,config){
  const mean=a=>a.reduce((x,y)=>x+y,0)/(a.length||1);
  const distribution={},pairWins=[];
  for(const r of records){const k=r.ranks.join('-');distribution[k]=(distribution[k]||0)+1;}
  for(let i=0;i<records.length;i+=2)pairWins.push((Number(records[i].won)+Number(records[i+1].won))/2);
  const winRate=mean(pairWins),se=Math.sqrt(mean(pairWins.map(x=>(x-winRate)**2))/pairWins.length);
  const timing={};
  for(const side of ['new','old']){
    const buckets=records.map(r=>r.metrics[side]),times=buckets.flatMap(b=>b.times).sort((a,b)=>a-b);
    timing[side]={decisions:times.length,meanMs:mean(times),p50Ms:times[Math.floor(times.length*.5)],p95Ms:times[Math.floor(times.length*.95)],maxMs:Math.max(...times),
      illegal:buckets.reduce((s,b)=>s+b.illegal,0),fallback:buckets.reduce((s,b)=>s+b.fallback,0),timeouts:buckets.reduce((s,b)=>s+b.timeouts,0),
      samples:buckets.reduce((s,b)=>s+b.samples,0),rollouts:buckets.reduce((s,b)=>s+(b.rollouts||0),0),searchChanged:buckets.reduce((s,b)=>s+(b.changed||0),0)};
  }
  const files=['js/rules.js','js/ai.js','js/ai-memory.js','js/ai-search.js','js/ai-client.js','js/game.js','test/fixtures/ai-v1/ai.js','test/fixtures/ai-v1/rules.js'];
  if(config.baselineId==='v123')files.push('test/fixtures/ai-v123/ai.js','test/fixtures/ai-v123/ai-search.js');
  return {config,generatedAt:new Date().toISOString(),node:process.version,games:records.length,pairs:pairWins.length,winRate,
    pairedCI95:[Math.max(0,winRate-1.96*se),Math.min(1,winRate+1.96*se)],meanSignedUpgrade:mean(records.map(r=>r.delta)),
    teamRankDistribution:distribution,timing,hashes:Object.fromEntries(files.map(f=>[f,hash(f)]))};
}
async function main(){
  const segment=arg('segment','tuning'),pairs=Number(arg('pairs',segment==='holdout'?500:12));
  const startSeed=segment==='tactical-holdout'?9200001:segment==='tactical-tuning'?9100001:segment==='holdout'?8100001:7100001;
  const threads=Math.max(1,Math.min(4,Number(arg('threads',3))));
  const options={};
  for(const k of ['samples','budgetMs','maxPlies','maxCandidates'])if(arg(k,null)!==null)options[k]=Number(arg(k,0));
  if(arg('search','true')==='false')options.search=false;
  const baselineId=arg('baseline','v1');
  if(!['v1','v123'].includes(baselineId))throw Error('Unknown baseline');
  const config={segment,pairs,startSeed,options,threads,baselineId,baseline:baselineId==='v123'?'frozen 1.23.0 hard':'frozen pre-upgrade hard',rules:'current shared engine',unit:'single deal, two games per seed with teams swapped'};
  let completed=0;
  const jobs=Array.from({length:threads},(_,i)=>Array.from({length:pairs},(_,j)=>startSeed+j).filter((_,j)=>j%threads===i));
  const chunks=await Promise.all(jobs.map(seeds=>new Promise((resolve,reject)=>{
    const w=new Worker(__filename,{workerData:{seeds,options,baselineId}});
    w.on('message',m=>{if(m.progress){completed+=m.progress;if(completed%20===0)console.log(completed+'/'+pairs*2+' games');}else resolve(m.records);});
    w.on('error',reject);w.on('exit',code=>{if(code)reject(Error('evaluation worker exited '+code));});
  })));
  const records=chunks.flat().sort((a,b)=>a.seed-b.seed||Number(a.swap)-Number(b.swap));
  // Verify that paired games really used exactly the same physical deal.
  for(let i=0;i<records.length;i+=2)if(JSON.stringify(records[i].deal)!==JSON.stringify(records[i+1].deal))throw Error('unpaired deal');
  const report=summarize(records,config),out=path.join(__dirname,'ai-upgrade-'+segment);
  fs.writeFileSync(out+'.json',JSON.stringify(report,null,2)+'\n');
  fs.writeFileSync(out+'.jsonl',records.map(r=>JSON.stringify(r)).join('\n')+'\n');
  console.log(JSON.stringify(report,null,2));
}
if(isMainThread)main().catch(e=>{console.error(e);process.exitCode=1;});
else parentPort.postMessage({records:runPairs(workerData)});
