/* ====== 手牌键盘焦点显示验收（CDP） ======
 * 规则（v1.4.1 焦点返修）：
 *  - 鼠标点击/拖选/触屏按下：手牌容器可获得焦点本身，但不显示蓝色焦点牌；
 *  - Tab 或左右方向键：显示蓝色焦点牌，且只描边、不上移；
 *  - 已选牌继续保持金框和上移（焦点再外套蓝环）；
 *  - 左右方向键移动、空格选牌、回车出牌保留；
 *  - 重绘（AI 出牌/理牌等）后不得重新冒出第一张牌蓝框（除非键盘焦点会话确实在）。
 * 鼠标与 Tab/方向键均走 CDP Input.dispatch*（可信输入，触发浏览器默认聚焦）；
 * 触屏一项为合成 pointerdown+focus（非真机触摸），只验证标志位路径。
 * 为避免 .card 的 140ms transform/box-shadow 过渡导致读到中途值，
 * 页面注入 *{transition:none;animation:none}（仅验收环境）。
 * 用法: node test/browser/focus-checks.cjs
 */
const path = require("path");
const fs = require("fs");
const { launch, waitFor } = require(path.join(__dirname, "cdp.cjs"));

const ROOT = path.join(__dirname, "..", "..");
const URL = "file://" + path.join(ROOT, "index.html");
const FIX = path.join(__dirname, "..", "v1.4.0-fx-evidence", "fixtures");
const SHOT = path.join(__dirname, "..", "v1.4.0-fx-evidence", "shots-focus");
fs.mkdirSync(SHOT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passN = 0;
const report = { startedAt: new Date().toISOString(), checks: [] };
function check(name, ok, extra) {
  report.checks.push({ name, ok: !!ok, extra: extra == null ? null : extra });
  if (ok) { passN++; console.log("✓", name); }
  else console.error("✗", name, JSON.stringify(extra) || "");
}

// 真实引擎夹具：人类领出，便于回车出牌验收
const st = fs.readFileSync(path.join(FIX, "combo-straight.json"), "utf8");

const settings = JSON.stringify({
  difficulty: "normal", autoStrategy: "hard", sound: false, volume: 0.6,
  speed: "fast", fx: "off", reduceMotion: false,
});

(async () => {
  const cdp = await launch("about:blank", { width: 1366, height: 768 });
  const E = (expr) => cdp.eval(expr);
  const waitUntil = async (expr, timeout = 8000, step = 100) =>
    waitFor(async () => (await E(expr)) === true, timeout, step);

  // 可信按键（Tab/方向键等非字符键用 rawKeyDown）
  const keyRaw = async (key, code, vk, modifiers = 0) => {
    await cdp.send("Input.dispatchKeyEvent",
      { type: "rawKeyDown", key, code, windowsVirtualKeyCode: vk, modifiers });
    await cdp.send("Input.dispatchKeyEvent",
      { type: "keyUp", key, code, windowsVirtualKeyCode: vk, modifiers });
  };
  const Tab = 0x09, Shift = 8, Left = 0x25, Right = 0x27;
  const keySpace = () => cdp.send("Input.dispatchKeyEvent",
    { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 0x20, text: " " })
    .then(() => cdp.send("Input.dispatchKeyEvent",
      { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 0x20 }));
  const keyEnter = () => keyRaw("Enter", "Enter", 0x0d);
  // 只移动指针不按压：键盘验收前把鼠标挪出牌区，避免 :hover 的 -10px 上移混入断言
  const moveMouse = (x, y) =>
    cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  // 正向 Tab 直到指定 id 的元素获焦
  const tabTo = async (id, max = 8) => {
    for (let i = 0; i < max; i++) {
      if (await E(`document.activeElement.id===${JSON.stringify(id)}`)) return true;
      await keyRaw("Tab", "Tab", Tab);
      await sleep(50);
    }
    return E(`document.activeElement.id===${JSON.stringify(id)}`);
  };
  // 反向 Tab 回到手牌容器
  const tabBackToBox = async (max = 8) => {
    for (let i = 0; i < max; i++) {
      if (await E("document.activeElement===document.getElementById('handCards')")) return true;
      await keyRaw("Tab", "Tab", Tab, Shift);
      await sleep(50);
    }
    return E("document.activeElement===document.getElementById('handCards')");
  };

  try {
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `
      window.__errs=[];
      addEventListener("error",e=>window.__errs.push(String(e.message)));
      addEventListener("unhandledrejection",e=>window.__errs.push("rej:"+String(e.reason&&e.reason.message||e.reason)));
      // 验收专用：冻结过渡/动画，保证 getComputedStyle 读到最终值而非 140ms 中途值。
      // new-document 脚本可能在 <html> 解析前运行，documentElement 为 null 时等 DCL
      (function(){
        var s=document.createElement('style');
        s.textContent='*{transition:none!important;animation:none!important}';
        function add(){var n=document.head||document.documentElement;if(n)n.appendChild(s);}
        if(document.head||document.documentElement) add();
        else document.addEventListener('DOMContentLoaded',add,{once:true});
      })();` });

    await cdp.send("Page.navigate", { url: URL });
    await waitFor(() => E("document.readyState").then((s) => s === "complete"));
    await sleep(200);
    await E(`localStorage.removeItem("gd-save-v3");
      localStorage.setItem("gd-practice-v1", ${JSON.stringify(st)});
      localStorage.setItem("gd-settings-v1", ${JSON.stringify(settings)});
      location.reload();`);
    await sleep(400);
    await cdp.click("#btnPractice");await cdp.click("#btnConfirmYes");
    await sleep(300);

    // 工具：手牌屏幕序
    const orderIds = () => E(`(function(){return [...document.querySelectorAll('#handCards .card')]
      .map(e=>Number(e.dataset.id));})()`);
    const focusState = () => E(`JSON.stringify((function(){
      const box=document.getElementById('handCards');
      const f=box.querySelector('.kb-focus');
      const cs=f?getComputedStyle(f):null;
      return {activeIsBox:document.activeElement===box,
        activeId:document.activeElement&&document.activeElement.id||null,
        focusVisible:box.matches(':focus-visible'),
        nKb:box.querySelectorAll('.kb-focus').length,
        kbId:f?Number(f.dataset.id):null,
        selected:f?f.classList.contains('selected'):false,
        inGroup:f?f.classList.contains('in-group'):false,
        transform:cs?cs.transform:null,
        boxShadow:cs?cs.boxShadow:null,
        nSelected:box.querySelectorAll('.card.selected').length};
    })())`);
    // 点击某张牌真正露出、不被右邻压住的位置
    const clickCardTrust = async (index) => {
      const r = await E(`(function(){
        const els=document.querySelectorAll('#handCards .card');
        const el=els[${index}]; const rc=el.getBoundingClientRect();
        let x=rc.left+Math.min(rc.width-8, 14); // 左露条，避开右邻叠压
        let el2=document.elementFromPoint(x,rc.top+rc.height/2);
        while(el2&&!(el2.classList&&el2.classList.contains('card')))el2=el2.parentElement;
        if(el2!==el){ // 被压住则退回本牌最左可见边
          x=rc.left+5;
        }
        return {x:Math.round(x),y:Math.round(rc.top+rc.height/2),id:Number(el.dataset.id)};})()`);
      await cdp.mouse(r.x, r.y, "mouse");
      return r;
    };

    const ids = await orderIds();
    check("练习牌桌已开、轮到人类领出",
      ids.length > 10 && await E(`!!document.getElementById('btnPlay')`) === true, ids.length);

    /* ---------- 1. 可信鼠标点击：不出现焦点牌蓝框 ---------- */
    const clicked = await clickCardTrust(2);
    await sleep(120);
    let s1 = JSON.parse(await focusState());
    check("[mouse] 点击后焦点在手牌容器但无蓝框",
      s1.activeIsBox && s1.nKb === 0 && s1.focusVisible === false, s1);
    check("[mouse] 点击正常选中该牌（金框）", s1.nSelected === 1, { clicked, s1 });
    await cdp.screenshot(path.join(SHOT, "1-鼠标点击无蓝框.png"));

    /* ---------- 2. 指针途径触发的重绘（理牌两切）后不冒出第一张牌蓝框 ---------- */
    await cdp.click("#btnOrganize"); await sleep(200);
    await cdp.click("#btnOrganize"); await sleep(200);
    let s2 = JSON.parse(await focusState());
    check("[mouse] 两次重绘后仍无任何焦点牌蓝框", s2.nKb === 0, s2);

    /* ---------- 3. 触屏按下（合成 pointerdown+聚焦）同样无蓝框 ---------- */
    const touch = await E(`(function(){
      const box=document.getElementById('handCards');
      const el=box.querySelectorAll('.card')[3];
      const r=el.getBoundingClientRect();
      el.dispatchEvent(new PointerEvent('pointerdown',
        {bubbles:true,pointerType:'touch',button:0,clientX:r.left+8,clientY:r.top+r.height/2}));
      box.focus(); // 触屏点按的默认聚焦（合成事件本身不触发浏览器默认动作）
      const f=box.querySelector('.kb-focus');
      return {focused:document.activeElement===box, kb:!!f};
    })()`);
    check("[touch] 触屏路径聚焦容器但无蓝框（合成事件，非真机）",
      touch.focused === true && touch.kb === false, touch);

    /* ---------- 键盘阶段：先把指针移出牌区，杜绝 :hover 上移 ---------- */
    await moveMouse(683, 150);

    /* ---------- 4. Shift+Tab 键盘进入：第一张牌蓝框、只描边不上移 ---------- */
    await E("document.getElementById('btnHint').focus()");
    const back4 = await tabBackToBox();
    let s4 = JSON.parse(await focusState());
    // 冻结过渡后无变换的计算值是 "none"；兼容 matrix 恒等形式
    const identity = (m) => m === "none" ||
      /matrix\(1,\s*0,\s*0,\s*1,\s*0(?:px)?,\s*0(?:px)?\)/.test(m || "");
    check("[Tab] Shift+Tab 已回到手牌容器", back4, s4.activeId);
    check("[Tab] 键盘切入显示焦点牌（首张）",
      s4.activeIsBox && s4.focusVisible === true && s4.nKb === 1 && s4.kbId === ids[0], s4);
    check("[Tab] 焦点牌无 translateY（只描边不上移）", identity(s4.transform), s4.transform);
    check("[Tab] 焦点描边为蓝色", (s4.boxShadow || "").indexOf("143, 208, 255") >= 0, s4.boxShadow);
    await cdp.screenshot(path.join(SHOT, "2-Tab焦点只描边.png"));

    /* ---------- 5. 方向键移动焦点 ---------- */
    await keyRaw("ArrowRight", "ArrowRight", Right);
    await sleep(60);
    let s5a = JSON.parse(await focusState());
    check("[→] 焦点右移一张、仍不上移",
      s5a.kbId === ids[1] && identity(s5a.transform), s5a);
    await keyRaw("ArrowRight", "ArrowRight", Right);
    await sleep(60);
    let s5b = JSON.parse(await focusState());
    check("[→] 焦点继续右移", s5b.kbId === ids[2], s5b);
    await keyRaw("ArrowLeft", "ArrowLeft", Left);
    await sleep(60);
    let s5c = JSON.parse(await focusState());
    check("[←] 焦点左移一张", s5c.kbId === ids[1], s5c);
    // 边界：继续向左不越界
    await keyRaw("ArrowLeft", "ArrowLeft", Left);
    await keyRaw("ArrowLeft", "ArrowLeft", Left);
    let s5d = JSON.parse(await focusState());
    check("[←] 到首张后继续向左不越界", s5d.kbId === ids[0], s5d);
    await keyRaw("ArrowRight", "ArrowRight", Right); // → ids[1]
    await keyRaw("ArrowRight", "ArrowRight", Right); // → ids[2]
    await cdp.screenshot(path.join(SHOT, "3-方向键焦点.png"));

    /* ---------- 6. 空格选牌：金框+上移，蓝环仍标示焦点 ---------- */
    // 此刻焦点牌 ids[2] 在第 1 节被鼠标选中；先取消再重选，完整走一遍键盘切换
    const before = JSON.parse(await focusState());
    if (before.selected) await keySpace();
    await sleep(60);
    const mid = JSON.parse(await focusState());
    check("[Space] 前置：焦点牌已取消鼠标选中", mid.selected === false, { before, mid });
    await keySpace();
    await sleep(80);
    let s6 = JSON.parse(await focusState());
    check("[Space] 空格选中焦点牌", s6.selected === true && s6.nSelected === 1, s6);
    check("[Space] 已选牌保持 -22px 上移",
      /matrix\(1,\s*0,\s*0,\s*1,\s*0,\s*-22\)/.test(s6.transform), s6.transform);
    check("[Space] 已选牌金框保留（金色描边）",
      s6.boxShadow.indexOf("255, 217, 104") >= 0, s6.boxShadow);
    check("[Space] 焦点蓝环仍在（金框外套蓝环）",
      s6.boxShadow.indexOf("143, 208, 255") >= 0, s6.boxShadow);
    await cdp.screenshot(path.join(SHOT, "4-空格选中金框上移.png"));
    await keySpace(); // 再按一次取消
    await sleep(80);
    let s6b = JSON.parse(await focusState());
    check("[Space] 再按取消、回到只描边不上移",
      s6b.selected === false && identity(s6b.transform) && s6b.nSelected === 0, s6b);

    /* ---------- 7. 键盘激活理牌：重绘不偷焦点、焦点按数字位置保留、不冒首张 ---------- */
    // 当前 kbIndex=2（ids[2]）。键盘 Tab 到理牌钮并回车激活，全程无 pointerdown
    const kBefore = JSON.parse(await focusState());
    check("[rerender] 前置：焦点在非首张", kBefore.nKb === 1 && kBefore.kbId === ids[2], kBefore);
    await tabTo("btnOrganize");
    await keyEnter();
    await sleep(180); // renderHand 的 rAF 已完成
    let s7btn = JSON.parse(await focusState());
    const orgOrder = await orderIds();
    check("[rerender] 理牌重绘瞬间焦点在按钮上：手牌区无蓝框（不冒首张）",
      s7btn.activeId === "btnOrganize" && s7btn.nKb === 0, s7btn);
    await tabBackToBox();
    await sleep(80);
    let s7 = JSON.parse(await focusState());
    check("[rerender] 键盘回到手牌：蓝框恢复且保留在同一数字位置（非首张）",
      s7.nKb === 1 && s7.kbId === orgOrder[2] && s7.kbId !== orgOrder[0],
      { s7, orgOrder: orgOrder.slice(0, 4) });
    // 再用键盘切回原序
    await tabTo("btnOrganize");
    await keyEnter();
    await sleep(180);
    await tabBackToBox();
    await sleep(80);
    let s7b = JSON.parse(await focusState());
    const backOrder = await orderIds();
    check("[rerender] 切回原序后焦点仍在原牌（数字位置 2）",
      s7b.nKb === 1 && s7b.kbId === ids[2] && backOrder.join() === ids.join(),
      { s7b });

    /* ---------- 8. 空格选中+回车出牌：真实出牌；出牌后蓝框随选择集清空、不冒首张 ---------- */
    let s8pre = JSON.parse(await focusState());
    if (!s8pre.selected) { await keySpace(); await sleep(80); s8pre = JSON.parse(await focusState()); }
    check("[Enter] 前置：当前焦点牌已选中", s8pre.selected === true && s8pre.kbId === ids[2], s8pre);
    const cnt0 = await E("document.querySelectorAll('#handCards .card').length");
    await keyEnter();
    // 真实出牌：手牌 DOM 立即少一张（人类出牌是同步 act+renderAll）
    await waitUntil(
      `document.querySelectorAll('#handCards .card').length===${cnt0 - 1}`, 6000, 60);
    let s8 = JSON.parse(await focusState());
    const ids3 = await orderIds();
    check("[Enter] 回车真实出牌（焦点牌离开手牌）",
      ids3.length === ids.length - 1 && ids3.indexOf(ids[2]) < 0, { cnt0 });
    check("[Enter] 出牌后焦点会话随选择集一起清空，不自动冒出首张蓝框",
      s8.activeIsBox && s8.nKb === 0, s8);
    // 等回人类回合（快档 AI 依次跟牌），随后方向键才有效
    await waitUntil(
      "document.getElementById('selfStatus').classList.contains('is-turn')", 10000, 150);
    await sleep(150);
    let s8b = JSON.parse(await focusState());
    check("[Enter] AI 跟牌的多轮重绘后仍不冒首张蓝框",
      s8b.activeIsBox && s8b.nKb === 0, s8b);

    /* ---------- 9. 鼠标再点→方向键：蓝框可重新出现且按序移动 ---------- */
    await clickCardTrust(1);
    await sleep(100);
    let s9a = JSON.parse(await focusState());
    check("[mouse→key] 鼠标点击后焦点仍在手牌区但无蓝框",
      s9a.activeIsBox && s9a.nKb === 0, s9a);
    const idsNow = await orderIds();
    await keyRaw("ArrowRight", "ArrowRight", Right);
    await sleep(80);
    let s9b = JSON.parse(await focusState());
    const pos = idsNow.indexOf(s9b.kbId);
    check("[mouse→key] 再按方向键蓝框出现（焦点位置有效）",
      s9b.nKb === 1 && pos >= 0, s9b);
    await keyRaw("ArrowRight", "ArrowRight", Right);
    await sleep(60);
    let s9c = JSON.parse(await focusState());
    check("[mouse→key] 继续右键焦点 +1",
      idsNow.indexOf(s9c.kbId) === pos + 1, { pos, s9c });
    await keyRaw("ArrowLeft", "ArrowLeft", Left);
    await sleep(60);
    let s9d = JSON.parse(await focusState());
    check("[mouse→key] 左键焦点 -1 回到原位",
      idsNow.indexOf(s9d.kbId) === pos, s9d);
    await cdp.screenshot(path.join(SHOT, "5-鼠标后方向键恢复焦点.png"));

    /* ---------- 10. 无异常 ---------- */
    const errs = Number(await E("(window.__errs=window.__errs||[]).length"));
    check("[errors] 全程无未捕获异常", errs === 0, await E("JSON.stringify(window.__errs.slice(0,5))"));

    console.log(`\n${passN}/${report.checks.length} 通过`);
    report.pass = passN; report.total = report.checks.length;
    fs.writeFileSync(path.join(__dirname, "..", "v1.4.0-fx-evidence", "focus-checks.json"),
      JSON.stringify(report, null, 2) + "\n");
    process.exitCode = report.checks.every((c) => c.ok) ? 0 : 1;
  } finally {
    await cdp.shutdown();
    await cdp.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
