/* Countdown placement and real browser ticks, using disposable player storage.
 * node test/browser/turn-clock.cjs [file-or-http-url]
 */
const fs = require('node:fs');
const path = require('node:path');
const { launch } = require('./cdp.cjs');
const url = new URL(process.argv[2] || 'file://' + path.resolve(__dirname, '../../index.html')).href;
const out = path.resolve(__dirname, '../turn-clock-evidence');
fs.mkdirSync(out, { recursive: true });
const fixture = `(seat) => {
  GD.wait = () => new Promise(() => {});
  GD.sound.play = () => {};
  const previous = (seat + 3) % 4, pool = GD.buildDeck(), bomb = [];
  for (let i = 0; i < 5; i++) bomb.push(pool.splice(pool.findIndex(c => c.rank === 8), 1)[0]);
  const rest = GD.shuffle(pool, GD.mulberry32(224));
  const s = GD.game.newMatch('easy', { leader: previous, rand: GD.mulberry32(71) });
  s.hands = [0,1,2,3].map(index => index === previous ? bomb.concat(rest.splice(0,22)) : rest.splice(0,27));
  GD.game.beginHandPlay(s, previous);
  const result = GD.game.act(s, previous, bomb);
  if (!result.ok || !GD.game.validateState(s)) throw Error('invalid clock fixture');
  GD.store.save(s); document.getElementById("btnStart").click();document.getElementById("btnConfirmYes").click();
}`;
const inspect = `(seat) => {
  const $ = s => document.querySelector(s);
  const visible = e => e && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden' && e.getClientRects().length;
  const rect = e => {const r=e.getBoundingClientRect(); return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,w:r.width,h:r.height};};
  const overlap = (a,b) => a.x < b.right-.5 && a.right > b.x+.5 && a.y < b.bottom-.5 && a.bottom > b.y+.5;
  const clocks = [...document.querySelectorAll('.turn-clock')].filter(visible);
  const clock = $('#turn-clock-'+seat), box = rect(clock), self = rect($('#selfStatus'));
  const player = rect($(seat ? '#seat-'+seat+' .seat-info' : '#selfStatus'));
  const selectors = ['#centerHint','#activePlay','#turnIndicator','#trickEmpty',
    '#seat-1 .seat-info','#seat-2 .seat-info','#seat-3 .seat-info','.secondary-actions',
    '#btnPlay','#btnHint','#btnPass'];
  const blocked = selectors.filter(s => visible($(s)) && overlap(box,rect($(s))));
  // 手牌容器包含为叠牌预留的空白，遮挡判断应针对实际牌面。
  const cardsClear = [...document.querySelectorAll('#handCards .card')].every(e => !overlap(box,rect(e)));
  const mobile=document.documentElement.classList.contains('mobile-landscape');
  if(mobile) {
    const ownInfo='#seat-'+seat+' .seat-info', index=blocked.indexOf(ownInfo);
    if(index!==-1)blocked.splice(index,1);
    for(const el of document.querySelectorAll('.seat-info .avatar, .seat-info .seat-name, .seat-info .seat-count, .seat-info .seat-state, .seat-play .mini-card'))
      if(visible(el) && overlap(box,rect(el)))blocked.push(el.className);
  }
  const nearPlayer=Math.max(box.x-player.right,player.x-box.right,box.y-player.bottom,player.y-box.bottom)<=14;
  return {seat,width:innerWidth,height:innerHeight,box,player,blocked,
    seconds:clock.querySelector('.clock-value').textContent,
    checks:{
      exactlyOneClock:clocks.length===1 && clocks[0]===clock,
      activeSeatMatches:$(seat ? '#seat-'+seat : '#selfStatus').getAttribute('aria-current')==='true',
      correctPlacement:mobile ? nearPlayer && (seat!==0 || !overlap(box,rect($('#selfStatus .self-meta')))) : seat===2 ? box.x>=player.right+3 : seat===0 ? box.right<=self.x-3 : box.y>=player.bottom+2,
      insideWindow:box.x>=0 && box.right<=innerWidth && box.y>=0 && box.bottom<=innerHeight,
      clearCardsPlayersAndActions:blocked.length===0 && cardsClear,
      startsAtThirty:Number(clock.querySelector('.clock-value').textContent)>=29,
      genuinePreviousPlay:(()=>{const previous=(seat+3)%4,root=$(previous?'#seat-'+previous:'#selfStatus');return root.dataset.state==='played' && root.querySelector('.seat-state').textContent===(mobile?'炸弹（5 张）8':'已出牌') && GD.tableView.seatAction(GD.store.load(),previous).play.size===5;})(),
      targetPreserved:$('#activePlay').children.length===5 && document.querySelectorAll('.is-target').length===1
    }};
}`;
const settle = cdp => cdp.eval('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))', true);
async function exercise(entry, mobile) {
  const cdp = await launch(entry, {width:1512,height:823});
  const scenes = [];
  try {
    const sizes = mobile ? [[844,390],[740,360],[852,280],[667,240]] : [[1512,823],[1366,768],[1024,560],[667,375]];
    for (const [width,height] of sizes) for (const seat of [0,1,2,3]) {
      await cdp.setMetrics(width,height);
      await cdp.eval('('+fixture+')('+seat+')');
      await settle(cdp);
      const scene = await cdp.eval('('+inspect+')('+seat+')');
      scene.name = (mobile?'mobile':'desktop')+'-'+width+'x'+height+'-seat-'+seat;
      if (!mobile && width===1512 && seat===0) {
        const getSeconds = () => cdp.eval('Number(document.querySelector("#turn-clock-0 .clock-value").textContent)');
        await cdp.eval('new Promise(r=>setTimeout(r,1100))',true);
        scene.checks.realTick = await getSeconds() < 30;
        await cdp.click('#btnPause');
        const paused = await getSeconds();
        await cdp.eval('new Promise(r=>setTimeout(r,1100))',true);
        scene.checks.realPause = await getSeconds() === paused;
        await cdp.click('#btnResume');
        await cdp.eval('new Promise(r=>setTimeout(r,1100))',true);
        scene.checks.realResume = await getSeconds() < paused;
      }
      await cdp.screenshot(path.join(out,scene.name+'.png'));
      scenes.push(scene);
      console.log(scene.name+': '+(Object.entries(scene.checks).filter(([,ok])=>!ok).map(([name])=>name).join(', ')||'PASS'));
    }
    return {scenes,exceptions:cdp.exceptions,consoleErrors:cdp.consoleErrors};
  } finally { cdp.close(); await cdp.shutdown(); }
}
(async () => {
  const report = {desktop:await exercise(url,false),mobile:await exercise(new URL('mobile/index.html',url).href,true)};
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');
  const failures = Object.values(report).flatMap(r=>r.scenes.flatMap(s=>Object.entries(s.checks).filter(([,ok])=>!ok).map(([name])=>s.name+': '+name)));
  if (Object.values(report).some(r=>r.exceptions.length || r.consoleErrors.length)) failures.push('browser errors');
  console.log('32 scenes, '+failures.length+' failures. Evidence: '+out);
  if(failures.length) process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1;});
