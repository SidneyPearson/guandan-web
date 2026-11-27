/* Responsive mobile table checks using real game state and disposable storage.
 * node test/browser/mobile-layout.cjs [file-or-http-url]
 * Chrome emulation checks geometry and interaction; it is not an iOS device test.
 */
const fs = require('node:fs');
const path = require('node:path');
const { launch, waitFor } = require('./cdp.cjs');
const url = process.argv[2] || 'file://' + path.resolve(__dirname, '../../mobile/index.html');
const out = path.resolve(__dirname, '../mobile-layout-evidence');
fs.mkdirSync(out, { recursive: true });

function fixture(kind, turn = 0) {
  GD.wait = () => new Promise(() => {});
  GD.store.saveSettings({ ...GD.store.loadSettings(), sound: false });
  const deck = GD.buildDeck();
  const take = (rank,suit) => deck.splice(deck.findIndex(c => c.rank === rank && (suit===undefined || c.suit===suit)), 1)[0];
  const requested = specs => specs.flatMap(([rank,suit,n=1])=>Array.from({length:n},()=>take(rank,suit)));
  // Reproduce the phone attachment: five eights, three aces + heart-two, 27 cards.
  const own = kind === 'nine' ? requested([[11,'C'],[11,'H',2],[11,'S',2],
    [2,'C'],[2,'D'],[2,'S',2],[17,null,2],[16,null],[9,'C'],[9,'D'],[9,'S'],
    [14,'H'],[13,'C'],[12,'C'],[12,'D'],[8,'D'],[8,'H'],[8,'S'],[7,'D'],[5,'H'],[5,'S'],[3,'C'],[3,'S']])
    : kind === 'eight' ? requested([[8,'C',2],[8,'D',2],[8,'H',2],[8,'S',2],
      [11,'C'],[11,'D'],[11,'H'],[11,'S'],[17,null],[16,null],[2,'S'],[2,'D'],
      [14,'C'],[13,'D'],[12,'S'],[10,'C'],[9,'D'],[7,'H'],[6,'D'],[5,'C'],[4,'S'],[3,'H'],[3,'D']])
    : kind === 'reference' ? requested([[8,'C'],[8,'D'],[8,'H',2],[8,'S'],
    [14,'C'],[14,'D'],[14,'S'],[2,'H'],[16,null],[13,'D'],[12,'H',2],[12,'S'],
    [11,'C'],[10,'C'],[10,'S'],[10,'H'],[9,'H'],[7,'C'],[7,'D'],[6,'S'],[5,'C'],[5,'D'],[4,'H'],[3,'S'],[3,'C']])
    : (kind === 'five' ? [7,7,7,7,7] : [14,14,14,13,13])
      .concat([16,2,12,11,11,10,10,9,9,8,7,7,6,5,4,3,12,8,5,4,3,2]).map(rank=>take(rank));
  const target = kind === 'sflush' ? requested([[3,'C'],[4,'C'],[5,'C'],[6,'C'],[7,'C']])
    : kind === 'nine' ? requested([[2,'H']])
    : kind === 'reference' ? requested([[4,'D',2],[4,'C'],[3,'D',2]]) : [take(6)];
  const rest = GD.shuffle(deck, GD.mulberry32(170));
  const s = GD.game.newMatch('hard', { leader: 3, stratSeed: 170 });
  s.hands = [own, rest.splice(0,27), rest.splice(0,27), [...target, ...rest]];
  if (kind === 'nine') { s.currentLevel = 9; s.levels = [9,3]; }
  const previous = (turn + 3) % 4;
  if (previous !== 0 && previous !== 3) {
    s.hands[3][0] = s.hands[previous][0];
    s.hands[previous][0] = target[0];
  }
  const lead = previous === 0 ? [own.find(c => c.rank === 6)] : target;
  GD.game.beginHandPlay(s, previous);
  if (!GD.game.act(s, previous, lead).ok) throw Error('Cannot create follow state');
  if (kind === 'round') {
    const give = (seat,rank) => {
      const existing=s.hands[seat].find(c=>c.rank===rank);
      if(existing)return existing;
      const from=s.hands.findIndex((hand,index)=>index!==seat && hand.some(c=>c.rank===rank));
      const index=s.hands[from].findIndex(c=>c.rank===rank),card=s.hands[from][index];
      [s.hands[seat][0],s.hands[from][index]]=[card,s.hands[seat][0]];
      return card;
    };
    const eight=s.hands[0].find(c=>c.rank===8), nine=give(1,9), ten=give(2,10);
    for(const [seat,cards] of [[0,[eight]],[1,[nine]],[2,[ten]],[3,null]])
      if(!GD.game.act(s,seat,cards).ok)throw Error('Cannot create public round fixture');
  }
  s.organize = ['five','reference','nine','eight','round'].includes(kind);
  if (!GD.game.validateState(s)) throw Error('Invalid layout fixture');
  GD.store.save(s);
  document.getElementById("btnStart").click();document.getElementById("btnConfirmYes").click();
}

function inspect() {
  const $ = s => document.querySelector(s);
  const rect = el => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom };
  };
  const visible = el => !!el?.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  const inside = (r, b) => r.x >= b.x - 1 && r.right <= b.right + 1 && r.y >= b.y - 1 && r.bottom <= b.bottom + 1;
  const overlaps = (a, b) => a.x < b.right - 1 && a.right > b.x + 1 && a.y < b.bottom - 1 && a.bottom > b.y + 1;
  const frame = $('.table-frame'), style = getComputedStyle(frame);
  const safe = { x: parseFloat(style.paddingLeft), y: parseFloat(style.paddingTop),
    right: innerWidth - parseFloat(style.paddingRight), bottom: $('#app').clientHeight - parseFloat(style.paddingBottom) };
  const selectors = ['#levelBoard', '.toolbar-right', '#seat-2 .seat-info', '#seat-1 .seat-info', '#seat-3 .seat-info',
    '#centerHint', '#activePlay', '#turnIndicator', '#selfStatus', '.secondary-actions', '.action-bar', '.hand-viewport'];
  const boxes = Object.fromEntries(selectors.filter(s => visible($(s))).map(s => [s, rect($(s))]));
  const header = ['#levelBoard', '.toolbar-right', '#seat-2 .seat-info'].map(s => boxes[s]);
  const central = ['#centerHint', '#activePlay', '#turnIndicator'].map(s => boxes[s]);
  const opponents = ['#seat-1 .seat-info', '#seat-3 .seat-info'].map(s => boxes[s]);
  const actions = ['.action-bar', '.secondary-actions', '#selfStatus'].map(s => boxes[s]);
  const pairsClear = list => list.every((r, i) => list.slice(i+1).every(b => !overlaps(r,b)));
  const hand = $('#handCards'), viewport = rect(hand);
  const blocked = [], clippedFaces = [];
  for (const card of hand.children) {
    card.scrollIntoView({ block: 'nearest', inline: 'center' });
    const face = rect(card);
    if (face.y < viewport.y - 1 || face.bottom > viewport.bottom + 1) clippedFaces.push(card.dataset.id);
    for (const part of ['.corner .r', '.corner .s']) {
      const el = card.querySelector(part);
      if (!el) continue;
      const r = rect(el);
      if (document.elementFromPoint(r.x+r.w/2, r.y+r.h/2)?.closest('.card') !== card) blocked.push({ id: card.dataset.id, part });
    }
  }
  hand.scrollLeft = 0;
  hand.scrollTop = 0;
  const buttons = [...document.querySelectorAll('.action-bar .btn, .secondary-actions .btn')];
  const hit = el => { const r = rect(el); return document.elementFromPoint(r.x+r.w/2, r.y+r.h/2)?.closest('button') === el; };
  const clocks = [...document.querySelectorAll('.turn-clock')].filter(visible);
  const state=GD.store.load(), active=boxes['#activePlay'], partner=boxes['#seat-2 .seat-info'];
  const targetCard=$('#activePlay .mini-card'), targetFace=rect(targetCard), short=document.documentElement.classList.contains('mobile-short');
  const grouped=new Map();
  for(const card of hand.children)if(card.classList.contains('in-group')) {
    const key=card.dataset.stack;
    if(!grouped.has(key))grouped.set(key,[]);
    grouped.get(key).push(card);
  }
  return { boxes, safe, blocked, rows: $('#table').dataset.handRows, scroll: hand.scrollWidth - hand.clientWidth,
    checks: {
      allRegionsInSafeArea: Object.values(boxes).every(r => inside(r, safe)),
      headerDoesNotOverlap: pairsClear(header),
      seatsClearHeader: opponents.every(r => header.every(b => !overlaps(r,b))),
      centerClearSeats: central.every(r => opponents.every(b => !overlaps(r,b))),
      centerClearPartnerStatus: !visible($('#seat-2 .seat-state-row')) || central.every(r=>!overlaps(r,rect($('#seat-2 .seat-state-row')))),
      centerClearHand: central.every(r => !overlaps(r, boxes['.hand-viewport'])),
      playSeparatedFromPartner: active.y>=partner.bottom+(document.documentElement.classList.contains('mobile-short')?2:16),
      playUsesMiddleSpace: $('#app').clientHeight<=340 || active.y+active.h/2>=$('#app').clientHeight*.31,
      actionsDoNotOverlap: pairsClear(actions),
      actionsClearHand: actions.every(r => !overlaps(r, boxes['.hand-viewport'])),
      symmetricSeats: Math.abs(boxes['#seat-3 .seat-info'].x - (innerWidth - boxes['#seat-1 .seat-info'].right)) < 1,
      allCardCornersReachable: blocked.length === 0,
      allButtonsReachable: buttons.every(hit),
      touchTargets: buttons.every(el => rect(el).h >= 33 && rect(el).w >= 43),
      clockInSafeArea: clocks.length === 1 && clocks.every(el => inside(rect(el), safe)),
      clockClearOtherContent: clocks.every(el => {
        const r=rect(el), owner=el.closest('.seat, .self-status');
        const regions=['#levelBoard','.toolbar-right','#seat-1 .seat-info','#seat-2 .seat-info','#seat-3 .seat-info',
          '#centerHint','#activePlay','#turnIndicator','.action-bar','.secondary-actions','.hand-viewport']
          .map($).filter(target => visible(target) && !owner.contains(target));
        // 计时可放在自己的状态行内，但不能压住姓名、手牌数或任何可见牌面。
        const details=[...document.querySelectorAll('.seat-info .avatar, .seat-info .seat-name, .seat-info .seat-count, .seat-info .seat-state, .seat-play .mini-card')].filter(visible);
        return [...regions,...details].every(target=>!overlaps(r,rect(target)));
      }),
      oneEffectivePlay: $('#activePlay').children.length === state.trick.target.cards.length,
      centralCardsRemainReadable: targetFace.w >= (short?33:50) && targetFace.h >= (short?43:70)
        && parseFloat(getComputedStyle(targetCard.querySelector('.corner .r')).fontSize)>=15,
      allOrganizedGroupsShareOneColumn: [...grouped.values()]
        .every(cards=>new Set(cards.map(c=>c.style.left)).size===1),
      allCardsPreserved: hand.children.length === GD.store.load().hands[0].length,
      noPageOverflow: document.documentElement.scrollWidth <= innerWidth,
      eachCardFaceCanBeViewed: clippedFaces.length === 0,
    } };
}

const sizes = [
  ['small',568,320,0,0,0], ['small-safe',667,375,44,0,21],
  ['android',740,360,0,0,0], ['android-tall',800,360,0,0,0],
  ['notch',812,375,44,0,21], ['notch-large',844,390,47,0,21],
  ['island',852,393,59,0,21], ['island-reversed',852,393,0,59,21],
  ['large-phone',932,430,59,0,21], ['android-wide',960,432,0,0,0],
  ['toolbar',852,280,59,0,0], ['toolbar-small',667,240,0,0,0],
  ['tablet-small',1024,768,0,0,20], ['tablet',1180,820,0,0,20], ['tablet-large',1366,1024,0,0,20],
].filter(s=>!process.env.GD_LAYOUT_SIZES || process.env.GD_LAYOUT_SIZES.split(',').includes(s[0]));
const settle = c => c.eval('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))',true);

module.exports = { fixture, inspect, sizes, settle };

if (require.main === module) (async () => {
  const c = await launch(url, { width: 852, height: 393 });
  const report = { url, scenes: [] };
  try {
    report.version = await c.eval('GD.VERSION');
    for (const [name,w,h,left,right,bottom] of sizes) for (const [kind,turn] of [['follow',0],['five',0],['follow',1],['follow',2],['follow',3],['reference',0],['nine',0],['eight',0],['round',0],['sflush',0]]) {
      await c.setMetrics(w,h,1,true);
      await c.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      await c.eval(`document.documentElement.style.setProperty('--mobile-safe-left','${left}px');document.documentElement.style.setProperty('--mobile-safe-right','${right}px');document.documentElement.style.setProperty('--mobile-safe-bottom','${bottom}px');`);
      await c.eval('('+fixture+')('+JSON.stringify(kind)+','+turn+')');
      await settle(c);
      const result = await c.eval('('+inspect+')()');
      if(kind==='sflush') result.checks.publicFlushSuitIsAccurate=await c.eval('document.querySelector("#seat-3 .seat-state").textContent==="梅花同花顺 3-4-5-6-7"');
      if(kind==='round') {
        result.checks.publicCardsUseRealRoundLog=await c.eval(`(()=>{const s=GD.store.load();return [0,1,2,3].every(seat=>{const root=document.getElementById(seat?'play-'+seat:'myPlay'),entry=GD.tableView.seatAction(s,seat);return entry.kind==='pass' ? root.querySelectorAll('.mini-card').length===0 && /不出/.test(root.textContent) : [...root.querySelectorAll('.mini-card')].map(c=>Number(c.dataset.cardId)).join(',')===entry.ids.join(',');});})()`);
        result.checks.sidePreviewFitsArena=await c.eval(`(()=>{const root=document.getElementById('play-1'),cards=root.querySelector('.preview-cards'),arena=document.querySelector('.table-arena').getBoundingClientRect();if(!cards.getClientRects().length)return document.documentElement.classList.contains('mobile-short');const r=cards.getBoundingClientRect(),target=document.getElementById('activePlay').getBoundingClientRect();return r.top>=arena.top-1&&r.bottom<=arena.bottom+1&&r.left>=target.right;})()`);
      }
      result.name = name+'-'+kind+(turn ? '-seat-'+turn : '');
      report.scenes.push(result);
      await c.screenshot(path.join(out,result.name+'.png'));
      const failed = Object.entries(result.checks).filter(([,ok])=>!ok).map(([k])=>k);
      console.log(result.name+': '+(failed.length ? 'FAIL '+failed.join(', ') : 'PASS'));
    }
    await c.eval('('+fixture+")('round')"); await settle(c);
    const publicBefore=await c.eval('document.getElementById("play-1").innerHTML');
    await c.eval('new Promise(r=>setTimeout(r,1100))',true);
    const persistent={name:'round-persists-until-closed',checks:{survivesOldPreviewTimeout:await c.eval('document.getElementById("play-1").innerHTML')===publicBefore}};
    await c.eval(`(()=>{const s=GD.store.load();for(const seat of [0,1])if(!GD.game.act(s,seat,null).ok)throw Error('Cannot close trick');GD.store.save(s);document.getElementById("btnStart").click();document.getElementById("btnConfirmYes").click();})()`);await settle(c);
    persistent.checks.nextTrickClearsPublicCards=await c.eval('document.querySelectorAll(".seat-play.has-play,#activePlay .mini-card").length===0');
    report.scenes.push(persistent);
    for (const [name,w,h,left,right,bottom] of sizes.filter(s=>['island','toolbar-small','tablet'].includes(s[0]))) {
      await c.setMetrics(w,h,1,true);
      await c.eval(`document.documentElement.style.setProperty('--mobile-safe-left','${left}px');document.documentElement.style.setProperty('--mobile-safe-right','${right}px');document.documentElement.style.setProperty('--mobile-safe-bottom','${bottom}px');`);
      await c.eval('('+fixture+")('five')"); await settle(c);
      const card = '#handCards .card[data-rank="8"] .corner .r';
      await c.eval('document.querySelector('+JSON.stringify(card)+').scrollIntoView({block:"nearest",inline:"center"})');
      await settle(c);
      const r = await c.rect(card);
      await c.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:r.cx,y:r.cy}]});
      await c.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await waitFor(()=>c.eval('document.querySelectorAll("#handCards .selected").length===1 && !document.getElementById("btnPlay").disabled'),1500,25);
      await settle(c);
      const selected = await c.eval('('+inspect+')()');
      selected.name = name+'-selected';
      selected.checks.touchSelectWorks = await c.eval('document.querySelectorAll("#handCards .selected").length===1 && !document.getElementById("btnPlay").disabled');
      report.scenes.push(selected); await c.screenshot(path.join(out,selected.name+'.png'));
      if (name === 'island') {
        await c.setMetrics(w,280,1,true); await settle(c);
        const resized = await c.eval('('+inspect+')()'); resized.name='island-selected-toolbar-expanded';
        resized.checks.selectionSurvivesToolbar = await c.eval('document.querySelectorAll("#handCards .selected").length===1 && document.documentElement.classList.contains("mobile-short")');
        report.scenes.push(resized); await c.screenshot(path.join(out,resized.name+'.png'));
        await c.setMetrics(w,h,1,true); await settle(c);
      }
      await c.click('#btnPlay'); await settle(c);
      const submitted = await c.eval('GD.store.load().hands[0].length===26 && document.querySelectorAll("#handCards .selected").length===0');
      if (!submitted) throw Error(name+': actual touch selection did not submit');
      for (const [toggle,panel] of [['#historyToggle','#playHistoryPanel'],['#btnRecorder','#recorderPanel']]) {
        await c.click(toggle); await settle(c);
        const checks = await c.eval(`(() => {
          const p=document.querySelector('${panel}'),r=p.getBoundingClientRect(),h=document.querySelector('.hand-viewport').getBoundingClientRect(),button=document.getElementById('btnPlay').getBoundingClientRect();
          return {panelVisible:!p.classList.contains('hidden'),panelClearHand:r.bottom<=h.top+1,panelInsideWindow:r.top>=0&&r.right<=innerWidth&&r.left>=0,actionsReachable:document.elementFromPoint(button.x+button.width/2,button.y+button.height/2)?.closest('button')?.id==='btnPlay'};
        })()`);
        const scene={name:name+'-'+panel.slice(1),checks};
        report.scenes.push(scene); await c.screenshot(path.join(out,scene.name+'.png'));
        await c.click(toggle); await settle(c);
      }
      await c.eval('('+fixture+")('five')"); await settle(c);
      await c.click('#btnAuto'); await settle(c);
      const autopilot = await c.eval('('+inspect+')()'); autopilot.name=name+'-autopilot';
      autopilot.checks.autopilotLabelVisible=await c.eval('GD.store.load().autoPilot && /困难/.test(document.getElementById("autoTag").textContent)');
      report.scenes.push(autopilot); await c.screenshot(path.join(out,autopilot.name+'.png'));
      await c.click('#btnAuto');
      await c.eval('('+fixture+")('reference')"); await settle(c);
      const bomb=await c.eval('[...document.querySelectorAll(\'#handCards .card[data-group-rank="14"]\')].map(c=>c.dataset.id)');
      if(bomb.length!==4)throw Error('Reference does not contain three aces and the wild');
      for(const id of bomb) {
        const card='#handCards .card[data-id="'+id+'"] .corner .r';
        await c.eval('document.querySelector('+JSON.stringify(card)+').scrollIntoView({block:"nearest",inline:"center"})');
        await settle(c); await c.click(card);
      }
      await settle(c);
      const four=await c.eval('('+inspect+')()');four.name=name+'-wild-four-selected';
      four.checks.fourCardsSelected=await c.eval('document.querySelectorAll("#handCards .selected").length===4 && !document.getElementById("btnPlay").disabled');
      report.scenes.push(four);await c.screenshot(path.join(out,four.name+'.png'));
      await c.click('#btnPlay'); await settle(c);
      four.checks.realWildBombSubmission=await c.eval('(()=>{const s=GD.store.load();return s.hands[0].length===23 && s.trick.target.type==="bomb" && s.trick.target.size===4 && s.trick.target.cards.some(c=>GD.isWild(c,2)) && GD.game.validateState(s);})()');
      await c.eval('('+fixture+")('eight')");await settle(c);
      const tall=await c.eval('document.getElementById("handCards").classList.contains("scroll-stacks")');
      let nativeStackScroll=true;
      if(tall) {
        const hand=await c.rect('#handCards');
        await c.send('Input.synthesizeScrollGesture',{x:hand.x+28,y:hand.y+hand.h*.75,yDistance:-Math.min(40,hand.h*.5),speed:300,preventFling:true,gestureSourceType:'touch'});
        await settle(c);
        nativeStackScroll=await c.eval('document.getElementById("handCards").scrollTop>0 && document.querySelectorAll("#handCards .selected").length===0');
      }
      const eightIds=await c.eval('[...document.querySelectorAll(\'#handCards .card[data-group-rank="8"]\')].map(c=>c.dataset.id)');
      if(eightIds.length!==8)throw Error('Eight-card bomb fixture is incomplete');
      for(const id of eightIds) {
        const selector='#handCards .card[data-id="'+id+'"] .corner .r';
        await c.eval('document.querySelector('+JSON.stringify(selector)+').scrollIntoView({block:"nearest",inline:"center"})');
        await settle(c);await c.click(selector);
      }
      await settle(c);
      const eight=await c.eval('('+inspect+')()');eight.name=name+'-eight-selected';
      eight.checks.nativeTallStackScrollWorks=nativeStackScroll;
      eight.checks.eightCardsSelected=await c.eval('document.querySelectorAll("#handCards .selected").length===8 && !document.getElementById("btnPlay").disabled');
      report.scenes.push(eight);await c.screenshot(path.join(out,eight.name+'.png'));
      await c.click('#btnPlay');await settle(c);
      eight.checks.realEightCardBombSubmission=await c.eval('(()=>{const s=GD.store.load();return s.hands[0].length===19&&s.trick.target.type==="bomb"&&s.trick.target.size===8&&GD.game.validateState(s);})()');
      const shownEight=await c.eval('('+inspect+')()');shownEight.name=name+'-eight-played';
      shownEight.checks.largeBombCornersReadable=await c.eval(`(()=>{const cards=[...document.querySelectorAll('#activePlay .mini-card')];return cards.every((card,i)=>{const corner=card.querySelector('.corner').getBoundingClientRect(),next=cards[i+1]?.getBoundingClientRect();return !next||corner.right<=next.left+1;});})()`);
      report.scenes.push(shownEight);await c.screenshot(path.join(out,shownEight.name+'.png'));
    }
    report.exceptions = c.exceptions;
    report.consoleErrors = c.consoleErrors;
  } finally { c.close(); await c.shutdown(); }
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');
  const failures = report.scenes.filter(s=>Object.values(s.checks).includes(false));
  console.log(`${report.scenes.length} scenes, ${failures.length} failures. Evidence: ${out}`);
  if (failures.length || report.exceptions.length || report.consoleErrors.length) process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1;});
