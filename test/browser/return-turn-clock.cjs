/* A seat plays, gets beaten, and receives the turn again in the same trick.
 * Its retained cards and timer must remain readable without moving the table.
 * node test/browser/return-turn-clock.cjs [file-or-http-url]
 */
const fs = require('node:fs');
const path = require('node:path');
const { launch } = require('./cdp.cjs');
const { sizes, settle } = require('./mobile-layout.cjs');
const url = process.argv[2] || 'file://' + path.resolve(__dirname, '../../mobile/index.html');
const out = path.resolve(__dirname, '../return-turn-clock-evidence');
fs.mkdirSync(out, { recursive: true });

function fixture(seat, count) {
  GD.wait = () => new Promise(() => {});
  GD.store.saveSettings({ ...GD.store.loadSettings(), sound: false });
  const pool = GD.buildDeck();
  const take = rank => pool.splice(pool.findIndex(c => c.rank === rank), 1)[0];
  const earlier = Array.from({ length: count }, () => take(8));
  const target = Array.from({ length: count }, () => take(10));
  const next = (seat + 1) % 4, rest = GD.shuffle(pool, GD.mulberry32(224));
  const s = GD.game.newMatch('hard', { leader: seat, stratSeed: 224 });
  s.hands = [0,1,2,3].map(index => {
    const lead = index === seat ? earlier : index === next ? target : [];
    return [...lead, ...rest.splice(0, 27 - lead.length)];
  });
  s.organize = true;
  GD.game.beginHandPlay(s, seat);
  for (const [who, cards] of [[seat, earlier], [next, target], [(seat+2)%4, null]]) {
    if (!GD.game.act(s, who, cards).ok) throw Error('Invalid return-turn setup');
  }
  if (!GD.game.validateState(s)) throw Error('Invalid return-turn state');
  GD.store.save(s);
  document.getElementById("btnStart").click();document.getElementById("btnConfirmYes").click();
}

function geometry(seat) {
  const selectors = ['#seat-'+seat+' .seat-info', '#play-'+seat+' .preview-cards',
    '#tableCenter', '.hand-viewport', '.action-bar', '.secondary-actions'];
  return Object.fromEntries(selectors.map(selector => {
    const r = document.querySelector(selector).getBoundingClientRect();
    return [selector, { x:r.x, y:r.y, w:r.width, h:r.height }];
  }));
}

function advance() {
  const s = GD.store.load();
  if (!GD.game.act(s, s.awaiting.seat, null).ok || !GD.game.validateState(s)) {
    throw Error('Cannot return turn to earlier player');
  }
  GD.store.save(s);
  document.getElementById("btnStart").click();document.getElementById("btnConfirmYes").click();
}

function inspect(seat, count) {
  const $ = selector => document.querySelector(selector);
  const visible = el => !!el?.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  const rect = el => {
    const r = el.getBoundingClientRect();
    return { x:r.x, y:r.y, right:r.right, bottom:r.bottom, w:r.width, h:r.height };
  };
  const overlap = (a,b) => a.x < b.right-.5 && a.right > b.x+.5 && a.y < b.bottom-.5 && a.bottom > b.y+.5;
  const s = GD.store.load(), clock = $('#turn-clock-'+seat), box = rect(clock);
  const clocks = [...document.querySelectorAll('.turn-clock')].filter(visible);
  const cards = [...document.querySelectorAll('.mini-card, #handCards .card')].filter(visible);
  const labels = [...document.querySelectorAll('.seat-info .avatar, .seat-info .seat-name, .seat-info .seat-count, .seat-info .seat-state, .rank-badge')].filter(visible);
  const blockedCards = cards.filter(el => overlap(box,rect(el))).map(el => el.closest('.seat-play')?.id || el.parentElement.id);
  const blockedLabels = labels.filter(el => overlap(box,rect(el))).map(el => el.className);
  const retained = [...$('#play-'+seat).querySelectorAll('.mini-card')];
  const action = GD.tableView.seatAction(s,seat), short = document.documentElement.classList.contains('mobile-short');
  const style = getComputedStyle($('.table-frame'));
  const safe = { x:parseFloat(style.paddingLeft), right:innerWidth-parseFloat(style.paddingRight), y:parseFloat(style.paddingTop), bottom:$('#app').clientHeight-parseFloat(style.paddingBottom) };
  const arena = rect($('.table-arena')), preview = rect($('#play-'+seat+' .preview-cards'));
  return { seat, count, box, preview, blockedCards, blockedLabels,
    checks: {
      genuineReturnTurn: s.awaiting.seat === seat && action.play.size === count
        && s.trick.targetSeat === (seat+1)%4 && s.trick.target.cards.every(c=>c.rank===10),
      exactlyOneClock: clocks.length===1 && clocks[0]===clock,
      startsAtThirty: Number(clock.querySelector('.clock-value').textContent)>=29,
      clockClearCards: blockedCards.length===0,
      clockClearLabels: blockedLabels.length===0,
      clockInSafeArea: box.x>=safe.x && box.right<=safe.right && box.y>=safe.y && box.bottom<=safe.bottom,
      previousCardsPreserved: retained.length===count && retained.map(c=>Number(c.dataset.cardId)).join(',')===action.ids.join(','),
      previousCardsReadable: short ? !visible(retained[0]) : retained.every(visible) && preview.y>=arena.y && preview.bottom<=arena.bottom+1,
      targetPreserved: $('#activePlay').children.length===count && document.querySelectorAll('.is-target').length===1,
    } };
}

module.exports = { fixture, geometry, advance, inspect };

if (require.main === module) (async () => {
  const c = await launch(url, { width:852, height:393 });
  const report = { url, scenes:[] };
  try {
    report.version = await c.eval('GD.VERSION');
    for (const [name,w,h,left,right,bottom] of sizes) for (const seat of [3,1]) for (const count of [3,5]) {
      await c.setMetrics(w,h,1,true);
      await c.eval(`document.documentElement.style.setProperty('--mobile-safe-left','${left}px');document.documentElement.style.setProperty('--mobile-safe-right','${right}px');document.documentElement.style.setProperty('--mobile-safe-bottom','${bottom}px');`);
      await c.eval('('+fixture+')('+seat+','+count+')'); await settle(c);
      const before = await c.eval('('+geometry+')('+seat+')');
      await c.eval('('+advance+')()'); await settle(c);
      const after = await c.eval('('+geometry+')('+seat+')');
      const scene = await c.eval('('+inspect+')('+seat+','+count+')');
      scene.name = name+'-return-seat-'+seat+'-'+count+'-cards';
      scene.positionChanges = Object.entries(before).flatMap(([selector,r]) => Object.keys(r)
        .filter(key=>Math.abs(r[key]-after[selector][key])>.5).map(key=>({ selector, key, before:r[key], after:after[selector][key] })));
      scene.checks.turnDoesNotMoveTable = scene.positionChanges.length===0;
      report.scenes.push(scene);
      await c.screenshot(path.join(out,scene.name+'.png'));
      console.log(scene.name+': '+(Object.entries(scene.checks).filter(([,ok])=>!ok).map(([key])=>key).join(', ')||'PASS'));
    }
    report.exceptions=c.exceptions; report.consoleErrors=c.consoleErrors;
    fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');
    const failures=report.scenes.flatMap(scene=>Object.entries(scene.checks).filter(([,ok])=>!ok).map(([key])=>scene.name+': '+key));
    if(c.exceptions.length || c.consoleErrors.length)failures.push('browser errors');
    console.log(report.scenes.length+' scenes, '+failures.length+' failures. Evidence: '+out);
    if(failures.length)process.exitCode=1;
  } finally { c.close(); await c.shutdown(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
