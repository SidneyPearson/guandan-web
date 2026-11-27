/* Layout and status regression, with isolated Chrome storage and real engine actions.
 * Run: node test/browser/table-layout.cjs [file-or-http-url]
 */
const fs = require("node:fs");
const path = require("node:path");
const { launch, waitFor } = require("./cdp.cjs");
const url = new URL(process.argv[2] || "file://" + path.resolve(__dirname, "../../index.html")).href;
const out = path.resolve(__dirname, "../v1.9.0-layout-evidence");
fs.mkdirSync(out, { recursive: true });
const report = { url, scenes: [], errors: [] };

// Reproduce the attachment's 22-card hand; all transitions use GD.game.act.
const fixture = `(name) => {
  const deck = GD.buildDeck();
  const take = (requests, pool = deck) => {
    const available = pool.slice(), cards = [];
    for (const [rank, suit, count = 1] of requests) for (let i = 0; i < count; i++) {
      const ix = available.findIndex(c => c.rank === rank && c.suit === suit);
      if (ix < 0) throw new Error('fixture card unavailable');
      cards.push(available.splice(ix, 1)[0]);
    }
    return cards;
  };
  const own = take([[14,'D'],[14,'H',2],[3,'H'],[16,null],[13,'D',2],[13,'H'],
    [12,'C'],[12,'S',2],[11,'C'],[11,'S'],[7,'C'],[7,'D',2],[6,'H',2],
    [6,'S'],[5,'D',2],[5,'S']]);
  const first = take([[8,'D',2],[9,'S'],[9,'D'],[9,'C']]);
  own.push(...first);
  let used = new Set(own.map(c => c.id));
  const partner = take([[10,'D',2],[10,'C'],[11,'H',2]], deck.filter(c => !used.has(c.id)));
  partner.forEach(c => used.add(c.id));
  const rest = GD.shuffle(deck.filter(c => !used.has(c.id)), GD.mulberry32(170));
  const s = GD.game.newMatch('normal', {leader:0, stratSeed:170});
  s.currentLevel = 3; s.levels = [3,2];
  s.hands = [own, rest.splice(0,27), partner.concat(rest.splice(0,22)), rest];
  if (name === 'large') {
    const largeOwn = deck.filter(c => c.rank === 8 || c.rank >= 16);
    const ids = new Set(largeOwn.map(c => c.id));
    const largeRest = GD.shuffle(deck.filter(c => !ids.has(c.id)), GD.mulberry32(171));
    largeOwn.push(...largeRest.splice(0, 27 - largeOwn.length));
    s.hands = [largeOwn, largeRest.splice(0,27), largeRest.splice(0,27), largeRest];
  }
  if (name === 'history' || name === 'live') {
    const leads = [[[5,'D'],[9,'S']],[[6,'C'],[10,'S']],[[7,'S'],[11,'S']],[[8,'S'],[12,'S']]].map(c => take(c));
    const ids = new Set(leads.flat().map(c => c.id));
    const rest = deck.filter(c => !ids.has(c.id));
    s.hands = leads.map(cards => cards.concat(rest.splice(0,25)));
  }
  GD.game.beginHandPlay(s, 0);
  if (name === 'history') {
    for (let seat = 0; seat < 4; seat++) {
      if (!GD.game.act(s,seat,[s.hands[seat][0]]).ok) throw new Error('history fixture failed');
    }
  } else if (name !== 'large' && name !== 'full' && name !== 'live') {
    if (!GD.game.act(s,0,first).ok || !GD.game.act(s,1,null).ok) throw new Error('fixture actions failed');
    if (name === 'human') {
      if (!GD.game.act(s,2,partner).ok || !GD.game.act(s,3,null).ok) throw new Error('fixture follow failed');
    }
  }
  s.organize = true;
  if (!GD.game.validateState(s)) throw new Error('invalid fixture');
  GD.store.save(s);
  document.getElementById("btnStart").click();document.getElementById("btnConfirmYes").click();
  return { turn: s.awaiting.seat, cards: s.hands[0].length };
}`;

const inspect = `() => {
  const $ = s => document.querySelector(s);
  const rect = e => { const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom}; };
  const visible = e => e && e.getClientRects().length && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden';
  const overlaps = (a,b) => a.x<b.right-.5 && a.right>b.x+.5 && a.y<b.bottom-.5 && a.bottom>b.y+.5;
  const inside = (a,b) => a.x>=b.x-1 && a.right<=b.right+1 && a.y>=b.y-1 && a.bottom<=b.bottom+1;
  const win={x:0,y:0,right:innerWidth,bottom:innerHeight};
  const dock=rect($('.hand-dock')),hand=rect($('#handCards')),arena=rect($('.table-arena'));
  const infos=['#seat-1 .seat-info','#seat-2 .seat-info','#seat-3 .seat-info'].map(s=>rect($(s)));
  const buttons=[...document.querySelectorAll('.action-bar .btn')].map(rect);
  const targetEl=$('#activePlay'),target=visible(targetEl)?rect(targetEl):null;
  const caption=rect($('#centerHint')),indicator=rect($('#turnIndicator')),actions=rect($('.action-bar'));
  const firstCardTop=Math.min(...[...document.querySelectorAll('#handCards .card')].map(e=>rect(e).y));
  const actionBottom=Math.max(...buttons.map(r=>r.bottom));
  const dockStyle=getComputedStyle($('.hand-dock'));
  const centerItems=['#centerHint','#activePlay','#turnIndicator','#trickEmpty'].map($).filter(visible).map(rect);
  const previews=[...document.querySelectorAll('.seat-play.has-play')].map(e=>({id:e.id,box:rect(e)}));
  return {width:innerWidth,height:innerHeight,dock,arena,infos,target,caption,indicator,previews,status:$('#turnIndicator').textContent,gap:firstCardTop-actionBottom,
    checks:{
      responsiveGrid:getComputedStyle($('.table-frame')).display==='grid' && getComputedStyle($('.table-arena')).display==='grid' && getComputedStyle($('.hand-dock')).position==='static',
      partnerCentered:Math.abs(infos[1].x+infos[1].w/2-innerWidth/2)<1,
      symmetricOpponents:Math.abs(infos[2].x-(innerWidth-infos[0].right))<1 && Math.abs(infos[0].y-infos[2].y)<1,
      playersNearEdges:infos[2].x<=Math.max(40,innerWidth*.03) && innerWidth-infos[0].right<=Math.max(40,innerWidth*.03),
      seatsClearHand:infos.every(r=>r.bottom+2<=dock.y),
      allRegionsInsideWindow:[dock,arena,...infos,...centerItems].every(r=>inside(r,win)),
      lightweightDock:dockStyle.backgroundColor==='rgba(0, 0, 0, 0)' && dockStyle.boxShadow==='none' && dockStyle.borderTopWidth==='0px',
      controlsGrouped:inside(rect($('#selfStatus')),dock) && inside(rect($('.secondary-actions')),dock),
      selfCentered:Math.abs(rect($('#selfStatus')).x+rect($('#selfStatus')).w/2-innerWidth/2)<1,
      controlsClearCards:rect($('.controls-row')).y>=hand.bottom-1,
      actionsCentered:Math.abs(actions.x+actions.w/2-innerWidth/2)<1,
      actionsNearCards:firstCardTop-actionBottom>=7 && firstCardTop-actionBottom<=13,
      controlsClearCenter:centerItems.every(r=>r.bottom<=dock.y+1),
      targetCaptionNearby:!target || (caption.bottom<=target.y+1 && target.y-caption.bottom<=14),
      centralContentClearPlayers:centerItems.every(r=>infos.every(info=>!overlaps(r,info))),
      previewsInsideArena:previews.every(p=>inside(p.box,arena)),
      previewsClearTarget:!target || previews.every(p=>!overlaps(p.box,target)),
      previewsClearCenterText:previews.every(p=>centerItems.every(r=>!overlaps(p.box,r))),
      previewsClearPlayers:previews.every(p=>infos.every(r=>!overlaps(p.box,r))),
      previewsClearActions:previews.every(p=>p.box.bottom<=dock.y+1),
      solidButtons:[...document.querySelectorAll('.action-bar .btn')].every(e=>getComputedStyle(e).opacity==='1' && (getComputedStyle(e).backgroundColor!=='rgba(0, 0, 0, 0)' || getComputedStyle(e).backgroundImage!=='none')),
      primaryActionDistinct:getComputedStyle($('#btnPlay')).backgroundImage!==getComputedStyle($('#btnPass')).backgroundImage || getComputedStyle($('#btnPlay')).backgroundColor!==getComputedStyle($('#btnPass')).backgroundColor,
      noSelectionTicks:[...document.querySelectorAll('#handCards .selected')].every(e=>getComputedStyle(e,'::after').content==='none'),
      oneEffectiveArea:document.querySelectorAll('.is-target').length===($('#activePlay').children.length?1:0) && !document.querySelector('.seat-play.is-target'),
      uniqueTurnStatus:![...document.querySelectorAll('.seat-state')].some(e=>/回合|思考|轮到/.test(e.textContent)),
      headerClear:!overlaps(indicator,rect($('#levelBoard'))) && !overlaps(indicator,rect($('.table-tools'))),
      singleActiveSeat:document.querySelectorAll('[aria-current="true"]').length===1,
      historyInitiallyFolded:$('#historyToggle').getAttribute('aria-expanded')==='false',
    }
  };
}`;

(async () => {
  const cdp = await launch(url, {width:1512,height:823});
  try {
    report.version = await cdp.eval('GD.VERSION');
    // Hold computer delays only in this disposable test context, preserving the product scripts.
    await cdp.eval(`GD.wait = () => new Promise(() => {}); GD.store.saveSettings({...GD.store.loadSettings(),sound:false});`);
    for (const [name,w,h,type,action] of [
      ['desktop-thinking',1512,823,'thinking'],
      ['desktop-follow',1512,823,'human'],
      ['desktop-hint',1512,823,'human','hint'],
      ['desktop-restored',1366,768,'human','restore'],
      ['laptop-follow',1366,768,'human'],
      ['short-laptop-follow',1366,640,'human'],
      ['short-laptop-27',1366,600,'full','select'],
      ['medium-selected',1024,560,'human','select'],
      ['narrow-selected',667,375,'human','select'],
      ['narrow-thinking',667,375,'thinking'],
      ['wide-thinking',2048,1115,'thinking'],
      ['desktop-start-27',1512,900,'full'],
      ['desktop-full-27',1512,823,'full','select'],
      ['desktop-full-27-restored',1366,768,'full','restore'],
      ['narrow-full-27',667,375,'full','select'],
      ['desktop-history',1512,823,'history'],
      ['narrow-history',667,375,'history'],
      ['large-groups',1512,945,'large'],
      ['narrow-large-groups',667,375,'large'],
    ]) {
      await cdp.setMetrics(w,h);
      const expected = await cdp.eval(`(${fixture})(${JSON.stringify(type)})`);
      await cdp.eval('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))',true);
      if (action === 'hint') await cdp.click('#btnHint');
      if (action === 'restore') await cdp.click('#btnOrganize');
      if (action === 'select' || action === 'restore') await cdp.click('#handCards .card .corner .r');
      await cdp.eval('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))',true);
      await cdp.eval(`Promise.all(document.getAnimations().filter(a => Number.isFinite(a.effect.getComputedTiming().endTime)).map(a => a.finished.catch(() => {})))`,true);
      const result = await cdp.eval(`(${inspect})()`);
      result.name = name;
      result.checks.statusMatchesTurn = type === 'thinking' ? /对家.*思考中/.test(result.status) : /轮到你/.test(result.status);
      const passSeat = type === 'thinking' ? 1 : 3;
      result.checks.passBadgeVisible = ['large','full','history'].includes(type) || await cdp.eval(`document.querySelector('#seat-${passSeat} .seat-state').textContent === '已不出'`);
      result.checks.oldPassClearedOnOvercall = type !== 'human' || await cdp.eval(`document.querySelector('#seat-1').dataset.state === 'waiting'`);
      result.cards = await cdp.eval(`document.querySelectorAll('#handCards .card').length`);
      result.checks.handCountPreserved = result.cards === expected.cards;
      result.checks.expectedHistoryCount = await cdp.eval(`document.querySelectorAll('#historyList .history-row').length === Math.min(12,GD.store.load().log.length)`);
      result.checks.restoreDoesNotReplay = result.previews.length === 0;
      result.blocked = await cdp.eval(`(() => {
        const box = document.getElementById('handCards'), bad = [];
        for (const card of box.children) {
          box.scrollLeft = Number.parseFloat(card.style.left) - 30;
          for (const part of ['.corner .r','.corner .s']) {
            const el = card.querySelector(part);
            if (!el) continue;
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint(r.x + r.width/2, r.y + r.height/2);
            if (hit?.closest('.card') !== card) bad.push({id:card.dataset.id,part});
          }
        }
        box.scrollLeft = 0;
        return bad;
      })()`);
      result.checks.allCornersClickable = result.blocked.length === 0;
      report.scenes.push(result);
      await cdp.screenshot(path.join(out,name+'.png'));
      const failed = Object.entries(result.checks).filter(([,v]) => !v).map(([k]) => k);
      console.log(name + ': ' + (failed.length ? 'FAIL '+failed.join(', ') : 'PASS'));
    }
    // Real UI actions in each direction, with computer waits released explicitly.
    for (const [prefix,w,h] of [['desktop',1512,900],['medium',1024,560],['narrow',667,375]]) {
      await cdp.setMetrics(w,h);
      await cdp.eval(`GD.wait=()=>new Promise(r=>window.__releaseAI=r);GD.ai.decide=(s,seat)=>({cards:[s.hands[seat].find(c=>c.rank===5+seat)]});`);
      await cdp.eval(`(${fixture})('live')`);
      await cdp.eval('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))',true);
      await cdp.eval(`document.querySelector('#handCards .card[data-rank="5"]').scrollIntoView({block:'nearest',inline:'center'});`);
      await cdp.eval('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))',true);
      await cdp.click('#handCards .card[data-rank="5"] .corner .r');
      if(!(await cdp.eval(`document.querySelectorAll('#handCards .selected').length===1 && document.querySelector('#handCards .selected').dataset.rank==='5'`)))throw Error('Live fixture did not select the intended opening five');
      await cdp.click('#btnPlay');
      for (let seat=0;seat<4;seat++) {
        if (seat) await cdp.eval('window.__releaseAI()');
        await waitFor(()=>cdp.eval(`document.getElementById('activePlay').dataset.seat==='${seat}'`));
        await cdp.eval('new Promise(r=>setTimeout(r,175))',true);
        const result=await cdp.eval(`(${inspect})()`);
        result.name=prefix+'-live-seat-'+seat;
        result.checks.correctSeatPreview=await cdp.eval(`document.getElementById('${seat===0?'myPlay':'play-'+seat}').classList.contains('has-play')`);
        result.checks.previewEqualsTarget=await cdp.eval(`document.querySelector('#${seat===0?'myPlay':'play-'+seat} .mini-card').dataset.cardId===document.querySelector('#activePlay .mini-card').dataset.cardId`);
        report.scenes.push(result);
        await cdp.screenshot(path.join(out,result.name+'.png'));
        const failed=Object.entries(result.checks).filter(([,v])=>!v).map(([k])=>k);
        console.log(result.name+': '+(failed.length?'FAIL '+failed.join(', '):'PASS'));
      }
      const target=await cdp.eval(`document.querySelector('#activePlay .mini-card').dataset.cardId`);
      await cdp.eval('new Promise(r=>setTimeout(r,900))',true);
      if(!(await cdp.eval(`document.querySelectorAll('.seat-play.has-play').length===0 && document.querySelector('#activePlay .mini-card').dataset.cardId==='${target}'`))) report.errors.push(prefix+': expired previews changed target');
      await cdp.click('#historyToggle');
      const historyOK=await cdp.eval(`(() => {
        const panel=document.getElementById('playHistoryPanel').getBoundingClientRect(),dock=document.querySelector('.hand-dock').getBoundingClientRect();
        return panel.bottom<=dock.top+1 && panel.top>=0 && document.querySelectorAll('#historyList .history-row').length===4 && !GD.store.load().paused;
      })()`);
      if(!historyOK)report.errors.push(prefix+': expanded history overlaps controls or has stale rows');
      await cdp.screenshot(path.join(out,prefix+'-history-expanded.png'));
      await cdp.key('Escape','Escape',27);
      if(!(await cdp.eval(`document.getElementById('playHistoryPanel').classList.contains('hidden') && !GD.store.load().paused`)))report.errors.push(prefix+': history Escape paused game');
    }
    // Match the approved 22-card in-progress mock using actual successful actions.
    for(const [name,w,h] of [['desktop-progress-22',1512,900],['laptop-progress-22',1366,768],['short-laptop-progress-22',1366,640],['narrow-progress-22',667,375]]) {
    await cdp.setMetrics(w,h);
    await cdp.eval(`GD.wait=()=>new Promise(r=>window.__releaseAI=r);GD.ai.decide=(s,seat)=>({cards:seat===2?s.hands[seat].filter(c=>c.rank===10).slice(0,3).concat(s.hands[seat].filter(c=>c.rank===11&&c.suit==='H').slice(0,2)):null});`);
    await cdp.eval(`(${fixture})('thinking')`);
    await cdp.eval('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))',true);
    await cdp.eval('window.__releaseAI()');
    await waitFor(()=>cdp.eval(`document.getElementById('activePlay').dataset.seat==='2'`));
    await cdp.eval('window.__releaseAI()');
    await waitFor(()=>cdp.eval(`GD.store.load().awaiting.seat===0`));
    await cdp.eval('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))',true);
    const selectedIds=await cdp.eval(`(() => {const cards=[...document.querySelectorAll('#handCards .card')];return cards.filter(e=>e.dataset.rank==='13').slice(0,3).concat(cards.filter(e=>e.dataset.rank==='12').slice(0,2)).map(e=>e.dataset.id);})()`);
    for(const id of selectedIds)await cdp.click('#handCards .card[data-id="'+id+'"] .corner .r');
    await cdp.eval('new Promise(r=>setTimeout(r,175))',true);
    const progress=await cdp.eval(`(${inspect})()`);progress.name=name;
    report.scenes.push(progress);await cdp.screenshot(path.join(out,progress.name+'.png'));
    if(Object.values(progress.checks).includes(false))console.log(progress.name+': FAIL '+Object.entries(progress.checks).filter(([,v])=>!v).map(([k])=>k).join(', '));
    else console.log(progress.name+': PASS');
    }
    // Close a complete trick by real human/computer pass actions.
    const targetIds=await cdp.eval(`GD.store.load().trick.target.cards.map(c=>c.id).join(',')`);
    await cdp.click('#btnClear');await cdp.click('#btnPass');
    if(!(await cdp.eval(`GD.store.load().trick.target.cards.map(c=>c.id).join(',')==='${targetIds}'`)))report.errors.push('pass replaced central target');
    await cdp.eval('window.__releaseAI()');
    await waitFor(()=>cdp.eval(`!GD.store.load().trick.target`));
    if(!(await cdp.eval(`document.querySelectorAll('#activePlay .mini-card,.seat-play.has-play').length===0 && document.getElementById('historyList').lastElementChild.dataset.kind==='pass'`)))report.errors.push('trick close failed to clear target/previews or preserve pass');
    await cdp.screenshot(path.join(out,'desktop-new-trick.png'));
    await cdp.eval(`GD.wait=()=>new Promise(()=>{});`);
    await cdp.eval(`(${fixture})('large')`);
    await cdp.click('#btnPause');
    const paused = await cdp.eval(`!document.querySelector('.is-turn') && document.getElementById('turnIndicator').textContent === '对局已暂停'`);
    if (!paused) report.errors.push('pause status is stale');
    await cdp.click('#btnResume');
    await waitFor(() => cdp.eval(`document.querySelectorAll('[aria-current="true"]').length === 1`));
    await cdp.click('#btnAuto');
    if (!(await cdp.eval(`document.getElementById('turnIndicator').textContent.includes('托管中') && document.getElementById('selfStatus').dataset.state === 'thinking'`))) report.errors.push('auto-pilot status did not update');
    await cdp.click('#btnAuto');
    await cdp.click('#handCards .card .corner .r');
    await cdp.click('#btnClear');
    if (await cdp.eval(`!!document.querySelector('#handCards .selected')`)) report.errors.push('clear action did not clear cards');
    await cdp.click('#handCards .card .corner .r');
    await cdp.click('#btnPlay');
    if (!(await cdp.eval(`GD.store.load().hands[0].length === 26 && GD.store.load().awaiting.seat === 1`))) report.errors.push('primary play did not submit selected card');
    await cdp.eval(`(${fixture})('human')`);
    await cdp.click('#btnPass');
    if (!(await cdp.eval(`GD.store.load().awaiting.seat === 1 && document.getElementById('selfStatus').dataset.state === 'passed'`))) report.errors.push('pass action or shared status did not update');
    console.log('Live controls: '+(report.errors.length ? 'FAIL' : 'PASS'));
    report.errors.push(...cdp.exceptions, ...cdp.consoleErrors);
  } catch (error) {
    report.errors.push(error.stack || error.message);
    throw error;
  } finally {
    fs.writeFileSync(path.join(out,'browser-layout.json'),JSON.stringify(report,null,2)+'\n');
    cdp.close(); await cdp.shutdown();
  }
  if (report.errors.length || report.scenes.some(s => Object.values(s.checks).includes(false))) process.exitCode = 1;
})().catch(e => {console.error(e); process.exitCode=1;});
