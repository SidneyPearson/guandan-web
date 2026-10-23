/* Real-deck follow scenes: spend bombs to close or intercept, retain them in quiet play.
 * GUANDAN_AI_ROOT=<frozen runtime root> node test/ai-bomb-timing.cjs
 */
'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const root=path.resolve(process.env.GUANDAN_AI_ROOT||path.join(__dirname,'..'));
global.window=global;
global.localStorage={getItem:()=>null,setItem(){},removeItem(){}};
for(const f of ['util','cards','rules','flow','ai','sound','stats','game'])require(path.join(root,'js',f+'.js'));
const GD=global.GD;
function scene(spec,{actor=1,owner=0,enemyN=15,ownerN=enemyN,targetSpec=[[14,2]]}={}) {
  const deck=GD.buildDeck();
  const take=items=>items.flatMap(([rank,n=1,suit])=>Array.from({length:n},()=>{
    const i=deck.findIndex(c=>c.rank===rank&&(!suit||c.suit===suit));
    assert(i>=0,'fixture cards exhausted');return deck.splice(i,1)[0];
  }));
  const own=take(spec),target=take(targetSpec),s=GD.game.newMatch('hard',{leader:owner,stratSeed:141});
  s.hands=[[],[],[],[]];s.hands[actor]=own;
  for(let seat=0;seat<4;seat++)if(seat!==actor)s.hands[seat]=(seat===owner?target:[]).concat(deck.splice(0,seat===owner?ownerN:enemyN));
  s.pile=deck;GD.game.beginHandPlay(s,owner);
  assert(GD.game.act(s,owner,target).ok);
  while(s.awaiting.seat!==actor)assert(GD.game.act(s,s.awaiting.seat,null).ok);
  assert(GD.game.validateState(s));return s;
}
function recommend(s,tier,actor=1,rng=()=>.5){
  const r=GD.ai.recommend(GD.observe.build(s,actor),{tier,rng,now:()=>0});
  assert(!r.metrics.fallback);return r;
}
function submit(s,r,actor=1){
  assert(GD.game.act(s,actor,r.cards||null).ok,'legal real-engine submission');
  assert(GD.game.validateState(s),'conserve all 108 cards');
}
let passed=0,failed=0;
function check(name,fn){try{fn();passed++;console.log('PASS '+name);}catch(e){failed++;console.error('FAIL '+name+': '+e.message);}}
for(const tier of ['normal','hard'])for(const actor of [1,3]){
  for(const [name,spec,type]of [
    ['ordinary bomb and single',[[6,4],[3,1]],'bomb'],
    ['ordinary bomb and full house',[[6,4],[5,3],[9,2]],'bomb'],
    ['wildcard bomb and pair',[[6,3],[2,1,'H'],[3,2]],'bomb'],
    ['four kings and pair',[[16,2],[17,2],[3,2]],'jokers'],
    ['straight flush and pair',[[3,1,'S'],[4,1,'S'],[5,1,'S'],[6,1,'S'],[7,1,'S'],[9,2]],'sflush'],
  ])check(`${tier}: seat ${actor} uses ${name} to set up the last play`,()=>{
    const s=scene(spec,{actor}),r=recommend(s,tier,actor);assert.equal(r.play?.type,type);
    submit(s,r,actor);assert(GD.rules.identify(s.hands[actor],2),'remaining hand is one legal play');
    assert.match(r.text,/一手|全部出完/);
  });
  check(`${tier}: seat ${actor} follows an ordinary pair instead of spending a bomb`,()=>{
    const s=scene([[6,4],[2,2,'S']],{actor}),r=recommend(s,tier,actor);
    assert.equal(r.play?.type,'pair');submit(s,r,actor);
  });
  check(`${tier}: seat ${actor} leaves the short partner in control`,()=>{
    const s=scene([[6,4],[3,1]],{actor,owner:actor^2,ownerN:2}),r=recommend(s,tier,actor);
    assert.equal(r.action,'pass');submit(s,r,actor);
  });
}
const loose=[[3,1,'D'],[5,1,'C'],[7,1,'H'],[9,1,'S'],[11,1,'D'],[13,1,'C'],[4,2,'H'],[8,2,'D'],[12,2,'C']];
for(const tier of ['easy','normal','hard'])for(const actor of [1,3]){
  check(`${tier}: seat ${actor} contests the player with three cards despite a fragmented hand`,()=>{
    const s=scene([[6,4],...loose],{actor,enemyN:3,targetSpec:[[14,3],[13,2]]});
    const r=recommend(s,tier,actor);assert.equal(r.play?.type,'bomb');submit(s,r,actor);
  });
  if(tier!=='easy')check(`${tier}: seat ${actor} retains a bomb with many loose cards and no endgame threat`,()=>{
    const s=scene([[6,4],...loose],{actor,targetSpec:[[14,3],[13,2]]}),r=recommend(s,tier,actor);
    assert.equal(r.action,'pass');submit(s,r,actor);
  });
}
check('hidden hand reassignment cannot change the bomb timing decision',()=>{
  const s=scene([[6,4],[3,1]]),signature=r=>JSON.stringify({action:r.action,ids:r.cards?.map(c=>c.id),score:r.score,text:r.text});
  const before=signature(recommend(s,'hard'));
  const hidden=[...s.hands[0],...s.hands[2],...s.hands[3]].reverse();
  for(const seat of [0,2,3])s.hands[seat]=hidden.splice(0,s.hands[seat].length);
  assert(GD.game.validateState(s));assert.equal(signature(recommend(s,'hard')),before);
});
console.log(`${passed} passed, ${failed} failed`);if(failed)process.exitCode=1;
