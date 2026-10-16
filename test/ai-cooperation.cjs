/* Regression scenes use real cards and engine actions, including the autopilot entry.
 * node test/ai-cooperation.cjs
 * GUANDAN_AI_ROOT=<frozen runtime root> node test/ai-cooperation.cjs  (verify old failures)
 */
"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const root = path.resolve(process.env.GUANDAN_AI_ROOT || path.join(__dirname,".."));
global.window = global;
const memory = new Map();
global.localStorage = {getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,String(v)),removeItem:k=>memory.delete(k)};
for (const f of ["util.js","cards.js","rules.js","flow.js","ai.js","sound.js","stats.js","game.js"]) require(path.join(root,"js",f));
const GD = global.GD;
function scene(ownSpec, targetSpec, {partnerN=20, targetSeat=2, level=2}={}) {
  const deck = GD.buildDeck();
  const take = specs => specs.flatMap(([rank,suit,n=1])=>Array.from({length:n},()=>{
    const i=deck.findIndex(c=>c.rank===rank && c.suit===suit);
    assert(i>=0,"fixture card exhausted"); return deck.splice(i,1)[0];
  }));
  const own=take(ownSpec), target=take(targetSpec);
  const state=GD.game.newMatch("hard",{leader:targetSeat,rand:GD.mulberry32(88),stratSeed:88});
  state.currentLevel=level;state.levels=[level,2];
  state.hands=[own,[],[],[]];
  for(let seat=1;seat<4;seat++) {
    const n=seat===2?partnerN:24;
    state.hands[seat]=(seat===targetSeat?target:[]).concat(deck.splice(0,n));
  }
  state.pile=deck;
  GD.game.beginHandPlay(state,targetSeat);
  assert(GD.game.act(state,targetSeat,target).ok);
  while(state.awaiting.seat!==0) assert(GD.game.act(state,state.awaiting.seat,null).ok);
  assert(GD.game.validateState(state),"scene must conserve all 108 cards");
  return state;
}
const straight=[[4,"S"],[5,"D"],[6,"C"],[7,"S"],[8,"D"]];
const spare=straight.concat([[11,"H"],[13,"C"]]);
let passed=0,failed=0;
function check(name,fn) {try{fn();passed++;console.log("PASS "+name);}catch(e){failed++;console.error("FAIL "+name+": "+e.message);}}
function choose(state,tier) {
  const r=GD.ai.recommend(GD.observe.build(state,0),{tier,rng:()=>.5,now:()=>0});
  assert(!r.metrics.fallback);
  if(r.action==="play") assert(GD.rules.resolveSubmission(r.cards,state.trick.target,state.currentLevel).ok);
  return r;
}
for(const tier of ["normal","hard"]) {
  check(tier+": unload spare J on partner's 3 without breaking straight",()=>{
    const s=scene(spare,[[3,"D"]]); const r=choose(s,tier);
    assert.equal(r.action,"play");assert.equal(r.cards.length,1);assert.equal(r.cards[0].rank,11);
    assert(GD.game.act(s,0,r.cards).ok);assert(GD.game.validateState(s));
    assert.equal(GD.rules.identify(s.hands[0].filter(c=>c.rank<=8),2).type,"straight");
  });
  for(const partnerN of [1,2]) check(tier+": let partner with "+partnerN+" cards keep control",()=>{
    const r=choose(scene(spare,[[3,"D"]],{partnerN}),tier);assert.equal(r.action,"pass");
  });
  check(tier+": do not break a straight or spend an ace to cover partner",()=>{
    assert.equal(choose(scene(straight.concat([[14,"C"]]),[[3,"D"]]),tier).action,"pass");
  });
  check(tier+": finished partner passes the next lead to this seat",()=>{
    const s=scene(spare,[[3,"D"]],{partnerN:0});
    assert.equal(s.awaiting.kind,"lead");assert.equal(s.trick.target,null);
    assert.equal(choose(s,tier).action,"play");
  });
  check(tier+": spare pair uses alternate physical cards and preserves straight flush",()=>{
    const own=[[3,"S"],[4,"S"],[5,"S"],[6,"S"],[7,"S"],[7,"H"],[7,"D"]];
    const s=scene(own,[[6,"H"],[6,"D"]],{targetSeat:1});const r=choose(s,tier);
    assert.equal(r.action,"play");assert.equal(r.play.type,"pair");assert(r.cards.every(c=>c.rank===7 && c.suit!=="S"));
    assert(GD.game.act(s,0,r.cards).ok);assert(GD.game.validateState(s));
    assert.equal(GD.rules.identify(s.hands[0],2).type,"sflush");
  });
  check(tier+": finish own hand even when partner has a short hand",()=>{
    const r=choose(scene([[14,"S"]],[[13,"D"]],{partnerN:1}),tier);
    assert.equal(r.action,"play");assert.equal(r.reason,"goout");
  });
}
check("autopilot decide entry follows the same cooperation policy",()=>{
  const s=scene(spare,[[3,"D"]]);s.autoPilot=true;
  const r=GD.ai.decide(s,0,{tier:"hard"});assert(!r.pass);assert.equal(r.cards[0].rank,11);
});
check("hidden card reassignment cannot change a recommendation",()=>{
  const s=scene(spare,[[3,"D"]]);const a=choose(s,"hard");
  const counts=s.hands.map(h=>h.length),hidden=s.hands.slice(1).flat().reverse();
  for(let seat=1;seat<4;seat++)s.hands[seat]=hidden.splice(0,counts[seat]);
  assert(GD.game.validateState(s));const b=choose(s,"hard");
  const signature=r=>JSON.stringify({action:r.action,ids:r.cards?.map(c=>c.id),reason:r.reason,score:r.score});
  assert.equal(signature(a),signature(b));
});
console.log(`${passed} passed, ${failed} failed`);if(failed)process.exitCode=1;
