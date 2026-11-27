/* ====== v1.4.0 特效短录屏（CDP Page.screencast，非真机） ======
 * 用真实引擎夹具，录制人类真实点击出牌后的完整动画：
 *   - 四王炸（jokers，含进入/皇冠/双环/粒子/收尾全周期）
 *   - 五张配牌炸弹（bomb5-wild）
 * 输出：shots-record/<name>-%03d.png、<name>.gif、<name>.mp4
 * 用法: node test/browser/fx-record.cjs
 */
const path = require("path");
const fs = require("fs");
const { execSync } = require("child_process");
const { launch } = require(path.join(__dirname, "cdp.cjs"));

const ROOT = path.join(__dirname, "..", "..");
const FIX = path.join(__dirname, "..", "v1.4.0-fx-evidence", "fixtures");
const OUT = path.join(__dirname, "..", "v1.4.0-fx-evidence", "shots-record");
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = "file://" + path.join(ROOT, "index.html");
const load = (n) => fs.readFileSync(path.join(FIX, n), "utf8");

async function recordOne(cdp, name) {
  const dir = path.join(OUT, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f));

  const st = load(name + ".json"), meta = load(name + ".meta.json");
  await cdp.send("Page.navigate", { url: URL });
  await sleep(350);
  await cdp.eval(`localStorage.removeItem("gd-save-v3");
    localStorage.setItem("gd-practice-v1", ${JSON.stringify(st)});
    localStorage.setItem("gd-settings-v1", ${JSON.stringify(JSON.stringify(
      { difficulty: "normal", autoStrategy: "hard", sound: false, volume: 0.6,
        speed: "std", fx: "full", reduceMotion: false }))});
    location.reload();`);
  await sleep(400);
  await cdp.click("#btnPractice");await cdp.click("#btnConfirmYes");
  await sleep(300);

  const ids = JSON.parse(meta).human.ids;
  const nPick = Number(await cdp.eval(`(()=>{
    const pick=(ids)=>{for(const id of ids){const el=document.querySelector('#handCards [data-id="'+id+'"]');
      el.scrollIntoView({inline:'center'});
      const r=el.getBoundingClientRect(); const x=r.left+r.width/2,y=r.top+r.height/2;
      el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'mouse',button:0,clientX:x,clientY:y}));
      document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerType:'mouse',button:0,clientX:x,clientY:y}));}};
    pick(${JSON.stringify(ids)});
    return document.querySelectorAll('#handCards .selected').length;
  })()`));
  if (nPick !== ids.length) throw new Error(name + " 点选失败 " + nPick);

  // screencast：真实时间帧（headless 合成渲染，非真机性能）
  const frames = [];
  const handler = (m) => {
    if (m.method === "Page.screencastFrame") {
      const { data, sessionId, metadata } = m.params;
      frames.push({ data, ts: metadata.timestamp });
      cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    }
  };
  cdp.ws.addEventListener("message", (ev) => handler(JSON.parse(ev.data)));
  await cdp.send("Page.startScreencast", { format: "png", quality: 100, everyNth: 1 });
  await cdp.click("#btnPlay");
  await sleep(name === "jokers" ? 1500 : 1200);
  await cdp.send("Page.stopScreencast");
  cdp.ws.removeEventListener("message", () => {}); // 匿名监听无法精确摘除，进程级可接受

  frames.forEach((f, i) =>
    fs.writeFileSync(path.join(dir, `f${String(i).padStart(3, "0")}.png`),
      Buffer.from(f.data, "base64")));
  console.log(`✓ ${name}: ${frames.length} 帧`);

  // 接触表（6 列），便于逐帧目检进入→爆发→收尾（纯 ffmpeg，不依赖 ImageMagick）
  const rows = Math.ceil(frames.length / 6);
  execSync(`cd ${dir} && ffmpeg -y -framerate 10 -i f%03d.png -frames:v 1 ` +
    `-filter_complex "scale=455:-1,tile=6x${rows}" -an contact.png`,
    { stdio: "ignore" });
  // GIF（固定 10fps）+ mp4
  execSync(`cd ${dir} && ffmpeg -y -framerate 10 -i f%03d.png -vf scale=683:-1:flags=lanczos,palettegen -y palette.png`,
    { stdio: "ignore" });
  execSync(`cd ${dir} && ffmpeg -y -framerate 10 -i f%03d.png -i palette.png -lavfi paletteuse -loop 0 ${name}.gif`,
    { stdio: "ignore" });
  execSync(`cd ${dir} && ffmpeg -y -framerate 10 -i f%03d.png -pix_fmt yuv420p -crf 34 ${name}.mp4`,
    { stdio: "ignore" });
  console.log(`  → ${path.relative(ROOT, dir)}/{contact.png,${name}.gif,${name}.mp4}`);
}

(async () => {
  const cdp = await launch("about:blank", { width: 1366, height: 768 });
  try {
    await recordOne(cdp, "jokers");
    await recordOne(cdp, "bomb5-wild");
  } finally {
    await cdp.shutdown();
    await cdp.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
