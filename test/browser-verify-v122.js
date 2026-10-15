#!/usr/bin/env node
/* ============================================================
 * v1.2.2 返修 · 整场结束档防护的真实浏览器验收（CDP / headless Chrome）
 *
 * V1 合法 matchEnd 档：点「继续上局」正常恢复到「整场结束」结算遮罩；
 * V2 坏档（删 handResult.order）：点「继续上局」显示损坏提示、不抛异常、
 *    停在首页；点「取消」存档不删除、再次继续仍提示；点「确定」确认后才重开。
 *
 * 1366×768；file:// 与 http:// 各一遍；一次性 profile，不触碰用户存档。
 * 用法：node test/browser-verify-v122.js [file|http|all]
 * ============================================================ */
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const http = require("http");

const ROOT = path.join(__dirname, "..");
const EVID = path.join(__dirname, "v1.2.2-matchend-guard-evidence");
fs.mkdirSync(EVID, { recursive: true });
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const CDP_PORT = 9550 + Math.floor(Math.random() * 150);
const PROFILE = "/tmp/gd-v122-profile-" + CDP_PORT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) {}
const chrome = spawn(CHROME, [
  "--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${PROFILE}`,
  "--no-first-run", "--no-default-browser-check", "--remote-allow-origins=*",
  "--disable-extensions", "--window-size=1366,768", "about:blank",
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
        (r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text));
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
  async function poll(expr, timeout = 20000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      try { const v = await evaluate(expr); if (v) return v; } catch (e) {}
      await sleep(250);
    }
    throw new Error("等待超时: " + expr);
  }
  async function pageErrs() { return JSON.parse(await evaluate("JSON.stringify(window.__errs||[])")); }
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
    await sleep(120);
  }
  const hidden = (id) => evaluate("document.getElementById(" + JSON.stringify(id) + ").classList.contains('hidden')");
  const P = label;
  await send("Emulation.setDeviceMetricsOverride",
    { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });

  /* ---------- V1 合法整场结束档可恢复 ---------- */
  console.log("\n[" + label + " · V1] 合法整场结束档恢复");
  await navigate(baseUrl);
  await clearPageErrs();
  const made = await evaluate("window.__matchEnd(false)");
  check("造档：真实引擎到达 matchEnd", made.phase === "matchEnd" && made.hasOrder,
    JSON.stringify(made));
  await navigate(baseUrl);
  await poll("!document.getElementById('btnContinue').classList.contains('hidden')");
  await realClick("#btnContinue");
  await poll("!document.getElementById('matchEndOverlay').classList.contains('hidden')");
  const endText = await evaluate("document.getElementById('matchEndTitle').textContent + '|' + " +
    "document.getElementById('matchEndBody').textContent.slice(0,30)");
  check("恢复后显示整场结束", /整场结束/.test(endText), endText);
  check("首页已隐藏", await hidden("homeOverlay"), "");
  check("无损坏确认弹窗", await hidden("confirmOverlay"), "");
  let errs = await pageErrs();
  check("合法档恢复无页面异常", errs.length === 0, errs.join(" | ").slice(0, 160));
  await shot(P + "-v1-matchend-restored");

  /* ---------- V2 坏档：损坏提示 / 取消不删档 / 确定后重开 ---------- */
  console.log("\n[" + label + " · V2] 缺 order 坏档防护");
  const madeBad = await evaluate("window.__matchEnd(true)");
  check("造档：坏 matchEnd（order 已删）", madeBad.phase === "matchEnd" && !madeBad.hasOrder, "");
  await navigate(baseUrl);
  await realClick("#btnContinue");
  await poll("!document.getElementById('confirmOverlay').classList.contains('hidden')");
  const ctext = await evaluate("document.getElementById('confirmText').textContent");
  check("坏档显示损坏提示", /损坏/.test(ctext), ctext.replace(/\s+/g, " ").slice(0, 40));
  check("坏档停在首页", !(await hidden("homeOverlay")), "");
  check("未进整场结束遮罩", await hidden("matchEndOverlay"), "");
  errs = await pageErrs();
  check("坏档点击继续无页面异常", errs.length === 0, errs.join(" | ").slice(0, 160));
  await shot(P + "-v2-corrupt-prompt");

  // 取消：存档保留（仍是缺 order 的坏档），回首页可再次触发提示
  await realClick("#btnConfirmNo");
  await poll("document.getElementById('confirmOverlay').classList.contains('hidden')");
  const rawAfterCancel = await evaluate("localStorage.getItem('gd-save-v3')");
  let stillBad = false;
  try { stillBad = rawAfterCancel && !JSON.parse(rawAfterCancel).handResult.order; } catch (e) {}
  check("取消后坏档未被删除", !!stillBad, "");
  check("取消后回到首页", !(await hidden("homeOverlay")), "");
  await realClick("#btnContinue");
  await poll("!document.getElementById('confirmOverlay').classList.contains('hidden')");
  const ctext2 = await evaluate("document.getElementById('confirmText').textContent");
  check("再次继续仍提示损坏", /损坏/.test(ctext2), ctext2.replace(/\s+/g, " ").slice(0, 40));

  // 确定：玩家确认后才新开对局并进入牌桌（旧坏档被新档覆盖）
  await realClick("#btnConfirmYes");
  await poll("document.getElementById('homeOverlay').classList.contains('hidden')" +
    " && document.querySelectorAll('#handCards .card').length>=20", 30000);
  check("确认重开后进入牌桌", true, "");
  const newSave = await evaluate(`(function(){
    var s=JSON.parse(localStorage.getItem('gd-save-v3'));
    return {phase:s.phase, hasOrder: !!(s.handResult===null || (s.handResult&&s.handResult.order))};
  })()`);
  check("确认后新档为正常 play 档", newSave.phase === "play", JSON.stringify(newSave));
  await shot(P + "-v2-restart-confirmed");
  errs = await pageErrs();
  check("V2 全程无页面异常", errs.length === 0, errs.join(" | ").slice(0, 160));
}

/* ---------- main ---------- */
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
    window.addEventListener('error',function(e){ window.__errs.push('error:'+(e.message||'')); });
    window.addEventListener('unhandledrejection',function(e){
      window.__errs.push('rej:'+((e.reason&&(e.reason.message||e.reason))||e.reason||''));
    });
  ` });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: HELPER });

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
    try { await runProtocol(lab, url, report); }
    catch (e) { report.fatal = e.stack; console.log("协议内致命错误: " + e.message); }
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
  fs.writeFileSync(path.join(EVID, "浏览器整场结束档验收.json"), JSON.stringify(summary, null, 2));

  const totalFail = reports.reduce((a, r) => a + r.fail, 0);
  console.log("\n======== 汇总 ========");
  for (const r of reports) console.log(`${r.protocol}: ${r.pass} 通过 / ${r.fail} 失败`);
  console.log("console.error: " + consoleErrors.length +
    " · 异常: " + exceptions.length +
    " · 外链: " + externalUrls.length +
    " · 失败请求: " + failedReqs.length);
  console.log("报告: " + path.join(EVID, "浏览器整场结束档验收.json"));
  chrome.kill(); server.close();
  process.exit(totalFail === 0 && exceptions.length === 0 ? 0 : 1);
}

const HELPER = `
(function(){
  // 真实引擎路径构造 passed 整场结束档（A 级双下过 A）；bad=true 时仅删除 handResult.order
  window.__matchEnd=function(bad){
    var s=GD.game.newMatch('normal');
    s.levels=[14,2]; s.levelTeam=0; s.currentLevel=14;
    s.finished=[0,2,1,3];
    GD.game.endHand(s);
    GD.game.continueAfterHand(s);
    if(s.phase!=='matchEnd') throw new Error('not matchEnd: '+s.phase);
    if(bad) delete s.handResult.order;
    GD.store.save(s);
    return {phase:s.phase, winner:s.matchWinner,
      hasOrder: !!(s.handResult && s.handResult.order)};
  };
})();
`;

main().catch((e) => { console.error(e); chrome.kill(); server.close(); process.exit(2); });
