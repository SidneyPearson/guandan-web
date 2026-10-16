/* Same deal, swapped teams, current AI versus a frozen current-generation baseline.
 * node test/eval-ai-structure.cjs <baseline directory containing js/> tuning|holdout [pairs] [normal|hard]
 * Use tuning seeds for changes; freeze parameters before running the disjoint holdout.
 * A fixed clock removes scheduler noise from strength comparisons. Node/state caps remain
 * enabled; real deadline behavior is checked separately by the regression suite.
 */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const baseline = path.resolve(process.argv[2] || path.join(__dirname, "ai-structure-evidence/baseline"));
const segment = process.argv[3] || "tuning";
assert(["tuning", "holdout"].includes(segment));
const pairs = Number(process.argv[4] || (segment === "holdout" ? 200 : 32));
const tier = process.argv[5] || "hard";
assert(["normal", "hard"].includes(tier));
assert(Number.isInteger(pairs) && pairs > 0 && pairs <= 1000);
const seedBase = segment === "tuning" ? 716001 : 10261001;
const hash = (dir, f) => crypto.createHash("sha256").update(fs.readFileSync(path.join(dir, "js", f))).digest("hex");
function load(dir) {
  const mem = new Map();
  const box = { console, setTimeout, clearTimeout,
    localStorage: { getItem: k => mem.get(k) ?? null, setItem: (k,v) => mem.set(k,String(v)), removeItem: k => mem.delete(k) } };
  box.window = box;
  vm.createContext(box);
  for (const f of ["util.js", "cards.js", "rules.js", "flow.js", "ai.js", "sound.js", "stats.js", "game.js"]) {
    vm.runInContext(fs.readFileSync(path.join(dir, "js", f), "utf8"), box, {filename: dir + "/js/" + f});
  }
  return box.GD;
}
for (const f of ["cards.js", "rules.js", "flow.js", "game.js"]) assert.equal(hash(root, f), hash(baseline, f), f + " rules/engine changed");
const manifestFile = path.join(baseline, "manifest.json");
if (fs.existsSync(manifestFile)) {
  for (const [f,h] of Object.entries(JSON.parse(fs.readFileSync(manifestFile)).hashes)) assert.equal(hash(baseline, f), h, "baseline altered: " + f);
}
const current = load(root), old = load(baseline), policies = {current, baseline:old};
const buckets = Object.fromEntries(Object.keys(policies).map(k => [k,{decisions:0, illegal:0, fallback:0, timedOut:0, times:[]} ]));
const records = [];
const clock = () => 0;
for (let i = 0; i < pairs; i++) {
  const seed = seedBase + i;
  for (let swap = 0; swap < 2; swap++) {
    const ownTeam = swap, seatPolicies = swap ? ["baseline","current","baseline","current"] : ["current","baseline","current","baseline"];
    const state = current.game.newMatch(tier, {rand:current.mulberry32(seed), leader:seed%4, startLevel:2+seed%13, stratSeed:seed});
    let actions = 0;
    while (state.phase === "play" && actions++ < 800) {
      const seat = state.awaiting.seat, name = seatPolicies[seat], G = policies[name], b = buckets[name];
      const obs = current.observe.build(state, seat); // sealed opponents: only own hand and public information
      const rng = G.mulberry32((seed ^ Math.imul(state.gen+1,7919) ^ Math.imul(seat+1,104729)) >>> 0);
      const t0 = process.hrtime.bigint();
      const r = G.ai.recommend(obs, {tier, rng, now:clock});
      b.times.push(Number(process.hrtime.bigint()-t0)/1e6); b.decisions++;
      b.fallback += Number(r.metrics.fallback); b.timedOut += Number(r.metrics.timedOut);
      const result = current.game.act(state,seat,r.action === "pass" ? null : r.cards.map(c=>({id:c.id})));
      if (!result.ok) { b.illegal++; throw Error(`illegal seed=${seed} swap=${swap} seat=${seat}: ${result.reason}`); }
    }
    assert.equal(state.phase,"handEnd", "unfinished seed="+seed);
    assert(current.game.validateState(state), "invalid final state seed="+seed);
    const hr = state.handResult;
    records.push({seed, swap, win:hr.winTeam===ownTeam, delta:hr.delta*(hr.winTeam===ownTeam?1:-1), order:Array.from(hr.order), actions});
  }
  if ((i+1)%8===0 || i+1===pairs) console.log(`${segment} ${tier}: ${i+1}/${pairs} pairs`);
}
const mean = xs => xs.reduce((s,x)=>s+x,0)/xs.length;
const pairWins = Array.from({length:pairs},(_,i)=>(Number(records[2*i].win)+Number(records[2*i+1].win))/2);
const rate = mean(pairWins), se = Math.sqrt(mean(pairWins.map(x=>(x-rate)**2))/pairs);
for (const b of Object.values(buckets)) {
  b.times.sort((a,z)=>a-z);
  b.timeMs = {p50:b.times[Math.floor(b.times.length*.5)], p95:b.times[Math.floor(b.times.length*.95)], max:b.times.at(-1)};
  delete b.times;
}
const report = {segment,tier,pairs,hands:records.length,seedBase,
  currentAiHash:hash(root,"ai.js"), baselineAiHash:hash(baseline,"ai.js"),
  fixedClock:true, winRate:rate, pairCi95:[Math.max(0,rate-1.96*se),Math.min(1,rate+1.96*se)],
  meanUpgrade:mean(records.map(r=>r.delta)),buckets,records};
const out = path.join(__dirname,"ai-structure-evidence");
fs.mkdirSync(out,{recursive:true});
fs.writeFileSync(path.join(out,`${segment}-${tier}.json`),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({...report,records:undefined},null,2));
