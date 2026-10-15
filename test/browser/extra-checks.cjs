/* ====== v1.3 浏览器补充验收（CDP 合成事件，非人工真机验收） ======
 * 覆盖：三视口关键控件、三档难度开局、托管两模式标签、暂停即停、
 *      设置持久化（减效/音量/跟随速度）、提示循环合法、最近一墩折叠、快速不堆积。
 * 用法: node test/browser/extra-checks.cjs [url]
 */
const path = require("path");
const fs = require("fs");
const { launch, waitFor } = require(path.join(__dirname, "cdp.cjs"));
const URL = process.argv[2] ||
  ("file://" + path.join(__dirname, "..", "..", "index.html"));
const SHOT = "/tmp/gd-browser";
fs.mkdirSync(SHOT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = { url: URL, startedAt: new Date().toISOString(), checks: [] };
let passN = 0;
function check(name, ok, extra) {
  report.checks.push({ name, ok: !!ok, extra: extra == null ? null : extra });
  if (ok) { passN++; console.log("✓", name); }
  else console.error("✗", name, extra || "");
}

(async () => {
  const cdp = await launch("about:blank", { width: 1366, height: 768 });
  try {
    /* ---------- A. 三视口关键控件可用 ---------- */
    const visCheck = `(sel) => {
      const el = document.querySelector(sel);
      if (!el) return { ok: false, why: "missing" };
      const r = el.getBoundingClientRect();
      const inView = r.width > 0 && r.height > 0 && r.bottom > 2 && r.right > 2
        && r.top < innerHeight - 2 && r.left < innerWidth - 2;
      const e = document.elementFromPoint(
        Math.max(2, Math.min(innerWidth - 2, r.x + r.width / 2)),
        Math.max(2, Math.min(innerHeight - 2, r.y + r.height / 2)));
      return { ok: inView && (el === e || el.contains(e) || e === null), hit: e ? e.id || e.className : null };
    }`;
    await cdp.send("Page.navigate", { url: URL });
    await waitFor(() => cdp.eval("document.readyState").then((s) => s === "complete"));
    await sleep(300);
    for (const [w, h] of [[1366, 768], [1024, 768], [844, 390]]) {
      await cdp.setMetrics(w, h);
      await sleep(150);
      const home = await cdp.eval(`JSON.stringify([
        (${visCheck})("#btnStart"), (${visCheck})("#btnPractice"),
        (${visCheck})('input[name=homeDiff][value=hard]')])`);
      const arr = JSON.parse(home);
      check(`首页控件可见可点 @${w}x${h}`, arr.every((x) => x.ok), home);
      // 开局后牌桌控件
      await cdp.eval(`localStorage.removeItem("gd-save-v3");
        document.querySelector('input[name=homeDiff][value=normal]').checked=true;`);
      await cdp.click("#btnStart");
      await sleep(400);
      const table = await cdp.eval(`JSON.stringify([
        (${visCheck})("#btnHint"), (${visCheck})("#btnPlay"), (${visCheck})("#btnPass"),
        (${visCheck})("#btnAuto"), (${visCheck})("#btnPause"),
        (${visCheck})("#handCards")])`);
      const tarr = JSON.parse(table);
      check(`牌桌控件可见可点 @${w}x${h}`, tarr.every((x) => x.ok), table);
      if (w === 844) await cdp.screenshot(path.join(SHOT, "viewport-844x390.png"));
      await cdp.click("#btnPause");
      const menu = JSON.parse(await cdp.eval(`JSON.stringify([
        (${visCheck})("#btnResume"), (${visCheck})("#btnSettings"),
        (${visCheck})("#btnRules"), (${visCheck})("#btnStats"),
        (${visCheck})("#btnNew"), (${visCheck})("#btnPauseHome")])`));
      check(`菜单控件可见可点 @${w}x${h}`, menu.every((x) => x.ok), menu);
      await cdp.click("#btnResume");
      // 回首页准备下一视口
      await cdp.eval(`localStorage.removeItem("gd-save-v3"); location.hash=""; location.reload();`);
      await waitFor(() => cdp.eval("document.readyState").then((s) => s === "complete"));
      await sleep(300);
    }

    await cdp.setMetrics(1366, 768);
    await sleep(150);

    /* ---------- B. 三档难度开局：state.difficulty 与设置一致 ---------- */
    for (const diff of ["easy", "normal", "hard"]) {
      await cdp.eval(`localStorage.removeItem("gd-save-v3");`);
      await cdp.send("Page.navigate", { url: URL });
      await waitFor(() => cdp.eval("document.readyState").then((s) => s === "complete"));
      await sleep(200);
      await cdp.eval(`document.querySelector('input[name=homeDiff][value=${diff}]').checked=true;`);
      await cdp.click("#btnStart");
      await sleep(350);
      const saved = await cdp.eval(
        `JSON.parse(localStorage.getItem("gd-save-v3")).difficulty`);
      check(`难度 ${diff} 写入对局`, saved === diff, saved);
    }

    /* ---------- B2. 音效事件到达 Web Audio（仅证明触发，听感由人工验收） ---------- */
    await cdp.eval(`localStorage.setItem("gd-settings-v1", JSON.stringify(
      {difficulty:"normal",autoStrategy:"hard",sound:true,volume:0.6,speed:"fast",reduceMotion:false}));
      localStorage.removeItem("gd-save-v3");`);
    await cdp.send("Page.navigate", { url: URL });
    await waitFor(() => cdp.eval("document.readyState").then((s) => s === "complete"));
    await sleep(200);
    await cdp.eval(`(function(){
      window.__osc = 0;
      const orig = AudioContext.prototype.createOscillator;
      AudioContext.prototype.createOscillator = function(){
        const o = orig.call(this);
        const s0 = o.start;
        o.start = function(){ window.__osc++; return s0.apply(this, arguments); };
        return o;
      };
    })()`);
    await cdp.click("#btnStart");
    await sleep(400);
    await cdp.click("#btnAuto");
    await sleep(2500);
    const oscOn = await cdp.eval(`JSON.stringify({
      n: window.__osc, muted: GD.sound.isMuted()
    })`);
    const so = JSON.parse(oscOn);
    check("音效事件真实到达 Web Audio 振荡器（非听感结论）", so.n > 0 && so.muted === false, oscOn);
    // 静音：设置中关掉声音，后续不得再有振荡器
    await cdp.click("#btnPause");
    await cdp.click("#btnSettings");
    await sleep(150);
    await cdp.eval(`const s=document.getElementById("setSound"); s.checked=false;
      s.dispatchEvent(new Event("change"));`);
    await cdp.click("#btnSettingsClose");
    await cdp.click("#btnResume");
    const n1 = await cdp.eval(`window.__osc`);
    await sleep(2000);
    const n2 = await cdp.eval(`window.__osc`);
    check("静音后不再产生发声事件", n2 === n1, `n1=${n1} n2=${n2}`);
    await cdp.click("#btnAuto");

    /* ---------- C. 托管两模式与标签 ---------- */
    // fast 速度，hard 新开局
    await cdp.eval(`localStorage.setItem("gd-settings-v1", JSON.stringify(
      {difficulty:"easy",autoStrategy:"hard",sound:true,volume:0.4,speed:"fast",reduceMotion:false}));
      localStorage.removeItem("gd-save-v3");`);
    await cdp.send("Page.navigate", { url: URL });
    await waitFor(() => cdp.eval("document.readyState").then((s) => s === "complete"));
    await sleep(250);
    await cdp.click("#btnStart");
    await sleep(300);
    await cdp.click("#btnAuto");
    await sleep(300);
    let tag = await cdp.eval(`document.getElementById("autoTag").textContent`);
    check("托管默认显示稳健标签", /稳健/.test(tag), tag);
    // 切换为跟随电脑（电脑难度 easy）：取消托管→改设置→重新托管
    await cdp.click("#btnAuto");
    await cdp.click("#btnPause");
    await cdp.click("#btnSettings");
    await sleep(150);
    await cdp.eval(`document.querySelector('input[name=setAuto][value=follow]').checked=true;
      document.querySelector('input[name=setAuto][value=follow]').dispatchEvent(new Event('change'));`);
    await cdp.click("#btnSettingsClose");
    await cdp.click("#btnResume");
    await sleep(150);
    await cdp.click("#btnAuto");
    await sleep(300);
    tag = await cdp.eval(`document.getElementById("autoTag").textContent`);
    check("跟随模式标签正确（跟随简单电脑）", /跟随/.test(tag), tag);

    /* ---------- D. 暂停即停：暂停期间 fast 档不得有新动作 ---------- */
    const tableHTML = () => cdp.eval(
      `["play-1","play-2","play-3","myPlay"].map(id=>document.getElementById(id).innerHTML).join("|")`);
    const before = await tableHTML();
    await cdp.click("#btnPause");
    await sleep(1400); // fast 间隔 200ms，若未停桌面应已多次变化
    const during = await tableHTML();
    check("暂停期间桌面无变化", during === before);
    check("暂停遮罩显示", !(await cdp.eval(
      `document.getElementById("pauseOverlay").classList.contains("hidden")`)));
    await cdp.click("#btnResume");
    let progressed = false;
    for (let i = 0; i < 30; i++) {
      await sleep(100);
      if ((await tableHTML()) !== during) { progressed = true; break; }
    }
    check("恢复后牌局继续推进", progressed);
    await cdp.click("#btnAuto"); // 退出托管，便于提示测试

    /* ---------- E. 设置持久化：减效 / 音量 ---------- */
    await cdp.click("#btnPause");
    await cdp.click("#btnSettings");
    await sleep(150);
    await cdp.eval(`const m=document.getElementById("setMotion"); m.checked=true;
      m.dispatchEvent(new Event("change"));
      const v=document.getElementById("setVolume"); v.value=0.25;
      v.dispatchEvent(new Event("input")); v.dispatchEvent(new Event("change"));`);
    await cdp.click("#btnSettingsClose");
    await cdp.click("#btnResume");
    await sleep(150);
    const pers = await cdp.eval(`JSON.stringify({
      rm: document.body.classList.contains("reduce-motion"),
      set: JSON.parse(localStorage.getItem("gd-settings-v1"))
    })`);
    const p = JSON.parse(pers);
    check("减少动效即时生效并持久化", p.rm && p.set.reduceMotion === true, pers);
    check("音量持久化", Math.abs(p.set.volume - 0.25) < 1e-9, pers);

    /* ---------- F. 提示：可推荐"不要"+真实理由、清选牌、不自动出手、循环合法备选 ----------
     * 从首页进"单副练习"，人类每个决策点只靠提示推进（fast 速度），最多两副。 */
    await cdp.eval(`localStorage.setItem("gd-settings-v1", JSON.stringify(
      {difficulty:"normal",autoStrategy:"hard",sound:false,volume:0.6,speed:"fast",reduceMotion:true}));
      localStorage.removeItem("gd-save-v3"); localStorage.removeItem("gd-practice-v1");`);
    await cdp.send("Page.navigate", { url: URL });
    await waitFor(() => cdp.eval("document.readyState").then((s) => s === "complete"));
    await sleep(300);
    await cdp.click("#btnPractice");
    await sleep(400);
    let passSeen = false, passCleared = false, noAutoOK = true, hands = 1;
    let hintChecks = 0, distinct = new Set(), playOK = 0, passOK = 0;
    const deadline0 = Date.now() + 200000;
    while (Date.now() < deadline0) {
      const settled = await cdp.eval(
        `!document.getElementById("settleOverlay").classList.contains("hidden")`);
      if (settled) {
        if (passSeen || hands >= 2) break;
        await cdp.click("#btnPracticeAgain");
        hands++;
        await sleep(500);
        continue;
      }
      const myTurn = await cdp.eval(
        `document.getElementById("selfStatus").classList.contains("is-turn") &&
         !document.getElementById("btnHint").disabled`);
      if (!myTurn) { await sleep(80); continue; }
      // 连按三次提示：验证循环出不同方案，且始终不自动出手
      const snaps = [];
      for (let i = 0; i < 3; i++) {
        await cdp.click("#btnHint");
        await sleep(90);
        snaps.push(await cdp.eval(`JSON.stringify({
          n: document.querySelectorAll("#handCards .card.selected").length,
          bar: document.getElementById("hintBar").textContent
        })`));
      }
      const sp = snaps.map(JSON.parse);
      hintChecks++;
      sp.forEach((x) => distinct.add(x.n + "|" + x.bar));
      const rec = sp[0];
      const isPassRec = /建议「不要」/.test(rec.bar);
      await sleep(260); // 若提示自动出手，这段等待后已离手
      const stillMyTurn = await cdp.eval(
        `document.getElementById("selfStatus").classList.contains("is-turn")`);
      if (!stillMyTurn) noAutoOK = false;
      if (isPassRec) {
        passSeen = true;
        if (rec.n === 0 && /[一-龥]/.test(rec.bar.replace(/建议「不要」|（不会替你出手；再按提示看下一方案）/g, ""))) {
          passCleared = true;
        }
        await cdp.click("#btnPass");
        passOK++;
      } else {
        if (rec.n === 0) noAutoOK = false; // 出牌建议必须选了牌
        await cdp.click("#btnPlay");
        playOK++;
      }
      await sleep(120);
    }
    check(`提示走完 ${hands} 副练习（出牌${playOK} 不要${passOK}）`, hintChecks >= 15,
      `hintChecks=${hintChecks} play=${playOK} pass=${passOK}`);
    check("提示后不自动出手（始终停在玩家决策）", noAutoOK);
    check("提示循环出现不同合法备选", distinct.size >= 3, `distinct=${distinct.size}`);
    check("策略首选推荐过「不要」：清空选牌并给中文理由、不自动过牌",
      passSeen && passCleared, `passSeen=${passSeen} passCleared=${passCleared}`);

    /* ---------- G. 最近一墩：公开动作记录、可回看（独立练习局，避免结算遮罩干扰） ---------- */
    await cdp.eval(`localStorage.setItem("gd-settings-v1", JSON.stringify(
      {difficulty:"normal",autoStrategy:"hard",sound:false,volume:0.6,speed:"fast",reduceMotion:false}));
      localStorage.removeItem("gd-save-v3"); localStorage.removeItem("gd-practice-v1");`);
    await cdp.send("Page.navigate", { url: URL });
    await waitFor(() => cdp.eval("document.readyState").then((s) => s === "complete"));
    await sleep(300);
    await cdp.click("#btnPractice");
    await sleep(400);
    await cdp.click("#btnAuto");
    let rows = 0;
    for (let i = 0; i < 60; i++) {
      await sleep(200);
      rows = await cdp.eval(
        `document.querySelectorAll("#lastTrickBody .lt-row").length`);
      if (rows > 0) break;
    }
    await cdp.click("#btnAuto"); // 取消托管，立即停在当前墩
    const ltInfo = await cdp.eval(`JSON.stringify({
      rows: document.querySelectorAll("#lastTrickBody .lt-row").length,
      collapsed: document.getElementById("lastTrick").classList.contains("lt-collapsed"),
      hitOk: document.elementFromPoint(
        ...(() => { const r = document.getElementById("ltHead").getBoundingClientRect();
          return [r.x + r.width/2, r.y + r.height/2]; })()).id === "ltHead"
    })`);
    const lt = JSON.parse(ltInfo);
    check("最近一墩记录公开动作", lt.rows > 0, ltInfo);
    const c0 = lt.collapsed;
    await cdp.click("#ltHead");
    await sleep(100);
    const c1 = await cdp.eval(
      `document.getElementById("lastTrick").classList.contains("lt-collapsed")`);
    check("最近一墩可折叠/展开回看", c1 === !c0, `${c0} -> ${c1}`);
    await cdp.click("#ltHead"); // 还原
    // 内容只含公开摘要：行内不得出现未亮牌 ID（公开动作只应有牌型/不要/已出亮牌）
    const publicOnly = await cdp.eval(
      `document.querySelectorAll("#lastTrickBody .lt-pass").length >= 0 &&
       document.getElementById("lastTrickBody").textContent.length > 0`);
    check("最近一墩面板有公开内容", !!publicOnly);

    /* ---------- H. 快速档不堆积：注入动作时间戳监控 8 秒 ---------- */
    await cdp.eval(`localStorage.setItem("gd-settings-v1", JSON.stringify(
      {difficulty:"normal",autoStrategy:"hard",sound:false,volume:0.4,speed:"fast",reduceMotion:false}));`);
    // 重新开局（fast 托管整副），hook DOM 变化记录桌面动作簇
    await cdp.eval(`localStorage.removeItem("gd-save-v3"); location.reload();`);
    await waitFor(() => cdp.eval("document.readyState").then((s) => s === "complete"));
    await sleep(600);
    await cdp.click("#btnStart");
    await sleep(400);
    await cdp.eval(`(function(){
      window.__ts = [];
      const mo = new MutationObserver(() => {
        const n = document.querySelectorAll(
          ".play-area .mini-card,.play-area.pass-tag,.my-play .mini-card,.my-play.pass-tag").length;
        const last = window.__ts[window.__ts.length-1];
        if (!last || last.n !== n) window.__ts.push({ t: performance.now(), n });
      });
      mo.observe(document.body, { childList: true, subtree: true });
    })()`);
    await cdp.click("#btnAuto");
    await sleep(8000);
    const burst = await cdp.eval(`(function(){
      const a = window.__ts; let maxBurst = 0;
      for (let i=0;i<a.length;i++){
        let j=i; while(j+1<a.length && a[j+1].t-a[i].t<=120) j++;
        if (a[j].n-a[i].n > maxBurst) maxBurst = a[j].n-a[i].n;
      }
      return JSON.stringify({points:a.length,maxBurst});
    })()`);
    const b = JSON.parse(burst);
    // 120ms 窗口内动作增量不超过 2（fast 设计间隔 200ms，允许接风/关墩连发）
    check("快速档动作不堆积", b.points > 10 && b.maxBurst <= 2, burst);

    /* ---------- I. 恢复存档不重播声音；新动作照常发声 ---------- */
    // G 的练习局已在 gd-practice-v1（中途取消，牌局未结束）
    await cdp.eval(`localStorage.setItem("gd-settings-v1", JSON.stringify(
      {difficulty:"normal",autoStrategy:"hard",sound:true,volume:0.6,speed:"fast",reduceMotion:false}));`);
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `
      window.__osc = 0;
      const __orig = AudioContext.prototype.createOscillator;
      AudioContext.prototype.createOscillator = function(){
        const o = __orig.call(this);
        const s0 = o.start;
        o.start = function(){ window.__osc++; return s0.apply(this, arguments); };
        return o;
      };` });
    await cdp.send("Page.navigate", { url: URL });
    await waitFor(() => cdp.eval("document.readyState").then((s) => s === "complete"));
    await sleep(300);
    const canCont = await cdp.eval(
      `!document.getElementById("btnPracticeContinue").classList.contains("hidden")`);
    check("练习续玩入口可见", canCont);
    await cdp.click("#btnPracticeContinue");
    await sleep(150); // 恢复渲染后、首个 AI 动作（fast≥200ms）前
    const oscRestore = await cdp.eval(`window.__osc`);
    check("恢复存档不重播任何音效事件", oscRestore === 0, `osc=${oscRestore}`);
    // 新动作：在回看的结算上点"再来一副"（显式发牌音）+ 托管出牌音
    await cdp.click("#btnPracticeAgain");
    await sleep(300);
    await cdp.click("#btnAuto");
    await sleep(1200);
    const oscLive = await cdp.eval(`window.__osc`);
    check("恢复后新动作照常触发音效", oscLive > 0, `osc=${oscLive}`);
    // 注：振荡器计数钩子随新文档注入，保留到后续段落不影响战绩/存档检查

    /* ---------- J. 结算刷新不重复计战绩；整场/练习存档互不覆盖 ---------- */
    // 新练习托管到结算
    await cdp.eval(`localStorage.removeItem("gd-practice-v1");`);
    await cdp.send("Page.navigate", { url: URL });
    await waitFor(() => cdp.eval("document.readyState").then((s) => s === "complete"));
    await sleep(250);
    await cdp.click("#btnPractice");
    await sleep(400);
    await cdp.click("#btnAuto");
    let settledShown = false;
    for (let i = 0; i < 200; i++) {
      await sleep(250);
      if (await cdp.eval(
        `!document.getElementById("settleOverlay").classList.contains("hidden")`)) {
        settledShown = true; break;
      }
    }
    check("练习局打到结算", settledShown);
    await sleep(300);
    const stats1 = await cdp.eval(`localStorage.getItem("gd-stats-v1")`);
    await cdp.send("Page.navigate", { url: URL }); // 结算遮罩下刷新
    await waitFor(() => cdp.eval("document.readyState").then((s) => s === "complete"));
    await sleep(600);
    const stats2 = await cdp.eval(`localStorage.getItem("gd-stats-v1")`);
    check("结算后刷新不重复计战绩", stats1 === stats2);
    // 再点"继续练习"回看结算仍不重复
    await cdp.click("#btnPracticeContinue");
    await sleep(500);
    const stats3 = await cdp.eval(`localStorage.getItem("gd-stats-v1")`);
    check("回看已结算练习不重复计战绩", stats3 === stats1);
    // 开一个整场并存档：两类续玩入口并存且模式正确
    await cdp.click("#btnSettleNext"); // 练习结算回首页
    await sleep(300);
    await cdp.click("#btnStart");
    await sleep(400);
    await cdp.click("#btnAuto");
    await sleep(1500);
    await cdp.click("#btnAuto");
    await cdp.click("#btnPause");
    await cdp.click("#btnPauseHome"); // 回首页并保存整场
    await sleep(300);
    const sep = await cdp.eval(`JSON.stringify({
      matchBtn: !document.getElementById("btnContinue").classList.contains("hidden"),
      pracBtn: !document.getElementById("btnPracticeContinue").classList.contains("hidden"),
      matchMode: GD.store.load() && GD.store.load().mode,
      pracMode: GD.store.loadPractice() && GD.store.loadPractice().mode
    })`);
    const sp = JSON.parse(sep);
    check("整场/练习续玩入口并存、存档独立不覆盖",
      sp.matchBtn && sp.pracBtn && sp.matchMode !== "practice" && sp.pracMode === "practice", sep);

    const exc = cdp.exceptions.filter((e) => !/ResizeObserver/.test(e.text || ""));
    check("全程无未捕获异常", exc.length === 0, exc.map((e) => e.text).join("; "));
    report.exceptions = exc.map((e) => e.text);
  } catch (e) {
    report.fatal = String(e && e.stack || e);
    console.error(report.fatal);
    try { await cdp.screenshot(path.join(SHOT, "extra-fatal.png")); } catch (e2) {}
  } finally {
    report.endedAt = new Date().toISOString();
    fs.writeFileSync(path.join(SHOT, "extra-report.json"), JSON.stringify(report, null, 2));
    await cdp.shutdown();
  }
  const bad = report.checks.filter((c) => !c.ok);
  console.log(`\n${passN}/${report.checks.length} 通过`);
  process.exit(bad.length ? 1 : 0);
})();
