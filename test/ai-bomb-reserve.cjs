/* Real 108-card scenes: preserving control, valid interception and finishing exceptions.
 * GUANDAN_AI_ROOT=<frozen runtime root> node test/ai-bomb-reserve.cjs
 */
"use strict";
const assert=require('node:assert/strict'),path=require('node:path');
const root=path.resolve(process.env.GUANDAN_AI_ROOT||path.join(__dirname,'..'));
global.window=global;
const memory=new Map();
global.localStorage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,String(v)),removeItem:k=>memory.delete(k)};
for(const f of ['util.js','cards.js','rules.js','flow.js','ai.js','sound.js','stats.js','game.js'])require(path.join(root,'js',f));
const GD=global.GD;
function scene(spec,{opponentN=7,partnerN=20,targetSeat=3,lead=false}={}){
  const deck=GD.buildDeck();
  const take=items=>items.flatMap(([rank,n,suit])=>Array.from({length:n},()=>{
    const i=deck.findIndex(c=>c.rank===rank&&(!suit||c.suit===suit));
    assert(i>=0,'real fixture cards exhausted');return deck.splice(i,1)[0];
  }));
  const own=take(spec),target=lead?[]:take([[8,3],[5,2]]);
  const state=GD.game.newMatch('normal',{leader:lead?0:targetSeat,rand:GD.mulberry32(138),stratSeed:138});
  state.hands=[own,[],[],[]];
  for(let seat=1;seat<4;seat++){
    const n=seat===2?partnerN:opponentN;
    state.hands[seat]=(seat===targetSeat?target:[]).concat(deck.splice(0,n));
  }
  state.pile=deck;GD.game.beginHandPlay(state,lead?0:targetSeat);
  if(!lead){
    assert(GD.game.act(state,targetSeat,target).ok);
    while(state.awaiting.seat!==0)assert(GD.game.act(state,state.awaiting.seat,null).ok);
  }
  assert(GD.game.validateState(state),'scene conserves all 108 physical cards');return state;
}
const ordinary=n=>[[9,n],[12,2],[7,1],[11,1]];
function choose(state,tier='hard',rng=()=>.5){
  const r=GD.ai.recommend(GD.observe.build(state,0),{tier,rng,now:()=>0});
  assert(!r.metrics.fallback);
  const result=GD.game.act(state,0,r.action==='pass'?null:r.cards);
  assert(result.ok,'recommendation must submit through the real engine');
  assert(GD.game.validateState(state),'action conserves all cards');return r;
}
let passed=0,failed=0;
function check(name,fn){try{fn();passed++;console.log('PASS '+name);}catch(e){failed++;console.error('FAIL '+name+': '+e.message);}}
for(const tier of ['normal','hard']){
  for(const n of [4,5,6,7,8])check(tier+': do not split '+n+' nines into a full house to cover an ordinary opponent',()=>{
    const s=scene(ordinary(n)),r=choose(s,tier);
    assert.equal(r.action,'pass');assert.equal(s.hands[0].filter(c=>c.rank===9).length,n);
  });
  check(tier+': preserve a bomb completed by one wildcard',()=>{
    assert.equal(choose(scene([[9,3],[2,1,'H'],[12,2],[7,1],[11,1]]),tier).action,'pass');
  });
  check(tier+': preserve a bomb completed by two wildcards',()=>{
    assert.equal(choose(scene([[9,2],[2,2,'H'],[12,2],[7,1],[11,1]]),tier).action,'pass');
  });
  check(tier+': preserve four kings instead of attaching a joker pair',()=>{
    const s=scene([[9,3],[16,2],[17,2],[7,1],[11,1]]),r=choose(s,tier);
    assert.equal(r.action,'pass');assert.equal(s.hands[0].filter(c=>c.rank>=16).length,4);
  });
  check(tier+': use a separate triple and pair when they can beat safely',()=>{
    const s=scene([[9,5],[10,3],[12,2]],{opponentN:24}),r=choose(s,tier);
    assert.equal(r.action,'play');assert.equal(r.play.type,'fullhouse');assert.equal(r.play.value,10);
    assert(!r.cards.some(c=>c.rank===9));assert.equal(s.hands[0].filter(c=>c.rank===9).length,5);
  });
  check(tier+': a shared wildcard can stay with another triple instead of locking both triples',()=>{
    const s=scene([[9,3],[10,3],[2,1,'H'],[12,2]],{opponentN:24}),r=choose(s,tier);
    assert.equal(r.action,'play');assert.equal(r.play.type,'fullhouse');assert.equal(r.play.value,9);
    assert.equal(GD.rules.identify(s.hands[0],2).type,'bomb');
  });
  check(tier+': intercept an opponent with one card by playing the intact bomb',()=>{
    const r=choose(scene(ordinary(4),{opponentN:1}),tier);
    assert.equal(r.action,'play');assert.equal(r.play.type,'bomb');assert.equal(r.play.size,4);
  });
  check(tier+': do not dismantle a bomb on an ordinary lead',()=>{
    const r=choose(scene([[9,5],[12,2]],{lead:true}),tier);
    assert.equal(r.play.type,'pair');assert(r.cards.every(c=>c.rank===12));
  });
  check(tier+': keep the wildcard in a complete final group for a short two-play finish',()=>{
    const s=scene([[3,3],[4,2],[6,1],[2,1,'H']],{lead:true}),r=choose(s,tier);
    assert(['fullhouse','pair'].includes(r.play.type));
    assert(!r.cards.some(c=>GD.isWild(c,2)));
    assert.equal(GD.ai.minGroups(s.hands[0],2),1);
  });
  check(tier+': do not spend or split a bomb to cover a partner with one card',()=>{
    const r=choose(scene(ordinary(5),{targetSeat:2,partnerN:1,opponentN:24}),tier);
    assert.equal(r.action,'pass');
  });
}
for(const tier of ['easy','normal','hard'])check(tier+': empty the hand even when the wildcard could have formed a bomb',()=>{
  const s=scene([[9,3],[2,1,'H'],[12,1]]),r=choose(s,tier,()=>0);
  assert.equal(r.reason,'goout');assert.equal(r.play.type,'fullhouse');assert.equal(s.hands[0].length,0);
});
check('easy random choices cannot override an immediate finish on a lead',()=>{
  const s=scene([[9,3],[2,1,'H'],[12,1]],{lead:true}),r=choose(s,'easy',()=>0);
  assert.equal(r.reason,'goout');assert.equal(s.hands[0].length,0);
});
check('easy randomness never turns a quiet pass into a bomb-breaking full house',()=>{
  for(const value of [0,.1,.2,.34,.5,.9,.99]){
    const r=choose(scene(ordinary(5)),'easy',()=>value);
    assert(r.action==='pass'||GD.rules.isBombType(r.play));
  }
});
check('autopilot and computer adapter share the preservation policy',()=>{
  for(const tier of ['normal','hard']){
    const s=scene(ordinary(5));s.difficulty=tier;
    assert(GD.ai.decide(s,0).pass);s.autoPilot=true;
    assert(GD.ai.decide(s,0,{tier}).pass);
  }
});
check('reassigning hidden opponents cards cannot change the answer',()=>{
  const s=scene(ordinary(5)),obs=GD.observe.build(s,0),a=GD.ai.recommend(obs,{tier:'hard',rng:()=>.5,now:()=>0});
  const counts=s.hands.map(h=>h.length),hidden=s.hands.slice(1).flat().reverse();
  for(let seat=1;seat<4;seat++)s.hands[seat]=hidden.splice(0,counts[seat]);
  assert(GD.game.validateState(s));const b=GD.ai.recommend(GD.observe.build(s,0),{tier:'hard',rng:()=>.5,now:()=>0});
  assert.equal(a.action,b.action);assert.equal(a.score,b.score);assert.equal(a.text,b.text);
});
console.log(passed+' passed, '+failed+' failed');if(failed)process.exitCode=1;
