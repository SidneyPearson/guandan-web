'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { io } = require('socket.io-client');
const { createApp } = require('../../server/index.cjs');
const GD = require('../../server/runtime.cjs');
const { PROTOCOL } = require('../../js/online-view.js');
const { launch, waitFor } = require('./cdp.cjs');
const evidence = path.join(__dirname, '../online-evidence');
fs.mkdirSync(evidence, { recursive: true });
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gd-online-browser-'));
const app = createApp({ dataDir, turnMs: 120000, aiDelayMs: 100000 });
const peers = [], browsers = [];
async function screenshot(cdp, name) {
  await new Promise(resolve => setTimeout(resolve, 250));
  const result = await cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(evidence, name + '.png'), Buffer.from(result.data, 'base64'));
}
async function peer(base, code, mode) {
  const s = io(base, { transports: ['websocket'], forceNew: true }); peers.push(s);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('socket.io 连接超时')), 10000);
    s.once('connect', () => { clearTimeout(timer); resolve(); });
    s.once('connect_error', (e) => { clearTimeout(timer); reject(e); });
  });
  const send = data => s.timeout(5000).emitWithAck('request', { protocol: PROTOCOL, version: GD.VERSION, requestId: crypto.randomUUID(), ...data });
  assert.equal((await send({ kind: 'room:join', code, mode, nickname: '朋友' + peers.length })).ok, true);
  await send({ kind: 'room:ready' }); return { s, send };
}
(async () => {
  console.log('STEP 1/6 启动内置服务与桌面 Chrome');
  await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${app.server.address().port}`;
  // 固定视图：根路径会触发 environment.js 的自动视图检测/重定向，headless 下页面会话会挂住 CDP。
  // 用随机调试端口，避免复用上次异常退出残留的 Chrome 实例（其 HTTP 接口活着但页面会话已僵死）。
  const desktop = await launch(base + '/index.html?view=desktop', { width: 1366, height: 900 }); browsers.push(desktop);
  await waitFor(() => desktop.eval("!!GD.online && !!document.getElementById('onlineOverlay')"));
  assert.equal(await desktop.eval("document.getElementById('btnOnlinePublic').textContent.includes('线上对局')"), true);
  assert.equal(await desktop.eval("document.querySelectorAll('.home-panel > .btn.big').length"), 3);
  console.log('STEP 2/6 桌面首页 / 单按钮入口校验');
  await screenshot(desktop, 'desktop-home');
  await desktop.click('#btnOnlinePublic');
  await waitFor(() => desktop.eval("!document.getElementById('onlineOverlay').classList.contains('hidden')"));
  await desktop.click('#btnOnlineLan');
  await waitFor(() => desktop.eval("document.getElementById('onlineTitle').textContent === '同一 Wi-Fi'"));
  await waitFor(() => desktop.eval(`document.getElementById('onlineServer').value === ${JSON.stringify(base)}`));
  await desktop.eval("document.getElementById('onlineNickname').value='桌面房主'");
  await desktop.click('#btnOnlineCreate');
  await waitFor(() => desktop.eval('!!GD.online.room'));
  await desktop.click('.online-seat[data-seat="3"]');
  await waitFor(() => desktop.eval('GD.online.room.ownSeat === 3'));
  const code = await desktop.eval('GD.online.room.code');
  console.log('STEP 3/6 LAN 房间已建 code=' + code);
  const room = app.rooms.rooms.get('lan-' + code);
  for (let i = 0; i < 3; i++) await peer(base, code, 'lan');
  await desktop.click('#btnOnlineReady');
  await waitFor(() => desktop.eval("!document.getElementById('btnOnlineStart').disabled"));
  await screenshot(desktop, 'desktop-lobby');
  await desktop.click('#btnOnlineStart');
  await waitFor(() => desktop.eval('GD.online.inGame'));
  GD.game.beginHandPlay(room.state, 3); room.state.gen++; app.rooms.commit(room);
  await waitFor(() => desktop.eval('GD.online.snapshot.game.awaiting.seat === 0'));
  assert.equal(await desktop.eval("document.querySelectorAll('#handCards .card').length"), 27);
  assert.equal(await desktop.eval("document.getElementById('homeOverlay').classList.contains('hidden')"), true);
  // v1.25.17 起进桌有 0.95s 揭幕动画，clip-path/scale 期间点击坐标会偏，先等动画落定。
  await new Promise(resolve => setTimeout(resolve, 1200));
  const selected = await desktop.eval('GD.online.snapshot.game.hand[0].id');
  const cardRect = await desktop.rect(`#handCards .card[data-id="${selected}"]`);
  console.log('DEBUG cardRect=' + JSON.stringify(cardRect) + ' body=' + await desktop.eval('document.body.className'));
  await desktop.click(`#handCards .card[data-id="${selected}"]`);
  console.log('DEBUG playDisabled=' + await desktop.eval("document.getElementById('btnPlay').disabled"));
  await waitFor(() => desktop.eval("!document.getElementById('btnPlay').disabled"));
  await desktop.click('#btnPlay');
  await waitFor(() => desktop.eval('GD.online.snapshot.game.hand.length === 26'));
  assert.equal(room.state.hands[3].length, 26);
  assert.equal(GD.game.validateState(room.state), true);
  await screenshot(desktop, 'desktop-table');
  console.log('STEP 4/6 桌面出牌 / 菜单 / 重连 / 离线练习');
  await desktop.click('#btnPause');
  assert.equal(room.state.paused, false);
  assert.equal(await desktop.eval("document.getElementById('menuNote').textContent.includes('继续进行')"), true);
  await desktop.click('#btnResume');
  const savedHandId = room.state.handId;
  await desktop.send('Page.reload');
  await waitFor(() => desktop.eval('!!GD.online?.inGame && GD.online.connected'));
  assert.equal(await desktop.eval('GD.online.snapshot.game.handId'), savedHandId);
  assert.equal(await desktop.eval('GD.online.snapshot.game.hand.length'), 26);
  const beforeId = room.seats[3].socketId;
  app.io.sockets.sockets.get(beforeId).conn.close();
  await waitFor(() => room.seats[3].socketId && room.seats[3].socketId !== beforeId);
  await waitFor(() => desktop.eval('GD.online.connected && !GD.online.busy'));
  await desktop.eval('GD.online.leave()', true);
  await waitFor(() => desktop.eval("!document.getElementById('homeOverlay').classList.contains('hidden')"));
  assert.equal(await desktop.eval("document.body.classList.contains('online-game')"), false);
  await desktop.click('#btnPractice');
  await waitFor(() => desktop.eval("document.getElementById('homeOverlay').classList.contains('hidden')"));
  assert.equal(await desktop.eval("!!localStorage.getItem('gd-practice-v1')"), true);

  console.log('STEP 5/6 桌面端完成，启动手机 Chrome（public）');
  const mobile = await launch('about:blank', { width: 844, height: 390 }); browsers.push(mobile);
  const allowRequest = app.io.engine.opts.allowRequest;
  let initialConnectionRejected = false;
  app.io.engine.opts.allowRequest = (req, callback) => {
    if (!initialConnectionRejected) { initialConnectionRejected = true; callback(null, false); }
    else allowRequest(req, callback);
  };
  await mobile.send('Page.addScriptToEvaluateOnNewDocument', { source: "if(navigator.serviceWorker) navigator.serviceWorker.register=()=>Promise.reject(new Error('browser test: SW covered separately'));" });
  await mobile.send('Page.navigate', { url: base + '/mobile/index.html?view=mobile&online=public' });
  await waitFor(() => mobile.eval("!!GD.online && document.getElementById('onlineTitle').textContent === '线上对局'"));
  await mobile.eval("document.getElementById('onlineNickname').value='手机房主'");
  await mobile.click('#btnOnlineCreate');
  await waitFor(() => mobile.eval('!!GD.online.room'));
  assert.equal(initialConnectionRejected, true, 'public mode must recover after a transient startup failure');
  await screenshot(mobile, 'mobile-lobby');
  await mobile.eval("document.getElementById('btnOnlineReady').scrollIntoView({block:'center'})");
  await mobile.click('#btnOnlineReady');
  await waitFor(() => mobile.eval("!document.getElementById('btnOnlineStart').disabled"));
  // The short landscape lobby scrolls naturally; ensure the button is in view.
  await mobile.eval("document.getElementById('btnOnlineStart').scrollIntoView({block:'center'})");
  await mobile.click('#btnOnlineStart');
  await waitFor(() => mobile.eval('GD.online.inGame'));
  // 与桌面端对称：进桌有 0.95s 揭幕动画（scale(1.05)），动画期间 document.scrollWidth 会临时溢出。
  await new Promise(resolve => setTimeout(resolve, 1200));
  await screenshot(mobile, 'mobile-table');
  assert.equal(await mobile.eval("document.querySelectorAll('#handCards .card').length"), 27);
  const layout = await mobile.eval("JSON.stringify({sw:document.documentElement.scrollWidth, iw:innerWidth, body:document.body.className, t:getComputedStyle(document.getElementById('table')).transform})");
  console.log('DEBUG mobile layout=' + layout);
  assert.equal(await mobile.eval("document.documentElement.scrollWidth <= innerWidth"), true);
  await mobile.click('#onlineHud');
  assert.equal(await mobile.eval('GD.online.dialogOpen'), true);
  assert.equal(await mobile.eval("document.getElementById('btnOnlineBack').textContent"), '回牌桌');
  console.log('STEP 6/6 手机端完成，汇总运行时异常');
  const uiErrors = [...desktop.exceptions, ...mobile.exceptions];
  assert.equal(uiErrors.length, 0, JSON.stringify(uiErrors));
  console.log('PASS browser: desktop LAN room / seat 3 perspective / play / menu / reload / reconnect / offline practice');
  console.log('PASS browser: mobile public room / readiness / table / room navigation / layout / no runtime exceptions');
  console.log('Evidence: ' + evidence);
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  peers.forEach(s => s.disconnect());
  for (const cdp of browsers) await cdp.shutdown();
  await app.close(); fs.rmSync(dataDir, { recursive: true, force: true });
});
