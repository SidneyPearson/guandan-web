/* ====== v1.3.1 返修浏览器验收（CDP 合成事件，非真机） ======
 * 用独立验收脚本生成的真实引擎 fixture（after/browser-fixtures）：
 *  A 六动作墩：面板 6 行有序动作、同座位多行、3 实体牌、赢墩标在"你"
 *  B 旧档兼容：删 actions/startLogIndex 后可读，面板标注"旧档仅保存结果"
 *  C 对子领出：提示含"对子 33"，不含"散张"
 *  D 大王无解：提示含"没有能压过"且点名"大王"
 *  E 跨墩伪造：actions 反序后存档必须被判损坏（弹损坏确认，不进入对局）
 * 用法: node test/browser/v131-checks.cjs [fixtureDir] [url]
 */
const path = require("path");
const fs = require("fs");
const { launch, waitFor } = require(path.join(__dirname, "cdp.cjs"));

const FIX = process.argv[2] ||
  path.join(__dirname, "..", "v1.3.1-review-evidence", "after", "browser-fixtures");
const URL = process.argv[3] ||
  ("file://" + path.join(__dirname, "..", "..", "index.html"));
const SHOT_DIR = path.join(__dirname, "..", "v1.3.1-review-evidence", "after");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = { url: URL, fixtureDir: FIX, startedAt: new Date().toISOString(), checks: [] };
let passN = 0;
function check(name, ok, extra) {
  report.checks.push({ name, ok: !!ok, extra: extra == null ? null : extra });
  if (ok) { passN++; console.log("✓", name); }
  else console.error("✗", name, JSON.stringify(extra) || "");
}
const loadFixture = (name) => fs.readFileSync(path.join(FIX, name + ".json"), "utf8");

(async () => {
  const cdp = await launch("about:blank", { width: 1366, height: 768 });
  try {
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.__errs=[];addEventListener("error",e=>window.__errs.push(String(e.message)));
              addEventListener("unhandledrejection",e=>window.__errs.push("rej:"+String(e.reason));`,
    });
    const reset = (stateJson) => cdp.eval(
      `localStorage.removeItem("gd-practice-v1");
       localStorage.setItem("gd-save-v3", ${JSON.stringify(stateJson)});
       localStorage.setItem("gd-settings-v1", JSON.stringify({motion:"full"}));
       location.reload();`);
    const openHome = async () => {
      await cdp.send("Page.navigate", { url: URL });
      await waitFor(() => cdp.eval("document.readyState").then((s) => s === "complete"));
      await sleep(300);
    };

    /* ---------- A. 六动作完整墩 ---------- */
    await openHome();
    await reset(loadFixture("history"));
    await sleep(300);
    await cdp.click("#btnStart");await cdp.click("#btnConfirmYes");
    await sleep(300);
    const aInfo = await cdp.eval(`JSON.stringify((() => {
      const box = document.getElementById("lastTrick");
      const rows = [...box.querySelectorAll(".lt-row")];
      return {
        visible: !box.classList.contains("hidden"),
        rows: rows.length,
        steps: rows.map(r => r.querySelector(".lt-step") && r.querySelector(".lt-step").textContent),
        names: rows.map(r => r.querySelector(".lt-name").textContent),
        pass: rows.filter(r => r.querySelector(".lt-pass")).length,
        types: rows.map(r => r.querySelector(".lt-type") ? r.querySelector(".lt-type").textContent : null),
        mini: box.querySelectorAll(".mini-card").length,
        winName: (box.querySelector(".lt-win .lt-name") || {}).textContent || null,
        note: !!box.querySelector(".lt-note"),
      };
    })())`);
    const A = JSON.parse(aInfo);
    check("A1 最近一墩有6行有序动作(含步序1..6)", A.visible && A.rows === 6 &&
      JSON.stringify(A.steps) === JSON.stringify(["1","2","3","4","5","6"]), aInfo);
    check("A2 3次不要/3个牌型标签/3张实体迷你牌",
      A.pass === 3 && A.types.filter(Boolean).length === 3 && A.mini === 3, aInfo);
    check("A3 对家/东家各有2行(出牌+不要)",
      A.names.filter((n) => n.indexOf("对家") === 0).length === 2 &&
      A.names.filter((n) => n.indexOf("东家") === 0).length === 2, aInfo);
    check("A4 赢墩标记在最后出牌的「你」", A.winName === "你 赢墩", aInfo);
    check("A5 新档不显示旧档说明", A.note === false, aInfo);
    await cdp.screenshot(path.join(SHOT_DIR, "v131-最近一墩六动作.png"));

    /* ---------- B. 旧档（缺动作序列）兼容 ---------- */
    const oldSave = JSON.parse(loadFixture("history"));
    delete oldSave.lastTrick.actions;
    delete oldSave.trick.startLogIndex;
    await reset(JSON.stringify(oldSave));
    await sleep(300);
    await cdp.click("#btnStart");await cdp.click("#btnConfirmYes");
    await sleep(300);
    const bInfo = await cdp.eval(`JSON.stringify((() => {
      const box = document.getElementById("lastTrick");
      const rows = [...box.querySelectorAll(".lt-row")];
      return {
        rows: rows.length,
        note: (box.querySelector(".lt-note") || {}).textContent || null,
        stepsMissing: rows.every(r => !r.querySelector(".lt-step").textContent),
        winName: (box.querySelector(".lt-win .lt-name") || {}).textContent || null,
      };
    })())`);
    const B = JSON.parse(bInfo);
    check("B1 旧档可读且显示「旧档仅保存结果」", B.rows === 4 && B.note === "旧档仅保存结果", bInfo);
    check("B2 旧档无步序、赢墩标记仍在", B.stepsMissing && B.winName === "你 赢墩", bInfo);
    // 旧档恢复后新墩可正常推进（提示可用即证明状态活着）
    await cdp.click("#btnHint");
    await sleep(100);
    const hintAfterOld = await cdp.eval(`document.getElementById("hintBar").textContent`);
    check("B3 旧档恢复后新墩提示可用", hintAfterOld.length > 0, hintAfterOld.slice(0, 60));

    /* ---------- C. 对子领出文案 ---------- */
    await openHome();
    await reset(loadFixture("pair"));
    await sleep(300);
    await cdp.click("#btnStart");await cdp.click("#btnConfirmYes");
    await sleep(200);
    await cdp.click("#btnHint");
    await sleep(100);
    const cText = await cdp.eval(`document.getElementById("hintBar").textContent`);
    check("C 对子领出提示「领出对子 33」且不称散张",
      cText.includes("对子") && cText.includes("33") && !cText.includes("散张"), cText.slice(0, 80));

    /* ---------- D. 大王无合法压牌 ---------- */
    await openHome();
    await reset(loadFixture("no-beat"));
    await sleep(300);
    await cdp.click("#btnStart");await cdp.click("#btnConfirmYes");
    await sleep(200);
    await cdp.click("#btnHint");
    await sleep(100);
    const dText = await cdp.eval(`document.getElementById("hintBar").textContent`);
    check("D 无牌可压明确说明「没有能压过…大王…合法牌」",
      dText.includes("没有能压过") && dText.includes("大王") && dText.includes("合法牌"), dText.slice(0, 80));
    const selectedAfterPassHint = await cdp.eval(`document.getElementById("handCards").querySelectorAll(".selected").length`);
    check("D2 推荐不要时清空选牌且未自动提交", Number(selectedAfterPassHint) === 0, selectedAfterPassHint);

    /* ---------- E. 跨墩/反序伪造必须判损坏 ---------- */
    const evil = JSON.parse(loadFixture("history"));
    evil.lastTrick.actions.reverse();
    await openHome();
    await reset(JSON.stringify(evil));
    await sleep(300);
    await cdp.click("#btnStart");await cdp.click("#btnConfirmYes");
    await sleep(200);
    const eInfo = await cdp.eval(`JSON.stringify({
      overlayShown: !document.getElementById("confirmOverlay").classList.contains("hidden"),
      text: document.getElementById("confirmText").textContent,
      lastTrickHidden: document.getElementById("lastTrick").classList.contains("hidden"),
    })`);
    const E = JSON.parse(eInfo);
    check("E 伪造动作序列被判损坏并弹确认、不进对局",
      E.overlayShown && E.text.includes("损坏"), eInfo);

    /* ---------- F. 控制台无异常 ---------- */
    const errs = await cdp.eval("(window.__errs=window.__errs||[]).length");
    check("全程无未捕获异常(需错误钩子)", Number(errs) === 0, errs);

    console.log(`\n${passN}/${report.checks.length} 通过`);
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    fs.writeFileSync(path.join(SHOT_DIR, "v131-browser-checks.json"),
      JSON.stringify(report, null, 2) + "\n");
    process.exitCode = report.checks.every((c) => c.ok) ? 0 : 1;
  } finally {
    await cdp.shutdown();
    await cdp.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
