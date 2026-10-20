/* Public-information endgame defense, exercised through real 108-card game actions.
 * GUANDAN_AI_ROOT=<frozen runtime root> node test/ai-endgame-control.cjs
 */
'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const root=path.resolve(process.env.GUANDAN_AI_ROOT||path.join(__dirname,'..'));
global.window=global;
global.localStorage={getItem:()=>null,setItem(){},removeItem(){}};
for(const f of ['util','cards','rules','flow','ai','sound','stats','game'])require(path.join(root,'js',f+'.js'));
const GD=global.GD;
const loose=[[3,1,'D'],[5,1,'C'],[7,1,'H'],[9,1,'S'],[11,1,'D'],[13,1,'C'],[4,2,'H'],[8,2,'D'],[12,2,'C']];
const kings=[[16,2],[17,2],...loose];
const bomb=[[6,4],...loose];
const flush=[[3,1,'S'],[4,1,'S'],[5,1,'S'],[6,1,'S'],[7,1,'S'],[9,1,'D'],[11,1,'C'],[13,1,'H'],[8,2,'H'],[10,2,'D'],[12,2,'C'],[14,2,'H']];
function scene(spec,targetSpec=[],{actor=0,owner=3,ownerN=2,otherN=15,partnerN=15,lead=false,counts={}}={}){
  const deck=GD.buildDeck();
  const take=items=>items.flatMap(([rank,n=1,suit])=>Array.from({length:n},()=>{
    const i=deck.findIndex(c=>c.rank===rank&&(!suit||c.suit===suit));
    assert(i>=0,'fixture cards exhausted');return deck.splice(i,1)[0];
  }));
  const own=take(spec),target=lead?[]:take(targetSpec);
  const state=GD.game.newPractice('normal',{leader:lead?actor:owner,rand:GD.mulberry32(166)});
  state.hands=[[],[],[],[]];state.hands[actor]=own;
  for(let seat=0;seat<4;seat++)if(seat!==actor){
    const n=counts[seat]??(seat===owner?ownerN:seat===(actor^2)?partnerN:otherN);
    state.hands[seat]=(seat===owner?target:[]).concat(deck.splice(0,n));
  }
  state.pile=deck;GD.game.beginHandPlay(state,lead?actor:owner);
  if(!lead){
    assert(GD.game.act(state,owner,target).ok);
    while(state.awaiting.seat!==actor)assert(GD.game.act(state,state.awaiting.seat,null).ok);
  }
  assert(GD.game.validateState(state),'fixture conserves 108 cards');return state;
}
function recommend(state,tier,actor=0,rng=()=>.5){
  const r=GD.ai.recommend(GD.observe.build(state,actor),{tier,rng,now:()=>0});
  assert(!r.metrics.fallback,'no emergency fallback');return r;
}
function choose(state,tier,actor=0,rng){
  const r=recommend(state,tier,actor,rng);
  assert(GD.game.act(state,actor,r.action==='pass'?null:r.cards).ok,'legal engine submission');
  assert(GD.game.validateState(state),'action conserves 108 cards');return r;
}
let passed=0,failed=0;
function check(name,fn){try{fn();passed++;console.log('PASS '+name);}catch(e){failed++;console.error('FAIL '+name+': '+e.message);}}
for(const tier of ['easy','normal','hard']){
  for(const actor of [0,1,2,3])for(const n of [1,2])check(`${tier}: seat ${actor} uses four kings against enemy with ${n} cards`,()=>{
    const s=scene(kings,[[14,3],[13,2]],{actor,owner:(actor+3)%4,ownerN:n});
    const r=choose(s,tier,actor);assert.equal(r.play?.type,'jokers');
  });
  for(const size of [4,5,6,7,8])check(tier+': '+size+'-card bomb interrupts an enemy with one card',()=>{
    const r=choose(scene([[6,size],...loose],[[14,3],[13,2]],{ownerN:1}),tier);
    assert.equal(r.play?.type,'bomb');assert(r.play.size>=4&&r.play.size<=size);
  });
  check(tier+': lead bomb before vulnerable final pair',()=>{
    const s=scene([[6,4],[3,2]],[],{lead:true,ownerN:2});const r=choose(s,tier);
    assert.equal(r.play?.type,'bomb');assert.equal(GD.rules.identify(s.hands[0],2).type,'pair');
  });
  check(tier+': straight flush intercepts enemy with two cards',()=>{
    assert.equal(choose(scene(flush,[[17,2]]),tier).play?.type,'sflush');
  });
  check(tier+': intercept low partner lead before upcoming enemy can empty a single',()=>{
    const s=scene(bomb,[[14,1]],{owner:2,ownerN:2,counts:{1:1,3:15}});
    assert(s.trick.pending.includes(1));const r=choose(s,tier);assert.equal(r.play?.type,'bomb');
  });
  check(tier+': stop a finished enemy from handing the next lead to its short partner',()=>{
    const s=scene(kings,[[14,3],[13,2]],{owner:3,ownerN:0,counts:{1:2}});
    assert.equal(s.trick.floorSeat,1);assert.equal(choose(s,tier).play?.type,'jokers');
  });
  for(const actor of [0,1,2,3])for(const [name,spec,type]of [['four kings',[[16,2],[17,2],[3,1]],'jokers'],['ordinary bomb',[[6,4],[3,1]],'bomb']]){
    check(tier+': seat '+actor+' leads '+name+' before vulnerable final single',()=>{
      const s=scene(spec,[],{lead:true,actor,owner:(actor+3)%4,ownerN:1});const r=choose(s,tier,actor);
      assert.equal(r.play?.type,type);assert.equal(s.hands[actor].length,1);
      assert.equal(s.hands[actor][0].rank,3);assert.equal(r.reason,'control-finish');
    });
  }
  check(tier+': use ordinary ace to intercept instead of spending a bomb',()=>{
    const s=scene([[6,4],[14,1],...loose],[[13,1]],{ownerN:1});
    const r=choose(s,tier);assert.equal(r.play?.type,'single');assert.equal(r.play.value,14);
  });
  check(tier+': keep a straight flush when a spare ace can intercept a single',()=>{
    const s=scene([[3,1,'S'],[4,1,'S'],[5,1,'S'],[6,1,'S'],[7,1,'S'],[14,1]],[[3,1,'D']],{ownerN:1});
    const r=choose(s,tier);assert.equal(r.play?.type,'single');assert.equal(r.play.value,14);
  });
  check(tier+': keep bomb and level triple when a spare ace can intercept',()=>{
    const s=scene([[14,1],[2,2,'S'],[2,1,'D'],[3,4]],[[3,1,'D']],{ownerN:2});
    const r=choose(s,tier);assert.equal(r.play?.type,'single');assert.equal(r.play.value,14);
  });
  check(tier+': immediate legal finish always wins over defense',()=>{
    const s=scene([[14,1]],[[13,1]],{ownerN:1});const r=choose(s,tier,0,()=>0);
    assert.equal(r.reason,'goout');assert.equal(s.hands[0].length,0);
  });
  check(tier+': no legal beat still passes safely',()=>{
    assert.equal(choose(scene(bomb,[[16,2],[17,2]],{ownerN:1}),tier).action,'pass');
  });
}
for(const tier of ['normal','hard']){
  for(const n of [3,5])check(`${tier}: ordinary bomb contests enemy control with ${n} cards`,()=>{
    const r=choose(scene([[3,4],...loose.filter(c=>c[0]!==3)],[[14,2]],{ownerN:n}),tier);assert.equal(r.play?.type,'bomb');
  });
  check(tier+': four kings contest a three-card endgame',()=>{
    assert.equal(choose(scene(kings,[[14,3],[13,2]],{ownerN:3}),tier).play?.type,'jokers');
  });
  check(tier+': pass a safe partner pair when enemy has one card',()=>{
    assert.equal(choose(scene(bomb,[[14,2]],{owner:2,ownerN:2,counts:{1:1,3:15}}),tier).action,'pass');
  });
  check(tier+': let partner keep an unbeatable big joker',()=>{
    assert.equal(choose(scene(bomb,[[17,1]],{owner:2,ownerN:2,counts:{1:1,3:15}}),tier).action,'pass');
  });
  check(tier+': do not cover partner just because an enemy already passed with one card',()=>{
    const s=scene(bomb,[[14,1]],{owner:2,ownerN:2,counts:{1:15,3:1}});
    assert(!s.trick.pending.includes(3));assert.equal(choose(s,tier).action,'pass');
  });
  check(tier+': a final pair is safe to lead against a one-card enemy',()=>{
    assert.equal(choose(scene([[6,4],[3,2]],[],{lead:true,ownerN:1}),tier).play?.type,'pair');
  });
  check(tier+': an unbeatable last big joker needs no bomb first',()=>{
    const r=choose(scene([[6,4],[17,1]],[],{lead:true,ownerN:1}),tier);
    assert.equal(r.play?.type,'single');assert.equal(r.play.value,17);
  });
  check(tier+': quiet opponents do not force four kings out',()=>{
    assert.equal(choose(scene(kings,[[14,3],[13,2]],{ownerN:15}),tier).action,'pass');
  });
}
check('easy randomness cannot undo critical defense or bomb-first closing',()=>{
  for(const value of [0,.1,.2,.34,.5,.9,.99]){
    assert.equal(choose(scene(kings,[[14,3],[13,2]],{ownerN:1}),'easy',0,()=>value).play?.type,'jokers');
    assert.equal(choose(scene([[6,4],[3,1]],[],{lead:true,ownerN:1}),'easy',0,()=>value).play?.type,'bomb');
  }
});
check('computer and autopilot use the same endgame policy for the match difficulty',()=>{
  for(const tier of ['easy','normal','hard']){
    const s=scene(kings,[[14,3],[13,2]],{ownerN:1});s.difficulty=tier;
    assert.equal(GD.ai.decide(s,0).play?.type,'jokers');s.autoPilot=true;
    assert.equal(GD.ai.decide(s,0).play?.type,'jokers');
  }
});
check('reassigning every hidden hand cannot change endgame defense',()=>{
  const s=scene(kings,[[14,3],[13,2]],{ownerN:1});
  const signature=r=>JSON.stringify({action:r.action,ids:r.cards?.map(c=>c.id),score:r.score,text:r.text});
  for(const tier of ['easy','normal','hard']){
    const before=recommend(s,tier),counts=s.hands.map(h=>h.length),hidden=s.hands.slice(1).flat().reverse();
    for(let seat=1;seat<4;seat++)s.hands[seat]=hidden.splice(0,counts[seat]);
    assert(GD.game.validateState(s));assert.equal(signature(recommend(s,tier)),signature(before));
  }
});
console.log(`${passed} passed, ${failed} failed`);if(failed)process.exitCode=1;
