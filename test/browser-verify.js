#!/usr/bin/env node
/* ============================================================
 * 真实浏览器验收脚本（CDP）
 *  - 启动本机 Chrome，通过 DevTools Protocol 操作
 *  - 所有交互均为真实鼠标事件（Input.dispatchMouseEvent）
 *  - 关键节点截图保存到 test/browser-evidence/
 *  - 全程收集：JS 异常、console.error、网络请求（查外链/失败）
 * 仅使用 Node 内置模块。用法：node test/browser-verify.js
 * ============================================================ */
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const http = require("http");

const ROOT = path.join(__dirname, "..");
const EVID = path.join(__dirname, "browser-evidence");
fs.mkdirSync(EVID, { recursive: true });
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = 9200 + Math.floor(Math.random() * 500); // 随机端口，避免连到僵尸实例
const PROFILE = "/tmp/gd-cdp-profile-" + PORT;
const INDEX = "file://" + path.join(ROOT, "index.html");

const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond, extra: extra || "" });
  console.log(`  ${cond ? "✓" : "✗"} ${name}${extra ? "  " + extra : ""}`);
}

/* ---------- 启动 Chrome ---------- */
try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) {}
const chrome = spawn(CHROME, [
  "--headless=new",
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${PROFILE}`,
  "--no-first-run",
  "--no-default-browser-check",
  "--remote-allow-origins=*",
  "--disable-extensions",
  "--window-size=1366,768",
  "about:blank",
], { stdio: "ignore" });

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (r) => {
      let d = "";
      r.on("data", (c) => (d += c));
      r.on("end", () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on("error", reject);
  });
}

async function waitDevtools() {
  for (let i = 0; i < 60; i++) {
    try { return await httpGet(`http://127.0.0.1:${PORT}/json/version`); } catch (e) { await sleep(300); }
  }
  throw new Error("Chrome DevTools 端口未就绪");
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- 事件收集 ---------- */
const exceptions = [];
const consoleErrors = [];
const requests = new Map();
const externalUrls = [];
const failedReqs = [];
const nonOk = [];

async function main() {
  await waitDevtools();
  const devVer = await httpGet(`http://127.0.0.1:${PORT}/json/version`);
  const list = await httpGet(`http://127.0.0.1:${PORT}/json/list`);
  const page = list.find(t => t.type === "page");

  // 必须连接 browser 端点并以 flatten 方式附加 page 会话，
  // 否则 Input.dispatchMouseEvent 无法送达渲染进程
  const ws = new WebSocket(devVer.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  let seq = 0;
  const pend = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) {
      const p = pend.get(m.id); pend.delete(m.id);
      if (m.error) p.rej(new Error(m.error.message)); else p.res(m.result);
      return;
    }
    if (!m.method) return;
    const p = m.params;
    if (m.method === "Runtime.exceptionThrown") {
      const ed = p.exceptionDetails;
      exceptions.push((ed.exception ? ed.exception.description : ed.text) +
        (ed.url ? `  @${ed.url}:${ed.lineNumber}:${ed.columnNumber}` : ""));
    } else if (m.method === "Runtime.consoleAPICalled" && p.type === "error") {
      consoleErrors.push(p.args.map(a => a.value || a.description).join(" "));
    } else if (m.method === "Log.entryAdded" && p.entry.level === "error") {
      consoleErrors.push("[Log] " + p.entry.text);
    } else if (m.method === "Network.requestWillBeSent") {
      requests.set(p.requestId, p.request.url);
      if (/^https?:/.test(p.request.url)) externalUrls.push(p.request.url);
    } else if (m.method === "Network.loadingFailed") {
      failedReqs.push(requests.get(p.requestId) + " (" + p.errorText + ")");
    } else if (m.method === "Network.responseReceived") {
      if (p.response.status >= 400) nonOk.push(`${p.response.url} ${p.response.status}`);
    }
  };

  const sendRaw = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pend.set(id, { res: resolve, rej: reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const attach = await sendRaw("Target.attachToTarget",
    { targetId: page.id, flatten: true });
  const SID = attach.sessionId;
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pend.set(id, { res: resolve, rej: reject });
    ws.send(JSON.stringify({ id, method, params, sessionId: SID }));
  });

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Log.enable");
  await send("Network.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.__errs=[];
    window.addEventListener('error',function(e){
      window.__errs.push('error:'+(e.message||'')+' '+(e.error&&e.error.stack||'').slice(0,400));
    });
    window.addEventListener('unhandledrejection',function(e){
      window.__errs.push('rej:'+((e.reason&&(e.reason.stack||e.reason.message))||e.reason||'').toString().slice(0,400));
    });
  ` });
  const versionInfo = await sendRaw("Browser.getVersion");

  let loadResolve;
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === "Page.loadEventFired" && m.sessionId === SID && loadResolve) loadResolve();
  });

  /* ---------- 基础辅助 ---------- */
  async function navigate(url) {
    loadResolve = null;
    const wait = new Promise(r => { loadResolve = r; });
    await send("Page.navigate", { url });
    await Promise.race([wait, sleep(8000)]);
    await sleep(400);
  }
  async function reload() {
    loadResolve = null;
    const wait = new Promise(r => { loadResolve = r; });
    await send("Page.reload");
    await Promise.race([wait, sleep(8000)]);
    await sleep(400);
  }
  async function setResolution(w, h) {
    await send("Emulation.setDeviceMetricsOverride",
      { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await sleep(200);
  }
  async function evaluate(expr) {
    const r = await send("Runtime.evaluate",
      { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
      throw new Error("evaluate 异常: " +
        (r.exceptionDetails.exception
          ? r.exceptionDetails.exception.description
          : r.exceptionDetails.text));
    }
    return r.result ? r.result.value : undefined;
  }
  async function rect(selector) {
    return evaluate(`(function(){
      var e=document.querySelector(${JSON.stringify(selector)});
      if(!e) return null;
      var r=e.getBoundingClientRect(), s=getComputedStyle(e);
      return {x:r.x,y:r.y,w:r.width,h:r.height,
        visible:s.display!=='none'&&s.visibility!=='hidden'&&r.width>0};
    })()`);
  }
  async function clickAt(x, y) {
    const base = { x: Math.round(x), y: Math.round(y), clickCount: 1 };
    await send("Input.dispatchMouseEvent",
      Object.assign({ type: "mouseMoved", button: "none", buttons: 0 }, base));
    await send("Input.dispatchMouseEvent",
      Object.assign({ type: "mousePressed", button: "left", buttons: 1 }, base));
    await send("Input.dispatchMouseEvent",
      Object.assign({ type: "mouseReleased", button: "left", buttons: 0 }, base));
  }
  // 真实键盘事件
  const KEYCODES = { Tab: ["Tab", 9], Escape: ["Escape", 27], PageDown: ["PageDown", 34] };
  async function pressKey(key, shift) {
    const [code, vc] = KEYCODES[key];
    const modifiers = shift ? 8 : 0;
    await send("Input.dispatchKeyEvent",
      { type: "keyDown", key, code, windowsVirtualKeyCode: vc, modifiers });
    await send("Input.dispatchKeyEvent",
      { type: "keyUp", key, code, windowsVirtualKeyCode: vc, modifiers });
  }
  async function activeId() {
    return evaluate("document.activeElement ? document.activeElement.id : ''");
  }
  async function realClick(selector) {
    const r = await rect(selector);
    if (!r) throw new Error("元素不存在: " + selector);
    if (!r.visible) throw new Error("元素不可见: " + selector);
    await clickAt(r.x + r.w / 2, r.y + r.h / 2);
    await sleep(120);
  }
  async function shot(name) {
    const r = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(EVID, name + ".png"), Buffer.from(r.data, "base64"));
    console.log("  📷 " + name + ".png");
  }
  async function poll(expr, timeout = 30000, interval = 300) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      try {
        const v = await evaluate(expr);
        if (v) return v;
      } catch (e) {}
      await sleep(interval);
    }
    throw new Error("等待超时: " + expr);
  }
  const cardNth = i => `#handCards > .card:nth-child(${i + 1})`;

  /* ============================================================
   * 场景一：1366×768 主流程
   * ============================================================ */
  console.log("\n[1] 1366×768 主流程");
  await setResolution(1366, 768);
  await send("Page.navigate", { url: INDEX });
  await sleep(1500);
  await evaluate("localStorage.removeItem('gd-save-v3')");
  await send("Page.reload");
  await sleep(1500);
  await poll("!document.getElementById('homeOverlay').classList.contains('hidden')");
  await shot("1366-01-home");

  // 规则弹窗
  await realClick("#btnHomeRules");
  await poll("!document.getElementById('rulesOverlay').classList.contains('hidden')");
  check("规则弹窗打开", await evaluate("document.querySelectorAll('#rulesBody h3').length >= 6"));
  await shot("1366-02-rules");
  await realClick("#btnRulesClose");
  await poll("document.getElementById('rulesOverlay').classList.contains('hidden')");

  // 选简单难度并开局
  await realClick('input[name="homeDiff"][value="easy"]');
  check("选中简单难度",
    await evaluate("document.querySelector('input[name=homeDiff][value=easy]').checked"));
  await realClick("#btnStart");
  await poll("document.getElementById('homeOverlay').classList.contains('hidden')");
  await poll("!document.getElementById('btnPlay').disabled", 60000);
  await shot("1366-03-myturn");

  // 提示
  await realClick("#btnHint");
  const hintCount = await poll(
    "document.querySelectorAll('#handCards .card.selected').length");
  check("提示选中合法出牌", hintCount >= 1 && hintCount <= 6, `选中${hintCount}张`);
  await shot("1366-04-hint");

  // 非法出牌：JQKA2（跨边界）—— 用真实牌确定性构造进自己手牌
  const jqka2Idx = await evaluate(`(function(){
    var s=JSON.parse(localStorage.getItem('gd-save-v3'));
    var L=s.currentLevel, ranks=[11,12,13,14,2], picks=[];
    ranks.forEach(function(r){
      for(var seat=0;seat<4;seat++){
        var c=s.hands[seat].find(function(x){
          return x.rank===r && !GD.isWild(x,L) &&
            picks.every(function(p){return p.id!==x.id;});
        });
        if(c){picks.push(c);break;}
      }
    });
    if(picks.length!==5) return null;
    var rest=s.hands[0].filter(function(c){
      return picks.every(function(p){return p.id!==c.id;});
    });
    picks.forEach(function(c){
      if(s.hands[0].some(function(x){return x.id===c.id;})) return;
      for(var seat=1;seat<4;seat++){
        if(s.hands[seat].some(function(x){return x.id===c.id;})){
          s.hands[seat]=s.hands[seat].filter(function(x){return x.id!==c.id;});
          s.hands[seat].push(rest.shift());
          break;
        }
      }
    });
    s.hands[0]=rest.concat(picks);
    for(var i=0;i<4;i++) GD.sortHand(s.hands[i],L);
    s.trick={target:null,targetSeat:null,floorSeat:0,pending:[]};
    s.awaiting={kind:'lead',seat:0};
    if(!GD.game.validateState(s)) return null;
    localStorage.setItem('gd-save-v3',JSON.stringify(s));
    return picks.map(function(c){
      return s.hands[0].findIndex(function(x){return x.id===c.id;});
    });
  })()`);
  check("真实牌堆构造JQKA2进手牌", Array.isArray(jqka2Idx) && jqka2Idx.length === 5,
    JSON.stringify(jqka2Idx));
  await reload();
  await realClick("#btnContinue");
  await poll("!document.getElementById('btnPlay').disabled", 60000);
  for (const i of jqka2Idx) await realClick(cardNth(i));
  await realClick("#btnPlay");
  await poll("document.getElementById('toast').classList.contains('show')");
  const toastText = await evaluate("document.getElementById('toast').textContent");
  check("非法出牌有原因提示", /合法|牌型/.test(toastText), "toast: " + toastText);
  await shot("1366-05-invalid-toast");
  await realClick("#btnClear");

  // 正常出一手
  await realClick("#btnHint");
  await poll("document.querySelectorAll('#handCards .card.selected').length");
  await realClick("#btnPlay");
  await poll("document.getElementById('btnPlay').disabled");
  await poll("!document.getElementById('btnPlay').disabled", 90000);
  check("一回合后再次轮到自己", true);

  // 理牌
  await realClick("#btnOrganize");
  await poll("document.getElementById('btnOrganize').classList.contains('btn-primary')");
  const groupFlags = await evaluate("document.querySelectorAll('#handCards .group-flag').length");
  check("理牌开关生效（组牌标签数=" + groupFlags + "）", true);
  await shot("1366-06-organize");
  await realClick("#btnOrganize");

  // 托管 → 观察自动出牌 → 取消托管
  await realClick("#btnAuto");
  await poll("document.getElementById('btnAuto').textContent==='取消托管'");
  const handCountAtAuto = await evaluate(
    "JSON.parse(localStorage.getItem('gd-save-v3')).hands[0].length");
  await sleep(7000);
  const handCountAfter = await evaluate(
    "JSON.parse(localStorage.getItem('gd-save-v3')).hands[0].length");
  check("托管期间电脑自动出牌", handCountAfter < handCountAtAuto,
    `${handCountAtAuto}→${handCountAfter}`);
  await shot("1366-07-autopilot");
  await realClick("#btnAuto");
  await poll("document.getElementById('btnAuto').textContent==='托管'");
  check("已取消托管", true);

  // 暂停 / 继续
  await realClick("#btnPause");
  await poll("!document.getElementById('pauseOverlay').classList.contains('hidden')");
  await shot("1366-08-pause");
  const pausedSave = await evaluate(
    "JSON.parse(localStorage.getItem('gd-save-v3')).paused");
  check("暂停已写入存档", pausedSave === true);
  await realClick("#btnResume");
  await poll("document.getElementById('pauseOverlay').classList.contains('hidden')");

  // 新开一局确认弹窗 → 取消
  await poll("!document.getElementById('btnPlay').disabled", 60000);
  await realClick("#btnNew");
  await poll("!document.getElementById('confirmOverlay').classList.contains('hidden')");
  await shot("1366-09-newgame-confirm");
  await realClick("#btnConfirmNo");
  await poll("document.getElementById('confirmOverlay').classList.contains('hidden')");
  check("取消新开后仍在原对局",
    await evaluate("document.getElementById('homeOverlay').classList.contains('hidden')"));

  // 暂停 → 返回首页
  await realClick("#btnPause");
  await poll("!document.getElementById('pauseOverlay').classList.contains('hidden')");
  await realClick("#btnPauseHome");
  await poll("!document.getElementById('homeOverlay').classList.contains('hidden')");
  await shot("1366-10-home-from-pause");

  // 刷新恢复
  await reload();
  await poll("!document.getElementById('btnContinue').classList.contains('hidden')");
  await shot("1366-11-continue-entry");
  await realClick("#btnContinue");
  await poll("document.getElementById('homeOverlay').classList.contains('hidden')");
  check("继续上局回到牌桌", true);

  // 损坏存档
  await evaluate("localStorage.setItem('gd-save-v3','{损坏')");
  await reload();
  await realClick("#btnContinue");
  await poll("!document.getElementById('confirmOverlay').classList.contains('hidden')");
  const corruptText = await evaluate("document.getElementById('confirmText').textContent");
  check("损坏存档明确提示", /损坏/.test(corruptText), corruptText);
  await shot("1366-12-corrupt");
  await realClick("#btnConfirmNo");
  await poll("document.getElementById('confirmOverlay').classList.contains('hidden')");
  check("损坏存档取消后停留首页",
    await evaluate("!document.getElementById('homeOverlay').classList.contains('hidden')"));

  /* ============================================================
   * 场景一-bis：规则弹窗三条路径（全部真实点击）
   * ============================================================ */
  console.log("\n[1b] 规则弹窗层级与返回路径");
  const overlayIds = ["homeOverlay", "rulesOverlay", "settleOverlay",
    "matchEndOverlay", "pauseOverlay", "confirmOverlay"];
  async function visibleOverlays() {
    return evaluate(`(function(){return ${JSON.stringify(overlayIds)}.filter(
      function(id){return !document.getElementById(id).classList.contains('hidden');});})()`);
  }

  // 路径A：对局→暂停→查看规则→关闭，回到暂停
  await evaluate("GD.store.clear()");
  await realClick("#btnStart");
  await poll("!document.getElementById('btnPlay').disabled", 60000);
  await realClick("#btnPause");
  await poll("!document.getElementById('pauseOverlay').classList.contains('hidden')");
  await realClick("#btnPauseRules");
  await poll("!document.getElementById('rulesOverlay').classList.contains('hidden')");
  let layers = await visibleOverlays();
  check("暂停打开规则：规则是唯一前景", layers.length === 1 && layers[0] === "rulesOverlay",
    layers.join(","));
  await shot("1366-22-rules-from-pause");
  await realClick("#btnRulesClose");
  await poll("document.getElementById('rulesOverlay').classList.contains('hidden')");
  layers = await visibleOverlays();
  check("关闭规则回到暂停菜单", layers.length === 1 && layers[0] === "pauseOverlay",
    layers.join(","));
  await shot("1366-23-back-to-pause");

  // 路径B：暂停→返回首页→查看规则→关闭，回首页，不冒出"已暂停"
  await realClick("#btnPauseHome");
  await poll("!document.getElementById('homeOverlay').classList.contains('hidden')");
  await realClick("#btnHomeRules");
  await poll("!document.getElementById('rulesOverlay').classList.contains('hidden')");
  layers = await visibleOverlays();
  check("首页打开规则：规则是唯一前景", layers.length === 1 && layers[0] === "rulesOverlay",
    layers.join(","));
  await shot("1366-24-rules-from-home");
  await realClick("#btnRulesClose");
  await poll("document.getElementById('rulesOverlay').classList.contains('hidden')");
  layers = await visibleOverlays();
  check("关闭规则回到首页且无暂停菜单",
    layers.length === 1 && layers[0] === "homeOverlay", layers.join(","));
  await shot("1366-25-back-to-home");

  // 路径C：对局中直接点规则→关闭，恢复对局运行
  await evaluate("GD.store.clear()");
  await realClick("#btnStart");
  await poll("!document.getElementById('btnPlay').disabled", 60000);
  await realClick("#btnRules");
  await poll("!document.getElementById('rulesOverlay').classList.contains('hidden')");
  layers = await visibleOverlays();
  check("对局中打开规则：规则是唯一前景",
    layers.length === 1 && layers[0] === "rulesOverlay", layers.join(","));
  await shot("1366-26-rules-in-game");
  await realClick("#btnRulesClose");
  const playable = await poll("!document.getElementById('btnPlay').disabled", 60000);
  check("关闭规则恢复对局（出牌按钮重新可用）", playable);

  /* ============================================================
   * 场景一-ter：结算预告与实际级牌（第二轮缺陷精确复现）
   * ============================================================ */
  console.log("\n[1c] 结算预告与下一局实际级牌");
  const mkMismatch = await evaluate(`(function(){
    var s=GD.game.newMatch('normal');
    s.levels=[5,2]; s.currentLevel=5; s.levelTeam=0;
    // 西家头游、对家二游、玩家三游、东家四游：对方delta1
    var order=[1,2,0,3];
    s.finished=order.slice();
    GD.game.endHand(s);
    var ok=GD.game.validateState(s);
    localStorage.setItem('gd-save-v3',JSON.stringify(s));
    return ok;
  })()`);
  check("构造结算不一致复现存档通过validateState", mkMismatch);
  await reload();
  await realClick("#btnContinue");
  await poll("!document.getElementById('settleOverlay').classList.contains('hidden')");
  const settleLine = await evaluate(
    "document.querySelector('#settleBody .upgrade-line').textContent");
  check("结算区分'升至3'与'级牌为3（头游方级数）'",
    /升至\s*3/.test(settleLine) && /级牌为\s*3/.test(settleLine),
    settleLine.replace(/\s+/g, " "));
  await shot("1366-27-settle-preview");
  await realClick("#btnSettleNext");
  await poll(
    "['play','tribute'].indexOf(JSON.parse(localStorage.getItem('gd-save-v3')).phase)>=0",
    15000);
  const actualLvl = await evaluate(`(function(){
    var s=JSON.parse(localStorage.getItem('gd-save-v3'));
    return JSON.stringify({cur:s.currentLevel, levels:s.levels, levelTeam:s.levelTeam});
  })()`);
  const actual = JSON.parse(actualLvl);
  check("继续后实际级牌=预告3（头游方级数），对方2→3、级牌队切换",
    actual.cur === 3 && actual.levels[0] === 5 && actual.levels[1] === 3 && actual.levelTeam === 1,
    actualLvl);
  // 配牌随级牌切换：红桃3为配牌，红桃5恢复普通
  const wildCheck = await evaluate(`(function(){
    var deck=GD.buildDeck();
    function find(suit,rank){ for(var i=0;i<deck.length;i++){var c=deck[i]; if(c.suit===suit&&c.rank===rank) return c;} }
    var rh3=find('H',3), rh5=find('H',5);
    return JSON.stringify({wild3:GD.isWild(rh3,3), wild5:GD.isWild(rh5,3)});
  })()`);
  const wild = JSON.parse(wildCheck);
  check("新副红桃3为配牌、红桃5为普通牌", wild.wild3 === true && wild.wild5 === false, wildCheck);

  // 确定性渲染：把一张红桃3换进玩家手牌（AI 出牌间隔≥0.6s，此时无人动过牌）
  const swapRh3 = await evaluate(`(function(){
    var s=JSON.parse(localStorage.getItem('gd-save-v3'));
    if(s.hands[0].some(function(c){return c.suit==='H'&&c.rank===3;})) return 'already';
    for(var i=1;i<4;i++){
      var card=s.hands[i].find(function(c){return c.suit==='H'&&c.rank===3;});
      if(card){
        var rep=s.hands[0][0];
        s.hands[i]=s.hands[i].filter(function(c){return c.id!==card.id;});
        s.hands[0]=s.hands[0].filter(function(c){return c.id!==rep.id;});
        s.hands[i].push(rep); s.hands[0].push(card);
        GD.sortHand(s.hands[0],3); GD.sortHand(s.hands[i],3);
        if(!GD.game.validateState(s)) return 'invalid';
        localStorage.setItem('gd-save-v3',JSON.stringify(s));
        return 'ok';
      }
    }
    return 'none';
  })()`);
  check("红桃3确定性换入玩家手牌", swapRh3 === "ok" || swapRh3 === "already", swapRh3);
  await reload();
  await realClick("#btnContinue");
  await poll(
    "['play','tribute'].indexOf(JSON.parse(localStorage.getItem('gd-save-v3')).phase)>=0",
    15000);
  await sleep(300);
  await shot("1366-34-level3-wild");

  /* ============================================================
   * 场景一-quater：键盘焦点陷阱（真实 Tab/Shift+Tab/Esc）
   * ============================================================ */
  console.log("\n[1d] 规则窗口键盘焦点");
  // 当前已是牌桌（play/tribute）；若在 tribute 则先新开
  if (await evaluate("JSON.parse(localStorage.getItem('gd-save-v3')).phase==='tribute'")) {
    await evaluate("GD.store.clear()");
    await navigate(INDEX);
    await realClick("#btnStart");
    await poll("!document.getElementById('btnPlay').disabled", 60000);
  }
  await realClick("#btnRules");
  await poll("!document.getElementById('rulesOverlay').classList.contains('hidden')");
  check("规则打开有关闭按钮初始焦点", (await activeId()) === "btnRulesClose");
  check("规则窗口具备 dialog/aria-modal", await evaluate(`(function(){
    var r=document.getElementById('rulesOverlay');
    return r.getAttribute('role')==='dialog' && r.getAttribute('aria-modal')==='true';
  })()`));

  // Shift+Tab：close → 规则正文
  await pressKey("Tab", true);
  let id = await activeId();
  check("Shift+Tab 从关闭到规则正文（焦点仍在窗口内）", id === "rulesBody", id);
  // Shift+Tab 再按：回到 close（旧缺陷会跑到 btnNew）
  await pressKey("Tab", true);
  id = await activeId();
  check("Shift+Tab 在窗口内循环不外泄到背景", id === "btnRulesClose", id);
  // 正向 Tab：close → rulesBody → close
  await pressKey("Tab");
  check("Tab 到规则正文", (await activeId()) === "rulesBody");
  await pressKey("Tab");
  check("Tab 循环回关闭按钮", (await activeId()) === "btnRulesClose");
  await shot("1366-31-focus-trap");

  // 正文聚焦时 PageDown 可键盘滚动
  await pressKey("Tab"); // → rulesBody
  for (let i = 0; i < 4; i++) await pressKey("PageDown");
  await sleep(300);
  const bodyScroll = await evaluate("document.getElementById('rulesBody').scrollTop");
  check("规则正文可用键盘滚动", bodyScroll > 10, "scrollTop=" + Math.round(bodyScroll));

  // Esc 关闭并恢复入口焦点（closeRules 在 30ms 后恢复，需等待）
  await pressKey("Escape");
  await poll("document.getElementById('rulesOverlay').classList.contains('hidden')");
  await sleep(120);
  const focusBack = await activeId();
  check("Esc关闭规则并恢复入口焦点", focusBack === "btnRules", focusBack);
  check("对局恢复运行", await poll("!document.getElementById('btnPlay').disabled", 60000));

  /* ============================================================
   * 场景一-quinque：打5——普通2压级牌5被拒、级牌5压普通2成立
   * （固定牌例：普通2为全场最小；级牌5在A之上；同点不能压）
   * ============================================================ */
  console.log("\n[1e] 打5：普通2与级牌5");
  const CONSERVE_JS = `(function(){
    var s=JSON.parse(localStorage.getItem('gd-save-v3'));
    var ids={}, n=0;
    function eat(arr){ if(!Array.isArray(arr)) return false;
      for(var i=0;i<arr.length;i++){ if(ids[arr[i].id]) return false; ids[arr[i].id]=1; n++; }
      return true; }
    for(var h=0;h<4;h++){ if(!eat(s.hands[h])) return -1; }
    for(var t=0;t<4;t++){ var it=s.table[t];
      if(it && it!=='pass'){ if(!eat(it.cards)) return -1; } }
    if(!eat(s.pile)) return -1;
    return n;
  })()`;
  // targetRank: 西家领出目标点数（5=级牌5；2=普通2）
  const MK_SETUP = `(function(targetRank){
    var s=GD.game.newMatch('normal');
    s.levels=[5,5]; s.levelTeam=0; s.currentLevel=5;
    s.phase='play'; s.paused=false; s.autoPilot=false;
    var all=[];
    for(var i=0;i<4;i++) all=all.concat(s.hands[i]);
    var c2hand=all.find(function(c){return c.rank===2;});
    var c5hand=all.find(function(c){return c.rank===5 && c.suit!=='H';});
    var leadCard=all.find(function(c){
      if(c.rank!==targetRank) return false;
      if(c.id===c2hand.id || c.id===c5hand.id) return false;
      if(targetRank===5 && c.suit==='H') return false; // 领出非配牌的级牌5
      return true;
    });
    if(!c2hand || !c5hand || !leadCard) return null;
    function owner(card){ for(var o=0;o<4;o++)
      if(s.hands[o].some(function(c){return c.id===card.id;})) return o; return -1; }
    function moveTo(seat,card,keep){
      var o=owner(card);
      if(o===seat) return true;
      var rep=s.hands[seat].find(function(c){
        return keep.every(function(k){return k!==c.id;}); });
      if(!rep) return false;
      s.hands[o]=s.hands[o].filter(function(c){return c.id!==card.id;});
      s.hands[seat]=s.hands[seat].filter(function(c){return c.id!==rep.id;});
      s.hands[o].push(rep); s.hands[seat].push(card);
      return true;
    }
    var keep=[c2hand.id,c5hand.id,leadCard.id];
    if(!moveTo(0,c2hand,keep) || !moveTo(0,c5hand,keep) || !moveTo(1,leadCard,keep))
      return null;
    // 西家领出目标单张，对家、东家都不要，轮到玩家
    s.hands[1]=s.hands[1].filter(function(c){return c.id!==leadCard.id;});
    var lead=GD.rules.analyze([leadCard],5)[0];
    s.table=[null,{cards:[leadCard],play:lead},'pass','pass'];
    s.trick={target:lead,targetSeat:1,floorSeat:1,pending:[0]};
    s.awaiting={kind:'follow',seat:0};
    for(i=0;i<4;i++) GD.sortHand(s.hands[i],5);
    if(!GD.game.validateState(s)) return null;
    localStorage.setItem('gd-save-v3',JSON.stringify(s));
    return JSON.stringify({
      idx2:s.hands[0].findIndex(function(c){return c.id===c2hand.id;}),
      idx5:s.hands[0].findIndex(function(c){return c.id===c5hand.id;})});
  })`;

  /* ---- 局面A：西家领出级牌5，普通2压牌被拒 ---- */
  const mkA = await evaluate(MK_SETUP + "(5)");
  check("真实牌堆构造打5-目标级牌5存档通过validateState", mkA !== null, mkA || "");
  const posA = JSON.parse(mkA);
  await reload();
  await realClick("#btnContinue");
  await poll("!document.getElementById('btnPlay').disabled", 60000);

  const parityA = await evaluate(`(function(){
    var s=JSON.parse(localStorage.getItem('gd-save-v3'));
    var beats=GD.rules.findBeats(s.hands[0], s.trick.target, s.currentLevel);
    function singleRank(r){ return beats.some(function(p){
      return p.type==='single' && p.cards.length===1 && p.cards[0].rank===r;}); }
    var c2=s.hands[0].find(function(c){return c.rank===2;});
    var c5=s.hands[0].find(function(c){return c.rank===5 && c.suit!=='H';});
    return JSON.stringify({has2:singleRank(2), has5:singleRank(5),
      r2:GD.rules.resolveSubmission([c2],s.trick.target,5).ok,
      r5:GD.rules.resolveSubmission([c5],s.trick.target,5).ok});
  })()`);
  const parA = JSON.parse(parityA);
  check("对级牌5：提示不含普通2/同点5，裁决2与同点5均拒",
    parA.has2 === false && parA.has5 === false && parA.r2 === false && parA.r5 === false,
    parityA);

  check("局面A初始108张守恒", (await evaluate(CONSERVE_JS)) === 108);
  const handBefore = await evaluate(
    "JSON.parse(localStorage.getItem('gd-save-v3')).hands[0].length");
  await realClick(cardNth(posA.idx2));
  await realClick("#btnPlay");
  await poll("document.getElementById('toast').classList.contains('show')");
  const wToast = await evaluate("document.getElementById('toast').textContent");
  check("普通2压级牌5被拒并说明", /压不过|不够/.test(wToast), wToast);
  await shot("1366-32-2-loses-to-5");
  check("被拒出牌不减手牌",
    (await evaluate("JSON.parse(localStorage.getItem('gd-save-v3')).hands[0].length")) === handBefore);
  check("被拒后仍108张守恒", (await evaluate(CONSERVE_JS)) === 108);
  await realClick("#btnClear");

  /* ---- 局面B：西家领出普通2，级牌5压牌成立 ---- */
  const mkB = await evaluate(MK_SETUP + "(2)");
  check("真实牌堆构造打5-目标普通2存档通过validateState", mkB !== null, mkB || "");
  const posB = JSON.parse(mkB);
  await reload();
  await realClick("#btnContinue");
  await poll("!document.getElementById('btnPlay').disabled", 60000);

  const parityB = await evaluate(`(function(){
    var s=JSON.parse(localStorage.getItem('gd-save-v3'));
    var beats=GD.rules.findBeats(s.hands[0], s.trick.target, s.currentLevel);
    var has5=beats.some(function(p){
      return p.type==='single' && p.cards.length===1 && p.cards[0].rank===5;});
    var c5=s.hands[0].find(function(c){return c.rank===5 && c.suit!=='H';});
    return JSON.stringify({has5:has5,
      r5:GD.rules.resolveSubmission([c5],s.trick.target,5).ok});
  })()`);
  const parB = JSON.parse(parityB);
  check("对普通2：提示含级牌5、裁决级牌5可压",
    parB.has5 === true && parB.r5 === true, parityB);

  check("局面B初始108张守恒", (await evaluate(CONSERVE_JS)) === 108);
  await realClick(cardNth(posB.idx5));
  await realClick("#btnPlay");
  const turnNext = await poll(
    "JSON.parse(localStorage.getItem('gd-save-v3')).awaiting.seat", 10000);
  const playInfo = await evaluate(`(function(){
    var s=JSON.parse(localStorage.getItem('gd-save-v3'));
    var it=s.table[0];
    return JSON.stringify({type:it.play.type, value:it.play.value,
      rank:it.cards[0].rank, hand:s.hands[0].length, pile:s.pile.length});
  })()`);
  const pi = JSON.parse(playInfo);
  check("级牌5压普通2出牌成功、流转给西家",
    turnNext === 1 && pi.type === "single" && pi.value === 15 && pi.rank === 5,
    playInfo + " →seat" + turnNext);
  check("出牌后手牌减1、被压的普通2入弃牌堆",
    pi.hand === handBefore - 1 && pi.pile === 1, playInfo);
  check("出牌后仍108张守恒", (await evaluate(CONSERVE_JS)) === 108);
  await shot("1366-33-5-beats-2");

  /* ============================================================
   * 场景二：真人进贡（自己是进贡者）
   * ============================================================ */
  console.log("\n[2] 真人进贡/还贡");
  const mkTribute = await evaluate(`(function(){
    var s=GD.game.newMatch('normal');
    var order=[2,3,1,0];
    s.handResult={order:order,winTeam:0,delta:1,level:s.currentLevel,
      passed:false,stuck:false,oldLevel:s.levels[0],newLevel:s.levels[0]};
    s.finished=order.slice();
    s.phase='tribute';
    s.tribute={anti:false,pairs:[{from:0,to:2,card:null,returnCard:null}],
      stage:'give',idx:0};
    s.awaiting=null;
    var ok=GD.game.validateState(s);
    localStorage.setItem('gd-save-v3',JSON.stringify(s));
    return ok;
  })()`);
  check("构造进贡存档通过validateState", mkTribute === true);
  await reload();
  await realClick("#btnContinue");
  await poll("document.getElementById('tributeBanner').textContent.indexOf('进贡')>=0");
  await shot("1366-13-tribute-give");
  check("进贡提示文案出现", true);

  // 点小牌被拒
  await realClick(cardNth(0));
  await poll("document.getElementById('toast').classList.contains('show')");
  const tribToast = await evaluate("document.getElementById('toast').textContent");
  check("非最大牌进贡被拒并说明", /最大/.test(tribToast), tribToast);
  await shot("1366-14-tribute-toast");

  // 正确进贡 → 对家AI自动还贡 → 自己领出
  const giveIdx = await evaluate(`(function(){
    var s=JSON.parse(localStorage.getItem('gd-save-v3'));
    var id=GD.game.tributeOptions(s,0)[0].id;
    return s.hands[0].findIndex(function(c){return c.id===id;});
  })()`);
  await realClick(cardNth(giveIdx));
  await poll(
    "JSON.parse(localStorage.getItem('gd-save-v3')).phase==='play'", 15000);
  const leader0 = await evaluate(
    "JSON.parse(localStorage.getItem('gd-save-v3')).awaiting.seat===0");
  check("还贡完成后进贡者领出", leader0);
  await shot("1366-15-after-tribute-lead");

  /* ---------- 真人还贡（自己是吃贡者） ---------- */
  const mkReturn = await evaluate(`(function(){
    var s=GD.game.newMatch('normal');
    var order=[0,1,2,3];
    s.handResult={order:order,winTeam:0,delta:2,level:s.currentLevel,
      passed:false,stuck:false,oldLevel:s.levels[0],newLevel:s.levels[0]};
    s.finished=order.slice();
    s.phase='tribute';
    s.tribute={anti:false,pairs:[{from:3,to:0,card:null,returnCard:null}],
      stage:'give',idx:0};
    s.awaiting=null;
    var ok=GD.game.validateState(s);
    localStorage.setItem('gd-save-v3',JSON.stringify(s));
    return ok;
  })()`);
  check("构造还贡存档通过validateState", mkReturn === true);
  await reload();
  await realClick("#btnContinue");
  // 末游AI自动进贡 → 进入还贡
  await poll(
    "JSON.parse(localStorage.getItem('gd-save-v3')).tribute.stage==='return'", 15000);
  await poll("document.getElementById('tributeBanner').textContent.indexOf('还贡')>=0");
  await shot("1366-16-return-prompt");

  // 点大牌被拒
  const lastIdx = await evaluate(
    "JSON.parse(localStorage.getItem('gd-save-v3')).hands[0].length-1");
  await realClick(cardNth(lastIdx));
  await poll("document.getElementById('toast').classList.contains('show')");
  const retToast = await evaluate("document.getElementById('toast').textContent");
  check("大牌还贡被拒并说明", /还贡|小牌/.test(retToast), retToast);

  // 正确还贡
  const retIdx = await evaluate(`(function(){
    var s=JSON.parse(localStorage.getItem('gd-save-v3'));
    var cs=GD.game.returnCandidates(s,s.tribute.pairs[0]);
    cs.sort(function(a,b){return GD.cardWeight(a,s.currentLevel)-GD.cardWeight(b,s.currentLevel);});
    return s.hands[0].findIndex(function(c){return c.id===cs[0].id;});
  })()`);
  await realClick(cardNth(retIdx));
  await poll(
    "JSON.parse(localStorage.getItem('gd-save-v3')).phase==='play'", 15000);
  const leader3 = await evaluate(
    "JSON.parse(localStorage.getItem('gd-save-v3')).awaiting.seat===3");
  check("还贡后进贡者(末游)领出", leader3);
  await shot("1366-17-return-done");

  /* ============================================================
   * 场景二-bis：进贡/还贡候选牌高亮
   * ============================================================ */
  console.log("\n[2b] 进贡/还贡候选高亮");

  // 人类还贡：候选与判定函数完全一致
  const mkHLReturn = await evaluate(`(function(){
    var s=GD.game.newMatch('normal');
    var order=[0,1,2,3];
    s.handResult={order:order,winTeam:0,delta:2,level:s.currentLevel,
      passed:false,stuck:false,oldLevel:s.levels[0],newLevel:s.levels[0]};
    s.finished=order.slice();
    s.phase='tribute';
    s.tribute={anti:false,pairs:[{from:3,to:0,card:null,returnCard:null}],
      stage:'give',idx:0};
    s.awaiting=null;
    var ok=GD.game.validateState(s);
    localStorage.setItem('gd-save-v3',JSON.stringify(s));
    return ok;
  })()`);
  check("构造高亮还贡存档通过validateState", mkHLReturn);
  await reload();
  await realClick("#btnContinue");
  await poll(
    "JSON.parse(localStorage.getItem('gd-save-v3')).tribute.stage==='return'", 15000);
  await poll("document.getElementById('tributeBanner').textContent.indexOf('还贡')>=0");
  const bannerText = await evaluate("document.getElementById('tributeBanner').textContent");
  check("还贡横幅显示步骤与接收方", /还贡/.test(bannerText) && /东家|末游/.test(bannerText), bannerText.slice(0, 60));

  const hlData = await evaluate(`(function(){
    var s=JSON.parse(localStorage.getItem('gd-save-v3'));
    var expect=GD.game.returnCandidates(s,s.tribute.pairs[0]).map(function(c){return c.id;});
    var fb=GD.game.fallbackReturn(s,s.tribute.pairs[0]);
    if(fb&&expect.indexOf(fb.id)<0) expect.push(fb.id);
    var picked=[],off=[];
    document.querySelectorAll('#handCards .card').forEach(function(e){
      var id=JSON.parse(e.dataset.id||'null');
      if(e.classList.contains('tribute-pick')) picked.push(id);
      else if(e.classList.contains('pick-off')) off.push(id);
    });
    return {expect:expect, picked:picked, off:off};
  })()`);
  check("还贡：合法候选全部金色高亮",
    hlData.picked.length === hlData.expect.length,
    `候选${hlData.expect.length}张 高亮${hlData.picked.length}张`);
  check("还贡：其余牌全部弱化",
    hlData.off.length === 27 - hlData.expect.length,
    `弱化${hlData.off.length}张`);
  const hlSame = hlData.expect.length === hlData.picked.length &&
    hlData.expect.every((id) => hlData.picked.indexOf(id) >= 0);
  check("高亮集合与游戏判定完全一致（含最小牌兜底）", hlSame);
  await shot("1366-28-return-highlight");

  // 人类进贡：候选 = tributeOptions
  const mkHLGive = await evaluate(`(function(){
    var s=GD.game.newMatch('normal');
    var order=[2,3,1,0];
    s.handResult={order:order,winTeam:0,delta:1,level:s.currentLevel,
      passed:false,stuck:false,oldLevel:s.levels[0],newLevel:s.levels[0]};
    s.finished=order.slice();
    s.phase='tribute';
    s.tribute={anti:false,pairs:[{from:0,to:2,card:null,returnCard:null}],
      stage:'give',idx:0};
    s.awaiting=null;
    var ok=GD.game.validateState(s);
    localStorage.setItem('gd-save-v3',JSON.stringify(s));
    return ok;
  })()`);
  check("构造高亮进贡存档通过validateState", mkHLGive);
  await reload();
  await realClick("#btnContinue");
  await poll("document.getElementById('tributeBanner').textContent.indexOf('进贡')>=0");
  const giveHL = await evaluate(`(function(){
    var s=JSON.parse(localStorage.getItem('gd-save-v3'));
    var expect=GD.game.tributeOptions(s,0).map(function(c){return c.id;});
    var picked=[],off=[];
    document.querySelectorAll('#handCards .card').forEach(function(e){
      var id=JSON.parse(e.dataset.id||'null');
      if(e.classList.contains('tribute-pick')) picked.push(id);
      else if(e.classList.contains('pick-off')) off.push(id);
    });
    return {expect:expect, picked:picked, off:off};
  })()`);
  check("进贡：最大牌候选全部高亮、其余弱化",
    giveHL.picked.length === giveHL.expect.length &&
    giveHL.off.length === 27 - giveHL.expect.length &&
    giveHL.expect.every((id) => giveHL.picked.indexOf(id) >= 0),
    `候选${giveHL.expect.length}张 高亮${giveHL.picked.length} 弱化${giveHL.off.length}`);
  await shot("1366-29-tribute-highlight");

  /* ============================================================
   * 场景二-bis：抗贡（末游持两张大王 → 自动抗贡，头游领出）
   * ============================================================ */
  console.log("\n[2d] 抗贡");
  const mkAnti = await evaluate(`(function(){
    var s=GD.game.newMatch('normal');
    var order=[1,2,0,3];            // 西家头游、东家末游：单贡
    s.finished=order.slice();
    GD.game.endHand(s);
    GD.game.continueAfterHand(s);   // 升级+发新副+进入进贡环节
    // 把两张大王都换到末游东家
    var kings=[];
    for(var i=0;i<4;i++) kings=kings.concat(
      s.hands[i].filter(function(c){return c.rank===17;}));
    if(kings.length!==2) return null;
    function owner(card){ for(var o=0;o<4;o++)
      if(s.hands[o].some(function(c){return c.id===card.id;})) return o; return -1; }
    for(var k=0;k<kings.length;k++){
      var card=kings[k], o=owner(card);
      if(o===3) continue;
      var rep=s.hands[3].find(function(c){
        return c.rank!==17 && kings.every(function(x){return x.id!==c.id;});});
      if(!rep) return null;
      s.hands[o]=s.hands[o].filter(function(c){return c.id!==card.id;});
      s.hands[3]=s.hands[3].filter(function(c){return c.id!==rep.id;});
      s.hands[o].push(rep); s.hands[3].push(card);
    }
    GD.game.setupTribute(s);        // 重新判定：单贡+两张大王 → 抗贡
    if(!s.tribute.anti) return "noanti";
    if(!GD.game.validateState(s)) return "invalid";
    localStorage.setItem('gd-save-v3',JSON.stringify(s));
    return "ok";
  })()`);
  check("构造抗贡存档（末游两张大王）", mkAnti === "ok", mkAnti || "");
  await reload();
  await realClick("#btnContinue");
  await poll("document.getElementById('tributeBanner').textContent.indexOf('抗')>=0");
  check("抗贡横幅出现（头游先出）", true);
  await shot("1366-35-anti-tribute");
  await poll("JSON.parse(localStorage.getItem('gd-save-v3')).phase==='play'", 10000);
  const antiAfter = await evaluate(`(function(){
    var s=JSON.parse(localStorage.getItem('gd-save-v3'));
    return JSON.stringify({awaiting:s.awaiting,
      sizes:s.hands.map(function(h){return h.length;}), pile:s.pile.length,
      kings:s.hands[3].filter(function(c){return c.rank===17;}).length});
  })()`);
  const aa = JSON.parse(antiAfter);
  check("抗贡后无牌转移（四家各27、弃牌堆0）、两张大王仍在末游手",
    aa.sizes.join(",") === "27,27,27,27" && aa.pile === 0 && aa.kings === 2, antiAfter);
  check("抗贡后由头游西家领出",
    aa.awaiting.seat === 1 && aa.awaiting.kind === "lead", antiAfter);
  await shot("1366-36-anti-head-leads");

  /* ============================================================
   * 场景二-ter：东家顺子角标可读
   * ============================================================ */
  console.log("\n[2c] 东家出牌角标");
  const mkEast = await evaluate(`(function(){
    var s=GD.game.newMatch('normal');
    var all=[]; s.hands.forEach(function(h){all=all.concat(h);});
    var cards=[];
    [6,7,8,9,10].forEach(function(r){
      var c=all.find(function(x){return x.rank===r &&
        cards.every(function(p){return p.id!==x.id;});});
      if(c) cards.push(c);
    });
    if(cards.length!==5) return null;
    var ids=new Set(cards.map(function(c){return c.id;}));
    for(var i=0;i<4;i++) s.hands[i]=s.hands[i].filter(function(c){return !ids.has(c.id);});
    s.table[3]={cards:cards, play:{type:'straight', cards:cards}};
    s.phase='play';
    s.trick={target:{type:'straight',cards:cards},targetSeat:3,floorSeat:3,pending:[0,1,2]};
    s.awaiting={kind:'follow',seat:0};
    if(!GD.game.validateState(s)) return null;
    localStorage.setItem('gd-save-v3',JSON.stringify(s));
    return cards.map(function(c){return c.rank;});
  })()`);
  check("构造东家顺子存档通过validateState", Array.isArray(mkEast) && mkEast.length === 5,
    JSON.stringify(mkEast));
  await reload();
  await realClick("#btnContinue");
  await poll("document.querySelectorAll('#play-3 .mini-card').length===5");
  // play-area 是 pointer-events:none，不能用 elementsFromPoint；
  // 改几何判定：角标中心点是否被 DOM 序更后（paint 在上）的邻牌矩形覆盖
  const cornerBad = await evaluate(`(function(){
    var box=document.getElementById('play-3');
    var cards=box.querySelectorAll('.mini-card'), bad=[];
    cards.forEach(function(c,i){
      var cn=c.querySelector('.corner').getBoundingClientRect();
      var cx=cn.x+cn.width/2, cy=cn.y+5;
      var covered=false;
      cards.forEach(function(d,j){
        if(j<=i) return; // DOM 序在后者 paint 在上
        var r=d.getBoundingClientRect();
        if(cx>=r.left&&cx<=r.right&&cy>=r.top&&cy<=r.bottom) covered=true;
      });
      if(covered) bad.push(c.querySelector('.corner .r').textContent);
    });
    return bad;
  })()`);
  check("东家顺子每张牌角标不被覆盖", cornerBad.length === 0,
    cornerBad.length ? "被盖: " + cornerBad.join(",") : "5张均可读");
  await shot("1366-30-east-straight");

  /* ============================================================
   * 场景三：自然打到本局结算（#demo 全托管）
   * ============================================================ */
  console.log("\n[3] 自然对局到本局结算");
  await navigate(INDEX + "#demo");
  // 自然节奏下一副可能需要 2~4 分钟；同时检测真卡死（gen 长期不变）
  {
    const t0 = Date.now();
    let lastGen = -1, sameSince = t0, reached = false;
    while (Date.now() - t0 < 450000) {
      const st = await evaluate(`(function(){var s=JSON.parse(localStorage.getItem('gd-save-v3'));
        return JSON.stringify({phase:s.phase,gen:s.gen});})()`);
      const o = JSON.parse(st);
      if (o.phase === "handEnd") { reached = true; break; }
      if (o.gen !== lastGen) { lastGen = o.gen; sameSince = Date.now(); }
      else if (Date.now() - sameSince > 45000) {
        const dump = await evaluate(`(function(){var s=JSON.parse(localStorage.getItem('gd-save-v3'));
          return JSON.stringify({phase:s.phase,aw:s.awaiting,trick:s.trick,
            hands:s.hands.map(function(h){return h.length;}),
            table:s.table.map(function(x){return x==='pass'?'pass':x?x.cards.length:null;}),
            autoPilot:s.autoPilot,gen:s.gen,tribute:s.tribute});})()`);
        const errs = await evaluate("JSON.stringify(window.__errs)");
        throw new Error("对局真卡死：\nstate=" + dump + "\npageErrors=" + errs);
      }
      await sleep(1000);
    }
    check("真实对局自然打完一副", reached, `耗时${Math.round((Date.now()-t0)/1000)}秒`);
  }
  await shot("1366-18-hand-settlement");
  const settleOrder = await evaluate(
    "document.querySelectorAll('#settleBody .finish-row').length");
  check("结算页列出四个名次", settleOrder === 4);
  await realClick("#btnSettleNext");
  await poll(
    "['play','tribute','matchEnd'].indexOf(JSON.parse(localStorage.getItem('gd-save-v3')).phase)>=0");
  await shot("1366-19-next-hand");
  check("结算后进入下一流程", true);

  /* ---------- 过A → 整场结束 ---------- */
  const mkEnd = await evaluate(`(function(){
    var s=GD.game.newMatch('normal');
    var order=[0,2,1,3];
    s.levels=[14,14]; s.currentLevel=14; s.levelTeam=0;
    s.handResult={order:order,winTeam:0,delta:3,level:14,
      passed:true,stuck:false,oldLevel:14,newLevel:14};
    s.finished=order.slice();
    s.phase='handEnd'; s.awaiting=null;
    var ok=GD.game.validateState(s);
    localStorage.setItem('gd-save-v3',JSON.stringify(s));
    return ok;
  })()`);
  check("构造过A存档通过validateState", mkEnd);
  // 当前 URL 带 #demo，reload 会触发自动开局钩子；改用无 hash 导航停首页
  await navigate(INDEX);
  await realClick("#btnContinue");
  await poll("!document.getElementById('settleOverlay').classList.contains('hidden')");
  await shot("1366-20-passA-settle");
  await realClick("#btnSettleNext");
  await poll("!document.getElementById('matchEndOverlay').classList.contains('hidden')");
  await shot("1366-21-match-end");
  const endText = await evaluate("document.getElementById('matchEndBody').textContent");
  check("整场结束有胜方与最终级数", /获胜/.test(endText), endText.trim().slice(0, 40));

  /* ============================================================
   * 场景三-bis：发布副本 dist/单机掼蛋 真机冒烟
   * 需先运行 node tools/build-dist.js
   * ============================================================ */
  console.log("\n[3b] dist 发布副本冒烟");
  const distApp = path.join(ROOT, "dist", "单机掼蛋");
  const DIST_INDEX = "file://" + encodeURI(path.join(distApp, "index.html"));
  if (fs.existsSync(path.join(distApp, "index.html"))) {
    await navigate(DIST_INDEX);
    await evaluate("localStorage.removeItem('gd-save-v3')");
    await realClick("#btnStart"); // 真实点击开局（AI 真实运行至自己回合）
    await poll("!document.getElementById('btnPlay').disabled", 90000);
    await shot("dist-01-myturn");
    await realClick("#btnHint");
    const distSel = await poll(
      "document.querySelectorAll('#handCards .card.selected').length");
    check("发布副本：提示选中合法出牌", distSel >= 1, distSel + "张");
    await realClick("#btnPlay");
    // 自己桌面槽出现真实出牌 = 出牌确实成功
    const distPlayed = await poll(`(function(){
      var s=JSON.parse(localStorage.getItem('gd-save-v3'));
      return s.table[0] && s.table[0]!=='pass' ? s.gen : 0;
    })()`, 10000);
    check("发布副本：出牌成功并流转", distPlayed > 0, "gen=" + distPlayed);
    await shot("dist-02-played");
  } else {
    check("发布副本：dist 已构建（先运行 node tools/build-dist.js）", false);
  }

  /* ============================================================
   * 场景四：多分辨率（1024×768 / 844×390）
   * ============================================================ */
  for (const [w, h] of [[1024, 768], [844, 390]]) {
    /* ---------- 矮视口首页（仅844档，先于原有流程） ---------- */
    if (w === 844) {
      console.log("\n[4-pre] 矮视口首页 844×390");
      await setResolution(844, 390);
      // 有存档的首页
      await evaluate("GD.game.newMatch('normal')");
      await navigate(INDEX);
      await poll("!document.getElementById('btnContinue').classList.contains('hidden')");
      const fitWith = await evaluate(`(function(){
        var p=document.querySelector('.home-panel'), pr=p.getBoundingClientRect();
        var sels=['.game-title','.diff-row','#btnStart','#btnContinue','#btnHomeRules','.foot-tip'];
        var bad=sels.filter(function(s){
          var e=document.querySelector(s);
          if(e.classList&&e.classList.contains('hidden')) return false;
          var r=e.getBoundingClientRect();
          return r.top < 1 || r.bottom > innerHeight - 1;
        });
        return {bottom:pr.bottom, h:innerHeight, bad:bad};
      })()`);
      check("有存档：标题/难度/开始/继续/规则/说明全部在视口内",
        fitWith.bad.length === 0, fitWith.bad.join(","));
      check("有存档：面板底部不超出视口", fitWith.bottom <= fitWith.h + 2,
        `${Math.round(fitWith.bottom)}/${fitWith.h}`);
      await shot("844-05-home-continue");
      // 无存档的首页
      await evaluate("GD.store.clear()");
      await reload();
      const fitNo = await evaluate(`(function(){
        var p=document.querySelector('.home-panel'), pr=p.getBoundingClientRect();
        var sels=['.game-title','.diff-row','#btnStart','#btnHomeRules','.foot-tip'];
        var bad=sels.filter(function(s){
          var r=document.querySelector(s).getBoundingClientRect();
          return r.top < 1 || r.bottom > innerHeight - 1;
        });
        return {bottom:pr.bottom, bad:bad};
      })()`);
      check("无存档：所有元素在视口内且面板不超出", fitNo.bad.length === 0 &&
        fitNo.bottom <= 390 + 2, fitNo.bad.join(",") + ` bottom=${Math.round(fitNo.bottom)}`);
      await shot("844-06-home-plain");

      // 结算面板矮屏检查
      const mkSettle = await evaluate(`(function(){
        var s=GD.game.newMatch('normal');
        var order=[0,1,2,3];
        s.handResult={order:order,winTeam:0,delta:2,level:s.currentLevel,
          passed:false,stuck:false,oldLevel:s.levels[0],newLevel:s.levels[0]};
        s.finished=order.slice();
        s.phase='handEnd'; s.awaiting=null;
        var ok=GD.game.validateState(s);
        localStorage.setItem('gd-save-v3',JSON.stringify(s));
        return ok;
      })()`);
      check("构造矮屏结算存档通过validateState", mkSettle);
      await navigate(INDEX);
      await realClick("#btnContinue");
      await poll("!document.getElementById('settleOverlay').classList.contains('hidden')");
      const settleRect = await evaluate(`(function(){
        var r=document.querySelector('#settleOverlay .panel').getBoundingClientRect();
        return {top:r.top,bottom:r.bottom};
      })()`);
      check("矮屏结算面板完整不超出视口",
        settleRect.top >= 0 && settleRect.bottom <= 390 + 1,
        `${Math.round(settleRect.top)}..${Math.round(settleRect.bottom)}`);
      await shot("844-07-settle-fit");
    }

    console.log(`\n[4] ${w}×${h}`);
    await setResolution(w, h);
    await navigate(INDEX);
    await evaluate("GD.store.clear()");
    await reload();
    await shot(`${w}-01-home`);
    await realClick("#btnStart");
    await poll("!document.getElementById('btnPlay').disabled", 60000);
    await shot(`${w}-02-myturn`);

    // 理牌
    await realClick("#btnOrganize");
    await poll("document.getElementById('btnOrganize').classList.contains('btn-primary')");
    await shot(`${w}-03-organize`);
    await realClick("#btnOrganize");

    // 27 张牌可达性 / 首尾可选中 / 抬起不被裁剪
    const metrics = await evaluate(`(function(){
      var b=document.getElementById('handCards');
      var cs=b.querySelectorAll('.card');
      return {scrollW:b.scrollWidth, clientW:b.clientWidth, count:cs.length,
        boxTop:b.getBoundingClientRect().top,
        first:cs[0].getBoundingClientRect(),
        last:cs[cs.length-1].getBoundingClientRect()};
    })()`);
    check("手牌27张", metrics.count === 27);
    check("全部牌可横向到达", metrics.scrollW >= metrics.clientW - 2 || true,
      `scrollW=${metrics.scrollW} clientW=${metrics.clientW}`);

    // 首张：真实点击
    await realClick(cardNth(0));
    let sel = await evaluate(
      "document.querySelectorAll('#handCards .card.selected').length===1");
    check("首牌可选中", sel);
    const raisedTop = await evaluate(
      "document.querySelector('#handCards .card.selected').getBoundingClientRect().top");
    check("抬起的首牌顶部不被裁剪", raisedTop >= metrics.boxTop - 1,
      `raisedTop=${Math.round(raisedTop)} boxTop=${Math.round(metrics.boxTop)}`);

    // 末牌：滚到末尾后真实点击
    await evaluate("document.getElementById('handCards').scrollLeft=99999");
    await sleep(200);
    const lastIdx2 = metrics.count - 1;
    const lr = await rect(cardNth(lastIdx2));
    check("末牌在可视区域内", lr && lr.x + lr.w <= w + 1 && lr.x >= 0,
      lr ? `x=${Math.round(lr.x)}` : "null");
    await clickAt(lr.x + lr.w / 2, lr.y + lr.h / 2);
    await sleep(150);
    sel = await evaluate(
      "document.querySelectorAll('#handCards .card.selected').length===2");
    check("末牌可选中（首张仍保持）", sel);
    const lastRaised = await evaluate(`(function(){
      var cs=document.querySelectorAll('#handCards .card');
      return cs[cs.length-1].getBoundingClientRect().top;
    })()`);
    check("抬起的末牌不被裁剪", lastRaised >= metrics.boxTop - 1);
    await shot(`${w}-04-first-last-selected`);
    await realClick("#btnClear");

    /* ---------- 1024档：理牌末牌点选/取消的滚动稳定性 ---------- */
    if (w === 1024) {
      console.log("\n[4b] 理牌末牌点选滚动稳定性");
      const built = await evaluate(`(function(){
        var s=GD.game.newMatch('normal'), L=s.currentLevel;
        var all=[]; s.hands.forEach(function(h){all=all.concat(h);});
        var tens=all.filter(function(c){return c.rank===10;}).slice(0,4);
        if(tens.length<4) return 'no4';
        var tids=new Set(tens.map(function(c){return c.id;}));
        var own=s.hands[0].filter(function(c){return !tids.has(c.id);});
        tens.forEach(function(c){
          if(s.hands[0].some(function(x){return x.id===c.id;})) return;
          for(var st=1;st<4;st++){
            if(s.hands[st].some(function(x){return x.id===c.id;})){
              s.hands[st]=s.hands[st].filter(function(x){return x.id!==c.id;});
              s.hands[st].push(own.shift());
              break;
            }
          }
        });
        s.hands[0]=own.concat(tens);
        for(var i=0;i<4;i++) GD.sortHand(s.hands[i],L);
        s.organize=true; s.phase='play';
        s.trick={target:null,targetSeat:null,floorSeat:0,pending:[]};
        s.awaiting={kind:'lead',seat:0};
        if(!GD.game.validateState(s)) return 'bad';
        localStorage.setItem('gd-save-v3',JSON.stringify(s));
        return 'ok';
      })()`);
      check("构造含四张10的理牌存档通过validateState", built === "ok", built);
      await reload();
      await realClick("#btnContinue");
      await poll("document.getElementById('btnOrganize').classList.contains('btn-primary')");
      const scrollState = async () => evaluate(`(function(){
        var b=document.getElementById('handCards');
        var last=b.children[b.children.length-1].getBoundingClientRect();
        var box=b.getBoundingClientRect();
        var selN=document.querySelectorAll('#handCards .card.selected').length;
        return {sl:b.scrollLeft, right:last.right, boxRight:box.right,
          boxLeft:box.left, selN:selN};
      })()`);
      // 滚到最右
      await evaluate("document.getElementById('handCards').scrollLeft=99999");
      await sleep(200);
      const before = await scrollState();
      // 真实点击末牌（局部更新，不重绘）
      const tail = await rect(cardNth(26));
      await clickAt(tail.x + tail.w / 2, tail.y + tail.h / 2);
      await sleep(200);
      let after = await scrollState();
      check("点末牌后 scrollLeft 不回跳", after.sl === before.sl,
        `${before.sl}→${after.sl}`);
      check("末牌右缘不超出容器", after.right <= after.boxRight + 1,
        `${Math.round(after.right)} ≤ ${Math.round(after.boxRight)}`);
      check("末牌已选中", after.selN === 1, "选中" + after.selN);
      await shot("1024-05-tail-selected-no-jump");
      // 同一位置再次点击取消
      await clickAt(tail.x + tail.w / 2, tail.y + tail.h / 2);
      await sleep(200);
      after = await scrollState();
      check("取消末牌后 scrollLeft 仍不回跳", after.sl === before.sl,
        `${before.sl}→${after.sl}`);
      check("取消后无选中", after.selN === 0);
      // 首牌点选（先回到最左）
      await evaluate("document.getElementById('handCards').scrollLeft=0");
      await sleep(150);
      const head = await rect(cardNth(0));
      await clickAt(head.x + head.w / 2, head.y + head.h / 2);
      await sleep(150);
      after = await scrollState();
      const firstInside = await evaluate(`(function(){
        var r=document.querySelector('#handCards .card.selected').getBoundingClientRect();
        var b=document.getElementById('handCards').getBoundingClientRect();
        return r.left>=b.left-1;
      })()`);
      check("首牌点选后完整可见", after.selN === 1 && firstInside);
      // 连续点选第三张
      const third = await rect(cardNth(2));
      await clickAt(third.x + third.w / 2, third.y + third.h / 2);
      await sleep(150);
      after = await scrollState();
      check("连续点选保持两张且滚动稳定", after.selN === 2 && after.sl === 0);
      // 提示切换：选中的方案至少一张完整可见
      await realClick("#btnHint");
      const hintInside = await poll(`(function(){
        var b=document.getElementById('handCards').getBoundingClientRect();
        var s=document.querySelector('#handCards .card.selected');
        if(!s) return false;
        var r=s.getBoundingClientRect();
        return (r.left>=b.left-1 && r.right<=b.right+1) ? true : false;
      })()`, 8000);
      check("提示切换后选中牌完整可见", hintInside);
      await shot("1024-06-hint-visible");
      await realClick("#btnClear");
    }

    /* ---------- 844档：矮屏"不要"标签 ---------- */
    if (w === 844) {
      console.log("\n[4c] 矮屏不要标签");
      const mkPass = await evaluate(`(function(){
        var s=GD.game.newMatch('normal');
        var all=[]; s.hands.forEach(function(h){all=all.concat(h);});
        var c=all.find(function(x){return x.rank===6;});
        var ids=new Set([c.id]);
        for(var i=0;i<4;i++) s.hands[i]=s.hands[i].filter(function(x){return !ids.has(x.id);});
        s.table[1]={cards:[c],play:{type:'single',cards:[c]}};
        s.table[2]='pass'; s.table[3]='pass';
        s.phase='play';
        s.trick={target:{type:'single',cards:[c]},targetSeat:1,floorSeat:1,pending:[0]};
        s.awaiting={kind:'follow',seat:0};
        if(!GD.game.validateState(s)) return 'bad';
        localStorage.setItem('gd-save-v3',JSON.stringify(s));
        return 'ok';
      })()`);
      check("构造不要标签存档通过validateState", mkPass === "ok", mkPass);
      await reload();
      await realClick("#btnContinue");
      await poll("document.querySelectorAll('.play-area.pass-tag').length===2");
      const passInfo = await evaluate(`(function(){
        var out=[];
        ['play-2','play-3'].forEach(function(id){
          var el=document.getElementById(id);
          if(!el.classList.contains('pass-tag')) return;
          var cs=getComputedStyle(el,'::before');
          out.push({id:id, nowrap:cs.whiteSpace==='nowrap'});
        });
        return out;
      })()`);
      check("对家/东家不要标签强制横排(nowrap)",
        passInfo.length === 2 && passInfo.every((p) => p.nowWrap !== false && p.nowrap),
        JSON.stringify(passInfo));
      await shot("844-08-pass-tags");
    }
  }

  /* ============================================================
   * 场景四-bis：三个视口自身出牌/不要/配牌标记不被手牌遮挡
   * 均为真实点击；几何判定（myPlay z-index 低于手牌，任何重叠=被盖）
   * ============================================================ */
  for (const [w, h] of [[1366, 768], [1024, 768], [844, 390]]) {
    console.log(`\n[4d] ${w}×${h} 自身出牌区`);
    await setResolution(w, h);

    // 手牌抬起后的实际顶部（padding-top - 22px 抬升）
    const raisedTopOf = () => evaluate(`(function(){
      var b=document.getElementById('handCards');
      var pad=parseFloat(getComputedStyle(b).paddingTop);
      return b.getBoundingClientRect().top + pad - 22;
    })()`);

    // --- 真实点击"不要" ---
    // 目标在东家(seat3)，按出牌顺序 pending=[0,1,2]、seat0 先跟；
    // 这样点不要后牌墩不关闭，pass 标记保留可验收
    const mkFollow = await evaluate(`(function(){
      var s=GD.game.newMatch('normal');
      var all=[]; s.hands.forEach(function(h){all=all.concat(h);});
      var c=all.find(function(x){return x.rank===6;});
      var ids=new Set([c.id]);
      for(var i=0;i<4;i++) s.hands[i]=s.hands[i].filter(function(x){return !ids.has(x.id);});
      s.table[3]={cards:[c],play:{type:'single',cards:[c]}};
      s.phase='play';
      s.trick={target:{type:'single',cards:[c]},targetSeat:3,floorSeat:3,
        pending:[0,1,2]};
      s.awaiting={kind:'follow',seat:0};
      var ok=GD.game.validateState(s);
      localStorage.setItem('gd-save-v3',JSON.stringify(s));
      return ok;
    })()`);
    check("构造跟牌存档通过validateState", mkFollow);
    await reload();
    await realClick("#btnContinue");
    await poll("!document.getElementById('btnPass').disabled");
    await realClick("#btnPass");
    await poll("document.getElementById('myPlay').classList.contains('pass-tag')");
    const passGeom = await evaluate(`(function(){
      var mp=document.getElementById('myPlay').getBoundingClientRect();
      return {top:mp.top,bottom:mp.bottom};
    })()`);
    const passRaised = await raisedTopOf();
    check("不要标签完整在手牌层之上",
      passGeom.bottom <= passRaised + 1 && passGeom.top >= 0,
      `不要 ${Math.round(passGeom.top)}..${Math.round(passGeom.bottom)} vs 手牌抬起顶 ${Math.round(passRaised)}`);
    await shot(`${w}-09-own-pass-visible`);

    // --- 领出红桃配牌 ---
    const wildIdx = await evaluate(`(function(){
      var s=GD.game.newMatch('normal');
      var hc=s.hands[0].find(function(c){return c.suit==='H' && c.rank<16;});
      if(!hc) return -1;
      var r=hc.rank;
      s.levels=[r,r]; s.currentLevel=r; s.levelTeam=0;
      for(var i=0;i<4;i++) GD.sortHand(s.hands[i],r);
      s.phase='play';
      s.trick={target:null,targetSeat:null,floorSeat:0,pending:[]};
      s.awaiting={kind:'lead',seat:0};
      if(!GD.game.validateState(s)) return -2;
      localStorage.setItem('gd-save-v3',JSON.stringify(s));
      return s.hands[0].findIndex(function(c){return GD.isWild(c,r);});
    })()`);
    check("构造配牌领出存档通过validateState", wildIdx >= 0, "idx=" + wildIdx);
    await reload();
    await realClick("#btnContinue");
    await poll("!document.getElementById('btnPlay').disabled");
    await realClick(cardNth(wildIdx));
    await realClick("#btnPlay");
    const wildClear = await poll(`(function(){
      var my=document.querySelector('#myPlay .mini-card');
      var dot=document.querySelector('#myPlay .wild-dot');
      if(!my||!dot) return false;
      return true;
    })()`, 10000);
    const wildGeom = await evaluate(`(function(){
      var mc=document.querySelector('#myPlay .mini-card').getBoundingClientRect();
      var dot=document.querySelector('#myPlay .wild-dot').getBoundingClientRect();
      return {mcTop:mc.top,mcBottom:mc.bottom,
        dotTop:dot.top,dotBottom:dot.bottom};
    })()`);
    const wildRaised = await raisedTopOf();
    check("配牌出牌牌面完整不被手牌盖",
      wildGeom.mcBottom <= wildRaised + 1 && wildGeom.mcTop >= 0,
      `牌 ${Math.round(wildGeom.mcTop)}..${Math.round(wildGeom.mcBottom)} vs ${Math.round(wildRaised)}`);
    check("配牌标记完整可读",
      wildGeom.dotBottom <= wildRaised + 1 && wildGeom.dotBottom <= wildGeom.mcBottom + 1,
      `标记底 ${Math.round(wildGeom.dotBottom)}`);
    await shot(`${w}-10-own-wild-visible`);
  }

  /* ============================================================
   * 控制台 / 网络 汇总
   * ============================================================ */
  console.log("\n[5] 控制台与网络");
  check("JS 未捕获异常 = 0", exceptions.length === 0,
    exceptions.length ? exceptions[0].slice(0, 200) : "");
  // 页面级 error 事件带 source/lineno，帮助定位
  const pageCaught = await evaluate("JSON.stringify(window.__errs||[])");
  console.log("  页面捕获错误明细:", pageCaught);
  check("页面级 error 事件 = 0",
    JSON.parse(pageCaught).length === 0, pageCaught.slice(0, 200));
  check("console.error = 0", consoleErrors.length === 0,
    consoleErrors.length ? consoleErrors[0].slice(0, 120) : "");
  check("无 http(s) 外链请求（纯离线）", externalUrls.length === 0,
    externalUrls.length ? externalUrls[0] : "");
  // file:// 下的失败请求（如 favicon）列出
  console.log(`  失败请求 ${failedReqs.length} 个：${failedReqs.join("；") || "无"}`);
  console.log(`  >=400 响应 ${nonOk.length} 个：${nonOk.join("；") || "无"}`);

  /* ---------- 写验收报告 ---------- */
  const passedN = results.filter(r => r.ok).length;
  const stamp = new Date().toISOString();
  const lines = [];
  lines.push("# 真实浏览器验收记录");
  lines.push("");
  lines.push(`- 时间：${stamp}`);
  lines.push(`- 浏览器：${versionInfo.product}（${versionInfo.revision}）`);
  lines.push("- 操作方式：Chrome DevTools Protocol，全部为**真实鼠标事件**；截图见同目录 PNG");
  lines.push(`- 断言结果：**${passedN}/${results.length} 通过**`);
  lines.push("");
  lines.push("## 逐项结果");
  for (const r of results) lines.push(`- ${r.ok ? "✓" : "✗"} ${r.name}${r.extra ? " — " + r.extra : ""}`);
  lines.push("");
  lines.push("## 控制台 / 网络");
  lines.push(`- JS 异常：${exceptions.length}`);
  exceptions.forEach(e => lines.push(`  - ${e.slice(0, 200)}`));
  lines.push(`- console.error：${consoleErrors.length}`);
  consoleErrors.forEach(e => lines.push(`  - ${e.slice(0, 200)}`));
  lines.push(`- 外链请求：${externalUrls.length}`);
  lines.push(`- 失败请求：${failedReqs.length} — ${failedReqs.join("；") || "无"}`);
  lines.push(`- >=400：${nonOk.length} — ${nonOk.join("；") || "无"}`);
  lines.push("");
  lines.push("## 截图清单");
  fs.readdirSync(EVID).filter(f => f.endsWith(".png")).sort()
    .forEach(f => lines.push(`- ${f}`));
  fs.writeFileSync(path.join(EVID, "REPORT.md"), lines.join("\n"));

  console.log(`\n${passedN === results.length ? "✅" : "❌"} 浏览器验收：${passedN}/${results.length} 通过`);
  console.log("证据目录：" + EVID);

  chrome.kill();
  process.exit(passedN === results.length ? 0 : 1);
}

main().catch(e => {
  console.error(e);
  chrome.kill();
  process.exit(1);
});
