/* Real settings handlers, media decoding, persistence and mobile offline cache. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {launch,waitFor}=require('./cdp.cjs');
const project=path.resolve(__dirname,'../..'),root=path.resolve(process.env.GUANDAN_VOICE_ROOT||project);
const out=path.resolve(process.env.GUANDAN_VOICE_EVIDENCE||path.join(project,'test/voice-settings-evidence'));fs.mkdirSync(out,{recursive:true});
const choose=(c,id,value)=>c.eval(`(()=>{const el=document.getElementById(${JSON.stringify(id)});el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
async function edition(url,width,height,offline=false){
  const c=await launch(url,{width,height,autoplay:false}),checks=[];
  const check=(name,result)=>{assert(result,name);checks.push(name);console.log(width+'x'+height+' '+name+': PASS');};
  const openSettings=async()=>{
    // The install button can appear during this first gesture and move the
    // mobile home grid. Keyboard activation keeps setup tied to its control.
    await c.eval('(()=>{const settingsButton=document.getElementById("btnHomeSettings");settingsButton.scrollIntoView({block:"center"});settingsButton.focus();})()');
    await c.key('Enter','Enter',13);
    await waitFor(()=>c.eval('!document.getElementById("settingsOverlay").classList.contains("hidden")'));
  };
  try{
    await waitFor(()=>c.eval('!!window.GD?.voicePreferences&&document.querySelectorAll(".voice-seat-row").length===4'));
    await openSettings();
    check('four independent accessible seat groups',await c.eval(`(()=>{
      const labels=['你','东家','对家','西家'];
      return [...document.querySelectorAll('.voice-seat-row')].every((row,i)=>row.getAttribute('aria-label')===labels[i]+'的报牌声线'&&row.querySelectorAll('select').length===2&&row.querySelector('button').getAttribute('aria-label').includes(labels[i]));
    })()`));
    check('initial panel stays at the top and rows fit',await c.eval(`(()=>{
      const panel=document.querySelector('.settings-panel');return panel.scrollTop===0&&panel.scrollWidth<=panel.clientWidth+1&&[...panel.querySelectorAll('select')].every(el=>el.getBoundingClientRect().width>=40);
    })()`));
    const result=await c.eval(`(()=>{
      const languages=GD.voicePreferences.languages.map(v=>v.id);let count=0;
      for(let seat=0;seat<4;seat++)for(const language of languages)for(const gender of ['male','female']){
        const before=GD.store.loadSettings().seatVoices;
        for(const [id,value]of [['setVoiceLanguage'+seat,language],['setVoiceGender'+seat,gender]]){
          const el=document.getElementById(id);el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));
        }
        const saved=GD.store.loadSettings(),expected=language==='mandarin'||GD.voicePreferences.installedProfiles().includes(language+'-'+gender);
        if(saved.seatVoices[seat].language!==language||saved.seatVoices[seat].gender!==gender||saved.voiceStyle!=='roles')return {ok:false,seat,language,gender,reason:'persistence'};
        if(before.some((v,i)=>i!==seat&&JSON.stringify(v)!==JSON.stringify(saved.seatVoices[i])))return {ok:false,reason:'other seat changed'};
        if(document.getElementById('btnVoicePreview'+seat).disabled===expected)return {ok:false,seat,language,gender,reason:'preview availability'};
        if(!expected&&!document.getElementById('voiceStatus'+seat).textContent.includes('待补充'))return {ok:false,reason:'missing status'};
        count++;
      }
      return {ok:true,count,expected:4*languages.length*2};
    })()`);
    check('all '+result.expected+' seat/language/gender combinations save independently',result.ok&&result.count===result.expected);
    await choose(c,'setVoiceStyle','calm');
    check('quick male choice preserves each language',await c.eval('GD.store.loadSettings().seatVoices.every(v=>v.gender==="male"&&v.language==="dongbei")'));
    for(const [seat,language,gender]of [[0,'yangzhou','female'],[1,'cantonese','female'],[2,'mandarin','male'],[3,'dongbei','female']]){
      await choose(c,'setVoiceLanguage'+seat,language);await choose(c,'setVoiceGender'+seat,gender);
    }
    await c.eval(`window.__heard=[];const originalPlay=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(){if(this.src.includes('/audio/voice/')){window.__media=this;__heard.push(this.src);}return originalPlay.apply(this,arguments);};`);
    const dialectProfiles=await c.eval('Object.keys(GD.VOICE_PACKS).filter(key=>GD.VOICE_PACKS[key].ready)');
    for(const profile of dialectProfiles){
      const [language,gender]=profile.split('-');
      await choose(c,'setVoiceLanguage0',language);await choose(c,'setVoiceGender0',gender);
      check(profile+' readiness is honest about approximate dialect quality',await c.eval(`(()=>{
        const approximate=GD.VOICE_PACKS[${JSON.stringify(profile)}].dialectQuality==='approximate';
        const unreviewed=GD.VOICE_PACKS[${JSON.stringify(profile)}].reviewStatus==='unreviewed';
        return document.getElementById('voiceStatus0').textContent===(unreviewed?'新试音，待试听':approximate?'近似口音，可离线试用':'已内置，可离线播放');
      })()`));
      await c.eval('document.getElementById("btnVoicePreview0").scrollIntoView({block:"center"})');await c.click('#btnVoicePreview0');
      await waitFor(()=>c.eval('window.__media&&__media.src.includes('+JSON.stringify('/'+profile+'/preview.mp3')+')&&__media.currentTime>.02&&Number.isFinite(__media.duration)'),10000,30);
      check('installed '+profile+' preview actually decodes and plays',true);
    }
    for(const profile of await c.eval('Object.keys(GD.VOICE_PACKS).filter(key=>GD.VOICE_PACKS[key].reviewStatus==="rejected")')){
      const [language,gender]=profile.split('-');
      await choose(c,'setVoiceLanguage0',language);await choose(c,'setVoiceGender0',gender);
      check('rejected '+profile+' keeps preference, explains withdrawal and never plays a fallback',await c.eval(`(()=>{
        GD.sound.cancel();const n=__heard.length,s=GD.store.loadSettings();
        const result=GD.sound.announce({ok:true,kind:'play',seat:0,play:{type:'single',value:8,size:1}},{key:${JSON.stringify('rejected-'+profile)}});
        return s.seatVoices[0].language===${JSON.stringify(language)}&&s.seatVoices[0].gender===${JSON.stringify(gender)}&&
          document.getElementById('btnVoicePreview0').disabled&&document.getElementById('voiceStatus0').textContent.includes('旧素材未通过')&&result===false&&__heard.length===n;
      })()`));
    }
    await choose(c,'setVoiceLanguage0','mandarin');await choose(c,'setVoiceGender0','male');
    await c.eval('document.getElementById("btnVoicePreview0").scrollIntoView({block:"center"})');await c.click('#btnVoicePreview0');
    await waitFor(()=>c.eval('__media.src.includes("/calm/preview.mp3")&&__media.currentTime>.02&&Number.isFinite(__media.duration)'),10000,30);
    check('Mandarin male preview decodes its own ordinary-language recording',true);
    await c.eval('GD.sound.cancel();GD.sound.announce({ok:true,kind:"play",seat:0,play:{type:"fullhouse",value:8,size:5}},{key:"mandarin-regression",remaining:12})');
    await waitFor(()=>c.eval('__media.src.includes("/calm/fullhouse.mp3")&&__media.currentTime>.02'),10000,30);
    check('Mandarin male game call stays separate from Sichuan Eric',await c.eval('GD.store.loadSettings().seatVoices[0].language==="mandarin"&&GD.voicePreferences.resolve(0,{language:"sichuan",gender:"male"}).profile!==GD.voicePreferences.resolve(0,GD.store.loadSettings().seatVoices[0]).profile'));
    if(await c.eval('GD.VOICE_PACKS["funing-male"]?.reviewStatus==="unreviewed"')){
      await choose(c,'setVoiceLanguage0','funing');await choose(c,'setVoiceGender0','male');
      check('Funing trial shows review status and source attribution',await c.eval(`document.getElementById('voiceStatus0').textContent==='试音素材，读音待校对'&&document.getElementById('voiceRoleHint').textContent.includes('老干部')&&document.getElementById('voiceRoleHint').textContent.includes('CC BY-NC-SA')`));
      for(const [id,play]of [['fullhouse',{type:'fullhouse',value:8,size:5}],['bomb-10',{type:'bomb',value:8,size:10}]]){
        await c.eval('GD.sound.cancel();GD.sound.announce({ok:true,kind:"play",seat:0,play:'+JSON.stringify(play)+'},{key:'+JSON.stringify('trial-'+id)+',remaining:12})');
        await waitFor(()=>c.eval('__media.src.includes('+JSON.stringify('/funing-male/'+id+'.mp3')+')&&__media.currentTime>.02'),10000,30);
        check('Funing trial game route actually decodes '+id,true);
      }
      await c.eval('document.querySelector(".settings-panel").scrollTop=0');
      await c.screenshot(path.join(out,width+'x'+height+'-funing-preview.png'));
      await choose(c,'setVoiceGender0','female');
      check('missing Funing female stays unavailable without a gender fallback',await c.eval('document.getElementById("btnVoicePreview0").disabled&&!GD.voicePreferences.resolve(0,GD.store.loadSettings().seatVoices[0]).ready'));
    }
    await choose(c,'setVoiceLanguage0','yangzhou');await choose(c,'setVoiceGender0','female');
    await c.eval('document.getElementById("btnVoicePreview1").scrollIntoView({block:"center"})');await c.click('#btnVoicePreview1');
    await waitFor(()=>c.eval('window.__media&&__media.src.includes("/cantonese-female/preview.mp3")&&__media.currentTime>.02&&Number.isFinite(__media.duration)'),10000,30);
    check('per-seat preview decodes the selected actual voice',true);
    await c.eval('GD.sound.cancel();GD.sound.announce({ok:true,kind:"play",seat:1,play:{type:"steel",value:8,size:6}},{key:"dialect-browser",remaining:4})');
    await waitFor(()=>c.eval('__media.src.includes("/cantonese-female/steel.mp3")&&__media.currentTime>.02'),10000,30);
    check('actual game calls decode the same selected voice',true);
    check('unavailable Yangzhou never plays Mandarin',await c.eval('(()=>{GD.sound.cancel();const n=__heard.length;const r=GD.sound.announce({ok:true,kind:"play",seat:0,play:{type:"single",value:8,size:1}},{key:"pending-dialect"});return r===false&&__heard.length===n&&!GD.sound.getVoiceState().active;})()'));
    await c.eval('document.getElementById("setVolume").value="0";document.getElementById("setVolume").dispatchEvent(new Event("input"))');
    check('zero volume disables all previews',await c.eval('[...document.querySelectorAll(".voice-seat-row button")].every(el=>el.disabled)&&document.getElementById("btnVoicePreview").disabled'));
    await c.eval('document.getElementById("setVolume").value="0.6";document.getElementById("setVolume").dispatchEvent(new Event("input"))');
    for(const [seat,language,gender]of [[0,'sichuan','female'],[1,'sichuan','male'],[2,'shanghai','female'],[3,'funing','male']]){
      await choose(c,'setVoiceLanguage'+seat,language);await choose(c,'setVoiceGender'+seat,gender);
    }
    await c.eval('document.querySelector(".settings-panel").scrollTop=0');
    await c.screenshot(path.join(out,width+'x'+height+'-voice-feedback.png'));
    for(const [seat,language,gender]of [[0,'yangzhou','female'],[1,'cantonese','female'],[2,'mandarin','male'],[3,'dongbei','female']]){
      await choose(c,'setVoiceLanguage'+seat,language);await choose(c,'setVoiceGender'+seat,gender);
    }
    await c.eval('document.querySelector(".settings-panel").scrollTop=0');
    await c.screenshot(path.join(out,width+'x'+height+'-settings.png'));
    const wanted=await c.eval('JSON.stringify(GD.store.loadSettings().seatVoices)');
    await c.eval('document.getElementById("btnSettingsClose").scrollIntoView({block:"end"})');await c.click('#btnSettingsClose');
    await c.send('Page.reload');await waitFor(()=>c.eval('document.readyState==="complete"&&!!window.GD?.voicePreferences'));
    check('all four choices survive a full page reload',await c.eval('JSON.stringify(GD.store.loadSettings().seatVoices)==='+JSON.stringify(wanted)));
    await openSettings();
    check('reopened controls restore the saved choices',await c.eval('GD.store.loadSettings().seatVoices.every((v,i)=>document.getElementById("setVoiceLanguage"+i).value===v.language&&document.getElementById("setVoiceGender"+i).value===v.gender)'));
    await c.eval('document.getElementById("setSound").scrollIntoView({block:"center"})');await c.click('#setSound');
    check('master mute stops voices and disables all seat controls',await c.eval('!GD.sound.getVoiceState().active&&[...document.querySelectorAll(".voice-seat-row select,.voice-seat-row button")].every(el=>el.disabled)'));
    await c.click('#setSound');
    if(offline){
      await waitFor(()=>c.eval('!!navigator.serviceWorker.controller'),45000,100);
      check('all ready dialect clips are cached before going offline',await c.eval(`(async()=>{
        const key=(await caches.keys()).find(k=>k.endsWith(':'+GD.VERSION)),cache=await caches.open(key);
        for(const profile of GD.voicePreferences.installedProfiles())for(const id of Object.keys(GD.VOICE_LINES)){
          const response=await cache.match(new URL('../audio/voice/'+profile+'/'+id+'.mp3?v='+GD.VERSION,location.href));
          if(!response||!(await response.arrayBuffer()).byteLength)return false;
        }return true;
      })()`,true));
      await c.send('Network.enable');await c.send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
      await c.send('Page.reload');await waitFor(()=>c.eval('document.readyState==="complete"&&!!window.GD?.voicePreferences&&!!navigator.serviceWorker.controller'));
      await openSettings();await c.eval('document.getElementById("btnVoicePreview3").scrollIntoView({block:"center"});window.__media=null;const play=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(){window.__media=this;return play.apply(this,arguments);};');
      await c.click('#btnVoicePreview3');await waitFor(()=>c.eval('window.__media&&__media.src.includes("/dongbei-female/preview.mp3")&&__media.currentTime>.02&&Number.isFinite(__media.duration)'),10000,30);
      check('mobile reload and dialect playback work with the network disabled',true);
    }
    assert.equal(c.exceptions.length,0,'browser exceptions');assert.equal(c.consoleErrors.length,0,'browser console errors');
    return {checks,exceptions:c.exceptions,consoleErrors:c.consoleErrors};
  }catch(error){await c.screenshot(path.join(out,width+'x'+height+'-failure.png'));throw error;}
  finally{c.close();await c.shutdown();}
}
(async()=>{
  const server=http.createServer((req,res)=>{
    const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname).replace(/^\/guandan\//,'');
    const file=path.resolve(root,pathname||'index.html');
    if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
    const actual=fs.existsSync(file)&&fs.statSync(file).isDirectory()?path.join(file,'index.html'):file;
    if(!fs.existsSync(actual)){res.writeHead(404).end();return;}
    const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.mp3':'audio/mpeg','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
    res.writeHead(200,{'Content-Type':types[path.extname(actual)]||'application/octet-stream','Cache-Control':'no-store'});fs.createReadStream(actual).pipe(res);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port+'/guandan/';
  try{
    const report={desktop:await edition('file://'+path.join(root,'index.html'),1512,823),mobile:await edition(base+'mobile/index.html',844,390,true),small:await edition(base+'mobile/index.html',568,320)};
    fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');
    console.log('Browser checks: '+Object.values(report).reduce((n,r)=>n+r.checks.length,0)+' passed.');
  }finally{await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
