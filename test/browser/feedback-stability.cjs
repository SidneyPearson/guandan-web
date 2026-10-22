/* Selection / hint feedback must not move the hand, table or action buttons. */
const fs = require('node:fs');
const path = require('node:path');
const { launch, waitFor } = require('./cdp.cjs');
const { fixture, sizes, settle } = require('./mobile-layout.cjs');
const url = process.argv[2] || 'file://' + path.resolve(__dirname,'../../mobile/index.html');
const out = path.resolve(__dirname,'../feedback-stability-evidence');
fs.mkdirSync(out,{recursive:true});

function sample() {
  const rect = el => { const r=el.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom}; };
  const hand=document.getElementById('handCards'),feedback=document.querySelector('.decision-context');
  const anchors=Object.fromEntries(['.hand-viewport','#handCards','#tableCenter','.action-bar','.secondary-actions','#selfStatus'].map(s=>[s,rect(document.querySelector(s))]));
  const cards=Object.fromEntries([...hand.children].map(card=>[card.dataset.id,{top:rect(card).y+hand.scrollTop,left:card.style.left,height:rect(card).h}]));
  const info=rect(feedback),bounds=rect(hand);
  const overlap=(a,b)=>a.x<b.right-.5&&a.right>b.x+.5&&a.y<b.bottom-.5&&a.bottom>b.y+.5;
  const active=!!document.querySelector('#hintBar:not(:empty),#selectInfo:not(:empty)');
  const visibleFaces=[...hand.children].map(rect).map(r=>({...r,y:Math.max(r.y,bounds.y),bottom:Math.min(r.bottom,bounds.bottom)})).filter(r=>r.bottom>r.y);
  return {anchors,cards,feedback:info,text:document.querySelector('.hand-feedback').textContent,
    checks:{feedbackClearCards:!active||visibleFaces.every(r=>!overlap(info,r)),
      feedbackClearButtons:!active||['.action-bar','.secondary-actions'].every(s=>!overlap(info,anchors[s])),
      feedbackInWindow:!active||(info.x>=0&&info.right<=innerWidth&&info.y>=0&&info.bottom<=innerHeight)}};
}
function compare(before,after) {
  const same=selector=>['x','y','w','h'].every(key=>Math.abs(before.anchors[selector][key]-after.anchors[selector][key])<.5);
  return {...after.checks,handPositionStable:same('.hand-viewport')&&same('#handCards'),centerPositionStable:same('#tableCenter'),
    controlsPositionStable:same('.action-bar')&&same('.secondary-actions')&&same('#selfStatus'),
    allCardsKeepVerticalPosition:Object.entries(before.cards).every(([id,c])=>after.cards[id]&&Math.abs(c.top-after.cards[id].top)<.5&&c.height===after.cards[id].height&&c.left===after.cards[id].left)};
}
(async()=>{
  const c=await launch(url,{width:852,height:393}),report={url,scenes:[]};
  try {
    report.version=await c.eval('GD.VERSION');
    for(const [name,w,h,left,right,bottom] of sizes) {
      await c.setMetrics(w,h,1,true);
      await c.eval(`document.documentElement.style.setProperty('--mobile-safe-left','${left}px');document.documentElement.style.setProperty('--mobile-safe-right','${right}px');document.documentElement.style.setProperty('--mobile-safe-bottom','${bottom}px');`);
      await c.eval('('+fixture+")('reference')");await settle(c);
      const baseline=await c.eval('('+sample+')()');
      await c.screenshot(path.join(out,name+'-empty.png'));
      const capture=async label=>{
        await settle(c);const after=await c.eval('('+sample+')()'),checks=compare(baseline,after);
        const scene={name:name+'-'+label,before:baseline.anchors,after:after.anchors,text:after.text,checks};
        report.scenes.push(scene);
        const failed=Object.entries(checks).filter(([,ok])=>!ok).map(([name])=>name);
        console.log(scene.name+': '+(failed.length?'FAIL '+failed.join(', '):'PASS'));
        if(['wild-bomb','hint'].includes(label))await c.screenshot(path.join(out,scene.name+'.png'));
      };
      const ids=await c.eval('[...document.querySelectorAll(\'#handCards .card[data-group-rank="14"]\')].map(c=>c.dataset.id)');
      for(let i=0;i<ids.length;i++) {
        const selector='#handCards .card[data-id="'+ids[i]+'"] .corner .r';
        await c.eval('document.querySelector('+JSON.stringify(selector)+').scrollIntoView({block:"nearest",inline:"center"})');await settle(c);
        await c.click(selector);await capture(i===ids.length-1?'wild-bomb':'selection-'+(i+1));
      }
      await c.click('#btnClear');await capture('cleared');
      await c.click('#btnHint');await waitFor(()=>c.eval('document.getElementById("hintBar").textContent.length>0'));await capture('hint');
      await c.click('#btnHint');await capture('next-hint');
      await c.click('#btnClear');await capture('hint-cleared');
    }
    report.exceptions=c.exceptions;report.consoleErrors=c.consoleErrors;
  } finally {c.close();await c.shutdown();fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');}
  const failed=report.scenes.filter(s=>Object.values(s.checks).includes(false));
  console.log(report.scenes.length+' feedback transitions, '+failed.length+' failures.');
  if(failed.length||report.exceptions.length||report.consoleErrors.length)process.exitCode=1;
})().catch(error=>{console.error(error);process.exitCode=1;});
