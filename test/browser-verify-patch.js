#!/usr/bin/env node
/* ============================================================
 * v1.2.1 返修 · 真实浏览器验收（CDP / headless Chrome）
 *
 * P1 级牌炸弹信息条：打 2/5/A 的 4 张级牌炸弹、5 张、6 张及以上、
 *    普通点数炸弹、配牌本点身份、配牌补普通炸弹的替代说明；
 *    预览信息条与实际出牌一致，无 undefined。
 * P2 实际出牌：级牌炸弹/配牌炸弹出牌后手牌数、出牌区标签、存档校验。
 * P3 结算字段矛盾存档（真实 handEnd 仅改 newLevel）首次加载即拒绝。
 *
 * 分辨率：1366×768；协议：file:// 与 http:// 各完整跑一遍。
 * 所有交互均为 CDP 真实鼠标事件；一次性 Chrome 配置目录，不触碰用户存档。
 * 仅用 Node 内置模块。
 *
 * 用法：node test/browser-verify-patch.js [file|http|all]
 * ============================================================ */
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const http = require("http");

const ROOT = path.join(__dirname, "..");
const EVID = path.join(__dirname, "improve-1-patch-evidence");
fs.mkdirSync(EVID, { recursive: true });
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const CDP_PORT = 9500 + Math.floor(Math.random() * 200);
const PROFILE = "/tmp/gd-patch-profile-" + CDP_PORT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- 静态 HTTP 服务（仅 ROOT） ---------- */
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json",
  ".png": "image/png", ".ico": "image/x-icon",
};
const server = http.createServer((req, res) => {
  try {
    let rel = decodeURIComponent(req.url.split("?")[0].split("#")[0]);
    if (rel === "/") rel = "/index.html";
    const full = path.normalize(path.join(ROOT, rel));
    if (full !== ROOT && !full.startsWith(ROOT + path.sep)) {
      res.writeHead(403); res.end("forbidden"); return;
    }
    if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404); res.end("not found"); return;
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(full)] || "application/octet-stream" });
    fs.createReadStream(full).pipe(res);
  } catch (e) { res.writeHead(500); res.end("error"); }
});
function listenPort() {
  return new Promise((resolve) => { server.listen(0, "127.0.0.1", () => resolve(server.address().port)); });
}

/* ---------- 启动一次性 Chrome ---------- */
try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) {}
const chrome = spawn(CHROME, [
  "--headless=new",
  `--remote-debugging-port=${CDP_PORT}`,
  `--user-data-dir=${PROFILE}`,
  "--no-first-run",
  "--no-default-browser-check",
  "--remote-allow-origins=*",
  "--disable-extensions",
  "--window-size=1366,768",
  "about:blank",
], { stdio: "ignore" });
chrome.on("exit", (c) => { console.error("Chrome 提前退出 code=" + c); process.exit(2); });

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
  for (let i = 0; i < 80; i++) {
    try { return await httpGet(`http://127.0.0.1:${CDP_PORT}/json/version`); } catch (e) { await sleep(300); }
  }
  throw new Error("Chrome DevTools 端口未就绪");
}

let ws, SID, send;

async function runProtocol(label, baseUrl, report) {
  const checks = report.checks;
  function check(name, cond, extra) {
    checks.push({ name, ok: !!cond, extra: extra || "" });
    console.log(`  ${cond ? "✓" : "✗"} ${name}${extra ? "  " + extra : ""}`);
  }

  let loadResolve;
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === "Page.loadEventFired" && m.sessionId === SID && loadResolve) loadResolve();
  });

  async function navigate(url) {
    loadResolve = null;
    const wait = new Promise((r) => { loadResolve = r; });
    await send("Page.navigate", { url });
    await Promise.race([wait, sleep(8000)]);
    await sleep(350);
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
  async function poll(expr, timeout = 20000, interval = 250) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      try { const v = await evaluate(expr); if (v) return v; } catch (e) {}
      await sleep(interval);
    }
    throw new Error("等待超时: " + expr);
  }
  async function pageErrs() {
    const v = await evaluate("JSON.stringify(window.__errs||[])");
    return JSON.parse(v);
  }
  async function clearPageErrs() { await evaluate("(window.__errs=window.__errs||[]).length=0"); }
  async function shot(name) {
    const r = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(EVID, name + ".png"), Buffer.from(r.data, "base64"));
    console.log("  📷 " + name + ".png");
  }

  async function clickAt(x, y) {
    const base = { x: Math.round(x), y: Math.round(y), clickCount: 1 };
    await send("Input.dispatchMouseEvent",
      Object.assign({ type: "mouseMoved", button: "none", buttons: 0 }, base));
    await sleep(40);
    await send("Input.dispatchMouseEvent",
      Object.assign({ type: "mousePressed", button: "left", buttons: 1 }, base));
    await sleep(40);
    await send("Input.dispatchMouseEvent",
      Object.assign({ type: "mouseReleased", button: "left", buttons: 0 }, base));
  }
  async function realClick(selector) {
    const r = await rect(selector);
    if (!r) throw new Error("元素不存在: " + selector);
    if (!r.visible) throw new Error("元素不可见: " + selector);
    await clickAt(r.x + r.w / 2, r.y + r.h / 2);
    await sleep(100);
  }
  async function cardRects() {
    return evaluate(`(function(){
      var out=[];
      document.querySelectorAll('#handCards > .card').forEach(function(el,i){
        var r=el.getBoundingClientRect();
        out.push({id:+el.dataset.id,i:i,x:r.x+r.width/2,y:r.y+r.height/2});
      });
      return out;
    })()`);
  }
  async function clickIds(ids) {
    const rects = await cardRects();
    for (const id of ids) {
      const c = rects.find((x) => x.id === id);
      if (!c) throw new Error("手牌中找不到 id=" + id);
      await clickAt(c.x, c.y);
      await sleep(30);
    }
  }
  async function strip() {
    return evaluate(`[...document.querySelectorAll('#selectInfo > span')]
      .map(s=>({cls:s.className,text:s.textContent}))`);
  }
  async function continueCrafted() {
    await navigate(baseUrl);
    await poll("!document.getElementById('btnContinue').classList.contains('hidden')");
    await realClick("#btnContinue");
    await poll("document.getElementById('homeOverlay').classList.contains('hidden')" +
      " && document.querySelectorAll('#handCards .card').length>=20", 30000);
  }

  const P = label;
  await send("Emulation.setDeviceMetricsOverride",
    { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
  await navigate(baseUrl); // 首次载入，让文档级助手就位
  await clearPageErrs();

  /* ================= P1/P2 炸弹信息条 ================= */
  console.log("\n[" + label + " · P1] 炸弹信息条点数还原");
  const cases = [
    { key: "bomb-L2-4", cfg: { level: 2, rank: 2, size: 4 }, expect: "炸弹（4 张）2" },
    { key: "bomb-L5-4", cfg: { level: 5, rank: 5, size: 4 }, expect: "炸弹（4 张）5", play: true },
    { key: "bomb-LA-4", cfg: { level: 14, rank: 14, size: 4 }, expect: "炸弹（4 张）A" },
    { key: "bomb-L2-5", cfg: { level: 2, rank: 2, size: 5 }, expect: "炸弹（5 张）2" },
    { key: "bomb-L2-6", cfg: { level: 2, rank: 2, size: 6 }, expect: "炸弹（6 张）2" },
    { key: "bomb-rank9-at5", cfg: { level: 5, rank: 9, size: 4 }, expect: "炸弹（4 张）9" },
    { key: "bomb-wild-natural", cfg: { level: 5, rank: 5, size: 4, wild: 1 },
      expect: "炸弹（4 张）5", naturalWild: true },
    { key: "bomb-wild9", cfg: { level: 5, rank: 9, size: 4, wild: 1 },
      expect: "炸弹（4 张）9", wildText: "红桃 5 在这手中代替 9", play: true },
  ];

  for (const c of cases) {
    const info = await evaluate("window.__bomb(" + JSON.stringify(JSON.stringify(c.cfg)) + ")");
    check(c.key + " 构造合法存档", info.ok && info.playType === "bomb" && info.playSize === c.cfg.size,
      `value=${info.playValue}`);
    await continueCrafted();
    await poll("document.querySelectorAll('#handCards .card').length===27", 30000);
    await clickIds(info.ids);
    const sp = await strip();
    const typeSpan = sp.find((s) => s.cls === "si-type");
    check(c.key + " 信息条点数", typeSpan && typeSpan.text === c.expect,
      typeSpan ? typeSpan.text : "(无类型)");
    check(c.key + " 可以出牌", sp.some((s) => s.cls === "si-ok"), "");
    check(c.key + " 无 undefined", !sp.some((s) => /undefined/.test(s.text)), "");
    if (c.naturalWild) {
      // 红桃级牌补本级炸弹：以本点身份参与，不出现替代说明
      check(c.key + " 配牌按本点身份无替代说明", !sp.some((s) => s.cls === "si-wild"), "");
    }
    if (c.wildText) {
      check(c.key + " 替代说明",
        sp.some((s) => s.cls === "si-wild" && s.text === c.wildText),
        sp.filter((s) => s.cls === "si-wild").map((s) => s.text).join("；"));
    }
    // 信息条可见时截图（本次遗漏场景的直接证据）
    await shot(P + "-" + c.key + "-info");
    if (c.play) {
      await realClick("#btnPlay");
      await poll("document.querySelectorAll('#myPlay .play-type').length");
      const myType = await evaluate("document.querySelector('#myPlay .play-type').textContent");
      const handN = await evaluate("document.querySelectorAll('#handCards .card').length");
      check(c.key + " 出牌区标签", myType === "炸弹", myType);
      check(c.key + " 出牌后手牌数", handN === 27 - c.cfg.size, handN + " 张");
      // 出牌后的自动存档：校验通过；映射与预览一致
      const after = await evaluate(`(function(){
        var s=GD.store.load();
        if(!s||s.error) return {ok:false,error:s&&s.error};
        var p=s.table[0].play;
        return {ok:true, valid:GD.game.validateState(s), type:p.type, value:p.value,
          map:p.mapping.map(function(m){return m.natural?'natural':m.rank+(m.suit?(':'+m.suit):'');})};
      })()`);
      check(c.key + " 出牌存档合法", after.ok && after.valid && after.type === "bomb",
        JSON.stringify(after));
      const expectMap = c.cfg.wild ? (c.wildText ? "9" : "natural") : "";
      check(c.key + " 实际出牌映射与预览一致", after.map.join(",") === expectMap,
        "got " + after.map.join(","));
      await shot(P + "-" + c.key + "-played"); // 出牌区标签 + 手牌 27→23
    }
    const errs = await pageErrs();
    check(c.key + " 无页面异常", errs.length === 0, errs.join(" | ").slice(0, 160));
    await clearPageErrs();
  }

  /* ================= P3 结算字段矛盾存档首次加载即拒绝 ================= */
  console.log("\n[" + label + " · P3] handResult.newLevel 矛盾");
  const made = await evaluate("window.__tamperedHandEnd()");
  check("真实对局打到 handEnd 并仅改 newLevel", made.phase === "handEnd" && made.changed === made.original + 1,
    `原 ${made.original} → 改 ${made.changed}`);
  await navigate(baseUrl);
  await realClick("#btnContinue");
  await poll("!document.getElementById('confirmOverlay').classList.contains('hidden')");
  const ctext = await evaluate("document.getElementById('confirmText').textContent");
  check("矛盾结算档首次加载即报损坏", /损坏/.test(ctext), ctext.replace(/\s+/g, " ").slice(0, 50));
  // 不能带坏状态进桌：首页仍在、无手牌
  const stillHome = await evaluate("document.getElementById('homeOverlay').classList.contains('hidden')");
  check("拒绝后未进入牌桌", !stillHome, "");
  await shot(P + "-corrupt-handend");
  await realClick("#btnConfirmNo");
  await poll("document.getElementById('confirmOverlay').classList.contains('hidden')");
  const errs = await pageErrs();
  check("坏档流程无页面异常", errs.length === 0, errs.join(" | ").slice(0, 160));
}

/* ============================================================
 * main
 * ============================================================ */
const exceptions = [];
const consoleErrors = [];
const failedReqs = [];
const externalUrls = [];

async function main() {
  const httpPort = await listenPort();
  await waitDevtools();
  const devVer = await httpGet(`http://127.0.0.1:${CDP_PORT}/json/version`);
  const list = await httpGet(`http://127.0.0.1:${CDP_PORT}/json/list`);
  const page = list.find((t) => t.type === "page");

  ws = new WebSocket(devVer.webSocketDebuggerUrl);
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
        (ed.url ? `  @${ed.url}:${ed.lineNumber}` : ""));
    } else if (m.method === "Runtime.consoleAPICalled" && p.type === "error") {
      consoleErrors.push(p.args.map((a) => a.value || a.description).join(" "));
    } else if (m.method === "Log.entryAdded" && p.entry.level === "error") {
      consoleErrors.push("[Log] " + p.entry.text);
    } else if (m.method === "Network.requestWillBeSent") {
      if (/^https?:/.test(p.request.url) && p.request.url.indexOf("127.0.0.1") < 0)
        externalUrls.push(p.request.url);
    } else if (m.method === "Network.loadingFailed") {
      failedReqs.push((p.requestId || "") + " " + p.errorText);
    }
  };

  const sendRaw = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pend.set(id, { res: resolve, rej: reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const attach = await sendRaw("Target.attachToTarget", { targetId: page.id, flatten: true });
  SID = attach.sessionId;
  send = (method, params = {}) => new Promise((resolve, reject) => {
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
      window.__errs.push('error:'+(e.message||''));
    });
    window.addEventListener('unhandledrejection',function(e){
      window.__errs.push('rej:'+((e.reason&&(e.reason.message||e.reason))||e.reason||''));
    });
  ` });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: PAGE_HELPER });

  const FILE_URL = "file://" + path.join(ROOT, "index.html");
  const HTTP_URL = `http://127.0.0.1:${httpPort}/index.html`;
  const which = process.argv[2] || "all";
  const protos = which === "file" ? [["file", FILE_URL]]
    : which === "http" ? [["http", HTTP_URL]]
    : [["file", FILE_URL], ["http", HTTP_URL]];

  const reports = [];
  for (const [lab, url] of protos) {
    console.log("\n========== 协议：" + lab + " ==========");
    const report = { protocol: lab, checks: [] };
    try {
      await runProtocol(lab, url, report);
    } catch (e) {
      report.fatal = e.stack;
      console.log("协议内致命错误: " + e.message);
    }
    report.pass = report.checks.filter((c) => c.ok).length;
    report.fail = report.checks.filter((c) => !c.ok).length;
    reports.push(report);
    console.log(`\n${lab} 小计：${report.pass} 通过, ${report.fail} 失败`);
  }

  const summary = {
    time: new Date().toISOString(),
    chrome: (await sendRaw("Browser.getVersion")).product,
    protocols: reports,
    consoleErrors: consoleErrors.slice(),
    exceptions: exceptions.slice(),
    failedRequests: failedReqs.slice(),
    externalUrls: [...new Set(externalUrls)],
  };
  fs.writeFileSync(path.join(EVID, "浏览器返修验收.json"),
    JSON.stringify(summary, null, 2));

  const totalFail = reports.reduce((a, r) => a + r.fail, 0);
  console.log("\n======== 汇总 ========");
  for (const r of reports) console.log(`${r.protocol}: ${r.pass} 通过 / ${r.fail} 失败`);
  console.log("console.error: " + consoleErrors.length +
    " · 异常: " + exceptions.length +
    " · 外链: " + externalUrls.length +
    " · 失败请求: " + failedReqs.length);
  console.log("报告: " + path.join(EVID, "浏览器返修验收.json"));

  chrome.kill(); server.close();
  process.exit(totalFail === 0 && exceptions.length === 0 ? 0 : 1);
}

/* 造档助手：合法 108 张局面，玩家持指定炸弹且先出 */
const PAGE_HELPER = `
(function(){
  window.__bomb=function(cfgJson){
    try{
      var cfg=JSON.parse(cfgJson);
      var f=GD.game.newMatch('normal');
      var deck=GD.buildDeck();
      var chosen=[];
      if(cfg.wild){
        chosen=chosen.concat(deck.filter(function(c){
          return c.rank===cfg.rank && c.suit!=='H';}).slice(0,cfg.size-cfg.wild));
        chosen=chosen.concat(deck.filter(function(c){
          return c.rank===cfg.level && c.suit==='H';}).slice(0,cfg.wild));
      }else{
        chosen=deck.filter(function(c){return c.rank===cfg.rank && c.suit!=='H';})
          .slice(0,cfg.size);
      }
      if(chosen.length!==cfg.size) throw new Error('chosen '+chosen.length);
      var used={}; chosen.forEach(function(c){used[c.id]=1;});
      var remaining=deck.filter(function(c){return !used[c.id];});
      var fill=remaining.filter(function(c){return c.rank!==cfg.rank && c.rank<16;});
      var hand0=chosen.concat(fill.slice(0,27-chosen.length));
      if(hand0.length!==27) throw new Error('hand0 '+hand0.length);
      hand0.forEach(function(c){used[c.id]=1;});
      var rest=deck.filter(function(c){return !used[c.id];});
      Object.assign(f,{levels:[cfg.level,cfg.level],levelTeam:0,currentLevel:cfg.level,
        hands:[hand0,rest.slice(0,27),rest.slice(27,54),rest.slice(54,81)],
        table:[null,null,null,null],pile:[],finished:[],handResult:null});
      f.hands.forEach(function(h){GD.sortHand(h,cfg.level);});
      GD.game.beginHandPlay(f,0);
      if(!GD.game.validateState(f)) throw new Error('fixture invalid');
      var r=GD.rules.resolveSubmission(chosen,null,cfg.level);
      if(!r.ok) throw new Error('not playable: '+r.reason);
      GD.store.save(f);
      return {ok:true, ids:chosen.map(function(c){return c.id;}),
        playType:r.play.type, playSize:r.play.size, playValue:r.play.value,
        map:r.play.mapping.map(function(m){return m.natural?'natural':m.rank;})};
    }catch(e){ return {ok:false,error:String(e.message||e)}; }
  };
  window.__tamperedHandEnd=function(){
    var s=GD.game.newMatch('normal');
    var n=0;
    while(s.phase==='play' && n++<3000){
      var seat=s.awaiting.seat;
      var r=GD.game.act(s,seat,GD.ai.decide(s,seat).cards||null);
      if(!r.ok) GD.game.act(s,seat,null);
    }
    if(s.phase!=='handEnd') throw new Error('not handEnd');
    var original=s.handResult.newLevel;
    s.handResult.newLevel=original+1; // 仅改这一字段，其余保持真实
    localStorage.setItem('gd-save-v3',JSON.stringify(s));
    return {phase:s.phase, original:original, changed:s.handResult.newLevel};
  };
})();
`;

main().catch((e) => { console.error(e); chrome.kill(); server.close(); process.exit(2); });
