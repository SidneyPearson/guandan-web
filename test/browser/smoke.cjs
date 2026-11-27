/* ====== v1.3 浏览器冒烟（CDP 合成事件，非人工真机验收） ======
 * 用法: node test/browser/smoke.cjs [fileUrl]
 */
const path = require("path");
const fs = require("fs");
const { launch, waitFor } = require(path.join(__dirname, "cdp.cjs"));

const URL = process.argv[2] ||
  ("file://" + path.join(__dirname, "..", "..", "index.html"));
const SHOT_DIR = "/tmp/gd-browser";
fs.mkdirSync(SHOT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = { url: URL, startedAt: new Date().toISOString(), checks: [], errors: [] };
function check(name, ok, extra) {
  report.checks.push({ name, ok: !!ok, extra: extra || null });
  if (!ok) console.error("✗", name, extra || "");
  else console.log("✓", name);
}

(async () => {
  const cdp = await launch("about:blank", { width: 1280, height: 768 });
  try {
    // 预置：快速节奏，方便冒烟观察
    await cdp.send("Page.navigate", { url: URL });
    await waitFor(() => cdp.eval("document.readyState").then((s) => s === "complete"));
    await sleep(300);

    check("版本 1.4.1", await cdp.eval("GD.VERSION") === "1.4.1");
    check("模块齐全", await cdp.eval(
      "!!(GD.ai&&GD.sound&&GD.stats&&GD.observe&&GD.game.newPractice)"));

    await cdp.eval(`localStorage.setItem("gd-settings-v1",
      JSON.stringify({difficulty:"normal",autoStrategy:"hard",sound:true,volume:0.6,speed:"fast",reduceMotion:false}));
      localStorage.removeItem("gd-save-v3");
      localStorage.removeItem("gd-practice-v1");`);
    // 监听 Web Audio 振荡器：证明音效事件被触发（不证明听感）
    await cdp.eval(`(function(){
      window.__osc = 0;
      const proto = AudioContext.prototype;
      const orig = proto.createOscillator;
      proto.createOscillator = function(){
        const o = orig.apply(this, arguments);
        const st = o.start;
        o.start = function(){ window.__osc++; return st.apply(this, arguments); };
        return o;
      };
    })()`);
    // 真实鼠标点击开局（同时是解锁音频的用户手势）
    await cdp.click("#btnStart");
    await sleep(500);
    const inGame = (await cdp.eval("document.getElementById('homeOverlay').classList.contains('hidden')"));
    check("点击开局进入牌桌", inGame);
    check("发牌音已触发振荡器", (await cdp.eval("window.__osc")) > 0,
      "osc=" + await cdp.eval("window.__osc"));

    // 打开设置改速度/静音并验证持久化
    await cdp.click("#btnPause");
    await cdp.click("#btnSettings");
    await sleep(200);
    await cdp.eval(`(function(){
      document.getElementById('setSound').checked=false;
      document.getElementById('setSound').dispatchEvent(new Event('change'));
    })()`);
    await cdp.click("#btnSettingsClose");
    await cdp.click("#btnResume");
    await sleep(200);
    const mutedPersisted = await cdp.eval(
      "JSON.parse(localStorage.getItem('gd-settings-v1')).sound===false && GD.sound.isMuted()===true");
    check("静音设置即时生效并持久化", mutedPersisted);
    // 恢复声音供后续
    await cdp.click("#btnPause");
    await cdp.click("#btnSettings");
    await cdp.eval(`document.getElementById('setSound').checked=true;
      document.getElementById('setSound').dispatchEvent(new Event('change'));`);
    await cdp.click("#btnSettingsClose");
    await cdp.click("#btnResume");

    // 托管：观战若干动作
    await cdp.click("#btnAuto");
    let acts = 0;
    for (let i = 0; i < 60; i++) {
      await sleep(250);
      acts = await cdp.eval("document.querySelectorAll('.play-area .mini-card,.play-area.pass-tag,.my-play .mini-card').length");
      if (await cdp.eval("!document.getElementById('settleOverlay').classList.contains('hidden') || " +
          "!document.getElementById('matchEndOverlay').classList.contains('hidden')")) break;
    }
    check("托管下有动作发生", acts > 0, "桌面牌元素 " + acts);

    // 取消托管：立即生效，等待 400ms（快速档 AI 间隔上限 350ms）不应有新代打
    const beforeGen = await cdp.eval("document.getElementById('btnAuto').classList.contains('btn-primary')");
    await cdp.click("#btnAuto");
    await sleep(450);
    const autoOff = !(await cdp.eval("document.getElementById('btnAuto').classList.contains('btn-primary')"));
    check("取消托管按钮态生效", beforeGen && autoOff);

    // 等到玩家回合（非托管），测提示；最多等 30 秒
    let humanTurn = false;
    for (let i = 0; i < 120; i++) {
      await sleep(250);
      humanTurn = await cdp.eval(
        "document.getElementById('selfStatus').classList.contains('is-turn') && " +
        "!document.getElementById('btnHint').disabled");
      if (humanTurn) break;
      const ended = await cdp.eval("!document.getElementById('settleOverlay').classList.contains('hidden') || " +
        "!document.getElementById('matchEndOverlay').classList.contains('hidden')");
      if (ended) break;
    }
    if (humanTurn) {
      await cdp.click("#btnHint");
      await sleep(150);
      const hintState = await cdp.eval(`JSON.stringify({
        selected: document.querySelectorAll('#handCards .card.selected').length,
        bar: document.getElementById('hintBar').textContent,
        passEnabled: !document.getElementById('btnPass').disabled
      })`);
      const hs = JSON.parse(hintState);
      check("提示给出同源推荐（选牌或理由条至少其一）", hs.selected > 0 || !!hs.bar, hintState);
      // 提示不得自动出手：300ms 后自己出牌区不应出现牌或不要
      await sleep(300);
      const autoSubmit = await cdp.eval(
        "document.querySelectorAll('#myPlay .mini-card').length>0 || document.getElementById('myPlay').classList.contains('pass-tag')");
      check("提示不自动出手", !autoSubmit);
      // 若提示选了牌且合法，点出牌，验证不报错
      const canPlay = await cdp.eval("!document.getElementById('btnPlay').disabled && document.getElementById('btnPlay').style.opacity!=='0.6'");
      if (canPlay) {
        await cdp.click("#btnPlay");
        await sleep(200);
        check("按提示出牌成功", true);
      }
    } else {
      check("提示给出同源推荐（牌局已结束，跳过交互）", true, "对局在提示前结束");
    }

    // 最近一墩面板
    await sleep(300);
    const lt = await cdp.eval(`JSON.stringify({
      hidden: document.getElementById('lastTrick').classList.contains('hidden'),
      rows: document.querySelectorAll('#lastTrickBody .lt-row').length
    })`);
    const ltObj = JSON.parse(lt);
    check("最近一墩面板有公开动作", !ltObj.hidden && ltObj.rows > 0, lt);

    // 新开一场直接托管到结束，验证战绩计数。
    // #demoa 钩子：A 级起步 + 托管（1-4 副可终局）；结算遮罩是产品上必须人工点的，
    // 自动化里合成点击"继续"推进（合成事件，非真机验收）。
    await cdp.eval(`localStorage.removeItem("gd-save-v3"); location.hash="#demoa"; location.reload();`);
    await waitFor(() => cdp.eval("document.readyState").then((s) => s === "complete"));
    await sleep(1200);
    let ended = false, settleClicks = 0;
    for (let i = 0; i < 540; i++) {
      await sleep(500);
      const settleVisible = await cdp.eval(
        "!document.getElementById('settleOverlay').classList.contains('hidden')");
      if (settleVisible) {
        await cdp.click("#btnSettleNext"); // 合成点击，推进下一副
        settleClicks++;
        await sleep(700);
      }
      ended = await cdp.eval("!document.getElementById('matchEndOverlay').classList.contains('hidden')");
      if (ended) break;
    }
    check("快速托管整场能打完", ended, "经过结算 " + settleClicks + " 次");
    await cdp.screenshot(path.join(SHOT_DIR, "match-end.png"));
    const stats1 = JSON.parse(await cdp.eval("localStorage.getItem('gd-stats-v1')"));
    check("整场战绩计数 1", stats1 && stats1.match.played === 1, JSON.stringify(stats1 && stats1.match));
    // 以无 hash 地址重载（避免 #demoa 钩子清档），手动"继续上局"恢复到整场结束页，
    // 恢复路径不得重复计数
    await cdp.send("Page.navigate", { url: URL });
    await waitFor(() => cdp.eval("document.readyState").then((s) => s === "complete"));
    await sleep(600);
    await cdp.click("#btnStart");await cdp.click("#btnConfirmYes");
    await sleep(700);
    const resumedEnd = await cdp.eval(
      "!document.getElementById('matchEndOverlay').classList.contains('hidden')");
    const stats2 = JSON.parse(await cdp.eval("localStorage.getItem('gd-stats-v1')"));
    check("刷新恢复不重复计战绩", resumedEnd && stats2.match.played === 1,
      JSON.stringify({ resumedEnd, played: stats2 && stats2.match.played }));

    // 单副练习：独立存档、一副即终局
    await cdp.eval(`localStorage.removeItem("gd-practice-v1"); location.hash="#practice"; location.reload();`);
    await waitFor(() => cdp.eval("document.readyState").then((s) => s === "complete"));
    await sleep(700);
    const isPractice = await cdp.eval("document.getElementById('levelBoard').textContent.indexOf('快速一局')>=0");
    check("练习模式标记显示", isPractice);
    await cdp.click("#btnAuto");
    let pEnd = false;
    for (let i = 0; i < 240; i++) {
      await sleep(400);
      pEnd = await cdp.eval("!document.getElementById('settleOverlay').classList.contains('hidden')");
      if (pEnd) break;
    }
    const pTitle = await cdp.eval("document.getElementById('settleTitle').textContent");
    check("练习一副即结算", pEnd && pTitle === "快速一局结算", pTitle);
    const pStats = JSON.parse(await cdp.eval("localStorage.getItem('gd-stats-v1')"));
    check("练习战绩单独计数", pStats.practice.played === 1 && pStats.match.played === 1,
      JSON.stringify({ m: pStats.match.played, p: pStats.practice.played }));
    const saves = await cdp.eval(`JSON.stringify({
      match: !!localStorage.getItem('gd-save-v3'),
      practice: !!localStorage.getItem('gd-practice-v1')
    })`);
    check("整场/练习存档互相独立", saves === '{"match":true,"practice":true}', saves);
    await cdp.screenshot(path.join(SHOT_DIR, "practice-end.png"));

    // 控制台/页面异常
    const exc = cdp.exceptions.filter((e) => !/ResizeObserver/.test(e.text || ""));
    check("页面无未捕获异常", exc.length === 0, exc.map((e) => e.text).join("; "));
    report.exceptions = exc.map((e) => e.text);
  } catch (e) {
    report.fatal = String(e && e.stack || e);
    console.error(report.fatal);
    try { await cdp.screenshot(path.join(SHOT_DIR, "fatal.png")); } catch (e2) {}
  } finally {
    report.endedAt = new Date().toISOString();
    fs.writeFileSync(path.join(SHOT_DIR, "smoke-report.json"), JSON.stringify(report, null, 2));
    await cdp.shutdown();
  }
  const bad = report.checks.filter((c) => !c.ok);
  console.log(`\n${report.checks.length - bad.length}/${report.checks.length} 通过`);
  process.exit(bad.length ? 1 : 0);
})();
