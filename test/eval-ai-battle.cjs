/* ====== 新旧 AI 对战评测（v1.3 证据脚本，只读不改任何模块） ======
 *
 * 用法:
 *   node test/eval-ai-battle.cjs tuning [pairs] [hard-old|normal-old|normal-hard ...]
 *   node test/eval-ai-battle.cjs holdout [pairs] [matchup ...]
 *
 * 口径（对应 IMPROVE-2 任务要求）：
 *  - 固定种子：tuning 段 900001..（可用于观察调参）；holdout 段 2026101..2026300
 *    共 200 个，评测代码/参数冻结后才允许跑，结果不回流调参。
 *  - 每种子两局（一对）：相同发牌（同种子 mulberry32）、相同首发、相同级牌，
 *    第二局双方策略交换座位。统计以“种子对”为单位给 95% CI。
 *  - 每局只打一副（newMatch 单副，无贡还；贡还选择另由 run-tests.js H 节覆盖）。
 *  - 旧基线在独立 vm.Context 中加载 /tmp/gd-ai-upgrade-20261011/baseline-runtime，
 *    调用时 state.difficulty 固定 "normal"；旧 AI 只能看到本座真实手牌 + 桌上目标，
 *    其他座位手牌为读元素即抛错的密封代理（公开余牌数放行 length）。
 *  - 牌局全程由当前（新）引擎驱动；cards/rules/flow 与基线 sha256 一致，规则零改动。
 *  - 不挑牌局、不读隐藏牌；任何非法提交/兜底/超时如实计数。
 */
"use strict";
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const BASELINE = "/tmp/gd-ai-upgrade-20261011/baseline-runtime/js";
const OUT_DIR = path.join(ROOT, "test", "ai-fun-upgrade-evidence", "battle");

/* ---------------- 种子段（holdout 固定 200，不得为调参挪动） ---------------- */
const SEGMENTS = {
  tuning: { base: 900001, defaultPairs: 48 },
  holdout: { base: 2026101, defaultPairs: 200 },
};
const MATCHUPS = {
  "hard-old": { teamA: "hard", teamB: "old", perspective: "A",
    label: "新hard 队 vs 旧normal 队" },
  "normal-old": { teamA: "normal", teamB: "old", perspective: "A",
    label: "新normal 队 vs 旧normal 队" },
  "normal-hard": { teamA: "hard", teamB: "normal", perspective: "A",
    label: "新hard 队 vs 新normal 队" },
};

/* ---------------- 加载当前（新）模块：与 run-tests.js 同一垫片 ---------------- */
global.window = global;
const saveMem = new Map();
global.localStorage = {
  getItem: (k) => (saveMem.has(k) ? saveMem.get(k) : null),
  setItem: (k, v) => saveMem.set(k, String(v)),
  removeItem: (k) => saveMem.delete(k),
};
for (const f of ["util.js", "cards.js", "rules.js", "flow.js",
  "ai.js", "sound.js", "stats.js", "game.js"]) {
  require(path.join(ROOT, "js", f));
}
const GD = global.GD;

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------- 独立 vm.Context 加载旧基线 ---------------- */
function loadOldBaseline() {
  const mem = new Map();
  const sandbox = {
    console,
    setTimeout, clearTimeout, setInterval, clearInterval,
    localStorage: {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k),
    },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const f of ["util.js", "cards.js", "rules.js", "flow.js", "ai.js", "game.js"]) {
    const code = fs.readFileSync(path.join(BASELINE, f), "utf8");
    vm.runInContext(code, sandbox, { filename: `baseline/${f}` });
  }
  // 旧 decide 内部用全局 Math.random（平分排序/让路概率）。每副重置成同种子流，
  // 保证整局可复现；与新侧种子化 rng、洗牌 rng 三者独立。
  // 注入器必须在 context 内部声明（外部拿不到 context 的 Math intrinsic）。
  vm.runInContext(
    "globalThis.__setRng = function (r) { Math.random = r; };", sandbox);
  const oldDeck = vm.runInContext("GD.buildDeck()", sandbox);
  const oldById = new Map(oldDeck.map((c) => [c.id, c]));
  return { sandbox, oldById };
}

let OLD = null;
function oldSandbox() { return OLD.sandbox; }

/* 其他座位的隐藏手牌：公开 length（余牌数），读元素/遍历一律抛错 */
function hiddenHand(count, ownerSeat) {
  return new Proxy({}, {
    get(t, prop) {
      if (prop === "length") return count;
      if (prop === "isSealed") return true;
      if (prop === "seat") return ownerSeat;
      throw new Error(`旧AI试图读取座位${ownerSeat}的隐藏手牌: ${String(prop)}`);
    },
    has() { return false; },
    ownKeys() { return ["length"]; },
    getOwnPropertyDescriptor(t, prop) {
      if (prop === "length") return { value: count, writable: false, enumerable: true, configurable: false };
      return undefined;
    },
  });
}

/* 构造给旧 decide 的最小 state：本座真实手牌（旧世界卡片对象）+ 桌上公开目标 */
function buildOldView(state, seat) {
  const old = oldSandbox();
  const hands = [null, null, null, null];
  for (let s = 0; s < 4; s++) {
    if (s === seat) hands[s] = state.hands[s].map((c) => OLD.oldById.get(c.id));
    else hands[s] = hiddenHand(state.hands[s].length, s);
  }
  const t = state.trick.target;
  let target = null;
  if (t) {
    // beats() 只读 type/value/size（炸弹比较走 bombScore），无需跨世界卡片
    target = { type: t.type, value: t.value, size: t.size };
  }
  return {
    currentLevel: state.currentLevel,
    difficulty: "normal", // 硬约束：调旧基线永远传 normal
    hands,
    trick: { target, targetSeat: state.trick.targetSeat },
  };
}

/* ---------------- 指标桶 ---------------- */
function newBucket() {
  return {
    decisions: 0, illegal: 0, fallback: 0, timedOut: 0,
    timeMs: [], nodes: [], samples: 0, maxMs: 0, maxNodes: 0,
  };
}
function pct(sorted, q) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(q * sorted.length));
  return sorted[idx];
}
function summarizeBucket(b) {
  const t = b.timeMs.slice().sort((a, z) => a - z);
  const n = b.nodes.slice().sort((a, z) => a - z);
  return {
    decisions: b.decisions, illegal: b.illegal, fallback: b.fallback,
    timedOut: b.timedOut, samples: b.samples,
    timeMs: { p50: pct(t, 0.5), p95: pct(t, 0.95), max: b.maxMs },
    nodes: { avg: b.nodes.length ? Math.round(b.nodes.reduce((a, x) => a + x, 0) / b.nodes.length) : 0,
      max: b.maxNodes },
  };
}

/* ---------------- 一副对局 ---------------- */
function playOneHand(seed, matchupDef, swap, buckets) {
  const level = 2 + (seed % 13); // 2..14 轮转，副副同级牌
  const leader = seed % 4;      // 固定首发，两局相同
  // 记录牌序（newMatch 内部以同种子独立重放，序列一致）
  const deckRng = mulberry32(seed >>> 0);
  const deck = GD.shuffle(GD.buildDeck(), deckRng).map((c) => c.id);

  // seatPolicy[s]："hard" / "normal" / "old"；交换局 A/B 队策略对调
  const polA = swap ? matchupDef.teamB : matchupDef.teamA;
  const polB = swap ? matchupDef.teamA : matchupDef.teamB;
  const seatPolicy = [polA, polB, polA, polB]; // team = seat % 2
  const perspTeam = matchupDef.perspective === "A"
    ? (swap ? 1 : 0) : (swap ? 0 : 1);

  const state = GD.game.newMatch("normal", {
    rand: mulberry32(seed >>> 0),
    leader,
    startLevel: level,
    stratSeed: seed >>> 0,
  });

  // 发牌可重放校验：记录的 deck 必须与引擎实际分发完全一致
  for (let k = 0; k < 108; k++) {
    if (!state.hands[k % 4].some((c) => c.id === deck[k])) {
      throw new Error(`seed=${seed} 发牌重放不一致 @${k}`);
    }
  }
  if (state.awaiting.kind !== "lead" || state.awaiting.seat !== leader) {
    throw new Error(`seed=${seed} 首发不一致 ${JSON.stringify(state.awaiting)}`);
  }

  // 旧侧 Math.random：每副独立同种子流（交换局用不同盐，避免不同座位消耗错位）
  OLD.sandbox.__setRng(mulberry32((seed ^ (swap ? 0x5a5a5a5a : 0xa5a5a5a5)) >>> 0));

  const actions = [];
  let guard = 0;
  while (state.phase === "play" && guard++ < 800) {
    const seat = state.awaiting.seat;
    const pol = seatPolicy[seat];
    let decision, bucketKey, t0, dt;

    if (pol === "old") {
      bucketKey = "old";
      const view = buildOldView(state, seat);
      t0 = process.hrtime.bigint();
      decision = oldSandbox().GD.ai.decide(view, seat);
      dt = Number(process.hrtime.bigint() - t0) / 1e6;
    } else {
      bucketKey = pol; // "hard" | "normal"
      t0 = process.hrtime.bigint();
      decision = GD.ai.decide(state, seat, { tier: pol });
      dt = Number(process.hrtime.bigint() - t0) / 1e6;
      const m = decision.metrics;
      if (m) {
        buckets[pol].samples += m.samples || 0;
        buckets[pol].nodes.push(m.nodes || 0);
        if ((m.nodes || 0) > buckets[pol].maxNodes) buckets[pol].maxNodes = m.nodes;
        if (m.timedOut) buckets[pol].timedOut++;
        if (m.fallback) buckets[pol].fallback++;
      }
    }
    const b = buckets[bucketKey];
    b.decisions++;
    b.timeMs.push(dt);
    if (dt > b.maxMs) b.maxMs = dt;

    const isPass = !!decision.pass;
    const submitCards = isPass ? null : decision.cards.map((c) => ({ id: c.id }));
    const r = GD.game.act(state, seat, submitCards);
    if (!r.ok) {
      // 理论上不该发生（两侧候选都来自合法枚举）。记录并用合法动作恢复，不重开。
      b.illegal++;
      actions.push([seat, pol, -1, r.reason || "illegal"]);
      if (state.awaiting && state.awaiting.seat === seat &&
          state.awaiting.kind === "follow") {
        const rr = GD.game.act(state, seat, null);
        if (!rr.ok) throw new Error(`非法恢复失败 seed=${seed} seat=${seat}: ${rr.reason}`);
      } else {
        throw new Error(`领出非法且无法恢复 seed=${seed} seat=${seat}: ${r.reason}`);
      }
      continue;
    }
    if (r.kind === "pass") actions.push([seat, pol, 0]);
    else actions.push([seat, pol, 1, r.play.type, r.play.value, r.play.size,
      ...(decision.cards ? decision.cards.map((c) => c.id) : [])]);
  }
  if (state.phase !== "handEnd") throw new Error(`seed=${seed} swap=${swap} 未正常收尾 phase=${state.phase}`);
  const vr = GD.game.validateState ? GD.game.validateState(state) : { ok: true };
  if (vr && vr.ok === false) throw new Error(`seed=${seed} swap=${swap} validateState: ${vr.reason}`);

  const hr = state.handResult;
  const order = hr.order.slice();
  const perspWon = (order[0] % 2) === perspTeam;
  const deltaSigned = hr.winTeam === perspTeam ? hr.delta : -hr.delta;
  const doubleDown = (order[0] % 2) === (order[1] % 2);

  return {
    seed, swap, level, leader,
    teamPolicies: { 0: polA, 1: polB },
    perspectiveTeam: perspTeam,
    deck, actions, order,
    winTeam: hr.winTeam, delta: hr.delta, deltaSigned,
    headWon: perspWon, doubleDown,
    actionCount: actions.length,
  };
}

/* ---------------- 聚合 ---------------- */
function mean(a) { return a.reduce((x, y) => x + y, 0) / (a.length || 1); }
function sd(a) {
  const m = mean(a);
  return Math.sqrt(a.reduce((x, y) => x + (y - m) * (y - m), 0) / (a.length || 1));
}
function aggregate(records, nPairs) {
  // 种子对为单位
  const bySeed = new Map();
  for (const r of records) {
    if (!bySeed.has(r.seed)) bySeed.set(r.seed, []);
    bySeed.get(r.seed).push(r);
  }
  const pairY = [], pairDelta = [];
  let pairSweep = 0, pairLoss = 0, pairSplit = 0;
  for (const [, pair] of bySeed) {
    const wins = pair.filter((r) => r.headWon).length;
    pairY.push(wins / pair.length);
    pairDelta.push(mean(pair.map((r) => r.deltaSigned)));
    if (wins === pair.length && pair.length === 2) pairSweep++;
    else if (wins === 0) pairLoss++;
    else pairSplit++;
  }
  const n = pairY.length;
  const phat = mean(pairY);
  const se = sd(pairY) / Math.sqrt(n);
  const dMean = mean(pairDelta);
  const dSe = sd(pairDelta) / Math.sqrt(n);

  // 局级描述
  const hands = records.length;
  const headWins = records.filter((r) => r.headWon).length;
  const doubleDowns = records.filter((r) => r.doubleDown && r.headWon).length;
  const antiDouble = records.filter((r) => r.doubleDown && !r.headWon).length;

  // 按级牌分组（种子对头游率）
  const byLevel = {};
  for (const lv of Array.from(new Set(records.map((r) => r.level))).sort((a, b) => a - b)) {
    const rs = records.filter((r) => r.level === lv);
    byLevel[String(lv)] = {
      hands: rs.length,
      headRate: rs.filter((r) => r.headWon).length / rs.length,
      meanDeltaSigned: mean(rs.map((r) => r.deltaSigned)),
    };
  }

  return {
    pairs: n,
    hands,
    headRate: phat,
    ci95: [phat - 1.96 * se, phat + 1.96 * se],
    se,
    pairOutcomes: { sweep: pairSweep, split: pairSplit, loss: pairLoss },
    handLevel: { headWins, hands, rate: headWins / hands },
    doubleDownFor: doubleDowns,
    doubleDownAgainst: antiDouble,
    meanDeltaSigned: dMean,
    deltaCi95: [dMean - 1.96 * dSe, dMean + 1.96 * dSe],
    byLevel,
  };
}

function sha256File(p) {
  return crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
}

/* ---------------- 主流程 ---------------- */
function main() {
  const segName = process.argv[2] === "holdout" ? "holdout" : "tuning";
  const seg = SEGMENTS[segName];
  const nPairs = Number(process.argv[3]) || seg.defaultPairs;
  const want = (process.argv.slice(4));
  const matchups = (want.length ? want : Object.keys(MATCHUPS))
    .filter((k) => MATCHUPS[k]);

  OLD = loadOldBaseline();
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const files6 = ["util.js", "cards.js", "rules.js", "flow.js", "ai.js", "game.js"];
  const currentHashes = Object.fromEntries(
    files6.map((f) => ["js/" + f, sha256File(path.join(ROOT, "js", f))]));
  const baselineHashes = Object.fromEntries(
    files6.map((f) => ["js/" + f, sha256File(path.join(BASELINE, f))]));
  const manifest = JSON.parse(fs.readFileSync(
    "/tmp/gd-ai-upgrade-20261011/baseline-manifest.json", "utf8"));
  const manifestHash = Object.fromEntries(manifest.files.map((x) => [x.file, x.sha256]));
  const baselineIntact = files6.every((f) => manifestHash["js/" + f] === baselineHashes["js/" + f]);
  const rulesUnchanged = ["js/cards.js", "js/rules.js", "js/flow.js"]
    .every((f) => manifestHash[f] === currentHashes[f]);

  const config = {
    segment: segName, pairs: nPairs,
    seeds: Array.from({ length: nPairs }, (_, i) => seg.base + i),
    note: segName === "holdout"
      ? "留出固定种子，评测冻结后运行，不回流调参"
      : "调参观察段，不得作为强弱结论依据",
    node: process.version,
    ranAt: new Date().toISOString(),
    current: currentHashes,
    baseline: baselineHashes,
    baselineIntact,      // 基线运行副本 == 取证时 manifest
    rulesUnchanged,      // cards/rules/flow 现版 == 基线（规则零改动）
    matchups: {},
  };

  for (const key of matchups) {
    const def = MATCHUPS[key];
    process.stdout.write(`[${segName}] ${def.label} ×${nPairs}种子对 `);
    const buckets = { hard: newBucket(), normal: newBucket(), old: newBucket() };
    const records = [];
    const tStart = Date.now();
    const jsonlPath = path.join(OUT_DIR, `${segName}-${key}.jsonl`);
    const ws = fs.createWriteStream(jsonlPath);
    for (let i = 0; i < nPairs; i++) {
      const seed = seg.base + i;
      for (const swap of [false, true]) {
        const rec = playOneHand(seed, def, swap, buckets);
        records.push(rec);
        ws.write(JSON.stringify(rec) + "\n");
      }
      if ((i + 1) % 10 === 0) process.stdout.write(".");
    }
    ws.end();
    const agg = aggregate(records, nPairs);
    agg.timing = {
      hard: summarizeBucket(buckets.hard),
      normal: summarizeBucket(buckets.normal),
      old: summarizeBucket(buckets.old),
    };
    agg.wallSeconds = Math.round((Date.now() - tStart) / 10) / 100;
    agg.jsonl = path.relative(ROOT, jsonlPath);
    config.matchups[key] = agg;

    const ci = agg.ci95.map((x) => (x * 100).toFixed(1) + "%").join(" ~ ");
    console.log(` 头游率 ${(agg.headRate * 100).toFixed(1)}% (95%CI ${ci}) ` +
      `双下 ${agg.doubleDownFor} 被双下 ${agg.doubleDownAgainst} ` +
      `${agg.wallSeconds}s`);
  }

  const cfgPath = path.join(OUT_DIR, `${segName}-summary.json`);
  fs.writeFileSync(cfgPath, JSON.stringify(config, null, 2));
  console.log("配置与聚合:", path.relative(ROOT, cfgPath));
  console.log("逐副日志目录:", path.relative(ROOT, OUT_DIR));
}

main();
