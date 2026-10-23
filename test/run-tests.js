/* Node 测试：全部用 buildDeck() 真实牌构造（不再伪造 rank）
 * 覆盖：编码/配牌/权重、牌型、新规则口径、歧义、进贡、校验、存档、上下文、AI、整场模拟
 * 运行：node test/run-tests.js
 */
global.window = global;
const mem = new Map();
global.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};
const path = require("path");
for (const f of ["util.js", "cards.js", "rules.js", "flow.js", "ai.js",
  "sound.js", "stats.js", "game.js"]) {
  require(path.join(__dirname, "..", "js", f));
}
const GD = global.GD;

let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) pass++;
  else { fail++; console.error("  ✗ FAIL:", name); }
}
function eq(a, b, name) { ok(a === b, `${name} (got ${a}, want ${b})`); }

/* ---------- 真实牌抓取 ---------- */
let pool = GD.buildDeck();
function resetPool() { pool = GD.buildDeck(); }
function g(specs) {
  const cs = [];
  for (const [r, s] of specs) {
    const i = pool.findIndex((c) => c.rank === r && c.suit === s);
    if (i < 0) throw new Error(`牌已用尽: ${r}${s}`);
    cs.push(pool.splice(i, 1)[0]);
  }
  return cs;
}
function gN(r, n, pred) {
  const cs = [];
  for (let i = 0; i < n; i++) {
    const idx = pool.findIndex((c) => c.rank === r && (!pred || pred(c)));
    if (idx < 0) throw new Error(`牌已用尽: ${r} x${n}`);
    cs.push(pool.splice(idx, 1)[0]);
  }
  return cs;
}
const ranks = (cs) => cs.map((c) => GD.RANK_NAME[c.rank]).join(" ");

/* ================= 1. 真实牌堆 ================= */
eq(GD.buildDeck().length, 108, "两副牌 108 张");
{
  const d = GD.buildDeck();
  eq(d.filter((c) => c.rank === 2).length, 8, "真实 2 有 8 张");
  eq(d.filter((c) => c.rank === 2 && c.suit === "H").length, 2, "红桃 2 有 2 张");
  ok(!d.some((c) => c.rank === 15), "不存在 rank15");
}

/* ================= 2. 配牌（唯一级牌） ================= */
{
  const h2 = g([[2, "H"]])[0];
  ok(GD.isWild(h2, 2), "打2时红桃2是配牌");
  ok(!GD.isWild(h2, 5), "打5时红桃2不是配牌");
  const h5 = g([[5, "H"]])[0];
  ok(GD.isWild(h5, 5), "打5时红桃5是配牌");
  ok(!GD.isWild(h5, 6), "打6时红桃5不是配牌");
}

/* ================= 3. 权重固定表（预期为固定值，不调用待验证函数生成） =================
 * 依据：合肥工业大学掼蛋规则"大王、小王、主牌、A、K…3、2"（普通2最小）
 */
{
  const C = (rank, suit) => ({ rank, suit: suit === undefined ? "S" : suit });
  eq(GD.cardWeight(C(2), 5), 2, "打5: 普通2 权重2（最小）");
  eq(GD.cardWeight(C(3), 5), 3, "打5: 3 权重3");
  eq(GD.cardWeight(C(14), 5), 14, "打5: A 权重14");
  eq(GD.cardWeight(C(5), 5), 15, "打5: 级牌5 权重15（A之上、小王之下）");
  eq(GD.cardWeight(C(16, null), 5), 16, "小王16");
  eq(GD.cardWeight(C(17, null), 5), 17, "大王17");
  // 打2：所有2即级牌；打A：A即级牌
  eq(GD.cardWeight(C(2, "S"), 2), 15, "打2: 2是级牌15");
  eq(GD.cardWeight(C(2, "H"), 2), 15, "打2: 红桃2级牌15（同时是配牌）");
  eq(GD.cardWeight(C(14, "S"), 14), 15, "打A: A是级牌15");
  // 完整顺序：普通2 < 3 < … < A < 级牌 < 小王 < 大王
  const chain = [
    GD.cardWeight(C(2), 5), GD.cardWeight(C(3), 5), GD.cardWeight(C(14), 5),
    GD.cardWeight(C(5), 5), GD.cardWeight(C(16, null), 5), GD.cardWeight(C(17, null), 5),
  ];
  let mono = true;
  for (let i = 1; i < chain.length; i++) if (!(chain[i] > chain[i - 1])) mono = false;
  ok(mono, "顺序 普通2<3<…<A<级牌<小王<大王");

  /* —— 固定牌例：单张压牌（真实牌；预期逐例写死） —— */
  resetPool();
  const lv5 = g([[5, "S"]])[0];  // 级牌5（非配牌）
  const n2 = g([[2, "S"]])[0];   // 普通2
  const nA = g([[14, "S"]])[0];
  const n3 = g([[3, "S"]])[0];
  const t5 = GD.rules.identify([lv5], 5);
  // 普通2 压 级牌5 / A / 3：全部拒绝
  ok(!GD.rules.beats(GD.rules.identify([n2], 5), t5), "牌例: 普通2压级牌5 拒绝");
  ok(!GD.rules.resolveSubmission([n2], t5, 5).ok, "提交: 普通2压级牌5 拒绝");
  ok(!GD.rules.beats(GD.rules.identify([n2], 5), GD.rules.identify([nA], 5)),
    "牌例: 普通2压A 拒绝");
  ok(!GD.rules.beats(GD.rules.identify([n2], 5), GD.rules.identify([n3], 5)),
    "牌例: 普通2压3 拒绝");
  // 级牌5 压 普通2：接受
  ok(GD.rules.beats(GD.rules.identify([lv5], 5), GD.rules.identify([n2], 5)),
    "牌例: 级牌5压普通2 接受");
  ok(GD.rules.resolveSubmission([lv5], GD.rules.identify([n2], 5), 5).ok,
    "提交: 级牌5压普通2 接受");

  /* —— 固定牌例：对子 / 三张 同口径 —— */
  resetPool();
  const pair2 = gN(2, 2);
  const pair5 = gN(5, 2, (c) => !GD.isWild(c, 5));
  const p5 = GD.rules.identify(pair5, 5), p2 = GD.rules.identify(pair2, 5);
  eq(p2.value, 2, "普通2对 价值2");
  eq(p5.value, 15, "级牌5对 价值15");
  ok(!GD.rules.beats(p2, p5), "牌例: 普通2对压级牌5对 拒绝");
  ok(GD.rules.beats(p5, p2), "牌例: 级牌5对压普通2对 接受");

  resetPool();
  const tri2 = gN(2, 3);
  const tri5 = gN(5, 3, (c) => !GD.isWild(c, 5));
  const x5 = GD.rules.identify(tri5, 5), x2 = GD.rules.identify(tri2, 5);
  eq(x2.value, 2, "普通2三张 价值2");
  eq(x5.value, 15, "级牌5三张 价值15");
  ok(!GD.rules.beats(x2, x5), "牌例: 普通2三张压级牌5三张 拒绝");
  ok(GD.rules.beats(x5, x2), "牌例: 级牌5三张压普通2三张 接受");

  /* —— 固定牌例：三带二比三张本体；222带77 压不过 555带AA —— */
  resetPool();
  const fh2Cards = gN(2, 3).concat(gN(7, 2));
  const fh5Cards = gN(5, 3, (c) => !GD.isWild(c, 5)).concat(gN(14, 2));
  const fh2 = GD.rules.identify(fh2Cards, 5), fh5 = GD.rules.identify(fh5Cards, 5);
  eq(fh2.type, "fullhouse", "222带77 是三带二");
  eq(fh2.value, 2, "222带77 比三张本体=2");
  eq(fh5.value, 15, "555带AA 比三张本体=级牌15");
  ok(!GD.rules.beats(fh2, fh5), "牌例: 222带77 压不过 555带AA");
  ok(!GD.rules.resolveSubmission(fh2Cards, fh5, 5).ok, "提交: 222带77 被拒");

  /* —— 固定牌例：四个普通2炸 压不过 四个级牌5炸 —— */
  resetPool();
  const b2 = GD.rules.identify(gN(2, 4), 5);
  const bL = GD.rules.identify(gN(5, 4, (c) => !GD.isWild(c, 5)), 5);
  eq(b2.value, 2, "普通2炸 价值2");
  eq(bL.value, 15, "级牌5炸 价值15");
  ok(!GD.rules.beats(b2, bL), "牌例: 四个普通2炸压不过四个级牌5炸");
  ok(GD.rules.beats(bL, b2), "牌例: 级牌5炸压普通2炸");

  /* —— 固定牌例：进贡最大牌必须是级牌5，不是普通2 —— */
  resetPool();
  const trib = { currentLevel: 5, hands: [[], [], [], []] };
  trib.hands[3] = g([[2, "S"], [2, "H"], [5, "S"], [5, "D"], [3, "S"]]);
  const tOpts = GD.game.tributeOptions(trib, 3).map((c) => c.rank);
  ok(tOpts.length === 2 && tOpts.every((r) => r === 5),
    "牌例: 进贡最大牌=级牌5（非普通2） got " + tOpts.join(","));
}

/* ================= 3b. 下一副级牌固定牌例：头游方定级（不再取 max） =================
 * 依据：宿迁市掼蛋协会《掼蛋运动竞技规范》征求意见稿 4.5/4.6（协会团体标准，非国家标准）
 */
{
  const first = GD.game.newMatch("normal");
  eq(first.currentLevel, 2, "第一副打2");

  mem.clear();
  const s = GD.game.newMatch("normal");
  s.levels = [5, 2];
  s.levelTeam = 0;
  s.currentLevel = 5;
  // 名次：西家头游、对家二游、玩家三游、东家四游 → 对方(team1) +1
  s.finished = [1, 2, 0, 3];
  GD.game.endHand(s);
  const r = s.handResult;
  eq(r.winTeam, 1, "头游是对方");
  eq(r.delta, 1, "升级数1");
  eq(JSON.stringify(r.levelsNext), JSON.stringify([5, 3]), "累计级数 [5,3]");
  eq(r.nextCurrentLevel, 3, "下一副级牌=3（头游方升级后级数，覆盖旧的 max=5）");
  GD.game.continueAfterHand(s);
  eq(s.currentLevel, 3, "实际打3");
  eq(s.levelTeam, 1, "定级队=对方");
  // 红桃3 为配牌；红桃5 还原为普通牌
  ok(GD.isWild({ suit: "H", rank: 3 }, 3), "打3: 红桃3是配牌");
  ok(!GD.isWild({ suit: "H", rank: 5 }, 3), "打3: 红桃5不再是配牌");
}

/* ================= 4. 牌型识别（真实牌） ================= */
resetPool();
{
  // 先抓定花色/王，避免被同点其他组合耗尽
  const sfCards = g([[5, "S"], [6, "S"], [7, "S"], [8, "S"], [9, "S"]]);
  const jkCards = g([[16, null], [16, null], [17, null], [17, null]]);

  const gEach = (rs) => {
    const cs = [];
    for (const r of rs) cs.push(...gN(r, 1));
    return cs;
  };
  eq(GD.rules.identify(gN(7, 1), 2).type, "single", "单张");
  eq(GD.rules.identify(gN(7, 2), 2).type, "pair", "对子");
  eq(GD.rules.identify(gN(7, 3), 2).type, "triple", "三张");
  eq(GD.rules.identify(gN(8, 3).concat(gN(3, 2)), 2).type, "fullhouse", "三带二");
  eq(GD.rules.identify(gEach([3, 4, 5, 6, 7]), 2).type, "straight", "顺子3-7");
  eq(GD.rules.identify(gN(3, 2).concat(gN(4, 2)).concat(gN(5, 2)), 2).type, "dpairs", "连对334455");
  eq(GD.rules.identify(gN(3, 3).concat(gN(4, 3)), 2).type, "steel", "钢板333444");
  eq(GD.rules.identify(gN(9, 4), 2).type, "bomb", "炸弹9999");
  eq(GD.rules.identify(sfCards, 2).type, "sflush", "同花顺");
  eq(GD.rules.identify(jkCards, 2).type, "jokers", "四王炸");
}

resetPool();
/* ================= 5. 新规则口径 ================= */
{
  // —— 炸弹层级：每组各抓一次，点数互不冲突 ——
  const sf = GD.rules.identify(g([[5, "S"], [6, "S"], [7, "S"], [8, "S"], [9, "S"]]), 2);
  const bombN = (r, n) => GD.rules.identify(gN(r, n), 2);
  ok(GD.rules.beats(bombN(6, 6), sf), "6张炸弹压同花顺");
  ok(GD.rules.beats(bombN(3, 5), sf) === false, "5张炸弹不压同花顺");
  ok(GD.rules.beats(sf, bombN(9, 4)), "同花顺压4炸");
  ok(GD.rules.beats(sf, bombN(10, 5)), "同花顺压5炸");
  const jk = GD.rules.identify(g([[16, null], [16, null], [17, null], [17, null]]), 2);
  ok(GD.rules.beats(jk, bombN(13, 8)), "四王炸压8炸");
  // 同张炸弹看点数
  ok(GD.rules.beats(bombN(12, 4), bombN(4, 4)), "4张Q炸压4张4炸");

  // —— 自然级牌进入顺子：打5 34567 ——
  resetPool();
  const st5 = GD.rules.identify(g([[3, "S"], [4, "H"], [5, "D"], [6, "C"], [7, "S"]]), 5);
  eq(st5.type, "straight", "自然级牌5顺子");
  eq(st5.value, 7, "高点7");

  // —— 配牌补同花顺：打J，黑桃5678+红桃J ——
  resetPool();
  const sfW = GD.rules.identify(g([[5, "S"], [6, "S"], [7, "S"], [8, "S"], [11, "H"]]), 11);
  eq(sfW.type, "sflush", "配牌补同花顺成功");
  eq(sfW.value, 9, "高点9");

  // —— A 当 1 / 2 的自然位置 ——
  resetPool();
  eq(GD.rules.identify(g([[14, "S"], [2, "H"], [3, "D"], [4, "C"], [5, "S"]]), 6).type, "straight", "A2345");
  eq(GD.rules.identify(g([[2, "S"], [3, "H"], [4, "D"], [5, "C"], [6, "S"]]), 8).type, "straight", "23456");
  eq(GD.rules.identify(g([[14, "S"], [14, "H"], [2, "D"], [2, "C"], [3, "S"], [3, "H"]]), 7).type, "dpairs", "AA2233");
  eq(GD.rules.identify(gN(14, 3).concat(gN(2, 3)), 7).type, "steel", "AAA222");

  // —— 跨边界非法 ——
  resetPool();
  ok(!GD.rules.identify(g([[11, "S"], [12, "H"], [13, "D"], [14, "C"], [2, "S"]]), 5), "JQKA2非法");

  // —— 固定长度：8 张 33445566 不是连对；9 张三三连不是钢板 ——
  resetPool();
  {
    const eight = gN(3, 2).concat(gN(4, 2)).concat(gN(5, 2)).concat(gN(6, 2));
    eq(GD.rules.analyze(eight, 2).length, 0, "四连对被拒");
    const nine = gN(3, 3).concat(gN(4, 3)).concat(gN(5, 3));
    eq(GD.rules.analyze(nine, 2).length, 0, "三组三张被拒");
  }

  /* —— 连续牌型严格递增：预期高点为固定数组（不调用 windows 生成） —— */
  const STRAIGHT_HIGHS = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
  const DPAIR_HIGHS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
  const STEEL_HIGHS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
  const STRAIGHT_CASES = [
    [14, 2, 3, 4, 5], [2, 3, 4, 5, 6], [3, 4, 5, 6, 7], [4, 5, 6, 7, 8],
    [5, 6, 7, 8, 9], [6, 7, 8, 9, 10], [7, 8, 9, 10, 11], [8, 9, 10, 11, 12],
    [9, 10, 11, 12, 13], [10, 11, 12, 13, 14],
  ];
  const DPAIR_CASES = [
    [14, 2, 3], [2, 3, 4], [3, 4, 5], [4, 5, 6], [5, 6, 7], [6, 7, 8],
    [7, 8, 9], [8, 9, 10], [9, 10, 11], [10, 11, 12], [11, 12, 13], [12, 13, 14],
  ];
  const STEEL_CASES = [
    [14, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 8],
    [8, 9], [9, 10], [10, 11], [11, 12], [12, 13], [13, 14],
  ];
  function checkChain(name, cases, highs, need, type) {
    let prev = null;
    cases.forEach((ranks, i) => {
      resetPool();
      const cs = [];
      for (const r of ranks) cs.push(...gN(r, need, (c) => !GD.isWild(c, 2)));
      const interps = GD.rules.analyze(cs, 2).filter((p) => p.type === type);
      eq(interps.length, 1, `${name} ${ranks.join("")} 唯一解释`);
      eq(interps[0].value, highs[i], `${name} ${ranks.join("")} 高点=${highs[i]}`);
      if (prev !== null) ok(interps[0].value > prev, `${name} 严格递增 #${i}`);
      prev = interps[0].value;
    });
  }
  checkChain("顺子", STRAIGHT_CASES, STRAIGHT_HIGHS, 1, "straight");
  checkChain("连对", DPAIR_CASES, DPAIR_HIGHS, 2, "dpairs");
  checkChain("钢板", STEEL_CASES, STEEL_HIGHS, 3, "steel");
}

resetPool();
/* ================= 6. 配牌歧义（6677+两张配牌） ================= */
{
  const cards = gN(6, 2).concat(gN(7, 2)).concat(g([[11, "H"], [11, "H"]]));
  const interps = GD.rules.analyze(cards, 11);
  ok(interps.some((p) => p.type === "dpairs"), "歧义含连对解释");
  ok(interps.some((p) => p.type === "steel"), "歧义含钢板解释");
  eq(GD.rules.identify(cards, 11).type, "steel", "主解释为钢板");

  const target = GD.rules.identify(
    g([[3, "S"], [3, "H"], [4, "D"], [4, "C"], [5, "S"], [5, "H"]]), 11);
  const r = GD.rules.resolveSubmission(cards, target, 11);
  ok(r.ok, "压连对时提交成功");
  eq(r.play.type, "dpairs", "按连对解释提交");
  ok(GD.rules.beats(r.play, target), "确实压过");

  // 压更高钢板（888999，value 9）时：666777 高7 压不过
  resetPool();
  const cards2 = gN(6, 2).concat(gN(7, 2)).concat(g([[11, "H"], [11, "H"]]));
  const steelTarget = GD.rules.identify(gN(8, 3).concat(gN(9, 3)), 11);
  const r2 = GD.rules.resolveSubmission(cards2, steelTarget, 11);
  ok(!r2.ok, "6677WW 钢板高7压不过更高钢板888999");
}

resetPool();
/* ================= 7. 枚举一致性 ================= */
{
  const hand = gN(6, 2).concat(gN(7, 2)).concat(g([[11, "H"], [11, "H"]]))
    .concat(gN(9, 4)).concat(g([[3, "S"], [14, "S"]]));
  const all = GD.rules.enumerate(hand, 11);
  ok(all.length > 20, "枚举数量充足");
  // 每个枚举 play 都是该牌组的真实解释之一
  for (const p of all) {
    const interps = GD.rules.analyze(p.cards, 11);
    ok(interps.some((q) => q.type === p.type && q.value === p.value),
      `枚举「${GD.TYPE_LABEL[p.type]}」有对应真实解释`);
  }
  const target = GD.rules.identify(
    g([[3, "S"], [3, "H"], [4, "D"], [4, "C"], [5, "S"], [5, "H"]]), 11);
  const beats = GD.rules.findBeats(hand, target, 11);
  ok(beats.some((p) => p.type === "dpairs"), "findBeats 含歧义牌组的连对解释");
  ok(beats.some((p) => p.type === "bomb"), "findBeats 含炸弹");
  for (const p of beats) ok(GD.rules.beats(p, target), "findBeats 每项确实可压");
}

resetPool();
/* ================= 8. 进贡/抗贡/还贡 ================= */
function makeState(order, delta) {
  return {
    version: 3, matchId: "test-" + Math.random(), gen: 0, paused: false,
    levels: [2, 2], levelTeam: 0, currentLevel: 2, phase: "handEnd",
    handResult: {
      order, winTeam: order[0] % 2, delta, level: 2,
      passed: false, stuck: false, oldLevel: 2, newLevel: 2,
    },
    hands: [[], [], [], []],
    table: [null, null, null, null],
    finished: order.slice(), tribute: null, awaiting: null,
  };
}
{
  // 名次 [0,1,2,3]：头游0，末游3 → 3 向 0 单贡
  let s = makeState([0, 1, 2, 3], 2);
  s.hands[3] = g([[14, "S"], [9, "S"]]);
  s.hands[0] = g([[5, "S"], [6, "S"], [2, "S"]]);
  GD.game.setupTribute(s);
  eq(s.phase, "tribute", "进入进贡");
  eq(s.tribute.pairs.length, 1, "单贡一对");
  eq(s.tribute.pairs[0].from, 3, "进贡者是末游3");
  eq(s.tribute.pairs[0].to, 0, "接收者是头游0");

  // delta1（头游+末游同队）也单贡
  resetPool();
  let s1 = makeState([0, 2, 3, 1], 1);
  s1.hands[1] = g([[14, "H"], [9, "H"]]);
  GD.game.setupTribute(s1);
  eq(s1.tribute.pairs[0].from, 1, "delta1 末游1进贡");
  eq(s1.tribute.pairs[0].to, 0, "给头游0");

  // 单贡抗贡：进贡者两张大王
  resetPool();
  let sA = makeState([0, 1, 2, 3], 2);
  sA.hands[3] = g([[17, null], [17, null], [3, "S"]]);
  GD.game.setupTribute(sA);
  ok(sA.tribute.anti, "两张大王抗贡");
  GD.game.finishAnti(sA);
  eq(sA.phase, "play", "抗贡后出牌");
  eq(sA.awaiting.seat, 0, "头游先出");

  // 双下抗贡：集中 / 分散
  function doubleState() {
    const s = makeState([0, 2, 1, 3], 3);
    s.hands[1] = []; s.hands[3] = [];
    return s;
  }
  resetPool();
  let sD1 = doubleState();
  sD1.hands[1] = g([[17, null], [17, null], [3, "S"]]);
  sD1.hands[3] = g([[4, "S"], [5, "S"]]);
  GD.game.setupTribute(sD1);
  ok(sD1.tribute.anti, "双大王集中一家抗贡");

  resetPool();
  let sD2 = doubleState();
  sD2.hands[1] = g([[17, null], [3, "S"]]);
  sD2.hands[3] = g([[17, null], [4, "S"]]);
  GD.game.setupTribute(sD2);
  ok(sD2.tribute.anti, "大王分持两家抗贡");

  resetPool();
  let sD3 = doubleState();
  sD3.hands[1] = g([[17, null], [3, "S"]]);
  sD3.hands[3] = g([[16, null], [4, "S"]]);
  GD.game.setupTribute(sD3);
  ok(!sD3.tribute.anti, "一大一小不抗贡");

  // 还贡候选：含 2；级牌除外
  resetPool();
  let sR = makeState([0, 1, 2, 3], 2);
  sR.currentLevel = 5;
  sR.hands[3] = gN(14, 2); // 进贡者
  sR.hands[0] = g([[2, "S"], [5, "S"], [9, "S"], [16, null]]);
  GD.game.setupTribute(sR);
  GD.game.giveTribute(sR, GD.game.autoGive(sR, 3).id);
  const cands = GD.game.returnCandidates(sR, sR.tribute.pairs[0]).map((c) => c.rank);
  ok(cands.indexOf(2) >= 0, "普通2可还");
  ok(cands.indexOf(5) < 0, "级牌5不可还");
  ok(cands.indexOf(9) >= 0 && cands.length === 2, "≤10小牌");

  // 无小牌 → 还最小权重牌
  resetPool();
  let sF = makeState([0, 1, 2, 3], 2);
  sF.hands[3] = gN(14, 2);
  sF.hands[0] = g([[11, "S"], [12, "S"]]);
  GD.game.setupTribute(sF);
  GD.game.giveTribute(sF, GD.game.autoGive(sF, 3).id);
  const fb = GD.game.fallbackReturn(sF, sF.tribute.pairs[0]);
  eq(fb.rank, 11, "无小牌还最小J");

  // 完整单贡流程后进贡者领出
  resetPool();
  let sFull = makeState([0, 1, 2, 3], 2);
  sFull.hands[3] = g([[14, "S"], [9, "S"]]);
  sFull.hands[0] = g([[5, "S"], [6, "S"], [2, "S"]]);
  GD.game.setupTribute(sFull);
  GD.game.giveTribute(sFull, GD.game.autoGive(sFull, 3).id);
  GD.game.returnTribute(sFull, GD.game.autoReturn(sFull, sFull.tribute.pairs[0]).id);
  eq(sFull.phase, "play", "还贡完成");
  eq(sFull.awaiting.seat, 3, "进贡者领出");
  eq(sFull.hands.flat().length, 5, "牌数守恒(本构造仅5张)");
  ok(sFull.hands[0].some((c) => c.rank === 14), "贡牌A到头游");

  // 双贡配对：大贡给头游
  resetPool();
  let sDP = makeState([0, 2, 1, 3], 3);
  sDP.hands[1] = g([[13, "S"], [4, "S"]]); // 三游贡K
  sDP.hands[3] = g([[14, "S"], [4, "H"]]); // 四游贡A
  sDP.hands[0] = g([[5, "S"], [6, "S"], [7, "S"]]);
  sDP.hands[2] = g([[8, "S"], [9, "S"], [10, "S"]]);
  GD.game.setupTribute(sDP);
  GD.game.giveTribute(sDP, GD.game.autoGive(sDP, 1).id);
  GD.game.giveTribute(sDP, GD.game.autoGive(sDP, 3).id);
  const bigP = sDP.tribute.pairs.find((p) => p.card.rank === 14);
  eq(bigP.to, 0, "大贡给头游");
  eq(sDP.tribute.pairs.find((p) => p.card.rank === 13).to, 2, "小贡给二游");
  // 还贡完：大贡方领出
  GD.game.returnTribute(sDP, GD.game.autoReturn(sDP, sDP.tribute.pairs[0]).id);
  GD.game.returnTribute(sDP, GD.game.autoReturn(sDP, sDP.tribute.pairs[1]).id);
  eq(sDP.awaiting.seat, bigP.from, "大贡方领出");

  // 双贡同点：头游之后先遇到者（seat+1方向）为大贡方
  resetPool();
  let sTie = makeState([0, 2, 1, 3], 3);
  sTie.hands[1] = g([[13, "S"], [4, "S"]]);
  sTie.hands[3] = g([[13, "H"], [4, "H"]]);
  sTie.hands[0] = g([[5, "S"], [6, "S"], [7, "S"]]);
  sTie.hands[2] = g([[8, "S"], [9, "S"], [10, "S"]]);
  GD.game.setupTribute(sTie);
  GD.game.giveTribute(sTie, GD.game.autoGive(sTie, 1).id);
  GD.game.giveTribute(sTie, GD.game.autoGive(sTie, 3).id);
  // 头游0 之后顺序 1(三游) 先出现 → 三游为大贡方
  eq(sTie.tribute.pairs.find((p) => p.from === 1).to, 0, "同点大贡按方向给头游");
}

/* ================= 9. 异步上下文校验 ================= */
{
  const base = GD.game.newMatch("normal");
  let caps = GD.flow.capture(base, { kind: "play", seat: base.awaiting.seat, awKind: "lead", autoPilot: false });
  ok(GD.flow.stillValid(base, caps), "上下文初始有效");
  base.paused = true;
  ok(!GD.flow.stillValid(base, caps), "暂停后失效");
  base.paused = false;
  base.gen++;
  ok(!GD.flow.stillValid(base, caps), "gen变化失效");
  // 座位不匹配
  let s2 = GD.game.newMatch("easy");
  const seat2 = s2.awaiting.seat;
  let caps2 = GD.flow.capture(s2, { kind: "play", seat: seat2, awKind: "lead", autoPilot: false });
  ok(GD.flow.stillValid(s2, caps2), "新场上下文有效");
  ok(!GD.flow.stillValid(base, caps2) && !GD.flow.stillValid(s2, caps), "换场互不通用");
  // 托管取消
  s2.autoPilot = true;
  let caps3 = GD.flow.capture(s2, { kind: "play", seat: 0, awKind: "lead", autoPilot: true });
  s2.awaiting = { kind: "lead", seat: 0 };
  ok(GD.flow.stillValid(s2, caps3), "托管中有效");
  s2.autoPilot = false;
  ok(!GD.flow.stillValid(s2, caps3), "取消托管后旧回调失效");
  // matchId 伪造
  ok(!GD.flow.stillValid(s2, Object.assign({}, caps3, { matchId: "fake" })), "matchId不符失效");
}

/* ================= 10. act 严格校验 ================= */
{
  const s = GD.game.newMatch("normal");
  const seat = s.awaiting.seat;
  ok(!GD.game.act(s, seat, [{ id: 99999 }]).ok, "不在手牌中的牌被拒");
  const real = s.hands[seat][0];
  ok(!GD.game.act(s, seat, [real, real]).ok, "重复同一张牌被拒");
  // 篡改 rank 提交：以手牌真实对象为准（单张必然合法）
  const fakeView = Object.assign({}, real, { rank: 17 });
  ok(GD.game.act(s, seat, [fakeView]).ok, "篡改属性按手牌真实牌判定");
  const genAfterOk = s.gen; // 合法出牌后 gen 已 +1
  ok(!GD.game.act(s, (seat + 1) % 4, [real]).ok, "未轮到被拒");
  s.paused = true;
  ok(!GD.game.act(s, seat, [real]).ok, "暂停时被拒");
  s.paused = false;
  eq(s.gen, genAfterOk, "被拒操作未改状态");
}

/* ================= 11. 存档健壮性 ================= */
{
  mem.clear();
  const s = GD.game.newMatch("normal");
  eq(GD.store.load().matchId, s.matchId, "正常存档可恢复");
  mem.set("gd-save-v3", "{not json");
  eq(GD.store.load().error, "corrupt", "坏JSON报corrupt");
  mem.set("gd-save-v3", JSON.stringify({ version: 3, phase: "play" }));
  eq(GD.store.load().error, "corrupt", "不完整存档报corrupt");
  mem.set("gd-save-v3", JSON.stringify({ version: 2 }));
  eq(GD.store.load().error, "oldversion", "v2数据(新键)报oldversion");
  // 旧键存档：入口仍显示、load 报旧版，确认前保留原档
  mem.delete("gd-save-v3");
  mem.set("gd-save-v2", JSON.stringify({ version: 2 }));
  ok(GD.store.hasRaw(), "仅旧键存档仍显示继续入口");
  eq(GD.store.load().error, "oldversion", "旧键存档报oldversion");
  ok(!!mem.get("gd-save-v2"), "确认前旧档保留");
  GD.store.clearLegacy();
  ok(!mem.has("gd-save-v2"), "确认后clearLegacy删除旧档");
}

resetPool();
/* ================= 12. AI 领出策略 ================= */
{
  // 构造 334455 + 9：应领出连对而非单张
  const hand = gN(3, 2).concat(gN(4, 2)).concat(gN(5, 2)).concat(g([[9, "S"]]));
  const cards = GD.ai.decide({
    currentLevel: 2, difficulty: "normal", hands: [hand, [], [], []],
    trick: { target: null },
  }, 0).cards;
  eq(cards.length, 6, "普通AI领出6张");
  const play = GD.rules.identify(cards, 2);
  eq(play.type, "dpairs", "领出连对334455而非拆单");

  // 简单难度允许随意（只验证不崩溃、出牌合法）
  const dEasy = GD.ai.decide({
    currentLevel: 2, difficulty: "easy", hands: [hand, [], [], []],
    trick: { target: null },
  }, 0);
  if (dEasy.cards) ok(!!GD.rules.identify(dEasy.cards, 2), "简单AI出牌也合法");
}

/* ================= 13. 整场自动模拟 ================= */
function runOneMatch(difficulty) {
  mem.clear();
  const s = GD.game.newMatch(difficulty);
  let guard = 0, aiFails = 0, handsPlayed = 0, playCount = 0;
  const flags = { tribute: false, anti: false, stuck: false };

  while (s.phase !== "matchEnd" && guard++ < 200000) {
    if (s.phase === "play") {
      const seat = s.awaiting.seat;
      const d = GD.ai.decide(s, seat);
      const r = GD.game.act(s, seat, d.cards || null);
      if (r.ok && playCount++ % 40 === 0) {
        const loaded = GD.store.load();
        if (!loaded || loaded.error) throw new Error("运行中存档损坏: " + (loaded && loaded.error));
      }
      if (!r.ok) {
        aiFails++;
        if (s.phase === "play" && s.awaiting.seat === seat && s.awaiting.kind === "follow") {
          GD.game.act(s, seat, null);
        } else throw new Error("AI非法且无法兜底: " + r.reason);
      }
    } else if (s.phase === "handEnd") {
      handsPlayed++;
      const ids = new Set();
      const allCards = s.hands.flat()
        .concat(s.pile || [])
        .concat(s.table.filter((x) => x && x !== "pass").flatMap((x) => x.cards));
      for (const c of allCards) {
        if (ids.has(c.id)) throw new Error("牌id重复");
        ids.add(c.id);
      }
      if (ids.size !== 108) throw new Error("牌数不守恒");
      if (s.handResult.stuck) flags.stuck = true;
      GD.game.continueAfterHand(s);
    } else if (s.phase === "tribute") {
      const t = s.tribute;
      if (t.anti) { flags.anti = true; GD.game.finishAnti(s); continue; }
      flags.tribute = true;
      if (t.stage === "give") {
        const p = t.pairs[t.idx];
        const rr = GD.game.giveTribute(s, GD.game.autoGive(s, p.from).id);
        if (!rr.ok) throw new Error("自动进贡失败: " + rr.reason);
      } else {
        const p = t.pairs[t.idx];
        const rr = GD.game.returnTribute(s, GD.game.autoReturn(s, p).id);
        if (!rr.ok) throw new Error("自动还贡失败: " + rr.reason);
      }
    }
  }
  return { s, guard, aiFails, handsPlayed, flags };
}

const MATCHES = 120;
const seedStamp = new Date().toISOString();
let totalHands = 0;
const anyFlags = { tribute: false, anti: false, stuck: false };
for (let i = 0; i < MATCHES; i++) {
  const r = runOneMatch(i % 2 ? "easy" : "normal");
  totalHands += r.handsPlayed;
  Object.keys(anyFlags).forEach((k) => (anyFlags[k] = anyFlags[k] || r.flags[k]));
  eq(r.s.phase, "matchEnd", `对局#${i} 正常结束`);
  ok(r.aiFails === 0, `对局#${i} AI零非法 (${r.aiFails})`);
  ok(typeof r.s.matchWinner === "number", `对局#${i} 有胜方`);
}
console.log(`  seed时间戳=${seedStamp}；${MATCHES}场/${totalHands}局；` +
  `进贡${anyFlags.tribute ? "✓" : "—"} 抗贡${anyFlags.anti ? "✓" : "—"} 卡A${anyFlags.stuck ? "✓" : "—"}`);
ok(anyFlags.tribute && anyFlags.anti && anyFlags.stuck, "关键流程都被覆盖");

/* ================= 14. 恢复存档后打完 ================= */
{
  mem.clear();
  let s = GD.game.newMatch("normal");
  for (let i = 0; i < 50 && s.phase === "play"; i++) {
    const d = GD.ai.decide(s, s.awaiting.seat);
    GD.game.act(s, s.awaiting.seat, d.cards || null);
  }
  let s2 = GD.store.load();
  ok(!!s2 && !s2.error, "中途存档可恢复");
  let guard = 0;
  while (s2.phase !== "matchEnd" && guard++ < 200000) {
    if (s2.phase === "play") {
      const r = GD.game.act(s2, s2.awaiting.seat, GD.ai.decide(s2, s2.awaiting.seat).cards || null);
      if (!r.ok) throw new Error("恢复后AI失败");
    } else if (s2.phase === "handEnd") GD.game.continueAfterHand(s2);
    else if (s2.phase === "tribute") {
      const t = s2.tribute;
      if (t.anti) GD.game.finishAnti(s2);
      else if (t.stage === "give") GD.game.giveTribute(s2, GD.game.autoGive(s2, t.pairs[t.idx].from).id);
      else GD.game.returnTribute(s2, GD.game.autoReturn(s2, t.pairs[t.idx]).id);
    }
  }
  eq(s2.phase, "matchEnd", "恢复后打完整场");
}

/* ================= 15. 结算预告与下一局实际级牌一致 =================
 * 直接走真实 endHand → continueAfterHand，不另造测试专用计算
 */
{
  function settleCheck(name, levels, order, exp) {
    mem.clear();
    const s = GD.game.newMatch("normal");
    s.levels = levels.slice();
    s.levelTeam = 0; // 本组各场景进入本局时级牌均为 levels[0]（较高者在我方）
    s.currentLevel = Math.max(levels[0], levels[1]);
    s.finished = order.slice();
    GD.game.endHand(s);
    const r = s.handResult;

    if (exp.passed) {
      ok(r.passed, name + "：过A");
      eq(r.nextCurrentLevel, null, name + "：过A不预告下一局");
      GD.game.continueAfterHand(s);
      eq(s.phase, "matchEnd", name + "：进入整场结束");
      return;
    }
    eq(r.nextCurrentLevel, exp.next, name + "：预告级牌");
    eq(JSON.stringify(r.levelsNext), JSON.stringify(exp.levelsNext),
      name + "：双方累计级数");
    GD.game.continueAfterHand(s);
    eq(s.currentLevel, exp.next, name + "：实际级牌=预告");
    eq(s.levelTeam, r.winTeam, name + "：定级队=头游队伍");
  }

  // 对方头游 delta1：[5,2] → [5,3]，头游方定级，下一副打 3（新口径，旧口径误为5）
  settleCheck("对方头游仍落后", [5, 2], [1, 0, 2, 3],
    { next: 3, levelsNext: [5, 3] });
  // 追平：[5,4] → [5,5]
  settleCheck("追平", [5, 4], [1, 0, 2, 3],
    { next: 5, levelsNext: [5, 5] });
  // 反超：[5,4] 对方delta2 → [5,6]
  settleCheck("反超", [5, 4], [1, 0, 3, 2],
    { next: 6, levelsNext: [5, 6] });
  // 高级队获胜：[5,2] 我方delta2 → [7,2]
  settleCheck("高级队获胜", [5, 2], [0, 1, 2, 3],
    { next: 7, levelsNext: [7, 2] });
  // 卡A：delta1（二三名都是对方）→ 留A重打，级牌仍14，级数不变
  settleCheck("卡A", [14, 14], [0, 1, 3, 2],
    { next: 14, levelsNext: [14, 14] });
  // 过A：delta2 → 整场结束，无下一局预告
  settleCheck("过A", [14, 13], [0, 1, 2, 3], { passed: true });
}

/* ================= 16. 五种异常 v3 存档逐一拒绝 ================= */
{
  mem.clear();
  const base = GD.game.newMatch("normal"); // play 阶段真实合法状态
  const mutate = (fn) => {
    const s = JSON.parse(JSON.stringify(base));
    fn(s);
    return s;
  };
  const rejected = (name, s) => {
    ok(!GD.game.validateState(s), name + "：validateState 拒绝");
    mem.clear();
    GD.store.save(s); // 直接写入异常串，读时必须被识别
    const loaded = GD.store.load();
    ok(loaded && loaded.error === "corrupt", name + "：load 返回 corrupt");
  };
  rejected("座位越界 awaiting.seat=99", mutate((s) => { s.awaiting.seat = 99; }));
  rejected("牌点非法 rank=99", mutate((s) => { s.hands[0][0].rank = 99; }));
  rejected("花色非法 suit", mutate((s) => {
    const c = s.hands[0][0].suit === null ? s.hands[0][1] : s.hands[0][0];
    c.suit = "not-a-suit";
  }));
  rejected("名次重复 finished=[0,0]", mutate((s) => { s.finished = [0, 0]; }));
  rejected("play 阶段 trick=null", mutate((s) => { s.trick = null; }));

  // 额外整数/范围边界：浮点座位、越界级牌均拒绝
  rejected("浮点座位", mutate((s) => { s.awaiting.seat = 1.5; }));
  rejected("级牌越界", mutate((s) => { s.levels = [2, 15]; }));
}

/* ================= 17. 真实流程正向生成→重载→继续 ================= */
{
  const KEYS = [
    "play-lead", "play-follow", "play-pass", "pause",
    "trib-single-given",
    "trib-double-onegiven", "trib-double-bothgiven", "trib-double-onereturned",
    "trib-complete", "trib-anti", "handEnd", "matchEnd",
  ];
  const got = {};
  const grab = (key, s) => {
    if (!got[key]) got[key] = JSON.parse(JSON.stringify(s));
  };
  const allGot = () => KEYS.every((k) => got[k]);

  for (let m = 0; m < 80 && !allGot(); m++) {
    mem.clear();
    const s = GD.game.newMatch("normal");
    let guard = 0;
    while (s.phase !== "matchEnd" && guard++ < 200000) {
      ok(GD.game.validateState(s), "采集过程中每个状态自身合法");
      if (s.phase === "play") {
        const aw = s.awaiting;
        if (aw.kind === "lead") grab("play-lead", s);
        else {
          grab("play-follow", s);
          if (s.table.some((x) => x === "pass")) grab("play-pass", s);
          // 暂停态：复制一份当前局面并置 paused
          if (!got.pause) {
            const p = JSON.parse(JSON.stringify(s));
            p.paused = true;
            if (GD.game.validateState(p)) grab("pause", p);
          }
        }
        const seat = aw.seat;
        const d = GD.ai.decide(s, seat);
        const r = GD.game.act(s, seat, d.cards || null);
        if (!r.ok && s.phase === "play" && s.awaiting.seat === seat) {
          GD.game.act(s, seat, null);
        }
      } else if (s.phase === "handEnd") {
        grab("handEnd", s);
        GD.game.continueAfterHand(s);
      } else {
        const t = s.tribute;
        if (t.anti) {
          grab("trib-anti", s);
          GD.game.finishAnti(s);
          continue;
        }
        const double = t.pairs.length === 2;
        if (t.stage === "give") {
          if (double && t.idx === 1) grab("trib-double-onegiven", s);
          const p = t.pairs[t.idx];
          GD.game.giveTribute(s, GD.game.autoGive(s, p.from).id);
        } else {
          if (double) {
            if (t.idx === 0) grab("trib-double-bothgiven", s);
            else grab("trib-double-onereturned", s);
          } else grab("trib-single-given", s);
          const p = t.pairs[t.idx];
          GD.game.returnTribute(s, GD.game.autoReturn(s, p).id);
          if (s.phase === "play") grab("trib-complete", s);
        }
      }
    }
    if (s.phase === "matchEnd") grab("matchEnd", s);
  }

  // 108 唯一归属：手里 + 桌上 + 弃牌堆 + 进贡暂存
  function conservation(s) {
    const ids = new Set();
    const eat = (arr) => {
      for (const c of arr) {
        if (ids.has(c.id)) return false;
        ids.add(c.id);
      }
      return true;
    };
    for (const h of s.hands) if (!eat(h)) return false;
    for (const it of s.table) if (it && it !== "pass") { if (!eat(it.cards)) return false; }
    if (!eat(s.pile)) return false;
    if (s.phase === "tribute") {
      const t = s.tribute;
      const staged = [];
      if (t.stage === "give") for (let i = 0; i < t.idx; i++) staged.push(t.pairs[i].card);
      else for (let i = t.idx; i < t.pairs.length; i++) staged.push(t.pairs[i].card);
      if (!eat(staged)) return false;
    }
    return ids.size === 108;
  }

  // 对重载后的局面推进一个真实步骤
  function continueOne(s, key) {
    if (key === "matchEnd") return;
    if (key === "handEnd") { GD.game.continueAfterHand(s); return; }
    if (key === "trib-anti") { GD.game.finishAnti(s); return; }
    if (key === "pause") s.paused = false;
    if (s.phase === "tribute") {
      const t = s.tribute;
      const p = t.pairs[t.idx];
      if (t.stage === "give") GD.game.giveTribute(s, GD.game.autoGive(s, p.from).id);
      else GD.game.returnTribute(s, GD.game.autoReturn(s, p).id);
      return;
    }
    const seat = s.awaiting.seat;
    const d = GD.ai.decide(s, seat);
    const r = GD.game.act(s, seat, d.cards || null);
    if (!r.ok && s.phase === "play" && s.awaiting.seat === seat) {
      GD.game.act(s, seat, null);
    }
  }

  for (const key of KEYS) {
    ok(!!got[key], `采集到真实局面：${key}`);
    if (!got[key]) continue;
    mem.clear();
    GD.store.save(got[key]);
    const loaded = GD.store.load();
    ok(loaded && !loaded.error, `${key}：重载成功`);
    if (!loaded || loaded.error) continue;
    ok(conservation(loaded), `${key}：108 张唯一归属`);

    // 阶段含义核查：轮次/级牌/名次
    if (loaded.phase === "play") {
      ok(loaded.hands[loaded.awaiting.seat].length > 0, `${key}：待行动者持牌`);
      ok(GD.LEVEL_NAME[loaded.currentLevel], `${key}：级牌可读`);
    } else if (loaded.phase === "handEnd") {
      eq(JSON.stringify(loaded.finished), JSON.stringify(loaded.handResult.order),
        `${key}：名次与结算一致`);
      eq(loaded.handResult.level, loaded.currentLevel, `${key}：结算级牌一致`);
    } else if (loaded.phase === "tribute") {
      const t = loaded.tribute;
      const p = t.pairs[t.idx];
      if (t.stage === "return" && !t.anti) {
        // 已贡未还：贡牌不在进贡方手中
        ok(!loaded.hands[p.from].some((c) => c.id === p.card.id),
          `${key}：贡牌已离手`);
        if (t.idx > 0) {
          const q = t.pairs[t.idx - 1];
          ok(loaded.hands[q.from].some((c) => c.id === q.returnCard.id),
            `${key}：还牌已到进贡方`);
          ok(loaded.hands[q.to].some((c) => c.id === q.card.id),
            `${key}：贡牌已到接收方`);
        }
      }
    }

    continueOne(loaded, key);
    ok(GD.game.validateState(loaded), `${key}：继续一步后仍合法`);
  }
}

/* ================= 18. 存档结果与写入失败分类（隔离存储） ================= */
{
  const realStorage = global.localStorage;
  const s0 = GD.game.newMatch("normal"); // 正常存储下准备局面
  const failStorage = (err) => {
    global.localStorage = {
      getItem: () => null,
      setItem() { throw err; },
      removeItem() {},
    };
  };

  failStorage({ name: "QuotaExceededError", code: 22 });
  const r1 = GD.store.save(s0);
  ok(!r1.ok && r1.error === "quota", "配额错误归类 quota");
  ok(!GD.store.load(), "写入失败后读不到新存档（未标记已保存）");

  failStorage({ name: "SecurityError", code: 18 });
  const r2 = GD.store.save(s0);
  ok(!r2.ok && r2.error === "unavailable", "其他错误归类 unavailable");

  // 恢复真实存储：保存成功，可正常读取
  global.localStorage = realStorage;
  const r3 = GD.store.save(s0);
  ok(r3.ok && GD.store.load() && !GD.store.load().error, "恢复后保存与读取成功");
  mem.clear(); // 隔离清理，不留下测试局面
}

/* ================= 19. 百搭映射一致性 ================= */
{
  function physicalIntact(card, rank, suit) {
    return card.rank === rank && card.suit === suit;
  }

  // a) 自然级牌进顺子：打5，3S 4H 5D 6C 7S（混花色，避免被识别成同花顺），5D 不是配牌
  resetPool();
  const stCards = g([[3, "S"], [4, "H"], [5, "D"], [6, "C"], [7, "S"]]);
  const st = GD.rules.resolveSubmission(stCards, null, 5);
  ok(st.ok && st.play.type === "straight", "自然级牌组成顺子");
  eq(st.play.mapping.length, 0, "自然级牌不产生代替映射");

  // b) 配牌补同花顺：打5，黑桃 6,7,8,9 + H5 → 补黑桃10
  resetPool();
  const sfCards = g([[6, "S"], [7, "S"], [8, "S"], [9, "S"], [5, "H"]]);
  const h5 = sfCards[4];
  const sf = GD.rules.resolveSubmission(sfCards, null, 5);
  ok(sf.play.type === "sflush", "配牌补同花顺");
  eq(sf.play.mapping.length, 1, "同花顺恰一条映射");
  ok(sf.play.mapping[0].id === h5.id && sf.play.mapping[0].rank === 10 &&
     sf.play.mapping[0].suit === "S", "映射确定为 H5→黑桃10");
  ok(physicalIntact(h5, 5, "H"), "映射不改变物理牌");

  // c) 两张配牌以本点身份成对：两个 HJ（打J）→ 级牌对，全部 natural
  resetPool();
  const ww = g([[11, "H"], [11, "H"]]);
  const wp = GD.rules.resolveSubmission(ww, null, 11);
  ok(wp.play.type === "pair", "两张配牌成级牌对");
  ok(wp.play.mapping.length === 2 && wp.play.mapping.every((m) => m.natural),
    "两张配牌均以本点身份参与（不滥标代替）");

  // H5 与另一张级牌5 成对：H5 以本点身份参与
  resetPool();
  const lw = g([[5, "S"], [5, "H"]]);
  const lwp = GD.rules.resolveSubmission(lw, null, 5);
  ok(lwp.play.type === "pair" && lwp.play.mapping.length === 1 &&
     lwp.play.mapping[0].natural, "配牌与自然级牌成对时按本点身份");

  // d) 歧义六牌 6677WW（打J）：每个解释映射各自闭合且互不相同
  resetPool();
  const amb = gN(6, 2).concat(gN(7, 2)).concat(g([[11, "H"], [11, "H"]]));
  const interps = GD.rules.analyze(amb, 11);
  ok(interps.some((p) => p.type === "steel") && interps.some((p) => p.type === "dpairs"),
     "歧义六牌含钢板与连对");
  for (const p of interps) {
    const wids = new Set(p.cards.filter((c) => GD.isWild(c, 11)).map((c) => c.id));
    const mids = new Set(p.mapping.map((x) => x.id));
    eq(wids.size, mids.size, `「${p.type}」映射数=配牌数`);
    for (const x of p.mapping) {
      ok(wids.has(x.id), `「${p.type}」映射只属于真实配牌`);
      ok(x.natural || (x.rank >= 2 && x.rank <= 14 &&
        (!x.suit || GD.SUITS.indexOf(x.suit) >= 0)), "代替身份合法");
    }
  }
  // 钢板解释：W→6/7；连对解释：两个 W→5（55/66/77）
  const steelP = interps.find((p) => p.type === "steel");
  const dpP = interps.find((p) => p.type === "dpairs");
  ok(steelP.mapping.map((m) => m.rank).sort().join(",") === "6,7",
     "钢板映射 6/7 got " + steelP.mapping.map((m) => m.rank).join(","));
  ok(dpP.mapping.length === 2 && dpP.mapping.every((m) => m.rank === 5),
     "连对映射双补 5");

  // e) 不同目标下采用不同解释：压连对目标→dpairs；压小钢板→steel
  resetPool();
  const amb2 = gN(6, 2).concat(gN(7, 2)).concat(g([[11, "H"], [11, "H"]]));
  const dpTarget = GD.rules.identify(
    g([[3, "S"], [3, "H"], [4, "D"], [4, "C"], [5, "S"], [5, "H"]]), 11);
  const rDp = GD.rules.resolveSubmission(amb2, dpTarget, 11);
  // 可行连对解释有 55/66/77 与 66/77/88；最强为 66/77/88（双 W→8）
  ok(rDp.play.type === "dpairs" && rDp.play.mapping.every((m) => m.rank === 8),
     "压连对采用最强连对解释 66/77/88 got " +
     rDp.play.mapping.map((m) => m.rank).join(","));

  resetPool();
  const amb3 = gN(6, 2).concat(gN(7, 2)).concat(g([[11, "H"], [11, "H"]]));
  const steelTarget = GD.rules.identify(gN(3, 3).concat(gN(4, 3)), 11);
  const rSt = GD.rules.resolveSubmission(amb3, steelTarget, 11);
  ok(rSt.play.type === "steel" &&
     rSt.play.mapping.map((m) => m.rank).sort().join(",") === "6,7",
     "压钢板采用钢板解释");

  // f) 批量：真实手牌枚举的每个 play，映射必须与实际配牌一一对应
  for (let i = 0; i < 8; i++) {
    mem.clear();
    const s = GD.game.newMatch("normal");
    for (let seat = 0; seat < 4; seat++) {
      for (const p of GD.rules.enumerate(s.hands[seat], s.currentLevel)) {
        const wids = new Set(
          p.cards.filter((c) => GD.isWild(c, s.currentLevel)).map((c) => c.id));
        const mids = p.mapping.map((x) => x.id);
        ok(mids.length === wids.size && mids.every((id) => wids.has(id)),
          `枚举「${GD.TYPE_LABEL[p.type]}」映射与配牌一致`);
        if (p.type === "sflush") {
          const suit = p.cards.find((c) => !GD.isWild(c, s.currentLevel)).suit;
          ok(p.mapping.every((m) => m.natural || m.suit === suit),
            "同花顺补牌花色与实际一致");
        }
      }
    }
  }
}

/* ================= 20. v1.2.1 返修：结算关联字段交叉校验 + 炸弹点数显示口径 =================
 * 结算反例从真实对局的 handEnd 存档派生（只动单字段），首次加载即必须拒绝；
 * 合法升级/封顶/卡A/过A/不同队仍可恢复，且每次继续后 currentLevel === levels[levelTeam]
 */
{
  // 真实打到结算（首副 levels=[2,2]，必为普通升级：非 passed/stuck）
  function reachHandEnd() {
    const s = GD.game.newMatch("normal");
    let guard = 0;
    while (s.phase === "play" && guard++ < 3000) {
      const seat = s.awaiting.seat;
      const r = GD.game.act(s, seat, GD.ai.decide(s, seat).cards || null);
      if (!r.ok) GD.game.act(s, seat, null);
    }
    if (s.phase !== "handEnd") throw new Error("未到结算");
    return s;
  }

  mem.clear();
  const base = reachHandEnd();
  ok(base.handResult.passed === false && base.handResult.stuck === false,
    "首副结算为普通升级");

  function corruptLoad(name, mutateFn) {
    const s = JSON.parse(JSON.stringify(base));
    mutateFn(s.handResult);
    ok(!GD.game.validateState(s), name + "：validateState 拒绝");
    mem.clear();
    GD.store.save(s);
    const loaded = GD.store.load();
    ok(loaded && loaded.error === "corrupt", name + "：首次 load 即返回 corrupt");
  }
  // 独立验收反例：仅改 newLevel
  corruptLoad("newLevel 与升级推导矛盾", (r) => { r.newLevel += 1; });
  corruptLoad("levelsNext 胜方槽矛盾", (r) => { r.levelsNext[r.winTeam] += 1; });
  corruptLoad("nextCurrentLevel 矛盾", (r) => {
    if (r.nextCurrentLevel >= 14) throw new Error("首副 nextCurrentLevel 不应为 A");
    r.nextCurrentLevel += 1;
  });
  corruptLoad("nextLevelTeam 矛盾", (r) => { r.nextLevelTeam = 1 - r.winTeam; });
  corruptLoad("delta 与名次矛盾", (r) => { r.delta = r.delta === 3 ? 2 : 3; });
  corruptLoad("winTeam 与名次矛盾", (r) => { r.winTeam = 1 - r.winTeam; });
  corruptLoad("oldLevel 与 levels 矛盾", (r) => { r.oldLevel = r.oldLevel === 2 ? 14 : 2; });
  // levelsNext 负方槽：r 内部可自洽，但与真实 levels 对照必须拒绝
  corruptLoad("levelsNext 负方槽矛盾", (r) => { r.levelsNext[1 - r.winTeam] += 1; });

  // 合法普通升级继续：级数应用、级牌不变式成立、状态合法
  mem.clear();
  const s2 = reachHandEnd();
  const r2 = s2.handResult;
  GD.game.continueAfterHand(s2);
  eq(s2.levels[r2.winTeam], r2.newLevel, "胜方级数已应用");
  eq(s2.levelTeam, r2.winTeam, "定级队=头游队");
  ok(s2.currentLevel === s2.levels[s2.levelTeam],
    "普通升级继续后 currentLevel===levels[levelTeam]");
  ok(GD.game.validateState(s2), "普通升级继续后状态合法");

  // 构造结算：levels/名次 → endHand，检查可校验性与继续结果
  function craftedEnd(levels, order, team) {
    const s = GD.game.newMatch("normal");
    s.levels = levels.slice();
    s.levelTeam = team;
    s.currentLevel = levels[team];
    s.finished = order.slice();
    GD.game.endHand(s);
    ok(GD.game.validateState(s), `结算态合法（${levels}/${order}）`);
    return s;
  }
  // 封顶到 A：13 +2 → 14
  let sc = craftedEnd([13, 2], [0, 1, 2, 3], 0);
  eq(sc.handResult.newLevel, 14, "封顶到 A 不超过 14");
  GD.game.continueAfterHand(sc);
  eq(sc.currentLevel, 14, "封顶后下副打 A");
  ok(sc.currentLevel === sc.levels[sc.levelTeam], "封顶继续后级牌不变式");
  // 卡 A：A 队 delta1 → 留 A 重打
  let sk = craftedEnd([14, 2], [0, 1, 3, 2], 0);
  ok(sk.handResult.stuck && !sk.handResult.passed, "卡 A 标记");
  eq(sk.handResult.newLevel, 14, "卡 A 新级数仍 14");
  GD.game.continueAfterHand(sk);
  eq(sk.currentLevel, 14, "卡 A 重打 A");
  ok(sk.currentLevel === sk.levels[sk.levelTeam], "卡A继续后级牌不变式");
  // 过 A：A 队 delta3 → 整场结束
  let sp = craftedEnd([14, 2], [0, 2, 1, 3], 0);
  ok(sp.handResult.passed && !sp.handResult.stuck, "过 A 标记");
  GD.game.continueAfterHand(sp);
  eq(sp.phase, "matchEnd", "过 A 进入整场结束");
  ok(GD.game.validateState(sp), "matchEnd 状态合法");
  // 不同队：落后方头游升级，定级队切换
  let so = craftedEnd([5, 2], [1, 0, 2, 3], 0);
  eq(so.handResult.winTeam, 1, "对方头游：winTeam=1");
  GD.game.continueAfterHand(so);
  eq(so.levelTeam, 1, "定级队切到对方");
  ok(so.currentLevel === so.levels[1], "级牌=对方升级后级数");

  /* —— 炸弹点数显示的数据口径（显示层 rankByValue 的依据） —— */
  // 打 2/5/A：四张非红桃自然级牌 → 炸弹 value=15、点名由 currentLevel 还原
  for (const L of [2, 5, 14]) {
    resetPool();
    const four = gN(L, 4, (c) => c.suit !== "H");
    const p = GD.rules.identify(four, L);
    ok(p.type === "bomb" && p.size === 4 && p.value === 15,
      `打${GD.RANK_NAME[L]}：四张级牌炸弹 value=15`);
    eq(GD.RANK_NAME[L], L === 14 ? "A" : String(L),
      `打${GD.RANK_NAME[L]}：级牌点名可还原`);
  }
  // 5 张 / 6 张级牌炸弹
  resetPool();
  const five = gN(2, 5, (c) => c.suit !== "H");
  ok(GD.rules.identify(five, 2).type === "bomb", "5 张级牌炸弹可识别");
  resetPool();
  const six = gN(2, 6, (c) => c.suit !== "H");
  const psix = GD.rules.identify(six, 2);
  ok(psix.type === "bomb" && psix.size === 6, "6 张级牌炸弹可识别");
  // 普通点数炸弹（打5出9999）：value=自然点数
  resetPool();
  const normal = gN(9, 4);
  const pn = GD.rules.identify(normal, 5);
  ok(pn.type === "bomb" && pn.value === 9, "普通炸弹 value=自然点数");
  // 配牌补本级炸弹：三张非配2 + 红桃2，配牌以本点（natural）身份参与
  resetPool();
  const wb = gN(2, 3, (c) => c.suit !== "H").concat(g([[2, "H"]]));
  const pw = GD.rules.resolveSubmission(wb, null, 2);
  ok(pw.ok && pw.play.type === "bomb" && pw.play.value === 15,
    "配牌补级牌炸弹仍为 value=15");
  ok(pw.play.mapping.length === 1 && pw.play.mapping[0].natural,
    "配牌补本级炸弹时按本点身份（不标代替）");
}

/* ================= 21. v1.2.2 返修：整场结束档结构防护 =================
 * matchEnd 的 handResult 缺 order 等坏字段曾使 validateState 自身抛 TypeError、
 * load 把异常传播到「继续上局」按钮。现在首次 load 必须安全返回 corrupt；
 * 合法 matchEnd / handEnd / 单贡 / 双贡仍可恢复继续。
 */
{
  // 构造真实的 passed 整场结束档：A 队在 14 级双下（delta3）过 A
  function reachMatchEnd() {
    const s = GD.game.newMatch("normal");
    s.levels = [14, 2];
    s.levelTeam = 0;
    s.currentLevel = 14;
    s.finished = [0, 2, 1, 3]; // 头二游都是我方 → delta3 过 A
    GD.game.endHand(s);
    if (!s.handResult.passed) throw new Error("夹具应为过A");
    GD.game.continueAfterHand(s);
    return s;
  }

  mem.clear();
  const goodEnd = reachMatchEnd();
  eq(goodEnd.phase, "matchEnd", "真实引擎进入整场结束");
  eq(goodEnd.matchWinner, goodEnd.handResult.winTeam, "胜方与结算一致");
  ok(GD.game.validateState(goodEnd), "合法 matchEnd 档校验通过");
  GD.store.save(goodEnd);
  const loadedEnd = GD.store.load();
  ok(loadedEnd && !loadedEnd.error, "合法 matchEnd 档可加载");

  // 结构反例：validateState 不抛异常、返回 false；首次 load 安全返回 corrupt
  function rejectEnd(name, mutateFn) {
    const s = JSON.parse(JSON.stringify(goodEnd));
    mutateFn(s.handResult);
    let threw = false, valid = true;
    try { valid = GD.game.validateState(s); } catch (e) { threw = true; }
    ok(!threw && !valid, name + "：校验安全拒绝（不抛异常）");
    mem.clear();
    GD.store.save(s);
    let loaded;
    try { loaded = GD.store.load(); } catch (e) { loaded = { error: "THREW:" + e.message }; }
    ok(loaded && loaded.error === "corrupt", name + "：首次 load 返回 corrupt", );
  }
  rejectEnd("matchEnd 缺 order", (r) => { delete r.order; });
  rejectEnd("matchEnd order=null", (r) => { r.order = null; });
  rejectEnd("matchEnd order 为对象", (r) => { r.order = {}; });
  rejectEnd("matchEnd order 为字符串", (r) => { r.order = "0123"; });
  rejectEnd("matchEnd order 长度 3", (r) => { r.order = [0, 1, 2]; });
  rejectEnd("matchEnd order 长度 5", (r) => { r.order = [0, 1, 2, 3, 0]; });
  rejectEnd("matchEnd order 座位重复", (r) => { r.order = [0, 0, 1, 2]; });
  rejectEnd("matchEnd order 含越界座位", (r) => { r.order = [0, 1, 2, 9]; });

  // handResult=null 作用于状态本体
  mem.clear();
  const noHR = JSON.parse(JSON.stringify(goodEnd));
  noHR.handResult = null;
  ok(!GD.game.validateState(noHR), "handResult=null：校验拒绝");
  GD.store.save(noHR);
  ok(GD.store.load().error === "corrupt", "handResult=null：load 返回 corrupt");

  // matchWinner 矛盾档
  mem.clear();
  const badWinner = JSON.parse(JSON.stringify(goodEnd));
  badWinner.matchWinner = 1 - badWinner.handResult.winTeam;
  ok(!GD.game.validateState(badWinner), "matchWinner 矛盾：校验拒绝");
  GD.store.save(badWinner);
  ok(GD.store.load().error === "corrupt", "matchWinner 矛盾：load 返回 corrupt");

  /* --- 合法档恢复继续：handEnd、单贡、双贡 --- */
  // handEnd：真实 AI 打到结算
  function reachHandEnd2() {
    const s = GD.game.newMatch("normal");
    let guard = 0;
    while (s.phase === "play" && guard++ < 3000) {
      const seat = s.awaiting.seat;
      const r = GD.game.act(s, seat, GD.ai.decide(s, seat).cards || null);
      if (!r.ok) GD.game.act(s, seat, null);
    }
    if (s.phase !== "handEnd") throw new Error("未到结算");
    return s;
  }
  mem.clear();
  const he = reachHandEnd2();
  GD.store.save(he);
  let heLoaded = GD.store.load();
  ok(heLoaded && !heLoaded.error, "合法 handEnd 档可加载");
  GD.game.continueAfterHand(heLoaded);
  ok(["tribute", "play", "matchEnd"].indexOf(heLoaded.phase) >= 0,
    "handEnd 继续后进入合法阶段 " + heLoaded.phase);

  // 单贡 / 双贡：真实局面推进到进贡，每一步 give/return 后存档都必须可加载
  function tributeRound(doubleWant) {
    for (let tries = 0; tries < 120; tries++) {
      const s = GD.game.newMatch("normal");
      let guard = 0;
      while (s.phase === "play" && guard++ < 3000) {
        const seat = s.awaiting.seat;
        const r = GD.game.act(s, seat, GD.ai.decide(s, seat).cards || null);
        if (!r.ok) GD.game.act(s, seat, null);
      }
      if (s.phase !== "handEnd") continue;
      GD.game.continueAfterHand(s);
      if (s.phase === "tribute" && !s.tribute.anti &&
          (s.tribute.pairs.length === 2) === doubleWant) return s;
    }
    throw new Error(doubleWant ? "未找到双贡局面" : "未找到单贡局面");
  }
  for (const doubleWant of [false, true]) {
    const s = tributeRound(doubleWant);
    const tag = doubleWant ? "双贡" : "单贡";
    let steps = 0;
    while (s.phase === "tribute" && steps++ < 10) {
      const t = s.tribute;
      const p = t.pairs[t.idx];
      const r = t.stage === "give"
        ? GD.game.giveTribute(s, GD.game.autoGive(s, p.from).id)
        : GD.game.returnTribute(s, GD.game.autoReturn(s, p).id);
      ok(r.ok, tag + " 贡/还步骤成功");
      GD.store.save(s);
      const back = GD.store.load();
      ok(back && !back.error, tag + " 中途存档可加载（" + t.stage + "#" + t.idx + "）");
    }
    ok(s.phase === "play", tag + " 完成后回到出牌");
    ok(GD.game.validateState(s), tag + " 完成后状态合法");
  }
  mem.clear();
}

/* ================= 22. v1.3：战术场景 / 信息边界 / 练习 / 战绩 / 音效 =================
 * 战术夹具只用规则层合法构造 + 统一入口 GD.ai.recommend；不断言"任何局面都不许拆"，
 * 每个期望都来自结构评分的一般倾向（保组合、让路、拦截、收尾、保结构贡还）。
 */
{
  // —— 夹具：我的手牌 + 桌上目标牌，其余真实牌按 counts 分给别家（仅用于余牌数与守恒） ——
  function tacticState(myHand, targetCards, opts) {
    opts = opts || {};
    const level = opts.level || 2;
    const used = new Set(myHand.map((c) => c.id));
    const targetSeat = opts.targetSeat == null ? 1 : opts.targetSeat;
    const table = [null, null, null, null];
    let log = [];
    if (targetCards) {
      for (const c of targetCards) used.add(c.id);
      const tp = GD.rules.identify(targetCards, level);
      table[targetSeat] = { cards: targetCards, play: tp };
      log = [{
        kind: "play", seat: targetSeat, ids: targetCards.map((c) => c.id),
        play: { type: tp.type, value: tp.value, size: tp.size },
      }];
    }
    if (opts.log) log = opts.log;
    const rest = GD.buildDeck().filter((c) => !used.has(c.id));
    const hands = [myHand.slice(), [], [], []];
    let counts = opts.counts;
    if (!counts) {
      const b = Math.floor(rest.length / 3);
      counts = [0, b, b, rest.length - 2 * b];
    }
    let k = 0;
    for (let s = 1; s <= 3; s++) {
      for (let i = 0; i < counts[s]; i++) hands[s].push(rest[k++]);
    }
    if (k !== rest.length) throw new Error("夹具牌数不守恒 " + k + "/" + rest.length);
    let trick = null, awaiting = null;
    if (targetCards) {
      // floorSeat：若出牌者已出完且其对家还在，按引擎口径对家接风，否则出牌者掌墩
      const outNow = hands[targetSeat].length === 0;
      const floor = outNow && hands[targetSeat ^ 2].length > 0 ? targetSeat ^ 2 : targetSeat;
      const pending = [];
      for (let i = 1; i <= 3; i++) {
        const s = (targetSeat + i) % 4;
        if (hands[s].length > 0 && s !== floor) pending.push(s);
      }
      trick = { target: table[targetSeat].play, targetSeat, floorSeat: floor, pending };
      awaiting = { kind: "follow", seat: 0 };
    } else {
      trick = { target: null, targetSeat: null, floorSeat: 0, pending: [] };
      awaiting = { kind: "lead", seat: 0 };
    }
    return {
      version: 3, matchId: "tac-" + Math.random().toString(36).slice(2), handId: "h1",
      difficulty: opts.difficulty || "normal", mode: "match", stratSeed: 42, gen: 1,
      phase: "play", paused: false, autoPilot: false, organize: false,
      levels: [level, 2], levelTeam: 0, currentLevel: level,
      hands, table, pile: [], finished: (opts.finished || []).slice(),
      trick, awaiting, handResult: null, tribute: null, matchWinner: null,
      log, lastTrick: null,
    };
  }
  const fixedRng = (v) => () => v;
  function rec(state, tier, rnd) {
    const obs = GD.observe.build(state, 0);
    return GD.ai.recommend(obs, { tier: tier || "normal", rng: rnd || fixedRng(0.5) });
  }
  const ranksOf = (cs) => cs.map((c) => c.rank);
  const idsOf = (cs) => cs.map((c) => c.id).sort((a, b) => a - b).join(",");

  // —— A. 保炸：四K+AA 跟 QQ，应拆 AA 保四K（normal/hard 一致） ——
  resetPool();
  {
    const my = gN(13, 4).concat(gN(14, 2));
    const target = gN(12, 2);
    for (const tier of ["normal", "hard"]) {
      const r = rec(tacticState(my, target, { counts: [0, 34, 33, 33] }), tier);
      eq(r.action, "play", "保炸(" + tier + ")：选择跟牌而非不要");
      eq(r.cards.length, 2, "保炸(" + tier + ")：跟两张");
      eq(r.cards[0].rank, 14, "保炸(" + tier + ")：出 AA");
      const left = my.filter((c) => c.rank === 13);
      eq(GD.rules.identify(left, 2).type, "bomb", "保炸(" + tier + ")：四张 K 仍是炸弹");
    }
  }

  // —— B. 保顺：45678+J+K 跟单3，应出 J 保顺（不拆顺出小牌） ——
  resetPool();
  {
    const my = g([[4, "S"], [5, "D"], [6, "C"], [7, "S"], [8, "D"], [11, "H"], [13, "C"]]);
    const target = g([[3, "S"]]);
    const r = rec(tacticState(my, target));
    eq(r.cards.length, 1, "保顺：跟单张");
    eq(r.cards[0].rank, 11, "保顺：出 J 而不是拆顺");
    const straight = my.filter((c) => [4, 5, 6, 7, 8].indexOf(c.rank) >= 0);
    eq(GD.rules.identify(straight, 2).type, "straight", "保顺：45678 顺子仍在");
  }

  // —— C. 不拆成型组：两张三张 + 三个对子，配两组三带二后仍有富余对子；
  //    跟小对时应出富余对子 99，不拆三张/三带二（保钢板是同一评分原则的特例） ——
  resetPool();
  {
    const my = gN(3, 3).concat(gN(4, 3)).concat(gN(5, 2), gN(7, 2), gN(9, 2));
    const target = g([[2, "S"], [2, "D"]]);
    const r = rec(tacticState(my, target, { level: 10 }));
    eq(r.action, "play", "保组：选择跟牌");
    eq(r.cards.length, 2, "保组：跟对子");
    const leftIds = new Set(r.cards.map((c) => c.id));
    const left = my.filter((c) => !leftIds.has(c.id));
    const fhs = GD.rules.enumerate(left, 10).filter((p) => p.type === "fullhouse");
    ok(fhs.length >= 2, "保组：跟牌后两组三带二完整保留（枚举含 " + fhs.length + " 个三带二）");
    const count = (rn) => left.filter((c) => c.rank === rn).length;
    eq(count(3), 3, "保组：三张 3 没动");
    eq(count(4), 3, "保组：三张 4 没动");
    ok(![3, 4].includes(r.cards[0].rank), "保组：不拆三张出对");
  }

  // —— D. 合理组合出完 / 领小散控权（不是"永远先出最大组合"） ——
  resetPool();
  {
    // 333+44 五张：三带二可一次出完，goout 置顶（允许把同点牌按整体组打出去）
    const my = gN(3, 3).concat(gN(4, 2));
    const r = rec(tacticState(my, null));
    eq(r.cards.length, 5, "出完：五张一手全出");
    eq(r.play.type, "fullhouse", "出完：三带二 33344");
    eq(r.reason, "goout", "出完：理由标记 goout");
  }
  resetPool();
  {
    // 五个单张领出：先送最小 3，A/K/Q/J 留作控权
    const my = g([[3, "S"], [14, "S"], [13, "S"], [12, "S"], [11, "S"]]);
    const r = rec(tacticState(my, null));
    eq(r.cards.length, 1, "领散：出单张");
    eq(r.cards[0].rank, 3, "领散：先出最小 3 留大牌控权");
  }

  // —— E. 配牌（打5，红桃5为配）：主动用配组顺；结构差时保留配牌 ——
  resetPool();
  {
    // 3 4 6 7 + 红桃5（配）：配牌补点成 34567 顺，五张一手出完（goout 稳定置顶）
    const my = g([[3, "S"], [4, "S"], [6, "S"], [7, "S"], [5, "H"]]);
    const r = rec(tacticState(my, null, { level: 5 }));
    ok(r.play.type === "straight" || r.play.type === "sflush", "用配：首选顺子/同花顺");
    eq(r.cards.length, 5, "用配：五张顺一手出完");
    ok(r.cards.some((c) => GD.isWild(c, 5)), "用配：顺子确实使用了红桃级牌");
  }
  resetPool();
  {
    // 配牌 + 333 + 44 + 单6：含配钢板虽能一次出 6 张，但先出不含配的三带二、
    // 让配牌把散张 6 配成对，结构代价更低
    const my = g([[5, "H"]]).concat(gN(3, 3)).concat(gN(4, 2)).concat(g([[6, "S"]]));
    const r = rec(tacticState(my, null, { level: 5 }));
    ok(!r.cards.some((c) => GD.isWild(c, 5)), "留配：首选不消耗配牌");
    eq(r.play.type, "fullhouse", "留配：先出 33344");
  }

  // —— F1. 队友领其最后一张 K：稳定让路（诊断④，100 个随机值全过，两档一致） ——
  resetPool();
  {
    const my = g([[14, "S"]]).concat(g([[3, "S"], [4, "S"], [5, "S"], [6, "S"], [7, "S"]]))
      .concat(g([[8, "S"], [9, "S"], [10, "S"], [11, "S"], [12, "S"]]));
    const target = g([[13, "S"]]); // 队友最后一张，已在桌上
    let passN = 0, tagSeen = null;
    for (const tier of ["normal", "hard"]) {
      for (let i = 0; i < 100; i++) {
        const r = rec(tacticState(my, target,
          { targetSeat: 2, counts: [0, 48, 0, 48], finished: [2] }), tier, fixedRng(i / 99));
        if (r.action === "pass") passN++;
        tagSeen = r.reason;
      }
      eq(passN, tier === "hard" ? 200 : 100, "让路(" + tier + ")：100 随机值全部不要");
    }
    ok(tagSeen === "partner" || tagSeen === "partner-near", "让路：理由来自队友协同 (" + tagSeen + ")");
    ok(!!rec(tacticState(my, target, { targetSeat: 2, counts: [0, 48, 0, 48], finished: [2] }), "hard").text,
      "让路：提示有可读理由");
  }

  // —— F2. 报单拦截：对手剩 1 张领小单，必须压 ——
  resetPool();
  {
    const my = g([[14, "S"]]).concat(g([[3, "S"], [4, "S"], [5, "S"], [6, "S"], [7, "S"]]));
    const target = g([[3, "D"]]); // 对手两张中出了一张3
    const r = rec(tacticState(my, target, { targetSeat: 1, counts: [0, 1, 50, 50] }), "hard");
    eq(r.action, "play", "报单：选择拦截");
    eq(r.cards[0].rank, 14, "报单：上 A 拦截");
    ok(r.metrics.lookups > 0, "报单：hard 触发残局精确路线查找 (" + r.metrics.lookups + ")");
  }

  // —— F2b. 截喂桥：seat3 报单，其队友 seat1 领小单喂牌，hard 坚决拦截 ——
  resetPool();
  {
    const my = g([[14, "S"]]).concat(g([[3, "S"], [4, "S"], [5, "S"], [6, "S"], [7, "S"]]));
    const target = g([[3, "D"]]);
    const st = tacticState(my, target, { targetSeat: 1, counts: [0, 50, 50, 1] });
    const rh = rec(st, "hard");
    eq(rh.action, "play", "截喂桥：hard 选择拦截");
    eq(rh.cards[0].rank, 14, "截喂桥：上 A");
    ok(rh.reason === "cut-feed", "截喂桥：理由标记 (" + rh.reason + ")");
    // normal 同局面合法即可（不强制档位结果一致）
    const rn = rec(st, "normal");
    ok(rn.action === "play" || rn.action === "pass", "截喂桥：normal 给出合法动作");
  }

  // —— F3. 报双拦截：对手剩 2 张领小单，手里的便宜选择只有拆级牌/炸，应上 A ——
  resetPool();
  {
    const my = g([[14, "S"]]).concat(gN(2, 3, (c) => c.suit !== "H")).concat(gN(3, 4));
    const target = g([[3, "D"]]);
    const r = rec(tacticState(my, target, { targetSeat: 1, counts: [0, 2, 48, 49] }));
    eq(r.action, "play", "报双：选择拦截");
    eq(r.cards[0].rank, 14, "报双：上 A（优于拆级牌/动炸）");
  }

  // —— F4. 炸后收尾：3333+44，对手剩1张领 K（小牌跟不起），炸后自己只剩一对 ——
  resetPool();
  {
    const my = gN(3, 4).concat(gN(4, 2));
    const target = g([[13, "S"]]);
    const r = rec(tacticState(my, target, { targetSeat: 1, counts: [0, 1, 50, 50] }), "hard");
    eq(r.action, "play", "炸收尾：出手");
    ok(GD.rules.isBombType(r.play), "炸收尾：用炸弹拦截");
    const leftIds = new Set(r.cards.map((c) => c.id));
    const left = my.filter((c) => !leftIds.has(c.id));
    eq(left.length, 2, "炸收尾：炸后剩两张");
    eq(GD.rules.identify(left, 2).type, "pair", "炸收尾：剩 44 一对可收");
  }

  // —— F5. 主动不要：打5，对手领 A，拆级牌5对才能跟，对手都还长 → 放过 ——
  resetPool();
  {
    const my = gN(5, 2, (c) => c.suit !== "H").concat(gN(3, 2)).concat(gN(4, 2))
      // 花色错开，避免意外形成“同花顺 + 最后一手”的合法收尾路线。
      .concat(g([[6, "S"], [7, "D"], [8, "C"], [9, "H"], [10, "S"]]));
    const target = g([[14, "S"]]);
    for (const tier of ["normal", "hard"]) {
      const r = rec(tacticState(my, target, { level: 5, counts: [0, 32, 32, 32] }), tier);
      eq(r.action, "pass", "主动不要(" + tier + ")：拆级牌对代价过大");
      ok(!!r.text, "主动不要(" + tier + ")：给出真实理由");
    }
  }

  // —— G. 接风：队友出完最后一墩，其余两家不要，对家（seat0）接风领出 ——
  resetPool();
  {
    const last = g([[13, "S"]]); // 队友领出的最后一张 K
    const rest = GD.buildDeck().filter((c) => c.id !== last[0].id);
    const hands = [[], [], [], []];
    const plan = [36, 35, 0, 36];
    let k = 0;
    for (let s = 0; s < 4; s++) for (let i = 0; i < plan[s]; i++) hands[s].push(rest[k++]);
    const state = {
      version: 3, matchId: "jie-1", handId: "h1", difficulty: "normal", mode: "match",
      stratSeed: 7, gen: 0, phase: "play", paused: false, autoPilot: false, organize: false,
      levels: [2, 2], levelTeam: 0, currentLevel: 2,
      hands,
      table: [null, null, { cards: last, play: GD.rules.identify(last, 2) }, null],
      pile: [], finished: [2],
      trick: { target: GD.rules.identify(last, 2), targetSeat: 2, floorSeat: 0, pending: [3, 1] },
      awaiting: { kind: "follow", seat: 3 }, handResult: null, tribute: null,
      matchWinner: null, log: [], lastTrick: null,
    };
    const r1 = GD.game.act(state, 3, null);
    ok(r1.ok && r1.event === null, "接风：第一家不要");
    const r2 = GD.game.act(state, 1, null);
    ok(r2.ok && r2.event && r2.event.type === "jiefeng", "接风：产生 jiefeng 事件");
    eq(r2.event.outSeat, 2, "接风：出完者是队友");
    eq(r2.event.seat, 0, "接风：接风者是我");
    eq(state.awaiting.kind, "lead", "接风：新墩由我领出");
    eq(state.awaiting.seat, 0, "接风：领出座位 0");
    ok(state.lastTrick && state.lastTrick.jiefeng === true, "接风：最近一墩记录标记");
    ok(GD.game.validateState(state), "接风：状态仍合法");
  }

  // —— H. 贡还保结构：不贡配牌；还贡先还散张、不拆对；结果确定且在合法候选内 ——
  resetPool();
  {
    const wild = g([[2, "H"]]); // 打2配牌（权重最高但禁贡）
    const ace = g([[14, "S"]]);
    const fillers = gN(7, 8).concat(gN(9, 8)).concat(gN(11, 8));
    const hand = wild.concat(ace).concat(fillers);
    const state = { currentLevel: 2, hands: [hand, [], [], []] };
    const give1 = GD.ai.chooseGive(state, 0);
    eq(give1.rank, 14, "进贡：在合法选项中选 A，不贡配牌");
    ok(!GD.isWild(give1, 2), "进贡：配牌绝不入贡");
    ok(GD.game.tributeOptions(state, 0).some((c) => c.id === give1.id), "进贡：来自合法候选");
    eq(GD.ai.chooseGive(state, 0).id, give1.id, "进贡：选择确定可复现");
  }
  resetPool();
  {
    // 33 对子 + 单4 单8 + 66 + 10-10：还散张（4）而非拆 33（点数不连，避免顺子干扰）
    const hand = gN(3, 2).concat(g([[4, "S"], [8, "S"]])).concat(gN(6, 2)).concat(gN(10, 2));
    const state = { currentLevel: 2, hands: [hand, [], [], []] };
    const pair = { from: 2, to: 0, card: g([[14, "H"]])[0] };
    const back = GD.ai.chooseReturn(state, pair);
    eq(back.rank, 4, "还贡：还散张 4，保留 33 对子");
    ok(GD.game.returnCandidates(state, pair).some((c) => c.id === back.id), "还贡：来自合法候选");
    eq(GD.ai.chooseReturn(state, pair).id, back.id, "还贡：选择确定可复现");
  }

  // —— I. 信息边界：密封手牌只读 length，其余一律抛错 ——
  resetPool();
  {
    const my = gN(7, 5);
    const st = tacticState(my, null);
    const obs = GD.observe.build(st, 0);
    eq(obs.hands[1].length, st.hands[1].length, "密封：length 可读");
    ok(obs.hands[1].isSealed === true, "密封：isSealed 标记");
    // 元素读取/真遍历：一律抛错
    const throwing = [
      () => obs.hands[1][0],
      () => obs.hands[1].map((c) => c.id),
      () => obs.hands[1].indexOf(0),
      () => obs.hands[1].forEach(() => {}),
    ];
    for (const p of throwing) {
      let threw = false;
      try { p(); } catch (e) { threw = true; }
      ok(threw, "密封：元素/遍历方法立即抛错");
    }
    // 枚举/序列化渠道：不抛但不得泄露任何牌
    let leaked = true;
    try {
      const enumerated = [];
      for (const k in obs.hands[1]) enumerated.push(k);
      const keys = Object.keys(obs.hands[1]);
      const json = JSON.stringify(obs.hands[1]);
      leaked = enumerated.length !== 0 || keys.length !== 0 || json !== "{}";
    } catch (e) { leaked = false; }
    ok(!leaked, "密封：枚举/序列化不泄露牌");
    // proxy 的 set 陷阱无论是否严格模式都抛错
    let writeThrew = false;
    try { obs.hands[1].foo = 1; } catch (e) { writeThrew = true; }
    ok(writeThrew, "密封：写入抛错");
    let freezeThrew = false;
    try { (() => { "use strict"; obs.counts.push(99); })(); } catch (e) { freezeThrew = true; }
    ok(freezeThrew, "密封：观察对象冻结不可变");
    ok(obs.hand === st.hands[0], "自己手牌可读且同源");
    const myIdSet = new Set(my.map((c) => c.id));
    ok(obs.unknownIds.every((id) => !myIdSet.has(id)), "unknownIds 不含己手");
    ok(obs.unknownIds.indexOf(my[0].id) < 0, "unknownIds 不含己手牌 id");
    // 推荐全程只读观察对象：密封场景下正常产出
    const r = GD.ai.recommend(obs, { tier: "hard", rng: fixedRng(0.3) });
    ok(!!r.action, "密封观察下 hard 决策正常完成");
  }

  // —— J. 同观察同种子：隐藏手牌真实分配不同，决策必须完全一致 ——
  resetPool();
  {
    function hiddenPerm(my, target, opts, perm) {
      const st = tacticState(my, target, opts);
      // 在不改 counts 的前提下重排各家真实持牌（模拟"未知牌在谁家"的不同世界）
      const pool = [];
      for (let s = 1; s <= 3; s++) pool.push.apply(pool, st.hands[s]);
      if (perm === "reverse") pool.reverse();
      else if (perm === "rotate") pool.push(pool.shift(), pool.shift(), pool.shift());
      const lens = [0, st.hands[1].length, st.hands[2].length, st.hands[3].length];
      let k = 0;
      for (let s = 1; s <= 3; s++) {
        st.hands[s] = pool.slice(k, k + lens[s]);
        k += lens[s];
      }
      return st;
    }
    function sig(r) {
      // 只比较实际选择与确定性指标；timeMs 受机器调度影响不入签名
      return JSON.stringify({
        action: r.action, reason: r.reason, score: r.score,
        cards: r.cards ? idsOf(r.cards) : null,
        nodes: r.metrics.nodes, lookups: r.metrics.lookups,
        fallback: r.metrics.fallback,
      });
    }
    // J1 保炸场景（normal）
    resetPool();
    let myA = gN(13, 4).concat(gN(14, 2));
    let tgtA = gN(12, 2);
    const optA = { counts: [0, 34, 33, 33] };
    const sA1 = hiddenPerm(myA, tgtA, optA, "reverse");
    const sA2 = hiddenPerm(myA, tgtA, optA, "rotate");
    const rA1 = rec(sA1, "normal", fixedRng(0.77));
    const rA2 = rec(sA2, "normal", fixedRng(0.77));
    eq(sig(rA1), sig(rA2), "一致性(normal)：隐藏分配不同，决策相同");
    // J2 报单场景（hard，残局判断只依赖公开余牌数与自己手牌）
    resetPool();
    const myB = g([[14, "S"]]).concat(g([[3, "S"], [4, "S"], [5, "S"], [6, "S"], [7, "S"]]));
    const tgtB = g([[3, "D"]]);
    const optB = { targetSeat: 1, counts: [0, 1, 50, 50] };
    const sB1 = hiddenPerm(myB, tgtB, optB, "reverse");
    const sB2 = hiddenPerm(myB, tgtB, optB, "rotate");
    const rB1 = rec(sB1, "hard", fixedRng(0.13));
    const rB2 = rec(sB2, "hard", fixedRng(0.13));
    eq(sig(rB1), sig(rB2), "一致性(hard)：采样推断不因真实持牌变化");
    // J3 同状态同种子重复决策一致（decide 入口）
    const d1 = GD.ai.decide(sB1, 0);
    const d2 = GD.ai.decide(sB1, 0);
    eq(d1.cards ? idsOf(d1.cards) : "pass", d2.cards ? idsOf(d2.cards) : "pass",
      "一致性：decide 同状态可复现");
  }

  // —— K. 单副练习：独立存档、一副即终局、不升级不进贡 ——
  mem.clear();
  {
    const p = GD.game.newPractice("normal");
    eq(p.mode, "practice", "练习：mode 标记");
    ok(GD.store.hasPractice() && !GD.store.hasRaw(), "练习：只写练习存档，不碰整场档");
    eq(GD.store.load(), null, "练习：整场存档位为空");
    let guard = 0;
    while (p.phase === "play" && guard++ < 3000) {
      const d = GD.ai.decide(p, p.awaiting.seat);
      const r = GD.game.act(p, p.awaiting.seat, d.cards || null);
      if (!r.ok) GD.game.act(p, p.awaiting.seat, null);
    }
    eq(p.phase, "handEnd", "练习：打到一副结束");
    const fr = GD.game.finishPractice(p);
    ok(fr.ok, "练习：finishPractice 成功");
    eq(p.phase, "matchEnd", "练习：一副即终局");
    ok(typeof p.matchWinner === "number", "练习：有胜方");
    eq(p.levels[0], 2, "练习：不升级");
    eq(p.levels[1], 2, "练习：对方也不升级");
    ok(p.tribute === null, "练习：不进贡");
    const fr2 = GD.game.finishPractice(p);
    ok(!fr2.ok, "练习：重复结算幂等拒绝");
    ok(GD.game.validateState(p), "练习：终局档合法");
    const back = GD.store.loadPractice();
    ok(back && !back.error && back.phase === "matchEnd", "练习：终局档可恢复");
    // 整场档与之并存
    GD.game.newMatch("normal");
    ok(GD.store.hasRaw() && GD.store.hasPractice(), "存档：整场与练习两档并存互不覆盖");
    mem.clear();
  }

  // —— L. 本地战绩：真实完成事件计数，matchId/handId 去重，隔离存储 ——
  {
    const realLS = global.localStorage;
    const m2 = new Map();
    global.localStorage = {
      getItem: (k) => (m2.has(k) ? m2.get(k) : null),
      setItem: (k, v) => m2.set(k, String(v)),
      removeItem: (k) => m2.delete(k),
    };
    try {
      const mkHandState = (mode, handId, order, withBomb) => ({
        mode, handId, matchId: "M-" + handId,
        handResult: { order },
        log: withBomb ? [{ kind: "play", seat: 0, ids: [1, 2, 3, 4],
          play: { type: "bomb", value: 3, size: 4 } }] : [],
      });
      // 练习桶：头游 + 炸弹
      GD.stats.recordHand(mkHandState("practice", "hp1", [0, 1, 2, 3], true));
      GD.stats.recordHand(mkHandState("practice", "hp1", [0, 1, 2, 3], true)); // 同 handId
      GD.stats.recordMatch({ mode: "practice", matchId: "M-hp1", matchWinner: 0 });
      GD.stats.recordMatch({ mode: "practice", matchId: "M-hp1", matchWinner: 0 });
      let d = GD.stats.load();
      eq(d.practice.head, 1, "战绩：练习头游计 1（刷新不重复）");
      eq(d.practice.bombs, 1, "战绩：练习炸弹计 1");
      eq(d.practice.played, 1, "战绩：练习完成计 1");
      eq(d.practice.won, 1, "战绩：练习获胜计 1");
      eq(d.match.played, 0, "战绩：练习不进整场桶");
      // 整场桶：赢→赢→输
      GD.stats.recordHand(mkHandState("match", "hm1", [0, 2, 1, 3], false));
      GD.stats.recordMatch({ mode: "match", matchId: "M1", matchWinner: 0 });
      GD.stats.recordHand(mkHandState("match", "hm2", [2, 0, 1, 3], false)); // 二游
      GD.stats.recordMatch({ mode: "match", matchId: "M2", matchWinner: 0 });
      GD.stats.recordHand(mkHandState("match", "hm3", [1, 2, 3, 0], true));  // 末游+炸弹
      GD.stats.recordMatch({ mode: "match", matchId: "M3", matchWinner: 1 });
      d = GD.stats.load();
      eq(d.match.played, 3, "战绩：整场完成 3");
      eq(d.match.won, 2, "战绩：整场胜 2");
      eq(d.match.head, 1, "战绩：头游 1");
      eq(d.match.tail, 1, "战绩：末游 1");
      eq(d.match.bombs, 1, "战绩：整场炸弹 1");
      eq(d.match.streak, 0, "战绩：输后连胜清零");
      eq(d.match.bestStreak, 2, "战绩：最佳连胜 2");
      // 坏 JSON 不炸
      m2.set(GD.stats.KEY, "{bad json");
      d = GD.stats.load();
      eq(d.match.played, 0, "战绩：坏数据回空表");
      // 存储抛错绝不阻塞
      global.localStorage.setItem = () => { throw new Error("quota"); };
      global.localStorage.getItem = () => { throw new Error("denied"); };
      let threw = false;
      try {
        GD.stats.recordHand(mkHandState("match", "hx", [0, 1, 2, 3], false));
        GD.stats.recordMatch({ mode: "match", matchId: "MX", matchWinner: 0 });
      } catch (e) { threw = true; }
      ok(!threw, "战绩：存储失败静默降级不阻塞对局");
      // 去重环形上限
      global.localStorage = {
        getItem: (k) => (k === GD.stats.KEY && m2.has(k) ? m2.get(k) : null),
        setItem: (k, v) => m2.set(k, String(v)),
        removeItem: (k) => m2.delete(k),
      };
      for (let i = 0; i < 820; i++) {
        GD.stats.recordHand(mkHandState("match", "ring" + i, [0, 1, 2, 3], false));
      }
      ok(GD.stats.load().seenHands.length <= 800, "战绩：去重表有环形上限");
      GD.stats.reset();
      ok(!m2.has(GD.stats.KEY), "战绩：reset 清空");
    } finally {
      global.localStorage = realLS;
    }
  }

  // —— M. 音效模块：无 AudioContext 的 Node 环境不炸；静音/音量/事件名 ——
  {
    const names = GD.sound.voiceNames();
    for (const ev of ["deal", "play", "pass", "bomb", "sflush", "jokers", "jiefeng", "settle"]) {
      ok(names.indexOf(ev) >= 0, "音效：存在事件 " + ev);
    }
    GD.sound.setMuted(false);
    let threw = false;
    try { GD.sound.unlock(); GD.sound.play("bomb"); GD.sound.play("not-a-voice"); }
    catch (e) { threw = true; }
    ok(!threw, "音效：无音频环境静默不抛");
    GD.sound.setMuted(true);
    ok(GD.sound.isMuted(), "音效：静音状态");
    GD.sound.setVolume(2);
    ok(GD.sound.getVolume() <= 1, "音效：音量钳制");
    GD.sound.setMuted(false);
  }

  // —— N. 候选同源合法性：提示备选全部可提交；领出无"不要"，跟牌有"不要"；理由非空 ——
  resetPool();
  {
    // 领出
    const leadHand = gN(8, 4).concat(gN(3, 2)).concat(g([[5, "S"], [6, "S"], [7, "S"], [9, "S"]]));
    const lo = GD.observe.build(tacticState(leadHand, null), 0);
    for (const tier of ["easy", "normal", "hard"]) {
      const r = GD.ai.recommend(lo, { tier, rng: fixedRng(0.5) });
      ok(r.candidates.length > 1, "候选(" + tier + ")：领出有多个备选");
      ok(r.candidates.every((c) => c.action === "play"), "候选(" + tier + ")：领出不存在不要");
      ok(r.candidates.every((c) => !!GD.rules.identify(c.cards, 2) && !!c.text),
        "候选(" + tier + ")：每个备选牌型合法且有理由");
      ok(!r.metrics.fallback, "候选(" + tier + ")：未走兜底");
      eq(r.metrics.tier, tier, "候选(" + tier + ")：metrics 档位");
    }
    // 跟牌（保炸局面）：含 pass，play 备选全部 resolveSubmission 合法
    resetPool();
    const my = gN(13, 4).concat(gN(14, 2));
    const target = gN(12, 2);
    const fo = GD.observe.build(tacticState(my, target, { counts: [0, 34, 33, 33] }), 0);
    const r = GD.ai.recommend(fo, { tier: "hard", rng: fixedRng(0.5) });
    ok(r.candidates.some((c) => c.action === "pass"), "候选：跟牌备选含主动不要");
    const passC = r.candidates.find((c) => c.action === "pass");
    ok(!!passC.text && passC.text !== "不要", "候选：不要也带具体理由");
    let legalN = 0;
    for (const c of r.candidates) {
      if (c.action !== "play") continue;
      const sub = GD.rules.resolveSubmission(c.cards, fo.target, 2);
      if (sub.ok) legalN++;
    }
    ok(legalN > 0 && legalN === r.candidates.filter((c) => c.action === "play").length,
      "候选：所有出牌备选与提交同源合法 (" + legalN + ")");
  }

  // —— N2. 残局精确路线 minGroups（hard 增强）：有界、精确、只用自己手牌 ——
  resetPool();
  {
    const mg = (cards, level) => GD.ai.minGroups(cards, level || 2);
    eq(mg([], 2), 0, "minGroups：空手 0 组");
    eq(mg(gN(3, 4).concat(gN(4, 4)).concat(gN(5, 3)), 2), null,
      "minGroups：超过 10 张上界返回 null（回退近似）");
    resetPool();
    eq(mg(g([[3, "S"], [4, "S"], [5, "S"], [6, "S"], [7, "S"]])), 1,
      "minGroups：同花顺子一手出完 = 1");
    resetPool();
    eq(mg(gN(3, 3).concat(gN(4, 2))), 1, "minGroups：三带二 = 1");
    resetPool();
    eq(mg(gN(3, 3).concat(gN(4, 3)).concat(gN(5, 2)).concat(gN(7, 2))), 2,
      "minGroups：两组三带二 = 2");
    resetPool();
    eq(mg(g([[3, "S"], [5, "D"], [7, "C"], [9, "S"], [11, "H"]])), 5,
      "minGroups：五张不相关散牌 = 5");
    resetPool();
    eq(mg(gN(3, 2).concat(gN(4, 2)).concat(g([[6, "S"]]))), 3,
      "minGroups：两对一散 = 3");
    resetPool();
    // 配牌补位顺子：红桃级牌 2H + 3S4S5S6S（配当 7）
    eq(mg(g([[2, "H"], [3, "S"], [4, "S"], [5, "S"], [6, "S"]])), 1,
      "minGroups：配牌补成顺子 = 1");
    resetPool();
    // 7 张混合：3333 + 44 + 单5：三带二 333+44 + 单3 + 单5 = 3
    // （保炸口径：炸弹+对子+单张同为 3）
    const v = mg(gN(3, 4).concat(gN(4, 2)).concat(g([[5, "S"]])));
    ok(v === 3, "minGroups：7 张混合最优 = 3 (got " + v + ")");
  }

  // —— O. hard 整场：零非法、可结束、预算有界、耗时记录完整 ——
  {
    mem.clear();
    const HARD_MATCHES = 8;
    let times = [], fallbacks = 0, timeouts = 0;
    for (let m = 0; m < HARD_MATCHES; m++) {
      const s = GD.game.newMatch("hard");
      let guard = 0, illegal = 0;
      while (s.phase !== "matchEnd" && guard++ < 200000) {
        if (s.phase === "play") {
          const seat = s.awaiting.seat;
          const t0 = Date.now();
          const d = GD.ai.decide(s, seat);
          times.push(Date.now() - t0);
          const mt = GD.ai.getLastMetrics();
          if (mt) { if (mt.fallback) fallbacks++; if (mt.timedOut) timeouts++; }
          const r = GD.game.act(s, seat, d.cards || null);
          if (!r.ok) {
            illegal++;
            if (s.phase === "play" && s.awaiting.seat === seat) GD.game.act(s, seat, null);
            else throw new Error("hard 非法且无法兜底");
          }
        } else if (s.phase === "handEnd") GD.game.continueAfterHand(s);
        else if (s.phase === "tribute") {
          const t = s.tribute;
          if (t.anti) GD.game.finishAnti(s);
          else if (t.stage === "give") GD.game.giveTribute(s, GD.ai.chooseGive(s, t.pairs[t.idx].from).id);
          else GD.game.returnTribute(s, GD.ai.chooseReturn(s, t.pairs[t.idx]).id);
        }
      }
      eq(s.phase, "matchEnd", "hard 整场#" + m + " 结束");
      eq(illegal, 0, "hard 整场#" + m + " 零非法提交");
    }
    times.sort((a, b) => a - b);
    const p50 = times[Math.floor(times.length * 0.5)];
    const p95 = times[Math.floor(times.length * 0.95)];
    const max = times[times.length - 1];
    ok(max < 150, "hard：单次决策 max<150ms（实际 " + max + "ms / p95 " + p95 + " / p50 " + p50 + "）");
    console.log(`  hard预算：${times.length}次决策 p50=${p50}ms p95=${p95}ms max=${max}ms ` +
      `兜底${fallbacks} 超时标记${timeouts}`);
    mem.clear();
  }
}

console.log(`\n${fail === 0 ? "✅ 全部通过" : "❌ 有失败"}：${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);
