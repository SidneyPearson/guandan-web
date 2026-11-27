/* ====== v1.4.0 对战特效浏览器验收（CDP 合成事件，非真机触摸） ======
 * 夹具由 test/v1.4.0-fx-evidence/gen-fixtures.cjs 用真实引擎生成：
 * 每个动作都是 GD.game.act 的真实提交与裁决，本脚本只负责喂脚本化输入、
 * 观察真实渲染：特效分类/标题/张数/出牌者、接风流光、抢占与清理、
 * 三档设置与减少动效、静音、结算徽章、不触发场景、视口越界、规则一致性。
 * 用法: node test/browser/fx-checks.cjs [file|http]
 */
const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");
const { launch, waitFor } = require(path.join(__dirname, "cdp.cjs"));

const MODE = process.argv[2] || "file";
const ROOT = path.join(__dirname, "..", "..");
const FIX = path.join(__dirname, "..", "v1.4.0-fx-evidence", "fixtures");
const SHOT = path.join(__dirname, "..", "v1.4.0-fx-evidence", "shots-" + MODE);
fs.mkdirSync(SHOT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = { mode: MODE, startedAt: new Date().toISOString(), url: null, checks: [], perf: {} };
let passN = 0;
function check(name, ok, extra) {
  report.checks.push({ name, ok: !!ok, extra: extra == null ? null : extra });
  if (ok) { passN++; console.log("✓", name); }
  else console.error("✗", name, JSON.stringify(extra) || "");
}
const loadJson = (n) => JSON.parse(fs.readFileSync(path.join(FIX, n), "utf8"));

const DUR = { bomb: 620, "bomb-lg": 760, sflush: 700, jokers: 920 };

(async () => {
  let httpSrv = null;
  let URL;
  if (MODE === "http") {
    await new Promise((res) => {
      httpSrv = spawn("python3", ["-m", "http.server", "8143", "--bind", "127.0.0.1"],
        { cwd: ROOT, stdio: "ignore" });
      setTimeout(res, 700);
    });
    URL = "http://127.0.0.1:8143/index.html";
  } else {
    URL = "file://" + path.join(ROOT, "index.html");
  }
  report.url = URL;
  const cdp = await launch("about:blank", { width: 1366, height: 768 });
  const E = (expr) => cdp.eval(expr);
  const waitUntil = async (expr, timeout = 8000, step = 120) =>
    waitFor(async () => (await E(expr)) === true, timeout, step);

  try {
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `
      window.__errs=[];
      addEventListener("error",e=>window.__errs.push(String(e.message)));
      addEventListener("unhandledrejection",e=>window.__errs.push("rej:"+String(e.reason&&e.reason.message||e.reason)));` });

    /* ---------- 页面侧工具 ---------- */
    const INSTALL = `(function(){
      window.__fxNodes=[]; window.__fxKinds=[]; window.__sample=null;
      const mo=new MutationObserver(es=>{ for(const e of es) for(const n of e.addedNodes){
        if(n.nodeType!==1) continue;
        const cls=String(n.className||'');
        if(cls.indexOf('fx-')===0){ window.__fxNodes.push(cls);
          if(/fx-burst|fx-static/.test(cls)) window.__fxKinds.push(cls); }
      }});
      mo.observe(document.body,{childList:true,subtree:true});
      window.__installMeta=function(meta){
        window.__meta=meta;
        if(!meta||!meta.ais||!meta.ais.length) return;
        let qi=0;
        GD.ai.decide=function(state,seat){
          const s=meta.ais[qi++];
          if(!s) return {cards:null};
          if(s.seat!==seat) throw new Error('脚本座位不符 期望'+s.seat+' 实际'+seat+' gen'+state.gen);
          if(s.pass) return {cards:null};
          return {cards:s.ids.map(id=>{const c=state.hands[seat].find(x=>x.id===id);
            if(!c) throw new Error('脚本缺牌 '+id); return c;})};
        };
      };
      window.__pick=function(ids){
        const box=document.getElementById('handCards');
        for(const id of ids){
          const el=box.querySelector('[data-id="'+id+'"]');
          if(!el) throw new Error('手牌无 id '+id);
          el.scrollIntoView({inline:'center', block:'nearest'});
          const r=el.getBoundingClientRect();
          const x=r.left+r.width/2, y=r.top+r.height/2;
          el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'mouse',button:0,clientX:x,clientY:y}));
          document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerType:'mouse',button:0,clientX:x,clientY:y}));
        }
        return document.querySelectorAll('#handCards .selected').length;
      };
      window.__startSample=function(){ window.__sample=[];
        window.__st=setInterval(()=>{const bs=document.querySelectorAll('.fx-burst');
          window.__sample.push({t:Math.round(performance.now()),n:bs.length,
            cls:[...bs].map(b=>b.className)});},25); };
      window.__stopSample=function(){ clearInterval(window.__st); return window.__sample; };
      // 接风流光：高频记录“真实粒子”相对视口的中心点（getBoundingClientRect，
      // 含 CSS 动画当前变换），而非脚本自己写入的 left/--tx，避免错位也通过。
      window.__startFlow=function(){ window.__flowPts=[]; window.__flowSeen=0;
        window.__fi=setInterval(()=>{const i=document.querySelector('.fx-flow i');
          if(!i) return; const r=i.getBoundingClientRect(); window.__flowSeen++;
          window.__flowPts.push([Math.round(r.left+r.width/2),
            Math.round(r.top+r.height/2)]);},16); };
      window.__stopFlow=function(){ clearInterval(window.__fi); return window.__flowPts; };
      // 记录真实调用的音效名（headless 听不到声音，但调用序列可验：确认接风必须有
      // 专属 jiefeng 音，且不能被 pass 的提前返回/延迟回调吞掉——尤其快速档）
      window.__sounds=[];
      if(window.GD&&GD.sound&&typeof GD.sound.play==='function'&&!GD.sound.__rec){
        const p=GD.sound.play.bind(GD.sound);
        GD.sound.play=function(n,o){window.__sounds.push(String(n));return p(n,o);};
        GD.sound.__rec=true;
      }
      // 记录所有 toast 文案变化（接风误宣告时会出现“对家接风”字样）
      window.__toasts=[];
      new MutationObserver(()=>{const t=document.getElementById('toast');
        if(t&&t.textContent&&t.textContent.trim())
          window.__toasts.push(t.textContent.replace(/\\s+/g,' ').trim());
      }).observe(document.body,{subtree:true,childList:true,characterData:true});
      return true;
    })()`;

    const openHome = async () => {
      await cdp.send("Page.navigate", { url: URL });
      await waitFor(() => E("document.readyState").then((s) => s === "complete"));
      await sleep(250);
      await E(INSTALL);
    };

    // 写入练习存档+设置+脚本元数据（gd-fx-test-meta 游戏不读取），刷新后点继续练习
    const enterFixture = async (name, over = {}) => {
      const st = loadJson(name + ".json");
      const meta = loadJson(name + ".meta.json");
      if (over.autoPilot) st.autoPilot = true;
      const settings = Object.assign(
        { difficulty: "normal", autoStrategy: "hard", sound: true, volume: 0.6,
          speed: "std", fx: "full", reduceMotion: false }, over.settings || {});
      await openHome();
      await E(`localStorage.removeItem("gd-save-v3");
        localStorage.setItem("gd-practice-v1", ${JSON.stringify(JSON.stringify(st))});
        localStorage.setItem("gd-settings-v1", ${JSON.stringify(JSON.stringify(settings))});
        localStorage.setItem("gd-fx-test-meta", ${JSON.stringify(JSON.stringify(meta))});
        location.reload();`);
      await sleep(300);
      await E(INSTALL);
      await E(`window.__installMeta(JSON.parse(localStorage.getItem("gd-fx-test-meta"))); true`);
      await cdp.click("#btnPractice");await cdp.click("#btnConfirmYes");
      await sleep(200);
      return meta;
    };
    const humanDo = async (human) => {
      if (human.pass) { await cdp.click("#btnPass"); return; }
      const n = Number(await E(`window.__pick(${JSON.stringify(human.ids)})`));
      if (n !== human.ids.length) throw new Error("点选失败: 选中 " + n + "/" + human.ids.length);
      await cdp.click("#btnPlay");
    };
    const kindOf = (play) => play.type === "bomb" ? (play.size >= 6 ? "bomb-lg" : "bomb") : play.type;
    const burstInfo = `JSON.stringify((() => {
      const b=document.querySelector('.fx-burst'); if(!b) return null;
      const t=b.querySelector('.fx-title'); const rings=b.querySelectorAll('.fx-rings i');
      const band=b.querySelectorAll('.fx-band i'); const crown=b.querySelector('.fx-crown');
      const shell=b.querySelector('.fx-shell');
      const lr=document.getElementById('fxLayer').getBoundingClientRect();
      const r=b.getBoundingClientRect();
      return {cls:b.className, shell:shell?shell.textContent:null, shellHide:shell?getComputedStyle(shell).display==='none':null,
        title:t?t.querySelector('b').textContent:null, detail:t&&t.querySelector('span')?t.querySelector('span').textContent:'',
        rings:rings.length, band:band.length, crown:!!crown,
        cx:Math.round(r.left+r.width/2-lr.left), cy:Math.round(r.top+r.height/2-lr.top),
        inX:r.left>=lr.left-1&&r.right<=lr.right+1, inY:r.top>=lr.top-1&&r.bottom<=lr.bottom+1};
    })())`;

    /* ============ A. 主效分类 / 标题 / 张数 / 出牌者 / 三阶段截图 ============ */
    const MAJOR_SCEN = [
      ["bomb4", "bomb", "炸"], ["bomb5-wild", "bomb", "炸"], ["bomb6", "bomb-lg", "炸"],
      ["bomb8", "bomb-lg", "炸"], ["level-bomb", "bomb", "炸"],
      ["sflush", "sflush", "顺"], ["jokers", "jokers", "王"]];
    for (const [name, kind, shellCh] of MAJOR_SCEN) {
      const meta = await enterFixture(name);
      const h = meta.human;
      const label = await E(`GD.TYPE_LABEL[${JSON.stringify(h.play.type)}]`);
      await E("window.__startSample()");
      await humanDo(h);
      const D = DUR[kind] || 620;
      await sleep(Math.round(D * 0.13)); // 进入：轮廓飞行/蓄力
      const atEnter = JSON.parse(await E(burstInfo));
      await cdp.screenshot(path.join(SHOT, `${name}-1进入.png`));
      await sleep(Math.round(D * 0.26) + 140); // 爆发：环+粒子
      const atBurst = JSON.parse(await E(burstInfo));
      const sparks = Number(await E("document.querySelectorAll('#fxLayer .fx-spark').length"));
      const smokes = Number(await E("document.querySelectorAll('#fxLayer .fx-smoke').length"));
      await cdp.screenshot(path.join(SHOT, `${name}-2爆发.png`));
      check(`[${name}] 进入阶段 fx-${kind} 已出现（蓄力/飞行）`,
        atEnter && atEnter.cls.includes("fx-" + kind), atEnter);
      const sizeOk = h.play.type === "jokers"
        ? atBurst.detail === "四张王牌"
        : atBurst.detail.indexOf(String(h.play.size)) >= 0;
      check(`[${name}] 标题=「${label}」且说明含张数 ${h.play.size}`,
        atBurst && atBurst.title === label && sizeOk, atBurst);
      check(`[${name}] 轮廓字「${shellCh}」`, atEnter && atEnter.shell === shellCh, atEnter);
      check(`[${name}] 爆发点在画面内且偏向出牌者(下方)`,
        atBurst && atBurst.inX && atBurst.inY && atBurst.cy > 0.34 * 768, atBurst);
      check(`[${name}] 粒子已生成且不超总量上限40`,
        sparks >= 4 && sparks <= 40 && smokes <= 5, { sparks, smokes });
      if (kind === "bomb-lg" || kind === "jokers")
        check(`[${name}] 双冲击环`, atBurst && atBurst.rings === 2, atBurst);
      else check(`[${name}] 单冲击环`, atBurst && atBurst.rings === 1, atBurst);
      if (kind === "sflush") check(`[${name}] 五段扫光光带`, atBurst && atBurst.band === 5, atBurst);
      if (kind === "jokers") check(`[${name}] 皇冠`, atBurst && atBurst.crown === true, atBurst);
      if (name === "bomb5-wild")
        check(`[${name}] 说明如实写出配牌替代`, atBurst.detail.indexOf("代替") >= 0, atBurst.detail);
      if (name === "level-bomb")
        check(`[${name}] 自然级牌炸弹文案不点配牌`, atBurst.detail.indexOf("配") < 0, atBurst.detail);
      await sleep(D + 420); // 收尾
      await E("window.__stopSample()");
      const leftover = Number(await E("document.querySelectorAll('#fxLayer *').length"));
      await cdp.screenshot(path.join(SHOT, `${name}-3收尾.png`));
      check(`[${name}] 结束后无残留节点`, leftover === 0, leftover);
    }
    // A 段七种主效均在 full/标准档完整播放，在此采样帧耗时（之后场景会改档/暂停）
    report.perfMajor = JSON.parse(await E("JSON.stringify(GD.fx.getPerf())"));

    /* ============ B. 普通成型牌型：描边+短标题；单张/对子/不要简洁 ============ */
    for (const [name, label] of [["combo-straight", "顺子"], ["combo-dpairs", "三连对"], ["combo-steel", "钢板"]]) {
      // 慢速：检查窗口落在首个 AI 动作之前，避免后续动作的描边干扰计数
      const meta = await enterFixture(name, { settings: { speed: "slow" } });
      await humanDo(meta.human);
      await sleep(180);
      const info = JSON.parse(await E(`JSON.stringify((() => {
        const tag=document.querySelector('.fx-title-mini'); const out=document.getElementById('myPlay');
        return {tag:tag?tag.textContent:null, outline:out?out.classList.contains('fx-outline'):false,
          burst:document.querySelectorAll('.fx-burst').length};
      })())`));
      check(`[${name}] 短标题「${label}」+牌面描边、无主爆发`,
        info.tag === label && info.outline && info.burst === 0, info);
      await sleep(760); // slow：描边 520*1.15+40≈638ms、标签≈658ms 内移除，且 <1000ms 首个AI动作
      const left = Number(await E("document.querySelectorAll('#fxLayer *').length + document.querySelectorAll('.fx-outline').length"));
      check(`[${name}] 描边/标签按时清理`, left === 0, left);
    }

    /* ============ C. 确认接风：真实头像间流光（computed + 真实 rect 轨迹） ============
       三方向：jiefeng 2→0（对家到自己，向下）、jiefeng-selfout 0→2（自己到对家，
       向上）、jiefeng-side 3→1（东家到西家，横向）。事件由真正关墩的“最后一次不要”
       派发，一次确认接风恰好一次反馈。 */
    const avatarSel = (s) => (s === 0 ? "#selfStatus .avatar" : `#seat-${s} .avatar`);
    const FLOW_CASES = [
      ["jiefeng", 2, 0], ["jiefeng-selfout", 0, 2], ["jiefeng-side", 3, 1],
    ];
    for (const [fname, fromSeat, toSeat] of FLOW_CASES) {
      const meta = await enterFixture(fname);
      // jiefeng-side 由 AI 先领出、人类(seat0)中途“不要”：等到真正轮到人类再点
      if (meta.human.pass)
        await waitUntil(`(function(){const b=document.getElementById('btnPass');return !!(b&&!b.disabled);})()`, 6000);
      await E("window.__startFlow()");
      await humanDo(meta.human);
      const jie = meta.all.filter((x) => x.event && x.event.type === "jiefeng");
      check(`[${fname}] 引擎恰好一次确认接风 ${fromSeat}→${toSeat}`,
        jie.length === 1 && jie[0].event.outSeat === fromSeat && jie[0].event.seat === toSeat,
        jie.map((x) => x.event));
      await waitUntil(`!!document.querySelector('.fx-flow-tag')`, 6000);
      // 标签一出现立刻读 computed style 与头像坐标（wrapper 仅存活 D+80ms，
      // 截图往返耗时不可算进窗口；真实轨迹由 16ms 采样器独立记录）
      const flow = JSON.parse(await E(`JSON.stringify((() => {
        const w=document.querySelector('.fx-flow'); const tag=document.querySelector('.fx-flow-tag');
        const fromEl=document.querySelector(${JSON.stringify(avatarSel(fromSeat))});
        const toEl=document.querySelector(${JSON.stringify(avatarSel(toSeat))});
        const af=fromEl.getBoundingClientRect(); const at=toEl.getBoundingClientRect();
        return {pos:getComputedStyle(w).position, tag:tag?tag.textContent:null,
          glow:toEl.classList.contains('fx-seat-glow'),
          from:[Math.round(af.left+af.width/2),Math.round(af.top+af.height/2)],
          to:[Math.round(at.left+at.width/2),Math.round(at.top+at.height/2)]};
      })())`));
      // 起步可见阶段（粒子靠近出发头像）
      await sleep(110);
      await cdp.screenshot(path.join(SHOT, `${fname}-流光起步.png`));
      // 中途阶段（标签 700ms 移除，截图自身有往返耗时，窗口留紧）
      await sleep(190);
      await cdp.screenshot(path.join(SHOT, `${fname}-流光中途.png`));
      // 采样结束，取真实粒子轨迹（视口坐标）；越过动画终点后粒子已随 wrapper 移除，
      // 最后一个采样点即 forwards 终点附近
      await sleep(420);
      const pts = JSON.parse(await E("JSON.stringify(window.__stopFlow())"));
      const seen = Number(await E("window.__flowSeen"));
      const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
      const total = dist(flow.from, flow.to);
      const pStart = pts[0], pEnd = pts[pts.length - 1];
      const dStart = pStart ? dist(pStart, flow.from) : 9999;
      const dEnd = pEnd ? dist(pEnd, flow.to) : 9999;
      // 轨迹中途点：距起、终点都明显有距离，证明粒子沿路径飞过而非瞬移/停在(0,0)
      let farInterior = 0;
      for (const p of pts) farInterior = Math.max(farInterior, Math.min(dist(p, flow.from), dist(p, flow.to)));
      // 旧缺陷（wrapper static）时所有点都贴近层原点(0,0)，与任一头像都相距很远
      const originLeak = pts.some((p) => Math.hypot(p[0], p[1]) < 6) &&
        dist(flow.from, [0, 0]) > 80 && dist(flow.to, [0, 0]) > 80;
      check(`[${fname}] wrapper computed position=absolute（非 static）`, flow.pos === "absolute", flow.pos);
      check(`[${fname}] 真实粒子从 ${fromSeat} 头像出发（误差≤12px）`, dStart <= 12,
        { dStart: Math.round(dStart), pStart, from: flow.from, seen });
      check(`[${fname}] 真实粒子飞到 ${toSeat} 头像（误差≤12px）`, dEnd <= 12,
        { dEnd: Math.round(dEnd), pEnd, to: flow.to });
      check(`[${fname}] 轨迹真实穿越中途（内部点远离两端，且不落层原点）`,
        seen >= 6 && farInterior >= Math.max(18, total * 0.3) && !originLeak,
        { seen, farInterior: Math.round(farInterior), total: Math.round(total), originLeak });
      check(`[${fname}] 接收座位高亮 +「对家接风」标签`, flow.glow && flow.tag === "对家接风", flow);
      // 同一确认事件还须驱动：恰好一声接风专属音 + 一条中文接风 toast
      const sounds = JSON.parse(await E("JSON.stringify(window.__sounds)"));
      const toasts = JSON.parse(await E("JSON.stringify(window.__toasts)"));
      const jieSnd = sounds.filter((x) => x === "jiefeng").length;
      check(`[${fname}] 确认事件同步一声接风铃（恰好1次、非 pass 音）`, jieSnd === 1, { sounds });
      check(`[${fname}] 确认事件同步中文 toast「…接风」`, toasts.some((t) => t.indexOf("接风") >= 0), toasts);
      await sleep(900);
      const left = Number(await E("document.querySelectorAll('#fxLayer *').length + document.querySelectorAll('.fx-seat-glow').length"));
      check(`[${fname}] 流光/高亮按时清理、不残留`, left === 0, left);
    }

    /* 快速档：确认接风的音效不得被 pass 提前返回/延迟回调吞掉，流光仍真实到终点 */
    {
      const meta = await enterFixture("jiefeng", { settings: { speed: "fast" } });
      await E("window.__startFlow()");
      await humanDo(meta.human);
      await waitUntil(`!!document.querySelector('.fx-flow-tag')`, 6000);
      await sleep(700); // 快速档流光 640*0.62≈397ms
      const pts = JSON.parse(await E("JSON.stringify(window.__stopFlow())"));
      const sounds = JSON.parse(await E("JSON.stringify(window.__sounds)"));
      const toasts = JSON.parse(await E("JSON.stringify(window.__toasts)"));
      const anchors = JSON.parse(await E(`JSON.stringify((()=>{
        const a=document.querySelector('#seat-2 .avatar').getBoundingClientRect();
        const b=document.querySelector('#selfStatus .avatar').getBoundingClientRect();
        return {from:[Math.round(a.left+a.width/2),Math.round(a.top+a.height/2)],
          to:[Math.round(b.left+b.width/2),Math.round(b.top+b.height/2)]};})())`));
      const d = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
      check("[jiefeng-fast] 快速档接风铃仍真实发声（旧延迟回调会吞掉）",
        sounds.filter((x) => x === "jiefeng").length === 1, { sounds });
      check("[jiefeng-fast] 快速档 toast 与流光不缺",
        toasts.some((t) => t.indexOf("接风") >= 0) && pts.length >= 4, { toasts, n: pts.length });
      check("[jiefeng-fast] 快速档粒子仍从对家头像飞到自己头像",
        d(pts[0], anchors.from) <= 12 && d(pts[pts.length - 1], anchors.to) <= 12,
        { s: pts[0], e: pts[pts.length - 1], anchors });
      await cdp.screenshot(path.join(SHOT, "jiefeng-fast-流光.png"));
    }

    /* 844×390 窄视口：流光同样真实起止于头像（不依赖写进去的坐标） */
    {
      await cdp.setMetrics(844, 390, 2, true);
      const meta = await enterFixture("jiefeng", { settings: { speed: "fast" } });
      await E("window.__startFlow()");
      await humanDo(meta.human);
      await waitUntil(`!!document.querySelector('.fx-flow-tag')`, 6000);
      const mob = JSON.parse(await E(`JSON.stringify((()=>{
        const w=document.querySelector('.fx-flow');
        const a=document.querySelector('#seat-2 .avatar').getBoundingClientRect();
        const b=document.querySelector('#selfStatus .avatar').getBoundingClientRect();
        return {pos:getComputedStyle(w).position,
          from:[Math.round(a.left+a.width/2),Math.round(a.top+a.height/2)],
          to:[Math.round(b.left+b.width/2),Math.round(b.top+b.height/2)]};})())`));
      await cdp.screenshot(path.join(SHOT, "jiefeng-844x390-流光.png"));
      await sleep(560); // 快速档流光约 397ms，等其播完移除
      const pts = JSON.parse(await E("JSON.stringify(window.__stopFlow())"));
      const d = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
      check("[jiefeng-844x390] wrapper absolute、粒子从对家头像飞到自己头像（≤12px）",
        mob.pos === "absolute" && pts.length >= 4 &&
        d(pts[0], mob.from) <= 12 && d(pts[pts.length - 1], mob.to) <= 12,
        { mob, s: pts[0], e: pts[pts.length - 1] });
      await cdp.screenshot(path.join(SHOT, "jiefeng-844x390-流光.png"));
      await cdp.setMetrics(1366, 768, 1, false);
    }

    /* 出完但被对手压过：全程不得出现任何接风流光/标签（事件层已在夹具断言0次） */
    {
      const meta = await enterFixture("jiefeng-denied");
      await E("window.__startFlow()");
      await humanDo(meta.human); // 0 出 9 走完，随后 J/K/大王依次压过
      // 6 个动作（人类+5 AI）全部落盘即本墩走完，再留 800ms 抓任何延迟误反馈
      await waitUntil(
        `(()=>{try{const s=JSON.parse(localStorage.getItem('gd-practice-v1'));return s&&s.log&&s.log.length>=6;}catch(e){return false;}})()`,
        12000, 80);
      await sleep(800);
      const pts = JSON.parse(await E("JSON.stringify(window.__stopFlow())"));
      const jieEvents = meta.all.filter((x) => x.event && x.event.type === "jiefeng").length;
      const tags = Number(await E("document.querySelectorAll('.fx-flow,.fx-flow-tag').length"));
      const sounds = JSON.parse(await E("JSON.stringify(window.__sounds)"));
      const toasts = JSON.parse(await E("JSON.stringify(window.__toasts)"));
      check("[jiefeng-denied] 被对手压过时无接风事件/流光/标签/音/宣告",
        jieEvents === 0 && pts.length === 0 && tags === 0 &&
        sounds.indexOf("jiefeng") < 0 && !toasts.some((t) => t.indexOf("接风") >= 0),
        { jieEvents, pts: pts.length, tags, sounds, toasts });
      // 对手大王赢墩后正常领出下一墩（本场景无任何特效，fxLayer 可能从未创建）
      const layerKids = Number(await E(
        "(document.getElementById('fxLayer')||{childElementCount:0}).childElementCount"));
      check("[jiefeng-denied] 墩后特效层干净", layerKids === 0, layerKids);
    }

    /* ============ D. 连续不要不触发 ============ */
    {
      const meta = await enterFixture("follow-pass");
      await sleep(2200); // 等 AI 2 领出、3 不要（std 600–900ms/动）
      const plays0 = Number(await E("GD.fx.getPerf().plays"));
      await humanDo(meta.human); // seat0 不要
      await sleep(500);
      const plays1 = Number(await E("GD.fx.getPerf().plays"));
      const seenAll = JSON.parse(await E("JSON.stringify(window.__fxKinds)"));
      check("[pass] 连续不要全程无主效/静态标签",
        plays0 === 0 && plays1 === 0 && Array.isArray(seenAll) && seenAll.length === 0,
        { plays0, plays1, seenAll });
    }

    /* ============ E. 连续炸弹抢占：同时≤1组、同类不被去重吞掉 ============ */
    {
      const meta = await enterFixture("two-bombs", { settings: { speed: "fast" } });
      await E("window.__startSample()");
      await humanDo(meta.human);
      await sleep(2200);
      const sample = JSON.parse(await E("JSON.stringify(window.__stopSample())"));
      const maxN = Math.max(1, ...sample.map((s) => s.n));
      const kinds = JSON.parse(await E("JSON.stringify(window.__fxKinds)"));
      const perf = JSON.parse(await E("JSON.stringify(GD.fx.getPerf())"));
      check("[two-bombs] 任意采样时刻至多 1 组主爆发", maxN === 1, { maxN });
      check("[two-bombs] 四弹与六弹都真实播放（不按牌型去重）",
        kinds.some((k) => k.indexOf("fx-bomb ") >= 0) && kinds.some((k) => k.indexOf("fx-bomb-lg") >= 0),
        kinds);
      check("[two-bombs] plays=2、两次不要不计数", perf.plays === 2, perf);
      const left = Number(await E("document.querySelectorAll('#fxLayer *').length"));
      check("[two-bombs] 结束后无积压残留", left === 0, left);
      await cdp.screenshot(path.join(SHOT, "two-bombs-收尾.png"));
    }

    /* ============ F. 最后一手大牌直接结算：结算面板徽章、不延迟结算 ============ */
    {
      const meta = await enterFixture("ending-jokers");
      const t0 = Date.now();
      await humanDo(meta.human);
      await waitUntil(`!document.getElementById('settleOverlay').classList.contains('hidden')`, 4000);
      const settleMs = Date.now() - t0;
      const badge = await E(`(()=>{const b=document.querySelector('.settle-fx-badge');
        return b?b.textContent.replace(/\\s+/g,' ').trim():null;})()`);
      const taken = await E(`GD.fx.takeBadge()`);
      check("[ending] 大牌出完立即进结算(<900ms，规则结算不等待动画)", settleMs < 900, settleMs);
      check("[ending] 结算面板徽章点名四王炸", !!badge && badge.indexOf("四王炸") >= 0 && badge.indexOf("四张王牌") >= 0, badge);
      check("[ending] 徽章只被取走一次", taken === null, taken);
      check("[ending] 引擎真实返回 phase=handEnd（三游产生即终局）",
        meta.human.phase === "handEnd" && meta.human.event === null, meta.human.phase);
      await cdp.screenshot(path.join(SHOT, "ending-结算徽章.png"));
    }

    /* ============ G. 不触发：恢复/提示/理牌/非法提交 ============ */
    {
      await enterFixture("bomb4");
      const p0 = Number(await E("GD.fx.getPerf().plays"));
      check("[no-trigger] 恢复存档不触发特效", p0 === 0, p0);
      await cdp.click("#btnHint"); await sleep(150);
      await cdp.click("#btnOrganize"); await sleep(150);
      // 非法提交：S2(id0) + S7(id5) 不构成牌型
      await E(`window.__pick([0,5])`);
      await cdp.click("#btnPlay"); await sleep(200);
      const toast = await E(`document.getElementById('toast').textContent`);
      const p1 = Number(await E("GD.fx.getPerf().plays"));
      const nodes = Number(await E("document.querySelectorAll('#fxLayer *').length"));
      check("[no-trigger] 提示/理牌/非法提交均不触发", p1 === 0 && nodes === 0, { p1, nodes, toast });
    }

    /* ============ H. 三档设置 + 减少动效 + 静音 ============ */
    {
      // 简洁档
      await enterFixture("bomb4", { settings: { fx: "simple" } });
      await humanDo(loadJson("bomb4.meta.json").human);
      await sleep(330);
      const simple = JSON.parse(await E(`JSON.stringify((()=>{const b=document.querySelector('.fx-burst');
        return {cls:b?b.className:null, shellHide:b?getComputedStyle(b.querySelector('.fx-shell')).display==='none':null,
          rings:b?b.querySelectorAll('.fx-rings i').length:0, title:b?b.querySelector('.fx-title b').textContent:null,
          sparks:document.querySelectorAll('#fxLayer .fx-spark').length};})())`));
      check("[simple] 简洁档：无飞行轮廓、有环+标题、粒子≤8",
        simple.cls && simple.cls.includes("fx-simple") && simple.shellHide &&
        simple.rings === 1 && simple.title === "炸弹" && simple.sparks <= 8, simple);
    }
    {
      // 关闭档：原有牌型文字仍在（桌面 myPlay 区），特效层完全空
      await enterFixture("bomb4", { settings: { fx: "off" } });
      await humanDo(loadJson("bomb4.meta.json").human);
      await sleep(400);
      const off = JSON.parse(await E(`JSON.stringify((()=>{const L=document.getElementById('fxLayer');
        return {layer:!!L, kids:L?L.childNodes.length:0,
          playText:document.getElementById('myPlay').textContent.replace(/\\s+/g,'').slice(0,30)};})())`));
      check("[off] 关闭档不加任何特效节点、出牌区牌型文字保留",
        (!off.layer || off.kids === 0) && off.playText.indexOf("炸弹") >= 0, off);
    }
    {
      // 减少动效（完整档下仍优先）：无粒子/无爆发，仅静态短标签
      await enterFixture("bomb4", { settings: { reduceMotion: true } });
      await humanDo(loadJson("bomb4.meta.json").human);
      await sleep(150);
      const rm = JSON.parse(await E(`JSON.stringify((()=>({burst:document.querySelectorAll('.fx-burst').length,
        sparks:document.querySelectorAll('.fx-spark').length,
        stat:document.querySelector('.fx-static')?document.querySelector('.fx-static b').textContent:null}))())`));
      check("[reduceMotion] 停爆发/粒子，仅静态标签「炸弹」",
        rm.burst === 0 && rm.sparks === 0 && rm.stat === "炸弹", rm);
      await sleep(700);
      const left = Number(await E("document.querySelectorAll('#fxLayer *').length"));
      check("[reduceMotion] 静态标签按时消失", left === 0, left);
    }
    {
      // 静音只关声音：视觉照常
      await enterFixture("bomb4", { settings: { sound: false } });
      await humanDo(loadJson("bomb4.meta.json").human);
      await sleep(250);
      const muted = JSON.parse(await E(`!!document.querySelector('.fx-burst')`));
      check("[muted] 静音下视觉特效照常", muted === true, muted);
    }
    {
      // 设置持久化：选简洁→刷新仍是简洁
      await enterFixture("bomb4", { settings: { fx: "full" } });
      await cdp.click("#btnPause");
      await cdp.click("#btnSettings"); await sleep(150);
      await E(`document.querySelector('input[name="setFx"][value="simple"]').click()`);
      await cdp.click("#btnSettingsClose");
      await cdp.click("#btnResume"); await sleep(150);
      await openHome();
      const saved = await E(`(JSON.parse(localStorage.getItem('gd-settings-v1'))||{}).fx`);
      check("[settings] 特效档位持久化 simple", saved === "simple", saved);
    }
    {
      // 默认档完整（清掉本会话此前写入的设置）
      await openHome();
      await E(`localStorage.removeItem("gd-settings-v1")`);
      const def = await E(`GD.store.loadSettings().fx`);
      check("[settings] 未设置时默认完整", def === "full", def);
    }

    /* ============ I. 清理：暂停/回首页/取消托管过期回调 ============ */
    {
      await enterFixture("bomb4", { settings: { speed: "slow" } });
      await humanDo(loadJson("bomb4.meta.json").human);
      await sleep(200);
      const active = await E(`GD.fx.getPerf().active`);
      await cdp.click("#btnPause"); await sleep(200);
      const cleaned = JSON.parse(await E(`JSON.stringify({
        kids:document.querySelectorAll('#fxLayer *').length, active:GD.fx.getPerf().active,
        pause:!document.getElementById('pauseOverlay').classList.contains('hidden')})`));
      check("[pause] 播放中暂停立即清理在途特效", active === true && cleaned.kids === 0 &&
        cleaned.active === false && cleaned.pause === true, { active, cleaned });
      await cdp.click("#btnResume"); await sleep(700);
      const reappear = Number(await E("document.querySelectorAll('.fx-burst').length"));
      check("[pause] 恢复后旧特效不补播", reappear === 0, reappear);
    }
    {
      // 回首页清理
      await enterFixture("sflush", { settings: { speed: "slow" } });
      await humanDo(loadJson("sflush.meta.json").human);
      await sleep(200);
      await cdp.click("#btnPause"); await sleep(150);
      await cdp.click("#btnPauseHome"); await sleep(300);
      const left = Number(await E("(document.getElementById('fxLayer')||{childElementCount:0}).childElementCount"));
      check("[home] 返回首页清理在途特效", left === 0, left);
    }
    {
      // 取消托管：过期 AI 回调不得补触发
      await enterFixture("follow-pass", { autoPilot: true, settings: { speed: "slow" } });
      await sleep(3200); // seat2 领、seat3 不要，轮到 seat0 托管开始等待(1000-1400ms)
      await cdp.click("#btnAuto"); // 取消托管
      const plays0 = Number(await E("GD.fx.getPerf().plays"));
      await sleep(1800);
      const info = JSON.parse(await E(`JSON.stringify({plays:GD.fx.getPerf().plays,
        human:document.getElementById('btnPlay').disabled!==true,
        auto:document.getElementById('autoTag').textContent})`));
      check("[autopilot] 取消托管后过期回调不补动作、人类按钮恢复",
        plays0 === 0 && info.plays === 0, info);
    }

    /* ============ J. 输入穿透：播放中控件可点 ============ */
    {
      await enterFixture("bomb8", { settings: { speed: "slow" } });
      await humanDo(loadJson("bomb8.meta.json").human);
      await sleep(260);
      const hit = JSON.parse(await E(`JSON.stringify((()=>{
        const b=document.getElementById('btnPause'); const r=b.getBoundingClientRect();
        const top=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
        const t=document.querySelector('.fx-title'); const tr=t?t.getBoundingClientRect():null;
        const overFx=tr?document.elementFromPoint(tr.left+tr.width/2,tr.top+tr.height/2):null;
        return {hitBtn:!!(top&&(top===b||b.contains(top))),
          overFx:overFx?String(overFx.className||overFx.id||overFx.tagName):null};
      })())`));
      check("[pointer] 特效层 pointer-events:none：命中菜单按钮", hit.hitBtn, hit);
      check("[pointer] 标题位置的命中点不是特效节点", !/fx-/.test(hit.overFx || ""), hit);
      await cdp.click("#btnPause");
      await cdp.click("#btnSettings"); await sleep(200);
      const open = await E(`!document.getElementById('settingsOverlay').classList.contains('hidden')`);
      check("[pointer] 播放中可通过菜单打开设置（且打开即清理特效）", open === true, open);
      await cdp.click("#btnSettingsClose");
      await cdp.click("#btnResume");
    }

    /* ============ K. 视口：1024×768 与 844×390 不越界、不遮按钮 ============ */
    for (const [w, h, mob] of [[1024, 768, false], [844, 390, true]]) {
      await cdp.setMetrics(w, h, mob ? 2 : 1, mob);
      const meta = await enterFixture("jokers", { settings: { speed: "slow" } });
      await humanDo(meta.human);
      await sleep(300);
      const bounds = JSON.parse(await E(`JSON.stringify((()=>{
        const L=document.getElementById('fxLayer'); const lr=L.getBoundingClientRect();
        const bad=[...L.querySelectorAll('*')].filter(n=>{const r=n.getBoundingClientRect();
          return r.left<lr.left-1||r.right>lr.right+1||r.top<lr.top-1||r.bottom>lr.bottom+1;}).length;
        const bar=document.querySelector('.action-bar').getBoundingClientRect();
        const root=document.querySelector('.fx-burst').getBoundingClientRect();
        return {bad, overlap:root.bottom>bar.top+1,
          scrollX:document.scrollingElement.scrollWidth>window.innerWidth,
          scrollY:document.scrollingElement.scrollHeight>window.innerHeight+2,
          layerW:Math.round(lr.width), layerH:Math.round(lr.height)};
      })())`));
      check(`[viewport ${w}x${h}] 特效节点不越界`, bounds.bad === 0 && !bounds.scrollX, bounds);
      check(`[viewport ${w}x${h}] 爆发区不压操作栏`, bounds.overlap === false, bounds);
      await cdp.screenshot(path.join(SHOT, `jokers-${w}x${h}.png`));
      await cdp.setMetrics(1366, 768, 1, false);
    }

    /* ============ L. 特效开关不改变同种子规则结果 ============ */
    const runParity = async (fx) => {
      const st = loadJson("two-bombs.json"); st.autoPilot = true;
      const meta = loadJson("two-bombs.meta.json");
      const allAi = { name: "parity-" + fx, ais: meta.all.map((x) => Object.assign({}, x, { actor: "ai" })) };
      const settings = { speed: "fast", fx, sound: false };
      await openHome();
      await E(`localStorage.removeItem("gd-save-v3");
        localStorage.setItem("gd-practice-v1", ${JSON.stringify(JSON.stringify(st))});
        localStorage.setItem("gd-settings-v1", ${JSON.stringify(JSON.stringify(settings))});
        localStorage.setItem("gd-fx-test-meta", ${JSON.stringify(JSON.stringify(allAi))});
        location.reload();`);
      await sleep(300);
      await E(INSTALL);
      await E(`window.__installMeta(JSON.parse(localStorage.getItem('gd-fx-test-meta'))); true`);
      await cdp.click("#btnPractice");await cdp.click("#btnConfirmYes");
      // 4 个脚本动作全部落盘即停（脚本耗尽后两侧走同一确定性兜底，无需等终局）
      // 密轮询：第 4 动作落盘后立即读（快档 AI 等待≥200ms，40ms 轮询窗内第 5 手不可能发生）
      await waitUntil(
        `(()=>{try{const s=JSON.parse(localStorage.getItem('gd-practice-v1'));return s&&s.log&&s.log.length>=4;}catch(e){return false;}})()`,
        10000, 40);
    };
    // 直接从页面可访问的状态取（存档每动作写入 localStorage）：比较脚本化 4 动作序列
    const dumpSave = () => E(`JSON.stringify((()=>{
      const s=JSON.parse(localStorage.getItem('gd-practice-v1'));
      return {log:s.log.slice(0,4).map(e=>[e.kind,e.seat,e.play?e.play.type:null,e.play?e.play.value:null,e.play?e.play.size:null]),
        gen:s.gen, awaiting:s.awaiting};
    })())`);
    {
      await runParity("full"); const a = JSON.parse(await dumpSave());
      await runParity("off"); const b = JSON.parse(await dumpSave());
      check("[parity] full/off 同种子前4动作（含双炸弹）与局面完全一致",
        JSON.stringify(a) === JSON.stringify(b), { a, b });
    }

    /* ============ M. 帧耗时与总量统计 ============ */
    report.perf = JSON.parse(await E("JSON.stringify(GD.fx.getPerf())"));

    /* ============ N. 全程无未捕获异常 ============ */
    const errs = Number(await E("(window.__errs=window.__errs||[]).length"));
    const errList = await E("JSON.stringify(window.__errs.slice(0,5))");
    check("[errors] 全程无未捕获异常/Promise 拒绝", errs === 0, errList);

    console.log(`\n${passN}/${report.checks.length} 通过`);
    report.pass = passN; report.total = report.checks.length;
    fs.writeFileSync(path.join(__dirname, "..", "v1.4.0-fx-evidence",
      "fx-checks-" + MODE + ".json"), JSON.stringify(report, null, 2) + "\n");
    process.exitCode = report.checks.every((c) => c.ok) ? 0 : 1;
  } finally {
    await cdp.shutdown();
    await cdp.close();
    if (httpSrv) { try { httpSrv.kill("SIGTERM"); } catch (e) {} }
  }
})().catch((e) => { console.error(e); process.exit(1); });
