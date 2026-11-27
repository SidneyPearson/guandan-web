/* Check the rendered motif, rather than its full-card container, against card center.
 * node test/browser/card-centering.cjs [--baseline]
 * Uses isolated storage and real rendering / selection / submission.
 */
const fs=require('node:fs');
const path=require('node:path');
const {launch}=require('./cdp.cjs');
const out=path.resolve(__dirname,'../card-centering-evidence');
fs.mkdirSync(out,{recursive:true});
const baseline=process.argv.includes('--baseline');
const settle=c=>c.eval('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))',true);
function fixture() {
  GD.wait=()=>new Promise(()=>{});
  GD.store.saveSettings({...GD.store.loadSettings(),sound:false});
  const pool=GD.buildDeck(),take=(rank,suit)=>{
    const i=pool.findIndex(c=>c.rank===rank&&(suit===undefined||c.suit===suit));
    if(i<0)throw Error('Unavailable fixture card');return pool.splice(i,1)[0];
  };
  const own=[[3,'S'],[4,'H'],[5,'D'],[6,'C'],[2,'H'],[14,'C'],[14,'D'],[14,'S'],[16],[17],
    [8,'C'],[8,'D'],[8,'H'],[8,'S']].map(([r,s])=>take(r,s));
  for(const c of GD.shuffle(pool.filter(c=>c.rank>=9&&c.rank<=13),GD.mulberry32(401)).slice(0,13))
    own.push(pool.splice(pool.findIndex(p=>p.id===c.id),1)[0]);
  const rest=GD.shuffle(pool,GD.mulberry32(402)),s=GD.game.newMatch('normal',{leader:0});
  s.hands=[own,rest.splice(0,27),rest.splice(0,27),rest];
  GD.game.beginHandPlay(s,0);s.organize=true;
  if(!GD.game.validateState(s))throw Error('Invalid centering fixture');
  GD.store.save(s);document.getElementById("btnStart").click();document.getElementById("btnConfirmYes").click();
}
function inspect() {
  const rect=e=>e.getBoundingClientRect();
  const results=[];
  for(const card of document.querySelectorAll('#handCards .card,#activePlay .mini-card,.history-cards .mini-card')) {
    if(!card.getClientRects().length)continue;
    let x,y;
    if(card.classList.contains('joker')) {
      const r=rect(card.querySelector('.joker-emblem'));x=r.x+r.width/2;y=r.y+r.height/2;
    } else {
      const svg=card.querySelector('.center-suit svg');
      if(svg) {
        const b=svg.getBBox(),p=new DOMPoint(b.x+b.width/2,b.y+b.height/2).matrixTransform(svg.getScreenCTM());
        x=p.x;y=p.y;
      } else {
        const range=document.createRange();range.selectNodeContents(card.querySelector('.center-suit'));
        const r=range.getBoundingClientRect();x=r.x+r.width/2;y=r.y+r.height/2;
      }
    }
    const r=rect(card),dx=x-(r.x+r.width/2),dy=y-(r.y+r.height/2);
    results.push({label:card.querySelector('.corner').textContent,area:card.closest('#handCards')?'hand':card.closest('#activePlay')?'central':'history',
      grouped:!!card.querySelector('.group-flag'),dx,dy,centered:Math.abs(dx)<.75&&Math.abs(dy)<.75});
  }
  return results;
}
function gallery() {
  const gallery=document.createElement('section');
  gallery.style.cssText='position:fixed;inset:0;z-index:100;background:#155d4c;padding:24px;overflow:auto';
  const heading=document.createElement('p');heading.textContent='牌面主图案 · 居中显示';heading.style.margin='0 0 24px';gallery.appendChild(heading);
  const row=document.createElement('div');row.className='hand-cards';
  row.style.cssText='position:relative;display:flex;align-items:flex-start;justify-content:center;gap:18px;overflow:visible;min-height:0;height:auto';
  const cards=[...document.querySelectorAll('#handCards .card')];
  for(const [rank,suit] of [[3,'♠'],[4,'♥'],[5,'♦'],[6,'♣'],[2,'♥'],[16],[17]]) {
    const original=cards.find(c=>Number(c.dataset.rank)===rank&&(!suit||c.querySelector('.corner .s')?.textContent===suit));
    const card=original.cloneNode(true);card.style.cssText='position:relative;left:auto;top:auto;margin:0;transform:none';
    if(rank===3)card.id='centering-spade';row.appendChild(card);
  }
  gallery.appendChild(row);document.getElementById('table').appendChild(gallery);
}
(async()=>{
  const report={scenes:[]};
  const entries=[['desktop','index.html',[[1512,900],[1366,768],[1024,560],[667,375]]],
    ['mobile','mobile/index.html',[[852,393],[932,430],[667,240],[1180,820]]]];
  for(const [entry,file,sizes] of entries) {
    const c=await launch('file://'+path.resolve(__dirname,'../..',file),{width:852,height:393});
    try {
      for(const [w,h] of baseline?[sizes[0]]:sizes) {
        await c.setMetrics(w,h,1,entry==='mobile');
        await c.eval('('+fixture+')()');await settle(c);
        for(const id of await c.eval('[...document.querySelectorAll(\'#handCards .card[data-rank="8"]\')].map(c=>c.dataset.id)')) {
          const selector='#handCards .card[data-id="'+id+'"] .corner .r';
          await c.eval('document.querySelector('+JSON.stringify(selector)+').scrollIntoView({block:"nearest",inline:"center"})');
          await settle(c);await c.click(selector);
        }
        await c.click('#btnPlay');await settle(c);await c.click('#historyToggle');await settle(c);
        const marks=await c.eval('('+inspect+')()');
        const checks={allMotifsCentered:marks.every(m=>m.centered),bothJokersPresent:marks.filter(m=>/王/.test(m.label)).length===2,
          groupedCardChecked:marks.some(m=>m.grouped),centralAndHistoryChecked:marks.filter(m=>m.area==='central').length===4&&marks.filter(m=>m.area==='history').length===4,
          actualBombSubmitted:await c.eval('GD.store.load().hands[0].length===23&&GD.store.load().trick.target.type==="bomb"')};
        const name=entry+'-'+w+'x'+h;report.scenes.push({name,checks,marks});
        console.log(name+': '+(Object.entries(checks).filter(([,ok])=>!ok).map(([k])=>k).join(', ')||'PASS'));
        if(w===sizes[0][0]) {
          await c.eval('('+gallery+')()');await settle(c);await c.screenshot(path.join(out,name+(baseline?'-before':'-after')+'.png'));
          const r=await c.rect('#centering-spade');
          const shot=await c.send('Page.captureScreenshot',{format:'png',clip:{x:r.x,y:r.y,width:r.w,height:r.h,scale:4}});
          fs.writeFileSync(path.join(out,entry+'-spade'+(baseline?'-before':'-after')+'.png'),Buffer.from(shot.data,'base64'));
          await c.eval('document.querySelector("#table > section:last-child")?.remove()');
        }
      }
      if(c.exceptions.length||c.consoleErrors.length)throw Error('Browser errors');
    } finally {c.close();await c.shutdown();}
  }
  fs.writeFileSync(path.join(out,baseline?'before.json':'report.json'),JSON.stringify(report,null,2)+'\n');
  const bad=report.scenes.filter(s=>Object.values(s.checks).includes(false));
  console.log(report.scenes.length+' scenes, '+bad.length+' failures.');if(bad.length)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1;});
