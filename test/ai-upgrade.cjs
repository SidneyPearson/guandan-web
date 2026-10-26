'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
let writes=0;
global.localStorage={getItem:()=>null,setItem(){writes++;},removeItem(){}};
const GD=require('./ai-runtime.cjs');
let passed=0,failed=0;const cases=[];
function check(name,fn){try{fn();passed++;cases.push({name,ok:true});}catch(e){failed++;cases.push({name,ok:false,error:e.stack});console.error('FAIL '+name+'\n'+e.stack);}}
function cards(spec){const d=GD.buildDeck();return spec.flatMap(([r,n=1,suit])=>Array.from({length:n},()=>{
  const i=d.findIndex(c=>c.rank===r&&(!suit||c.suit===suit));assert(i>=0);return d.splice(i,1)[0];
}));}
const identity=p=>p.type+'|'+p.value+'|'+p.cards.map(c=>c.id).sort((a,b)=>a-b).join(',');
function oracle(hand,level){const expected=new Set();for(let mask=1;mask<(1<<hand.length);mask++){
  const subset=hand.filter((_,i)=>mask&(1<<i));for(const p of GD.rules.analyze(subset,level))expected.add(identity(p));
}return expected;}
function scene(ownSpec,targetSpec=[],{seat=0,owner=(seat+3)%4,partnerN=12,ownerN=12,otherN=12,level=2,lead=false}={}){
  const deck=GD.buildDeck(),take=spec=>spec.flatMap(([r,n=1,suit])=>Array.from({length:n},()=>{
    const i=deck.findIndex(c=>c.rank===r&&(!suit||c.suit===suit));assert(i>=0);return deck.splice(i,1)[0];
  }));
  const own=take(ownSpec),target=take(targetSpec);
  const s=GD.game.newPractice('hard',{leader:lead?seat:owner,rand:GD.mulberry32(91)});
  s.currentLevel=level;s.levels=[level,level];s.hands=[[],[],[],[]];s.hands[seat]=own;
  for(let p=0;p<4;p++)if(p!==seat){const n=p===owner?ownerN:p===(seat^2)?partnerN:otherN;s.hands[p]=(p===owner?target:[]).concat(deck.splice(0,n));}
  s.pile=deck;s.finished=[];GD.game.beginHandPlay(s,lead?seat:owner);
  if(!lead){assert(GD.game.act(s,owner,target).ok);while(s.awaiting.seat!==seat)assert(GD.game.act(s,s.awaiting.seat,null).ok);}
  assert(GD.game.validateState(s));return s;
}
function rec(s,seat=0,opts={}){return GD.ai.recommend(GD.observe.build(s,seat),{tier:'hard',samples:3,maxPlies:24,seed:39,now:()=>0,...opts});}
function legal(s,r,seat=s.awaiting.seat){assert(GD.game.act(s,seat,r.action==='pass'?null:r.cards).ok);assert(GD.game.validateState(s));}

for(let level=2;level<=14;level++){
  const t=level===7?8:7,p=level===9?10:9;
  check('complete subsets: level '+level,()=>{
    const hand=cards([[t,3],[p,2],[level,2,'H'],[16,1],[4,1,'D']]);
    const actual=GD.rules.enumerate(hand,level),expected=oracle(hand,level);
    assert.equal(actual.length,new Set(actual.map(identity)).size);assert.deepEqual(new Set(actual.map(identity)),expected);
  });
  check('optional wild substitution despite natural run: level '+level,()=>{
    const hand=cards([[3,1,'S'],[4,1,'D'],[5,1,'C'],[6,1,'S'],[7,1,'D'],[level,1,'H']]);
    const list=GD.rules.enumerate(hand,level),wild=hand.find(c=>GD.isWild(c,level));
    assert(list.some(p=>p.type==='straight'&&!p.cards.includes(wild)));
    assert(list.some(p=>p.type==='straight'&&p.cards.includes(wild)));
    assert.deepEqual(new Set(list.map(identity)),oracle(hand,level));
  });
  check('all physical pair choices keep suits: level '+level,()=>{
    const r=level===7?8:7,hand=cards([[r,2,'S'],[r,1,'H'],[r,1,'D']]);
    const pairs=GD.rules.enumerate(hand,level).filter(p=>p.type==='pair');
    assert.equal(pairs.length,6);assert(pairs.some(p=>p.cards.every(c=>c.suit!=='S')));
  });
  check('all bomb sizes and wildcard subsets: level '+level,()=>{
    const r=level===8?9:8,hand=cards([[r,6],[level,2,'H']]);
    const bombs=GD.rules.enumerate(hand,level).filter(p=>p.type==='bomb');
    for(let n=4;n<=8;n++)assert(bombs.some(p=>p.size===n));
    assert.deepEqual(new Set(GD.rules.enumerate(hand,level).map(identity)),oracle(hand,level));
  });
  check('wildcard never substitutes a joker: level '+level,()=>{
    const hand=cards([[level,2,'H'],[16,1],[17,1]]);
    assert(!GD.rules.enumerate(hand,level).some(p=>p.type==='pair'&&p.value>=16));
    const d=GD.ai.decompose(hand,level);for(const g of d.groups)if(g.type==='pair')assert(GD.rules.analyze(g.cards,level).length);
  });
  check('all fullhouse interpretations normalize on submission: level '+level,()=>{
    const hand=cards([[t,2],[p,2],[level,2,'H']]);
    for(const a of GD.rules.legalActions(hand,null,level)){
      const r=GD.rules.resolveSubmission(a.cards,null,level);assert(r.ok);assert.equal(identity(a.play),identity(r.play));
    }
  });
}
for(const [type,spec]of [
  ['straight',[[14,1,'S'],[2,1,'D'],[3,1,'C'],[4,1,'S'],[5,1,'D'],[10,1,'H']]],
  ['dpairs',[[14,2],[2,2],[3,2],[10,1,'H']]],
  ['steel',[[14,3],[2,3],[10,1,'H']]],
  ['sflush',[[14,1,'S'],[2,1,'S'],[3,1,'S'],[4,1,'S'],[5,1,'S'],[10,1,'H']]]
])check(type+': ace-low window matches every subset',()=>{
  const h=cards(spec),all=GD.rules.enumerate(h,10);assert(all.some(p=>p.type===type));assert.deepEqual(new Set(all.map(identity)),oracle(h,10));
});
check('ambiguous two-wild runs retain low and high declarations',()=>{
  const all=GD.rules.enumerate(cards([[5,1,'S'],[6,1,'D'],[7,1,'C'],[2,2,'H']]),2).filter(p=>p.type==='straight');
  for(const v of [7,8,9])assert(all.some(p=>p.value===v));
});
check('pass exists exactly when following',()=>{
  const h=cards([[3,1],[4,1]]),target=GD.rules.identify(cards([[2,1,'S']]),8);
  assert(!GD.rules.legalActions(h,null,8).some(a=>a.action==='pass'));
  assert.equal(GD.rules.legalActions(h,target,8).filter(a=>a.action==='pass').length,1);
});

for(const tier of ['normal','hard'])for(const seat of [0,1,2,3])for(const partnerN of [1,2])check(`${tier} seat ${seat}: protect partner with ${partnerN} cards`,()=>{
  const s=scene([[4,1,'S'],[5,1,'D'],[6,1,'C'],[7,1,'S'],[8,1,'D'],[11,1,'H'],[13,1,'C']],[[3,1,'D']],{seat,owner:seat^2,ownerN:partnerN});
  const r=rec(s,seat,{tier});assert.equal(r.action,'pass');legal(s,r,seat);
});
for(const seat of [0,1,2,3])for(const partnerN of [1,2])check(`seat ${seat}: feed a low ${partnerN===1?'single':'pair'} to short partner`,()=>{
  const own=partnerN===1?[[9,4],[7,3],[4,1]]:[[9,4],[4,2],[7,1],[11,1],[13,2]];
  const s=scene(own,[],{seat,lead:true,partnerN,otherN:12,ownerN:12});
  const r=rec(s,seat,{samples:0});assert.equal(r.play.type,partnerN===1?'single':'pair');
  assert.equal(r.play.value,4);assert.match(r.text,/帮助队友走牌/);legal(s,r,seat);
});
check('keep an efficient fullhouse route when feeding would break that group',()=>{
  const s=scene([[9,4],[7,3],[4,2],[11,1]],[],{lead:true,partnerN:2});
  const r=rec(s,0,{samples:0});assert.equal(r.play.type,'fullhouse');legal(s,r);
});
for(const tier of ['easy','normal','hard'])for(let n=4;n<=8;n++)check(tier+': bomb size '+n+' blocks one-card enemy',()=>{
  const s=scene([[6,n],[3,1],[5,1],[9,1],[11,1]],[[14,3],[13,2]],{ownerN:1});
  const r=rec(s,0,{tier});assert.equal(r.play?.type,'bomb');legal(s,r);
});
for(const tier of ['normal','hard'])for(const n of [1,2])check(tier+': finished opponent hands lead to dangerous partner '+n,()=>{
  const s=scene([[16,2],[17,2],[3,1],[6,1],[9,1]],[[14,3],[13,2]],{ownerN:0,otherN:n});
  assert.equal(s.trick.floorSeat,1);const r=rec(s,0,{tier});assert.equal(r.play?.type,'jokers');legal(s,r);
});
for(const n of [1,2])check('partner has finished: 接风 with opponent count '+n,()=>{
  const s=scene([[9,1],[13,1],[4,2]],[[17,1]],{owner:2,ownerN:0,otherN:n});
  assert.equal(s.awaiting.kind,'lead');assert.equal(s.awaiting.seat,0);const r=rec(s);assert.equal(r.action,'play');legal(s,r);
});
for(const n of [1,2])check('preserve straight flush when spare pair can cover '+n,()=>{
  const s=scene([[3,1,'S'],[4,1,'S'],[5,1,'S'],[6,1,'S'],[7,1,'S'],[7,1,'H'],[7,1,'D']],[[6,2]],{ownerN:12,partnerN:12});
  const r=rec(s);assert.equal(r.play.type,'pair');assert(r.cards.every(c=>c.suit!=='S'));legal(s,r);
});
for(const tier of ['easy','normal','hard'])check(tier+': go out before all strategic considerations',()=>{
  const s=scene([[14,1]],[[13,1]],{partnerN:1,ownerN:1});const r=rec(s,0,{tier});assert.equal(r.reason,'goout');legal(s,r);
});

for(let seed=1;seed<=8;seed++)for(let seat=0;seat<4;seat++)check('independent sampling conservation: seed '+seed+' seat '+seat,()=>{
  const s=GD.game.newMatch('hard',{rand:GD.mulberry32(seed),leader:seat,stratSeed:seed}),obs=GD.observe.build(s,seat),model=GD.aiMemory.build(obs);
  assert(model.valid);const h=GD.aiMemory.sample(obs,GD.mulberry32(seed+91),model);
  assert.deepEqual(h.map(x=>x.length),obs.counts);assert.deepEqual(h[seat],obs.hand);
  assert.equal(new Set(h.flat().map(c=>c.id)).size,108);
  assert.throws(()=>obs.hands[seat^1][0]);
});
check('public tribute is pinned and already-played tribute is excluded',()=>{
  const s=GD.game.newMatch('hard',{leader:0,rand:GD.mulberry32(192)}),obs=GD.observe.serialize(GD.observe.build(s,0));
  const id=obs.unknownIds[3];obs.tributeKnown=[[id,2]];
  for(let i=0;i<10;i++)assert(GD.aiMemory.sample(obs,GD.mulberry32(i)).at(2).some(c=>c.id===id));
  obs.seenIds.push(id);obs.counts[2]--;assert(!GD.aiMemory.sample(obs,GD.mulberry32(1)).flat().some(c=>c.id===id));
});
check('pass evidence is soft, and can retain high cards',()=>{
  const s=GD.game.newMatch('hard',{leader:0,rand:GD.mulberry32(71)}),obs=GD.observe.serialize(GD.observe.build(s,0));
  obs.log=[{kind:'play',seat:0,ids:[],play:{type:'single',size:1,value:2}},{kind:'pass',seat:1}];
  const model=GD.aiMemory.build(obs);assert(model.evidence.length);
  const h=GD.aiMemory.sample(obs,GD.mulberry32(4),model);assert(h[1].some(c=>GD.cardWeight(c,obs.level)>2));assert(GD.aiMemory.likelihood(h,model,obs.level)>0);
});
check('incomplete information disables simulation explicitly',()=>{
  const s=GD.game.newMatch('hard',{leader:0,rand:GD.mulberry32(2)}),obs=GD.observe.serialize(GD.observe.build(s,0));
  obs.counts[1]--;assert.equal(GD.aiMemory.sample(obs,GD.mulberry32(1)),null);
  const r=GD.ai.recommend(obs,{tier:'hard',now:()=>0});assert.equal(r.metrics.searchFallback,'incomplete-public-history');
});
check('serialization never touches sealed hands or includes hidden arrays',()=>{
  const s=GD.game.newMatch('hard',{leader:0}),obs=GD.observe.build(s,0),publicObs=GD.observe.serialize(obs);
  assert(!('hands'in publicObs));assert.doesNotThrow(()=>structuredClone(publicObs));
  assert.equal(publicObs.hand.length,27);assert.equal(publicObs.seenIds.length,0);
});
check('hidden-card permutation leaves sampled decision identical',()=>{
  const s=GD.game.newMatch('hard',{leader:0,rand:GD.mulberry32(132),stratSeed:888});
  const a=rec(s),pool=s.hands.slice(1).flat().reverse();for(let p=1;p<4;p++)s.hands[p]=pool.splice(0,27);
  const b=rec(s),sig=r=>JSON.stringify([r.action,r.cards?.map(c=>c.id),r.score,r.metrics.samples]);assert.equal(sig(a),sig(b));
});
check('search uses multiple independent worlds and completes full candidate batches',()=>{
  const s=GD.game.newMatch('hard',{leader:0,rand:GD.mulberry32(9),stratSeed:9}),r=rec(s,0,{samples:4,maxPlies:8});
  assert.equal(r.metrics.samples,4);assert.equal(r.metrics.rollouts,4*r.metrics.searchCandidates);assert(r.metrics.rolloutPlies>0);legal(s,r);
});
check('simulation cannot write saves or stats and shares finish transitions',()=>{
  const s=scene([[14,1]],[[13,1]],{ownerN:1}),obs=GD.observe.build(s,0),h=GD.aiMemory.sample(obs,GD.mulberry32(3)),sim=GD.simulation.create(obs,h);
  const count=writes;assert(GD.simulation.act(sim,0,obs.hand).ok);assert(sim.finished.includes(0));assert.equal(writes,count);
});
check('terminal simulation cannot write saves or record a real match result',()=>{
  const hands=[cards([[14,1]]),cards([[13,1]]),[],[]];
  const sim=GD.simulation.create({seat:0,level:2,levels:[2,2],finished:[2,3],target:null,targetSeat:null,floorSeat:0,pending:[]},hands);
  const before=writes,original=GD.stats;let recorded=0;
  GD.stats={recordHand(){recorded++;}};
  try{assert(GD.simulation.act(sim,0,hands[0]).ok);assert.equal(sim.phase,'handEnd');assert.equal(sim.handResult.order.length,4);assert.equal(writes,before);assert.equal(recorded,0);}
  finally{GD.stats=original;}
});
for(const limit of [0,1,3,10])check('timeout '+limit+' ms gives engine-valid fallback',()=>{
  const s=GD.game.newMatch('hard',{leader:0,rand:GD.mulberry32(3)});let ticks=0;
  const r=GD.ai.recommend(GD.observe.build(s,0),{tier:'hard',budgetMs:limit,now:()=>ticks++});assert(r.metrics.timedOut);legal(s,r);
});
check('configuration is shared across all seats and preserves overrides',()=>{
  GD.ai.configure({budgetMs:33,samples:2});for(const tier of ['easy','normal','hard'])assert.equal(GD.ai.getConfig(tier).budgetMs,33);
  GD.ai.configure({budgetMs:140,samples:8});
});
check('worker-result validation rejects borrowed, duplicate and impossible cards',()=>{
  const s=GD.game.newMatch('hard',{leader:0}),obs=GD.observe.build(s,0),c=obs.hand[0];
  assert.equal(GD.ai.validateDecision(obs,{action:'pass'}),null);
  assert.equal(GD.ai.validateDecision(obs,{action:'play',cards:[c,c]}),null);
  assert.equal(GD.ai.validateDecision(obs,{action:'play',cards:[s.hands[1][0]]}),null);
  assert(GD.ai.validateDecision(obs,{action:'play',cards:[c]}));
});
console.log(`${passed} targeted scenarios passed, ${failed} failed`);
fs.writeFileSync(path.join(__dirname,'ai-upgrade-scenarios.json'),JSON.stringify({passed,failed,cases},null,2)+'\n');
if(failed)process.exitCode=1;
