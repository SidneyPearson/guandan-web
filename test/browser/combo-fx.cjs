/* Real submissions and real media decoding in isolated desktop Chrome; mobile sizes are simulated. */
const fs=require('node:fs'),path=require('node:path');
const {launch,waitFor}=require('./cdp.cjs');
const {enter}=require('./bomb-tiers.cjs');
const entry=new URL(process.argv[2]||'file://'+path.resolve(__dirname,'../../index.html')).href;
const out=path.resolve(__dirname,'../combo-evidence');fs.mkdirSync(out,{recursive:true});
const durations={straight:900,dpairs:960,steel:1040};
const phase=(cdp,f)=>cdp.eval('new Promise(r=>setTimeout(r,Math.max(0,window.__lastFX.started+'+Math.round(f)+'-performance.now())))',true);
async function edition(name,url,width,height,fullOnly=false){
  const cdp=await launch(url,{width,height,autoplay:false}),scenes=[];
  try{
    for(const type of ['straight','dpairs','steel'])for(const [mode,settings]of fullOnly?[['full',{}]]:[['full',{}],['simple',{fx:'simple'}],['off',{fx:'off'}],['reduced',{reduceMotion:true}]]){
      await enter(cdp,url,type,{sound:true,voice:true,...settings},false);
      await cdp.eval('window.__media=null;const nativePlay=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(){window.__media=this;return nativePlay.apply(this,arguments);};');
      await cdp.click('#btnPlay');
      await waitFor(()=>cdp.eval('window.__media&&Number.isFinite(__media.duration)&&__media.currentTime>0'),4000,20);
      const media=await cdp.eval('({src:__media.src,duration:__media.duration,time:__media.currentTime})');
      await phase(cdp,mode==='off'||mode==='reduced'?150:durations[type]*.5);
      const state=await cdp.eval(`(()=>{
        const root=document.querySelector('.fx-combo'),p=GD.store.load().trick.target;
        const ranks=GD.rules.seqWindow(p.type,p.value).ranks;
        if(!root)return {root:false,statics:[...document.querySelectorAll('.fx-static')].map(e=>e.textContent),nodes:document.getElementById('fxLayer')?.children.length||0,ranks};
        const r=root.querySelector('.fx-combo-title').getBoundingClientRect(),tiles=[...root.querySelectorAll('.fx-combo-card')];
        return {root:true,type:root.dataset.comboType,tiles:tiles.map(e=>e.textContent),ranks,
          visible:tiles.some(e=>parseFloat(getComputedStyle(e).opacity)>0),
          titleFits:r.x>=0&&r.y>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,
          pointerPasses:getComputedStyle(document.getElementById('fxLayer')).pointerEvents==='none',
          slabs:root.querySelectorAll('.fx-steel-slab').length,links:root.querySelectorAll('.fx-pair-link').length};
      })()`);
      const checks={realSubmission:await cdp.eval('GD.store.load().trick.target.type==='+JSON.stringify(type)+'&&GD.game.validateState(GD.store.load())'),
        voiceDecoded:new URL(media.src).pathname.endsWith('/'+type+'.mp3')&&media.duration>.1&&media.time>0,
        settingRespected:mode==='off'?!state.root&&state.nodes===0:mode==='reduced'?!state.root&&state.statics.length===1:state.root&&state.type===type&&state.visible&&state.titleFits&&state.pointerPasses};
      if(state.root){
        const expected=state.ranks.flatMap(r=>Array(type==='straight'?1:type==='dpairs'?2:3).fill(String(r)));
        checks.trueRanks=JSON.stringify(state.tiles)===JSON.stringify(expected);
        checks.distinctShape=type==='straight'?state.tiles.length===5:type==='dpairs'?state.links===3:state.slabs===2;
        if(mode==='full')await cdp.screenshot(path.join(out,name+'-'+type+'.png'));
        const start=await cdp.eval('window.__lastFX.started');
        await cdp.eval('window.__root=document.querySelector(".fx-combo");GD.fx.act(window.__lastFX)');
        checks.noDuplicate=await cdp.eval('window.__root===document.querySelector(".fx-combo")');
        await cdp.eval('new Promise(r=>setTimeout(r,Math.max(0,'+(start+durations[type]+180)+'-performance.now())))',true);
        checks.cleanedUp=await cdp.eval('!document.querySelector(".fx-combo")&&!GD.fx.getPerf().active');
      }
      await cdp.click('#btnPause');
      checks.pauseClears=await cdp.eval('!GD.sound.getVoiceState().active&&(!document.getElementById("fxLayer")||!document.getElementById("fxLayer").children.length)&&document.querySelectorAll(".avatar").length===4&&!!document.getElementById("activePlay")');
      scenes.push({type,mode,state,media,checks});console.log(name+'-'+type+'-'+mode+': '+(Object.entries(checks).filter(([,v])=>!v).map(([n])=>n).join(', ')||'PASS'));
    }
    return{scenes,exceptions:cdp.exceptions,consoleErrors:cdp.consoleErrors};
  }finally{cdp.close();await cdp.shutdown();}
}
(async()=>{
  const mobile=new URL('mobile/index.html',entry).href;
  const report={desktop:await edition('desktop',entry,1512,823),mobile:await edition('mobile',mobile,844,390),short:await edition('short',mobile,667,240,true)};
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');
  const failures=Object.entries(report).flatMap(([n,r])=>[...r.scenes.flatMap(s=>Object.entries(s.checks).filter(([,v])=>!v).map(([k])=>n+'-'+s.type+'-'+s.mode+': '+k)),...(r.exceptions.length||r.consoleErrors.length?[n+': browser errors']:[])]);
  console.log('Combo effects and voices: '+failures.length+' failures.');if(failures.length){console.error(failures.join('\n'));process.exitCode=1;}
})().catch(e=>{console.error(e);process.exitCode=1;});
