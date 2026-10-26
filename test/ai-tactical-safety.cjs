/* User regressions: five-card exit lanes and bomb-led hands with loose cards. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
let GD=require('./ai-runtime.cjs');
const baseline=process.env.GUANDAN_AI_BASELINE==='v123';
if(baseline){
  const vm=require('node:vm'),box={console,localStorage:{getItem:()=>null,setItem(){},removeItem(){}}};box.window=box;vm.createContext(box);
  for(const f of ['js/util.js','js/cards.js','js/rules.js','js/flow.js','test/fixtures/ai-v123/ai.js',
    'js/ai-memory.js','test/fixtures/ai-v123/ai-search.js','js/ai-client.js','js/game.js'])
    vm.runInContext(fs.readFileSync(path.resolve(__dirname,'..',f),'utf8'),box);
  GD=box.GD;
}
let passed=0,failed=0;const results=[];
function check(name,fn){try{fn();passed++;results.push({name,ok:true});}catch(e){failed++;results.push({name,ok:false,error:e.message});console.error('FAIL '+name+': '+e.message);}}
function scene(spec,{seat=2,nextN=5,otherN=12,level=2,target=null,owner=(seat+3)%4,hiddenSpec=null}={}){
  const pool=GD.buildDeck(),take=items=>items.flatMap(([rank,n=1,suit])=>Array.from({length:n},()=>{
    const at=pool.findIndex(c=>c.rank===rank&&(!suit||c.suit===suit));assert(at>=0);return pool.splice(at,1)[0];
  }));
  const own=take(spec),played=target?take(target):[],hidden=hiddenSpec?take(hiddenSpec):null;
  const s=GD.game.newPractice('hard',{leader:target?owner:seat,rand:GD.mulberry32(88),stratSeed:88});
  s.currentLevel=level;s.levels=[level,level];s.hands=[[],[],[],[]];s.hands[seat]=own;
  for(let p=0;p<4;p++)if(p!==seat)s.hands[p]=(p===owner?played:[]).concat((hidden||pool).splice(0,p===(seat+1)%4?nextN:otherN));
  if(hidden)assert.equal(hidden.length,0);
  s.pile=pool;GD.game.beginHandPlay(s,target?owner:seat);
  if(target){assert(GD.game.act(s,owner,played).ok);while(s.awaiting.seat!==seat)assert(GD.game.act(s,s.awaiting.seat,null).ok);}
  assert(GD.game.validateState(s));return s;
}
function recommend(s,opts={}){return GD.ai.recommend(GD.observe.build(s,s.awaiting.seat),{tier:'hard',now:()=>0,seed:3,samples:3,maxPlies:20,...opts});}
function submit(s,r){assert(GD.game.act(s,s.awaiting.seat,r.action==='pass'?null:r.cards).ok);assert(GD.game.validateState(s));}
for(const seat of [0,1,2,3])for(const tier of ['easy','normal','hard'])for(const search of [false,true])check(`${tier} search=${search} seat=${seat}: avoid low fullhouse into next enemy's five cards`,()=>{
  const s=scene([[3,3],[4,2],[8,1],[10,1]],{seat}),r=recommend(s,{tier,search,rng:()=>.1});
  assert.notEqual(r.play?.type,'fullhouse');assert.equal(r.play?.type,'single');submit(s,r);
});
for(const seat of [0,1,2,3])check('seat '+seat+': finish own fullhouse immediately against five-card enemy',()=>{
  const s=scene([[3,3],[4,2]],{seat}),r=recommend(s);assert.equal(r.reason,'goout');assert.equal(r.play.type,'fullhouse');submit(s,r);
});
for(const n of [2,3])for(const size of [4,5,6])for(const tier of ['easy','normal','hard'])check(`${n} bombs of ${size}, ${tier}: clear loose single without dismantling bombs`,()=>{
  const spec=[[7,size],[10,size],...(n===3?[[13,size]]:[]),[3,1],[5,1]];
  const s=scene(spec,{nextN:12,otherN:10}),r=recommend(s,{tier,rng:()=>0});
  assert.equal(r.play?.type,'single');assert([3,5].includes(r.cards[0].rank));submit(s,r);
});
for(const seed of [1,2,3,5,8,13,21,34])check('search seed '+seed+': preserve two bombs and clear a loose single',()=>{
  const s=scene([[7,5],[10,5],[3,1],[5,1]],{nextN:12}),obs=GD.observe.build(s,2);
  const r=recommend(s,{seed});assert.equal(r.play.type,'single');assert([3,5].includes(r.cards[0].rank));
  const cards=GD.aiSearch.policy(obs,new Map()),p=GD.rules.resolveSubmission(cards,null,2).play;
  assert.equal(p.type,'single');assert([3,5].includes(p.cards[0].rank));
});
for(const style of ['natural','two-flushes','three-flushes'])check(style+': clear both loose cards then use only intact bombs until finishing',()=>{
  const groups=style==='natural'?[[7,4],[10,4]]:['S','D','C'].slice(0,style==='two-flushes'?2:3)
    .flatMap(suit=>Array.from({length:5},(_,i)=>[3+i,1,suit]));
  const s=scene(groups.concat([[12,1,'H'],[14,1,'H']]),{nextN:12,otherN:10});let turns=0;
  while(s.hands[2].length&&turns<8){
    const r=recommend(s);if(turns<2){assert.equal(r.play.type,'single');assert.equal(r.cards[0].suit,'H');assert([12,14].includes(r.cards[0].rank));}
    else assert(GD.rules.isBombType(r.play));
    submit(s,r);turns++;
    if(s.hands[2].length){let guard=0;while(s.awaiting.seat!==2&&guard++<4)assert(GD.game.act(s,s.awaiting.seat,null).ok);assert.equal(s.awaiting.kind,'lead');}
  }
  assert.equal(s.hands[2].length,0);assert(GD.game.validateState(s));
});
for(const n of [2,3])for(const low of [3,8])for(const search of [false,true])check(`${n} straight flushes at ${low}, search=${search}: retain whole flushes and clear spare hearts`,()=>{
  const spec=['S','D','C'].slice(0,n).flatMap(suit=>Array.from({length:5},(_,i)=>[low+i,1,suit])).concat([[12,1,'H'],[14,1,'H']]);
  const s=scene(spec,{nextN:12,otherN:10}),obs=GD.observe.build(s,2),r=recommend(s,{search});
  assert.equal(r.play.type,'single');assert.equal(r.cards[0].suit,'H');
  const simulated=GD.aiSearch.policy(obs,new Map());assert.equal(simulated.length,1);assert.equal(simulated[0].suit,'H');submit(s,r);
});
for(const wilds of [1,2])for(const tier of ['easy','normal','hard'])check(`${tier}: preserve a wildcard bomb and a natural bomb while clearing singles`,()=>{
  const s=scene([[7,4-wilds],[2,wilds,'H'],[10,4],[3,1],[13,1]],{nextN:12}),r=recommend(s,{tier,rng:()=>0});
  assert.equal(r.play.type,'single');assert([3,13].includes(r.cards[0].rank));submit(s,r);
});
for(const tier of ['easy','normal','hard'])check(tier+': immediate single threat overrides loose-first plan, spend an intact bomb',()=>{
  const s=scene([[7,4],[10,4],[3,1]],{nextN:1}),r=recommend(s,{tier,rng:()=>0});
  assert(GD.rules.isBombType(r.play));assert.equal(r.play.cards.length,4);submit(s,r);
});
check('publicly unbeatable fullhouse is allowed despite five-card enemy',()=>{
  const s=scene([[14,3],[4,2],[8,1]],{nextN:5,otherN:1,level:14,
    hiddenSpec:[3,5,7,9,11,12,13].map(r=>[r,1,'D'])});
  const obs=GD.observe.build(s,2);
  // Publicly exhausted deck: no same-type higher body, no five-card bomb or flush.
  const r=GD.ai.recommend(obs,{tier:'hard',search:false,now:()=>0});assert.equal(r.play.type,'fullhouse');
});
console.log(`${passed} tactical scenarios passed, ${failed} failed`);
fs.writeFileSync(path.join(__dirname,'ai-tactical-safety-results'+(baseline?'-v123':'')+'.json'),JSON.stringify({version:baseline?'1.23.0':'1.23.1',passed,failed,results},null,2)+'\n');
if(failed)process.exitCode=1;
