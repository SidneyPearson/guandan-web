#!/usr/bin/env node
/* ============================================================
 * 第一轮改进 · 真实浏览器验收（CDP）
 *
 * 六组场景（对应改进单）：
 *   G1 选中信息条：自然级牌顺子 / 配牌同花顺 / 6张歧义在领出与跟牌目标下
 *   G2 批量选牌：扫选6、反扫取消、中途取消、Shift区间、理牌后区间
 *   G3 键盘：方向键/空格/回车出牌；焦点在提示按钮/弹窗/暂停/托管/进贡时回车不越权
 *   G4 手机横屏：横向滑动滚到末牌再点选，不误选
 *   G5 单/双贡中途刷新不崩；五类损坏存档不崩
 *   G6 存档失败：隔离环境提示条、继续游戏、重试恢复
 *
 * 分辨率：1366×768（主）、1024×768（G1/G2 抽验）、844×390（G4）
 * 协议：file:// 与 http:// 各完整跑一遍
 *
 * 所有交互均为 CDP 真实鼠标/键盘/触摸事件；测试使用一次性 Chrome 配置目录，
 * 不触碰用户日常浏览器存档。仅用 Node 内置模块。
 *
 * 用法：node test/browser-verify-improve1.js
 * ============================================================ */
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const http = require("http");

const ROOT = path.join(__dirname, "..");
const EVID = path.join(__dirname, "improve-1-evidence");
fs.mkdirSync(EVID, { recursive: true });
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const CDP_PORT = 9400 + Math.floor(Math.random() * 300);
const PROFILE = "/tmp/gd-improve1-profile-" + CDP_PORT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- 静态 HTTP 服务（仅 ROOT） ---------- */
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json",
  ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon",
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
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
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

/* ============================================================
 * 每轮协议（file:// / http://）的验收主体
 * ============================================================ */
async function runProtocol(label, baseUrl, report, mode) {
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
  async function reload() {
    loadResolve = null;
    const wait = new Promise((r) => { loadResolve = r; });
    await send("Page.reload");
    await Promise.race([wait, sleep(8000)]);
    await sleep(350);
  }
  async function setResolution(w, h, mobile) {
    await send("Emulation.setDeviceMetricsOverride",
      { width: w, height: h, deviceScaleFactor: 1, mobile: !!mobile });
    await sleep(150);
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
      try {
        const v = await evaluate(expr);
        if (v) return v;
      } catch (e) {}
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

  /* ----- 真实鼠标 ----- */
  async function mouse(x, y, type, buttons) {
    await send("Input.dispatchMouseEvent",
      { type, x: Math.round(x), y: Math.round(y), button: "left", buttons });
  }
  async function clickAt(x, y, modifiers) {
    const base = { x: Math.round(x), y: Math.round(y), clickCount: 1 };
    await send("Input.dispatchMouseEvent",
      Object.assign({ type: "mouseMoved", button: "none", buttons: 0 }, base));
    await sleep(40);
    await send("Input.dispatchMouseEvent",
      Object.assign({ type: "mousePressed", button: "left", buttons: 1, modifiers: modifiers || 0 }, base));
    await sleep(40);
    await send("Input.dispatchMouseEvent",
      Object.assign({ type: "mouseReleased", button: "left", buttons: 0, modifiers: modifiers || 0 }, base));
  }
  async function realClick(selector) {
    const r = await rect(selector);
    if (!r) throw new Error("元素不存在: " + selector);
    if (!r.visible) throw new Error("元素不可见: " + selector);
    await clickAt(r.x + r.w / 2, r.y + r.h / 2);
    await sleep(100);
  }
  // 沿若干牌中心拖动；stepSleep 让元素命中稳定
  async function dragPath(points, stepSleep) {
    await mouse(points[0].x, points[0].y, "mouseMoved", 0);
    await sleep(40);
    await send("Input.dispatchMouseEvent",
      { type: "mousePressed", x: Math.round(points[0].x), y: Math.round(points[0].y),
        button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i < points.length; i++) {
      await mouse(points[i].x, points[i].y, "mouseMoved", 1);
      await sleep(stepSleep || 25);
    }
    await mouse(points[points.length - 1].x, points[points.length - 1].y, "mouseReleased", 0);
  }

  /* ----- 真实键盘 ----- */
  const VK = { ArrowLeft: 37, ArrowRight: 39, Space: 32, Enter: 13 };
  async function keyPress(key, modifiers) {
    const k = key === "Space" ? " " : key;
    const mods = modifiers || 0;
    // Enter 必须带字符文本（\r），浏览器才会执行按钮的默认激活行为；
    // 否则手牌区的 document keydown 能收到，但焦点按钮不会合成 click
    const enterText = key === "Enter" ? { text: "\r", unmodifiedText: "\r" } : {};
    await send("Input.dispatchKeyEvent",
      Object.assign({ type: "rawKeyDown", key: k, code: key === "Space" ? "Space" : key,
        windowsVirtualKeyCode: VK[key], nativeVirtualKeyCode: VK[key], modifiers: mods },
        enterText));
    if (key === "Enter") {
      await sleep(80); // 真实按键有持续时间，down/up 间不留间隔时不合成激活
      await send("Input.dispatchKeyEvent",
        { type: "char", text: "\r", unmodifiedText: "\r",
          key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: mods });
    }
    await send("Input.dispatchKeyEvent",
      { type: "keyUp", key: k, code: key === "Space" ? "Space" : key,
        windowsVirtualKeyCode: VK[key], nativeVirtualKeyCode: VK[key], modifiers: mods });
  }

  /* ----- 真实触摸（有状态：触点 id 在 start/move/end 间保持稳定，
   * 合成器才能把整串事件识别为同一滚动手势；并带 force/半径与时间戳） --- */
  let nextTouchId = 1;
  const activeTouches = new Map(); // key -> id
  let lastTouchX = 0, lastTouchY = 0;
  async function touch(type, points, key) {
    let touchPoints;
    if (type === "touchStart") {
      const id = nextTouchId++;
      activeTouches.set(key || 0, id);
      touchPoints = points.map((p, i) => ({
        id: i ? nextTouchId++ : id, x: Math.round(p.x), y: Math.round(p.y),
        radiusX: 2, radiusY: 2, force: 1, state: "touchPressed",
      }));
    } else if (type === "touchMove") {
      const id = activeTouches.get(key || 0) || 1;
      touchPoints = points.map((p) => ({
        id, x: Math.round(p.x), y: Math.round(p.y),
        radiusX: 2, radiusY: 2, force: 1, state: "touchMoved",
      }));
    } else {
      // touchEnd：已有点位 = 抬起；无点位时取最近位置
      const id = activeTouches.get(key || 0) || 1;
      touchPoints = (points.length ? points : [{ x: lastTouchX, y: lastTouchY }])
        .map((p) => ({ id, x: Math.round(p.x), y: Math.round(p.y),
          radiusX: 2, radiusY: 2, force: 1, state: "touchReleased" }));
      activeTouches.delete(key || 0);
    }
    if (points.length) { lastTouchX = Math.round(points[points.length - 1].x);
      lastTouchY = Math.round(points[points.length - 1].y); }
    await send("Input.dispatchTouchEvent", { type, touchPoints });
  }

  /* ----- 手牌读取 ----- */
  async function cardRects() {
    return evaluate(`(function(){
      var out=[];
      document.querySelectorAll('#handCards > .card').forEach(function(el,i){
        var r=el.getBoundingClientRect();
        out.push({id:+el.dataset.id,i:i,x:r.x+r.width/2,y:r.y+r.height/2,w:r.width});
      });
      return out;
    })()`);
  }
  async function selectedIds() {
    return evaluate("[...document.querySelectorAll('#handCards .card.selected')].map(e=>+e.dataset.id)");
  }
  async function strip() {
    return evaluate(`[...document.querySelectorAll('#selectInfo > span')].map(s=>({cls:s.className,text:s.textContent}))`);
  }
  const has = (spans, cls, re) => {
    const s = spans.find((x) => x.cls === cls);
    return s && re.test(s.text);
  };

  // 进入"已构造存档"：存档已在 localStorage，导航到入口并真实点击继续。
  // 进入牌桌的判据：homeOverlay 带 hidden 类 + 手牌已真实渲染
  async function continueCrafted() {
    await navigate(baseUrl);
    await poll("!document.getElementById('btnContinue').classList.contains('hidden')");
    await realClick("#btnContinue");
    await poll("document.getElementById('homeOverlay').classList.contains('hidden')" +
      " && document.querySelectorAll('#handCards .card').length>=20", 30000);
    const entered = await evaluate("document.getElementById('homeOverlay').classList.contains('hidden')" +
      " && document.querySelectorAll('#handCards .card').length>=20");
    check("继续上局进入牌桌", !!entered, "");
  }
  async function waitMyTurnLead() {
    // btnPlay 在未初始化的首页默认就是 enabled，不能用它判断；
    // 等手牌真正渲染（造牌状态保证轮到 seat0）
    await poll("document.querySelectorAll('#handCards .card').length>=20", 30000);
  }

  const P = label; // 截图名前缀
  await clearPageErrs();

  if (mode === "g4only") {
    console.log("\n-- " + label + " · 844×390 手机横屏（仅G4） --");
    await setResolution(844, 390, true);
    await navigate(baseUrl);
    await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
    await runGroup4();
    await send("Emulation.setTouchEmulationEnabled", { enabled: false });
    return;
  }

  /* ============================================================
   * 1366×768
   * ========================================================= */
  await setResolution(1366, 768);
  await navigate(baseUrl); // 首次载入，让文档级助手就位

  await runGroup1();
  await runGroup2();
  await runGroup3();
  await runGroup5();
  await runGroup6();

  /* ============================================================
   * 1024×768：G1/G2 抽验
   * ============================================================ */
  console.log("\n-- " + label + " · 1024×768 抽验 --");
  await setResolution(1024, 768);
  await run1024();

  /* ============================================================
   * 844×390：G4
   * ============================================================ */
  console.log("\n-- " + label + " · 844×390 手机横屏 --");
  await setResolution(844, 390, true);
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  await runGroup4();
  await send("Emulation.setTouchEmulationEnabled", { enabled: false });

  async function runGroup1() {
    console.log("\n[" + label + " · G1] 选中信息条");

    /* --- (a) 自然级牌顺子：3S 4H 5D(自然级牌) 6C 7S，混色 → 顺子 --- */
    let info = await craft(`
      level:5,
      need:[
        function(c){return c.rank===3&&c.suit==='S';},
        function(c){return c.rank===4&&c.suit==='H';},
        function(c){return c.rank===5&&c.suit==='D';},
        function(c){return c.rank===6&&c.suit==='C';},
        function(c){return c.rank===7&&c.suit==='S';}
      ], lead:true
    `);
    check("G1a 构造自然级牌顺子存档", info.ok, "校验通过");
    await continueCrafted();
    await waitMyTurnLead();
    for (const i of info.wanted) await realClick("#handCards > .card:nth-child(" + (i + 1) + ")");
    let sp = await strip();
    check("G1a 信息条：已选5张", has(sp, "si-count", /^已选 5 张$/), "");
    check("G1a 识别为顺子 3-4-5-6-7", has(sp, "si-type", /顺子 3-4-5-6-7/), "");
    check("G1a 可以出牌", sp.some((s) => s.cls === "si-ok"), "");
    check("G1a 自然级牌无配牌代替说明", !sp.some((s) => s.cls === "si-wild"), "");
    await realClick("#btnPlay");
    await poll("document.querySelectorAll('#myPlay .play-type').length");
    const myType = await evaluate("document.querySelector('#myPlay .play-type').textContent");
    check("G1a 自己出牌区显示实际类型「顺子」", myType === "顺子", myType);
    await shot(P + "-g1a-natural-straight");

    /* --- (b) 配牌同花顺：6S7S8S9S + 红桃5，配牌补黑桃10 --- */
    info = await craft(`
      level:5,
      need:[
        function(c){return c.suit==='S'&&c.rank===6;},
        function(c){return c.suit==='S'&&c.rank===7;},
        function(c){return c.suit==='S'&&c.rank===8;},
        function(c){return c.suit==='S'&&c.rank===9;},
        function(c){return c.suit==='H'&&c.rank===5;}
      ], lead:true
    `);
    check("G1b 构造配牌同花顺存档", info.ok, "");
    await continueCrafted();
    await waitMyTurnLead();
    for (const i of info.wanted) await realClick("#handCards > .card:nth-child(" + (i + 1) + ")");
    sp = await strip();
    check("G1b 识别为黑桃同花顺 6-7-8-9-10",
      has(sp, "si-type", /黑桃同花顺 6-7-8-9-10/), "");
    check("G1b 配牌说明补黑桃10",
      has(sp, "si-wild", /红桃 5 在这手中代替 黑桃 10/), "");
    check("G1b 可以出牌", sp.some((s) => s.cls === "si-ok"), "");
    await shot(P + "-g1b-wild-sflush");
    await realClick("#btnClear");

    /* --- (c1) 6张歧义 6677WW：领出 → 最强解释钢板 --- */
    info = await craft(`
      level:5,
      need:[
        function(c){return c.rank===6&&c.suit==='S';},
        function(c){return c.rank===6&&c.suit==='C';},
        function(c){return c.rank===7&&c.suit==='S';},
        function(c){return c.rank===7&&c.suit==='C';},
        function(c){return c.suit==='H'&&c.rank===5&&c.deck===0;},
        function(c){return c.suit==='H'&&c.rank===5&&c.deck===1;}
      ], lead:true
    `);
    check("G1c1 构造歧义6张存档", info.ok, "");
    await continueCrafted();
    await waitMyTurnLead();
    for (const i of info.wanted) await realClick("#handCards > .card:nth-child(" + (i + 1) + ")");
    sp = await strip();
    check("G1c1 领出采用钢板 666/777",
      has(sp, "si-type", /钢板 666\/777/), "");
    // 两条 si-wild 同 class：has() 只取第一条，必须用 some 跨 span 断言
    const wildAny = (re) => sp.some((s) => s.cls === "si-wild" && re.test(s.text));
    check("G1c1 配牌说明分别代替6、7",
      wildAny(/代替 6/) && wildAny(/代替 7/), "");
    await shot(P + "-g1c1-ambiguous-lead");
    await realClick("#btnClear");

    /* --- (c2) 同6张，跟连对目标 33/44/55 → 三连对 66/77/88 --- */
    info = await craft(`
      level:5,
      need:[
        function(c){return c.rank===6&&c.suit==='S';},
        function(c){return c.rank===6&&c.suit==='C';},
        function(c){return c.rank===7&&c.suit==='S';},
        function(c){return c.rank===7&&c.suit==='C';},
        function(c){return c.suit==='H'&&c.rank===5&&c.deck===0;},
        function(c){return c.suit==='H'&&c.rank===5&&c.deck===1;}
      ],
      target:{ type:'dpairs', need:[
        function(c){return c.rank===3;}, function(c){return c.rank===3;},
        function(c){return c.rank===4;}, function(c){return c.rank===4;},
        function(c){return c.rank===5;}, function(c){return c.rank===5;}
      ] }
    `);
    check("G1c2 构造跟连对目标存档", info.ok, "");
    await continueCrafted();
    await poll("document.querySelectorAll('#handCards .card').length>=20", 20000);
    for (const i of info.wanted) await realClick("#handCards > .card:nth-child(" + (i + 1) + ")");
    sp = await strip();
    check("G1c2 采用三连对 66/77/88",
      has(sp, "si-type", /三连对 66\/77\/88/), "");
    check("G1c2 两张配牌均代替8",
      sp.filter((s) => s.cls === "si-wild" && /红桃 5 在这手中代替 8/.test(s.text)).length === 2, "");
    check("G1c2 可以出牌", sp.some((s) => s.cls === "si-ok"), "");
    const oppType = await evaluate("document.querySelector('#play-1 .play-type') ? document.querySelector('#play-1 .play-type').textContent : ''");
    check("G1c2 西家出牌区显示实际类型「连对」", oppType === "连对", oppType);
    await shot(P + "-g1c2-ambiguous-dpairs");
    await realClick("#btnClear");

    /* --- (c3) 同6张，跟钢板目标 333444 → 钢板 666777 --- */
    info = await craft(`
      level:5,
      need:[
        function(c){return c.rank===6&&c.suit==='S';},
        function(c){return c.rank===6&&c.suit==='C';},
        function(c){return c.rank===7&&c.suit==='S';},
        function(c){return c.rank===7&&c.suit==='C';},
        function(c){return c.suit==='H'&&c.rank===5&&c.deck===0;},
        function(c){return c.suit==='H'&&c.rank===5&&c.deck===1;}
      ],
      target:{ type:'steel', need:[
        function(c){return c.rank===3;}, function(c){return c.rank===3;}, function(c){return c.rank===3;},
        function(c){return c.rank===4;}, function(c){return c.rank===4;}, function(c){return c.rank===4;}
      ] }
    `);
    check("G1c3 构造跟钢板目标存档", info.ok, "");
    await continueCrafted();
    await poll("document.querySelectorAll('#handCards .card').length>=20", 20000);
    for (const i of info.wanted) await realClick("#handCards > .card:nth-child(" + (i + 1) + ")");
    sp = await strip();
    check("G1c3 采用钢板 666/777",
      has(sp, "si-type", /钢板 666\/777/), "");
    check("G1c3 可以出牌", sp.some((s) => s.cls === "si-ok"), "");
    await shot(P + "-g1c3-ambiguous-steel");
    await realClick("#btnClear");

    const errs = await pageErrs();
    check("G1 全程无页面异常", errs.length === 0, errs.join(" | ").slice(0, 200));
    await clearPageErrs();
  }

  // 状态构造：见文件末尾 craft 的说明；这里调用页面内 window.__craft
  async function craft(body) {
    const r = await evaluate("window.__craft({" + body + "})");
    return r;
  }


  async function runGroup2() {
    console.log("\n[" + label + " · G2] 批量选牌（鼠标）");
    const info = await craft("need:[], lead:true");
    check("G2 构造领出存档", info.ok, "");
    await continueCrafted();
    await waitMyTurnLead();

    let rs = await cardRects();
    check("G2 手牌至少9张", rs.length >= 9, rs.length + "张");

    /* --- 扫选 6 张 --- */
    const scroll0 = await evaluate("document.getElementById('handCards').scrollLeft");
    await dragPath(rs.slice(0, 6).map((r) => ({ x: r.x, y: r.y })));
    let sel = await selectedIds();
    check("G2 扫过6张恰好选中6张", sel.length === 6, sel.length + "张");
    const scroll1 = await evaluate("document.getElementById('handCards').scrollLeft");
    check("G2 扫选不引起手牌滚动", scroll0 === scroll1, scroll0 + "→" + scroll1);
    await shot(P + "-g2a-sweep-six");

    /* --- 反扫：从第6张拖回第1张，一次手势全部取消 --- */
    await dragPath(rs.slice(0, 6).reverse().map((r) => ({ x: r.x, y: r.y })));
    sel = await selectedIds();
    check("G2 反扫6张恰好取消6张", sel.length === 0, sel.length + "张");
    await shot(P + "-g2b-reverse-sweep");

    /* --- 中途取消手势：按住扫到第3张，窗口失焦取消手势，之后点选正常 --- */
    await mouse(rs[0].x, rs[0].y, "mouseMoved", 0);
    await mouse(rs[0].x, rs[0].y, "mousePressed", 1);
    for (const r of rs.slice(1, 3)) { await mouse(r.x, r.y, "mouseMoved", 1); await sleep(20); }
    // headless 无法真实切换窗口；派发 blur 事件命中与真实失焦同一个注册处理器
    await evaluate("window.dispatchEvent(new Event('blur'))");
    await mouse(rs[2].x, rs[2].y, "mouseReleased", 0); // 物理按键收尾
    sel = await selectedIds();
    check("G2 取消时已扫的3张保持选中", sel.length === 3, sel.length + "张");
    // 残留手势检查：点第4张应只切换它一张（变成4张），不继续旧手势
    await clickAt(rs[3].x, rs[3].y);
    sel = await selectedIds();
    check("G2 取消手势后点选正常（4张）", sel.length === 4, sel.length + "张");
    await shot(P + "-g2c-cancel-sweep");

    /* --- Shift 连续区间：清空 → 点第3张 → Shift+点第9张 --- */
    await realClick("#btnClear");
    await clickAt(rs[2].x, rs[2].y);
    await clickAt(rs[8].x, rs[8].y, 8); // 8 = Shift 修饰位
    sel = await selectedIds();
    const expectRange = rs.slice(2, 9).map((r) => r.id).sort((a, b) => a - b);
    const gotRange = sel.slice().sort((a, b) => a - b);
    check("G2 Shift区间选中第3~9张（7张）",
      sel.length === 7 && expectRange.every((id, i) => id === gotRange[i]),
      sel.length + "张");
    await shot(P + "-g2d-shift-range");

    /* --- 理牌后的 Shift 区间 --- */
    await realClick("#btnClear");
    await realClick("#btnOrganize");
    await poll("document.getElementById('btnOrganize').classList.contains('btn-primary')");
    rs = await cardRects();
    await clickAt(rs[5].x, rs[5].y);
    await clickAt(rs[10].x, rs[10].y, 8);
    sel = await selectedIds();
    let contiguous = true;
    for (let i = 5; i <= 10; i++) if (sel.indexOf(rs[i].id) < 0) contiguous = false;
    check("G2 理牌后Shift区间为屏幕连续6张", sel.length === 6 && contiguous, sel.length + "张");
    await shot(P + "-g2e-range-organized");
    await realClick("#btnOrganize");

    /* --- 松手不重复翻转（单击扫过的牌不再被 click 翻回） --- */
    await realClick("#btnClear");
    rs = await cardRects();
    await dragPath(rs.slice(0, 4).map((r) => ({ x: r.x, y: r.y })));
    sel = await selectedIds();
    check("G2 松手无二次翻转（4张）", sel.length === 4, sel.length + "张");

    const errs = await pageErrs();
    check("G2 全程无页面异常", errs.length === 0, errs.join(" | ").slice(0, 200));
    await clearPageErrs();
  }

  async function runGroup3() {
    console.log("\n[" + label + " · G3] 键盘操作");

    /* --- 正向：聚焦手牌，方向键移动焦点，空格选中，回车出牌 --- */
    let info = await craft("need:[], lead:true");
    check("G3 构造领出存档", info.ok, "");
    await continueCrafted();
    await waitMyTurnLead();
    await evaluate("document.getElementById('handCards').focus()");
    check("G3 手牌区可聚焦",
      await evaluate("document.activeElement===document.getElementById('handCards')"), "");
    await shot(P + "-g3a-hand-focus");
    await keyPress("ArrowRight");
    await keyPress("ArrowRight");
    let focusId = await evaluate(`+(document.querySelector('#handCards .kb-focus')||{dataset:{}}).dataset.id`);
    let rs = await cardRects();
    check("G3 右键两次焦点移到第3张", focusId === rs[2].id,
      "focus=" + focusId + " want=" + rs[2].id);
    await keyPress("Space");
    let sel = await selectedIds();
    check("G3 空格选中焦点牌", sel.length === 1 && sel[0] === rs[2].id, sel.length + "张");
    // 用提示获得一手合法牌，再回车出牌
    await realClick("#btnClear");
    await realClick("#btnHint");
    await poll("document.querySelectorAll('#handCards .card.selected').length");
    await evaluate("document.getElementById('handCards').focus()");
    const genBefore = await evaluate("JSON.parse(localStorage.getItem('gd-save-v3')).gen");
    await keyPress("Enter");
    await poll("document.querySelectorAll('#myPlay .play-type').length");
    check("G3 回车从手牌区出牌成功", true, "");
    const genAfter = await evaluate("JSON.parse(localStorage.getItem('gd-save-v3')).gen");
    check("G3 出牌后gen增加", genAfter > genBefore, genBefore + "→" + genAfter);
    await shot(P + "-g3b-enter-play");

    /* --- 焦点在「提示」按钮：回车只激活按钮，不出牌 --- */
    info = await craft("need:[], lead:true");
    await continueCrafted();
    await waitMyTurnLead();
    await evaluate("document.getElementById('btnHint').focus()");
    const g0 = await evaluate("JSON.parse(localStorage.getItem('gd-save-v3')).gen");
    await keyPress("Enter");
    await sleep(200);
    const hintSel = await evaluate("document.querySelectorAll('#handCards .card.selected').length");
    const g1 = await evaluate("JSON.parse(localStorage.getItem('gd-save-v3')).gen");
    check("G3 焦点在提示按钮：回车触发提示而非出牌", hintSel >= 1 && g0 === g1,
      "选中" + hintSel + "张,gen " + g0 + "=" + g1);
    await shot(P + "-g3c-enter-hint-button");

    /* --- 规则弹窗打开：回车不替玩家出牌，弹窗仍在 --- */
    await evaluate("document.body.focus()");
    await realClick("#btnRules");
    await poll("!document.getElementById('rulesOverlay').classList.contains('hidden')");
    // openRules 会把焦点放到「关闭」按钮：回车触发标准默认关闭（对话框常规行为），
    // 关键是绝不能替玩家出牌。
    const g2 = await evaluate("JSON.parse(localStorage.getItem('gd-save-v3')).gen");
    await keyPress("Enter");
    await sleep(150);
    const g3v = await evaluate("JSON.parse(localStorage.getItem('gd-save-v3')).gen");
    check("G3 弹窗打开时回车不出牌", g2 === g3v, g2 + "=" + g3v);
    const closedViaDefault = await evaluate(
      "document.getElementById('rulesOverlay').classList.contains('hidden')");
    check("G3 规则弹窗回车触发默认关闭按钮", !!closedViaDefault, "");
    if (!closedViaDefault) {
      await pressEscape();
      await poll("document.getElementById('rulesOverlay').classList.contains('hidden')");
    }
    await shot(P + "-g3d-enter-modal");

    /* --- 暂停：回车不解除暂停、不出牌 --- */
    await realClick("#btnPause");
    await poll("!document.getElementById('pauseOverlay').classList.contains('hidden')");
    await evaluate("document.body.focus()");
    const g4 = await evaluate("JSON.parse(localStorage.getItem('gd-save-v3')).gen");
    await keyPress("Enter");
    await sleep(150);
    const g5v = await evaluate("JSON.parse(localStorage.getItem('gd-save-v3')).gen");
    check("G3 暂停时回车不出牌", g4 === g5v, g4 + "=" + g5v);
    check("G3 仍处暂停",
      await evaluate("JSON.parse(localStorage.getItem('gd-save-v3')).paused===true"), "");
    await shot(P + "-g3e-enter-pause");
    await realClick("#btnResume");
    await poll("document.getElementById('pauseOverlay').classList.contains('hidden')");

    /* --- 托管：焦点在手牌区，回车不立即替玩家出牌 --- */
    await poll("document.querySelectorAll('#handCards .card').length>=20", 30000);
    await realClick("#btnAuto");
    await poll("document.getElementById('btnAuto').textContent==='取消托管'");
    await evaluate("document.getElementById('handCards').focus()");
    const h0 = await evaluate("JSON.parse(localStorage.getItem('gd-save-v3')).hands[0].length");
    await keyPress("Enter");
    await sleep(250); // AI 最短延时 550ms，此窗口内不应有出牌
    const h1v = await evaluate("JSON.parse(localStorage.getItem('gd-save-v3')).hands[0].length");
    check("G3 托管时回车不立即出牌", h0 === h1v, h0 + "=" + h1v);
    await shot(P + "-g3f-enter-autopilot");
    await realClick("#btnAuto");
    await poll("document.getElementById('btnAuto').textContent==='托管'");

    /* --- 进贡环节：回车不出牌 --- */
    info = await craftTribute("single-give");
    check("G3 构造进贡(己方进贡)存档", info.ok, "");
    await continueCrafted();
    await poll("document.getElementById('tributeBanner').textContent.indexOf('进贡')>=0");
    await evaluate("document.getElementById('handCards').focus()");
    const g6 = await evaluate("JSON.parse(localStorage.getItem('gd-save-v3')).gen");
    await keyPress("Enter");
    await sleep(200);
    const g7 = await evaluate("JSON.parse(localStorage.getItem('gd-save-v3')).gen");
    check("G3 进贡时回车不出牌", g6 === g7, g6 + "=" + g7);
    check("G3 仍在进贡环节",
      await evaluate("JSON.parse(localStorage.getItem('gd-save-v3')).phase==='tribute'"), "");
    await shot(P + "-g3g-enter-tribute");

    const errs = await pageErrs();
    check("G3 全程无页面异常", errs.length === 0, errs.join(" | ").slice(0, 200));
    await clearPageErrs();
  }

  async function pressEscape() {
    await send("Input.dispatchKeyEvent",
      { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await send("Input.dispatchKeyEvent",
      { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  }

  async function runGroup4() {
    console.log("\n[" + label + " · G4] 手机横屏触摸");
    const info = await craft("need:[], lead:true");
    check("G4 构造领出存档", info.ok, "");
    await continueCrafted();
    await waitMyTurnLead();

    let rs = await cardRects();
    await evaluate("var b=document.getElementById('handCards'); b.scrollLeft=0;");
    let scrollL = await evaluate("document.getElementById('handCards').scrollLeft");
    check("G4 初始未滚动", scrollL === 0, "scrollLeft=" + scrollL);

    /* --- 横向滑动用于滚动（从卡片上起手也不得变成选牌）。
     * 细而慢的移动（25px/35ms）让合成器逐帧跟随手指，避免大步长在 headless 被合并丢步 --- */
    const y = rs[0].y;
    await touch("touchStart", [{ x: 760, y }], "g4");
    await sleep(60);
    for (let x = 735; x >= 120; x -= 25) {
      await touch("touchMove", [{ x, y }], "g4");
      await sleep(35);
    }
    await touch("touchEnd", [], "g4");
    await sleep(500); // 等滚动惯性结束
    scrollL = await evaluate("document.getElementById('handCards').scrollLeft");
    check("G4 横向滑动滚动手牌（非选牌）", scrollL > 100, "scrollLeft=" + scrollL);
    let sel = await selectedIds();
    check("G4 滚动过程不误选牌", sel.length === 0, sel.length + "张");
    await shot(P + "-g4a-scroll");

    /* --- 滚到末牌后点选：恰好选中该张 --- */
    rs = await cardRects();
    const last = rs[rs.length - 1];
    await evaluate("document.getElementById('handCards').scrollLeft=document.getElementById('handCards').scrollWidth");
    await sleep(300);
    rs = await cardRects();
    const lastNow = rs[rs.length - 1];
    check("G4 末牌已在可视区", lastNow.x > 0 && lastNow.x < 844,
      "x=" + Math.round(lastNow.x));
    await touch("touchStart", [{ x: lastNow.x, y: lastNow.y }]);
    await touch("touchEnd", [{ x: lastNow.x, y: lastNow.y }]);
    await sleep(250);
    sel = await selectedIds();
    check("G4 点按末牌恰好选中它一张",
      sel.length === 1 && sel[0] === lastNow.id,
      "选中" + sel.length + "张");
    await shot(P + "-g4b-tap-last");

    const errs = await pageErrs();
    check("G4 全程无页面异常", errs.length === 0, errs.join(" | ").slice(0, 200));
    await clearPageErrs();
  }

  async function runGroup5() {
    console.log("\n[" + label + " · G5] 进贡中途刷新 + 损坏存档");

    /* --- 进贡中途状态：重载继续，守恒且最终回到出牌 --- */
    const variants = [
      ["single-given", "单贡已交未还"],
      ["double-onegiven", "双贡已交一张"],
      ["double-bothgiven", "双贡两张已交"],
      ["double-onereturned", "双贡已还一张"],
    ];
    for (const [v, text] of variants) {
      const made = await craftTribute(v);
      check("G5 构造「" + text + "」存档", made.ok, "");
      await continueCrafted();
      await shot(P + "-g5-" + v);
      const cons = await conservationOk();
      check("G5「" + text + "」刷新后108张守恒", cons, "");
      // AI 完成剩余进贡/还贡 → 应回到出牌阶段，无异常
      await poll(
        "JSON.parse(localStorage.getItem('gd-save-v3')).phase==='play'", 30000);
      const phase2 = await evaluate("JSON.parse(localStorage.getItem('gd-save-v3')).phase");
      check("G5「" + text + "」继续后回到出牌", phase2 === "play", phase2);
      const errs = await pageErrs();
      check("G5「" + text + "」无页面异常", errs.length === 0,
        errs.join(" | ").slice(0, 160));
      await clearPageErrs();
    }

    /* --- 五类损坏存档：首页继续均报损坏，且不崩 --- */
    const made = await craftTribute("single-give");
    check("G5 准备基准合法存档", made.ok, "");
    const raw0 = await evaluate("localStorage.getItem('gd-save-v3')");
    const mutations = [
      ["awaiting.seat=99", function (s) {
        s.phase = "play";
        s.trick = { target: null, targetSeat: null, floorSeat: 0, pending: [] };
        s.awaiting = { kind: "lead", seat: 99 };
      }],
      ["card.rank=99", function (s) {
        s.hands[0][0].rank = 99;
      }],
      ["card.suit非法", function (s) {
        var card = null;
        for (var i = 0; i < 4 && !card; i++) card = s.hands[i].find((c) => c.suit);
        card.suit = "not-a-suit";
      }],
      ["finished=[0,0]", function (s) {
        s.finished = [0, 0];
      }],
      ["phase=play且trick=null", function (s) {
        s.phase = "play"; s.trick = null;
        s.awaiting = { kind: "lead", seat: 0 };
      }],
    ];
    for (const [name, fn] of mutations) {
      const broken = await evaluate(`(function(){
        var s=JSON.parse(${JSON.stringify(raw0)});
        (${fn.toString()})(s);
        localStorage.setItem('gd-save-v3',JSON.stringify(s));
        return true;
      })()`);
      await navigate(baseUrl);
      await realClick("#btnContinue");
      await poll("!document.getElementById('confirmOverlay').classList.contains('hidden')");
      const ctext = await evaluate("document.getElementById('confirmText').textContent");
      const errs = await pageErrs();
      check("G5 损坏「" + name + "」被拒且不崩溃",
        /损坏/.test(ctext) && errs.length === 0,
        ctext.replace(/\s+/g, " ").slice(0, 40));
      await realClick("#btnConfirmNo");
      await poll("document.getElementById('confirmOverlay').classList.contains('hidden')");
      await clearPageErrs();
    }
    await shot(P + "-g5-corrupt-saves");
  }

  async function conservationOk() {
    return evaluate(`(function(){
      var s=JSON.parse(localStorage.getItem('gd-save-v3'));
      var ids={};
      function eat(c){ if(!c||ids[c.id]) return false; ids[c.id]=1; return true; }
      var i;
      for(i=0;i<4;i++){ if(!s.hands[i].every(eat)) return false; }
      for(i=0;i<s.pile.length;i++){ if(!eat(s.pile[i])) return false; }
      for(i=0;i<4;i++){ var it=s.table[i];
        if(it && it!=='pass' && !it.cards.every(eat)) return false; }
      var t=s.tribute;
      if(t){
        if(t.stage==='give'){ for(i=0;i<t.idx;i++) if(!eat(t.pairs[i].card)) return false; }
        else { for(i=t.idx;i<t.pairs.length;i++) if(!eat(t.pairs[i].card)) return false; }
      }
      return Object.keys(ids).length===108;
    })()`);
  }

  async function craftTribute(variant) {
    return evaluate("window.__trib(" + JSON.stringify(variant) + ")");
  }

  async function runGroup6() {
    console.log("\n[" + label + " · G6] 存档失败提示与重试");

    // 文档级脚本：劫持 setItem 对 gd-save-v3 抛出配额错误
    const installed = await send("Page.addScriptToEvaluateOnNewDocument", { source: `
      (function(){
        var orig = Storage.prototype.setItem;
        window.__restoreSetItem = function(){ Storage.prototype.setItem = orig; };
        Storage.prototype.setItem = function(k){
          if(k === 'gd-save-v3'){
            var e = new Error('quota'); e.name = 'QuotaExceededError'; e.code = 22;
            throw e;
          }
          return orig.apply(this, arguments);
        };
      })();
    ` });

    await navigate(baseUrl);
    await poll("!document.getElementById('btnStart').disabled");
    await realClick("#btnStart"); // 保存失败，游戏仍应开始
    // G5 后仍有存档：先真实点掉"覆盖当前存档"确认框
    await poll("!document.getElementById('confirmOverlay').classList.contains('hidden')");
    await realClick("#btnConfirmYes");
    await poll("document.querySelectorAll('#handCards .card').length>=20", 60000);
    let warnVisible = await evaluate("!document.getElementById('saveWarn').classList.contains('hidden')");
    let warnText = await evaluate("document.getElementById('saveWarnText').textContent");
    check("G6 保存失败显示常驻提示", warnVisible && /未能保存/.test(warnText),
      warnText.slice(0, 40));
    // newMatch 首出座位随机：必须等到真正轮到 seat0，否则点提示会静默无效
    await poll(
      "JSON.parse(localStorage.getItem('gd-save-v3')).awaiting.seat===0", 60000);
    await shot(P + "-g6a-save-warn");

    /* --- 继续游戏：经过多次 AI 回合不重复弹窗/吐司风暴 --- */
    await realClick("#btnHint");
    // 重绘瞬间首次点击可能落空：必要时补点一次
    let hintOk = false;
    try {
      await poll("document.querySelectorAll('#handCards .card.selected').length", 3000);
      hintOk = true;
    } catch (e) {}
    if (!hintOk) {
      await realClick("#btnHint");
      await poll("document.querySelectorAll('#handCards .card.selected').length");
    }
    await realClick("#btnPlay");
    await poll("document.getElementById('btnPlay').disabled");
    await poll("!document.getElementById('btnPlay').disabled", 90000); // 一整圈AI
    const bannerCount = await evaluate("document.querySelectorAll('#saveWarn').length");
    const toastHasSave = await evaluate(
      "/保存/.test(document.getElementById('toast').textContent) && document.getElementById('toast').classList.contains('show')");
    check("G6 AI多回合后仍是同一条提示、无重复打扰",
      bannerCount === 1 && !toastHasSave, "banner=" + bannerCount);
    await shot(P + "-g6b-continued-play");

    /* --- 仍失败时点重试：提示不消失 --- */
    await realClick("#btnSaveRetry");
    await sleep(200);
    warnVisible = await evaluate("!document.getElementById('saveWarn').classList.contains('hidden')");
    check("G6 存储未恢复时重试无效，提示保留", warnVisible, "");

    /* --- 恢复存储后重试：提示消失，存档可读可校验 --- */
    await evaluate("window.__restoreSetItem()");
    await realClick("#btnSaveRetry");
    await poll("document.getElementById('saveWarn').classList.contains('hidden')");
    const savedOk = await evaluate(`(function(){
      var raw=localStorage.getItem('gd-save-v3');
      var s=raw?JSON.parse(raw):null;
      return !!s && GD.game.validateState(s);
    })()`);
    check("G6 重试成功：提示消失且存档通过校验", savedOk, "");
    await shot(P + "-g6c-retry-restored");

    await send("Page.removeScriptToEvaluateOnNewDocument",
      { identifier: installed.identifier });
    await clearPageErrs();
  }

  async function run1024() {
    const info = await craft(`
      level:5,
      need:[
        function(c){return c.rank===6&&c.suit==='S';},
        function(c){return c.rank===6&&c.suit==='C';},
        function(c){return c.rank===7&&c.suit==='S';},
        function(c){return c.rank===7&&c.suit==='C';},
        function(c){return c.suit==='H'&&c.rank===5&&c.deck===0;},
        function(c){return c.suit==='H'&&c.rank===5&&c.deck===1;}
      ], lead:true
    `);
    check("1024 构造歧义6张存档", info.ok, "");
    await continueCrafted();
    await waitMyTurnLead();
    for (const i of info.wanted) await realClick("#handCards > .card:nth-child(" + (i + 1) + ")");
    const sp = await strip();
    check("1024 信息条识别钢板", has(sp, "si-type", /钢板 666\/777/), "");
    await shot(P + "-1024-strip");

    await realClick("#btnClear");
    const rs = await cardRects();
    await dragPath(rs.slice(0, 6).map((r) => ({ x: r.x, y: r.y })));
    const sel = await selectedIds();
    check("1024 扫选6张", sel.length === 6, sel.length + "张");
    await shot(P + "-1024-sweep");
    await realClick("#btnClear");

    const errs = await pageErrs();
    check("1024 抽验无页面异常", errs.length === 0, errs.join(" | ").slice(0, 160));
    await clearPageErrs();
  }

} // runProtocol

/* ============================================================
 * main：连接 CDP、安装页面助手、跑两种协议
 * ============================================================ */
let ws, SID, send;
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
  const attach = await sendRaw("Target.attachToTarget",
    { targetId: page.id, flatten: true });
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

  // 页面错误收集
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.__errs=[];
    window.addEventListener('error',function(e){
      window.__errs.push('error:'+(e.message||''));
    });
    window.addEventListener('unhandledrejection',function(e){
      window.__errs.push('rej:'+((e.reason&&(e.reason.message||e.reason))||e.reason||''));
    });
  ` });

  // 造牌/造进贡状态助手（用真实两副牌，每次先校验再落盘）
  await send("Page.addScriptToEvaluateOnNewDocument", { source: PAGE_HELPER });

  const FILE_URL = "file://" + path.join(ROOT, "index.html");
  const HTTP_URL = `http://127.0.0.1:${httpPort}/index.html`;

  const reports = [];
  const which = process.argv[2] || "all";
  const mode = which === "g4only" ? "g4only" : null;
  const protos = which === "file" ? [["file", FILE_URL]]
    : which === "http" || which === "g4only" ? [["http", HTTP_URL]]
    : [["file", FILE_URL], ["http", HTTP_URL]];
  for (const [lab, url] of protos) {
    console.log("\n========== 协议：" + lab + " ==========");
    const report = { protocol: lab, checks: [] };
    try {
      await runProtocol(lab, url, report, mode);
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
  fs.writeFileSync(path.join(EVID, "浏览器验收.json"),
    JSON.stringify(summary, null, 2));

  const totalFail = reports.reduce((a, r) => a + r.fail, 0);
  console.log("\n======== 汇总 ========");
  for (const r of reports) console.log(`${r.protocol}: ${r.pass} 通过 / ${r.fail} 失败`);
  console.log("console.error: " + consoleErrors.length +
    " · 异常: " + exceptions.length +
    " · 外链: " + externalUrls.length +
    " · 失败请求: " + failedReqs.length);
  console.log("报告: " + path.join(EVID, "浏览器验收.json"));

  chrome.kill(); server.close();
  process.exit(totalFail === 0 && exceptions.length === 0 ? 0 : 1);
}

const PAGE_HELPER = `
(function(){
  function pull(s, match, skipIds){
    for(var h=0;h<4;h++){
      var c=s.hands[h].find(function(x){return match(x) && (!skipIds||!skipIds[x.id]);});
      if(c) return {seat:h,c:c};
    }
    return null;
  }
  window.__craft = function(cfg){
    var s=GD.game.newMatch('easy');
    if(cfg.level){ s.levels=[cfg.level,2]; s.levelTeam=0; s.currentLevel=cfg.level; }
    var L=s.currentLevel;
    var wanted=[], wset={};
    (cfg.need||[]).forEach(function(match){
      var hit=pull(s,match,wset);
      if(!hit) throw new Error('need card not found');
      if(hit.seat!==0){
        s.hands[hit.seat].splice(s.hands[hit.seat].indexOf(hit.c),1);
        var spare=s.hands[0].find(function(x){return !wset[x.id];});
        if(!spare) throw new Error('no spare');
        s.hands[0].splice(s.hands[0].indexOf(spare),1);
        s.hands[hit.seat].push(spare);
        s.hands[0].push(hit.c);
      }
      wanted.push(hit.c); wset[hit.c.id]=1;
    });
    if(cfg.target){
      var tcards=[], tset={};
      cfg.target.need.forEach(function(match){
        var hit=null,h;
        for(h=1;h<4;h++){
          var c=s.hands[h].find(function(x){return match(x)&&!tset[x.id]&&!wset[x.id];});
          if(c){hit=c;break;}
        }
        if(!hit) throw new Error('target card not found');
        s.hands[h].splice(s.hands[h].indexOf(hit),1);
        tcards.push(hit); tset[hit.id]=1;
      });
      var interps=GD.rules.analyze(tcards,L);
      var t=interps.find(function(p){return p.type===cfg.target.type;})||interps[0];
      s.table[1]={cards:t.cards.slice(),play:t};
      s.trick={target:t,targetSeat:1,floorSeat:1,pending:[0]};
      s.awaiting={kind:'follow',seat:0};
    } else if(cfg.lead){
      s.trick={target:null,targetSeat:null,floorSeat:0,pending:[]};
      s.awaiting={kind:'lead',seat:0};
    }
    for(var h=0;h<4;h++) GD.sortHand(s.hands[h],L);
    var ok=GD.game.validateState(s);
    localStorage.setItem('gd-save-v3',JSON.stringify(s));
    return {ok:ok, wanted:wanted.map(function(c){
      return s.hands[0].findIndex(function(x){return x.id===c.id;});
    })};
  };

  // 进贡各中途状态：全部由真实状态机推进，避免手工造状态漏字段
  window.__trib = function(variant){
    var s=GD.game.newMatch('easy');
    var isDouble=variant.indexOf('double')===0;
    // 双贡名次必须合法：头游/二游同队(1,3 均team1)、进贡方同队(0,2 均team0，含玩家seat0)；
    // 玩家为 order[2] → pairs[0]，"已交一张"时玩家的牌已交，剩余贡/还全由AI自动完成。
    // 旧写法 [2,3,0,1] 在真实规则下属一三名(delta2 单贡)，不可能双贡
    var order=isDouble?[1,3,0,2]:[2,3,1,0];
    // 真实结算：按目标名次置 finished 后调用导出的 endHand 生成完整 handResult
    s.finished=order.slice();
    GD.game.endHand(s);
    // 真实 continueAfterHand：升级、新发牌、setupTribute（含真实抗贡判定）
    GD.game.continueAfterHand(s);
    var t=s.tribute;
    if(t.anti) t.anti=false; // 需要正常进贡流程
    function giveOne(seat){
      GD.game.giveTribute(s, GD.game.autoGive(s, seat).id);
    }
    if(variant==='single-given'){
      giveOne(0);
    } else if(variant==='double-onegiven'){
      giveOne(t.pairs[0].from);
    } else if(variant==='double-bothgiven' || variant==='double-onereturned'){
      giveOne(t.pairs[0].from);
      giveOne(t.pairs[1].from);
      if(variant==='double-onereturned'){
        var pair=t.pairs[0];
        GD.game.returnTribute(s, GD.game.autoReturn(s, pair).id);
      }
    } // variant==='single-give'：保持 give/idx0
    var ok=GD.game.validateState(s);
    localStorage.setItem('gd-save-v3',JSON.stringify(s));
    return {ok:ok};
  };
})();
`;

main().catch((e) => {
  console.error("验收脚本失败:", e);
  try { chrome.kill(); server.close(); } catch (x) {}
  process.exit(2);
});
