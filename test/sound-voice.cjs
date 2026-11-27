/* Per-seat routing, overlapping playback and failure isolation; listening is separate. */
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
function fixture(){
  const players=[],timers=new Map();let clock=0,serial=0;
  class Audio {
    constructor(){this.plays=0;this.pauses=0;this.paused=true;players.push(this);}
    play(){this.plays++;this.paused=false;return Promise.resolve();}
    pause(){this.pauses++;this.paused=true;}
  }
  const speechMath=Object.create(Math);speechMath.random=()=>.999;
  const context={document:{currentScript:{src:'https://example.test/sub/js/sound.js'}},URL,Audio,Math:speechMath,
    setTimeout(fn,ms){const id=++serial;timers.set(id,{fn,at:clock+ms});return id;},clearTimeout(id){timers.delete(id);}};
  context.window=context;
  for(const name of ['version','voice-lines','voice-config','voice-packs','sound'])vm.runInNewContext(fs.readFileSync(path.join(root,'js',name+'.js'),'utf8'),context);
  const sound=context.GD.sound;let actionSerial=0;
  const action=(type='steel',seat=0,value=7,size=6)=>({ok:true,kind:'play',seat,play:{type,value,size}});
  const say=(r=action(),opts={})=>sound.announce(r,{key:'voice-'+(++actionSerial),level:7,...opts});
  const advance=ms=>{clock+=ms;for(const [id,timer]of [...timers])if(timer.at<=clock){timers.delete(id);timer.fn();}};
  return {context,sound,players,action,say,advance};
}
const clip=audio=>new URL(audio.src).pathname.split('/').pop().replace('.mp3','');
let n=0;
async function check(name,fn){await fn(fixture());n++;console.log('✓ '+name);}
(async()=>{
  await check('four complete packs use four different actual neural speakers',({context})=>{
    const m=JSON.parse(fs.readFileSync(path.join(root,'audio/voice/manifest.json'),'utf8'));
    assert.equal(context.GD.VOICE_PROFILES.length,4);
    assert.equal(new Set(Object.values(m.profiles).map(p=>p.voice)).size,4);
    for(const profile of context.GD.VOICE_PROFILES)for(const id of Object.keys(context.GD.VOICE_LINES))
      assert(fs.statSync(path.join(root,'audio/voice',profile,id+'.mp3')).size>1000,profile+'/'+id);
    assert.equal(new Set(Object.values(m.profiles).map(p=>p.lines['pass-0'])).size,4);
  });
  await check('clips resolve beneath the repository subpath and include the product version',({context,say,players})=>{
    assert(say());assert.equal(new URL(players[0].src).pathname,'/sub/audio/voice/bright/steel.mp3');
    assert.equal(new URL(players[0].src).searchParams.get('v'),context.GD.VERSION);
  });
  await check('same action is deduplicated even after another seat speaks',({sound,say,action,players})=>{
    assert(say(action(),{key:'same'}));say(action('single',1));const plays=players.reduce((n,p)=>n+p.plays,0);
    assert(!sound.announce(action(),{key:'same'}));assert.equal(players.reduce((n,p)=>n+p.plays,0),plays);
  });
  await check('four seats keep distinct fixed speakers and can all play concurrently',({sound,say,action,players,context})=>{
    for(let seat=0;seat<4;seat++)say(action('steel',seat));
    assert.equal(sound.getVoiceState().activeCount,4);assert.equal(players.length,4);
    assert(players.every(p=>!p.paused));
    assert.deepEqual(Array.from(sound.getVoiceState().voices,v=>v.profile),Array.from(context.GD.VOICE_SEATS));
  });
  await check('next-seat passes overlap a strong call without cutting it or waiting',({sound,say,action,players})=>{
    say(action('jokers'));const first=players[0],pauses=first.pauses;
    assert(say({ok:true,kind:'pass',seat:1},{sequence:4}));
    assert.equal(first.pauses,pauses);assert(!first.paused);assert(!players[1].paused);
    assert.equal(sound.getVoiceState().activeCount,2);assert.equal(clip(first),'jokers');
  });
  await check('only the same seat replaces its own old line',({sound,say,action,players})=>{
    say(action());const a=players[0],oldEnd=a.onended;
    say(action('dpairs',1));const b=players[1],pauses=b.pauses;
    say(action('straight'));oldEnd();
    assert.equal(clip(a),'straight');assert.equal(b.pauses,pauses);assert.equal(clip(b),'dpairs');
    assert.equal(sound.getVoiceState().activeCount,2);
  });
  await check('low-card follow-up stays on its own channel while another seat speaks',({sound,say,action,players})=>{
    say(action(),{remaining:2});const a=players[0];say(action('straight',1));const b=players[1];
    const oldEnd=a.onended;oldEnd();assert.equal(clip(a),'last2');oldEnd();assert.equal(clip(a),'last2');
    assert(!b.paused);a.onended();assert.equal(sound.getVoiceState().activeCount,1);assert(!b.paused);
  });
  await check('level-card weights report the true level',({say,action,players})=>{
    say(action('pair',0,15,2));assert.equal(clip(players[0]),'pair-7');
  });
  await check('bomb size and four kings have separate accurate calls',({say,action,players})=>{
    say(action('bomb',0,9,8));assert.equal(clip(players[0]),'bomb-8');
    say(action('jokers',0,1e12,4));assert.equal(clip(players[0]),'jokers');
  });
  await check('optional uniform style preserves the saved preference',({sound,say,action,players})=>{
    sound.setVoice(true,'calm');say(action('steel',0));say(action('steel',1));
    assert(players.every(p=>p.src.includes('/calm/')));assert.equal(sound.getVoiceState().activeCount,2);
  });
  await check('default per-seat preferences retain the existing four real speakers',({context,sound,say,action,players})=>{
    sound.setVoice(true,'roles',context.GD.voicePreferences.normalize(null));
    for(let seat=0;seat<4;seat++)say(action('steel',seat));
    assert.deepEqual(players.map(p=>new URL(p.src).pathname.split('/').at(-2)),Array.from(context.GD.VOICE_SEATS));
  });
  await check('each gender selection controls actual calls and its own preview',({context,sound,say,action,players})=>{
    const prefs=context.GD.voicePreferences.normalize(null).map(p=>({...p,gender:'female'}));
    sound.setVoice(true,'roles',prefs);
    for(let seat=0;seat<4;seat++){
      say(action('steel',seat));const expected=context.GD.voicePreferences.resolve(seat,prefs[seat]).profile;
      assert(players.find(p=>p.src.includes('/'+expected+'/steel.mp3')));
      assert(sound.previewSeat(seat));assert.equal(sound.getVoiceState().profile,expected);
    }
    assert.equal(sound.getVoiceState().activeCount,5);
  });
  await check('changing one seat stops only that seat and the preview',({context,sound,say,action,players})=>{
    const prefs=context.GD.voicePreferences.normalize(null);sound.setVoice(true,'roles',prefs);
    for(let seat=0;seat<4;seat++)say(action('jokers',seat));
    sound.previewSeat(0);const pauses=players.map(p=>p.pauses);
    prefs[2].gender='male';sound.setVoice(true,'roles',prefs);
    assert(players[2].paused&&players[4].paused);
    for(const seat of [0,1,3]){assert.equal(players[seat].pauses,pauses[seat]);assert(!players[seat].paused);}
    say(action('steel',2));assert(players[2].src.includes('/bold/steel.mp3'));
  });
  await check('unavailable dialects never become Mandarin or stop another seat',({context,sound,say,action,players})=>{
    const prefs=context.GD.voicePreferences.normalize(null);prefs[2]={language:'yangzhou',gender:'male'};
    sound.setVoice(true,'roles',prefs);say(action('steel',1));
    const before=players.reduce((n,p)=>n+p.plays,0);
    assert.equal(say(action('steel',2)),false);assert.equal(sound.previewSeat(2),false);
    assert.equal(players.reduce((n,p)=>n+p.plays,0),before);assert(!players[0].paused);
    assert(sound.preview('roles'));const preview=sound.getVoiceState().voices.find(v=>v.preview);
    assert.equal(preview.ids.length,3);assert(!preview.profiles.includes(null));
  });
  await check('installed dialect packs route game, low-card calls and preview through the same voice',({context,sound,say,action,players})=>{
    context.GD.VOICE_PACKS={'sichuan-male':{ready:true}};
    const prefs=context.GD.voicePreferences.normalize(null);prefs[1]={language:'sichuan',gender:'male'};
    sound.setVoice(true,'roles',prefs);assert(say(action('bomb',1,9,7),{remaining:1}));
    assert(players[0].src.includes('/sichuan-male/bomb-7.mp3'));
    players[0].onended();assert(players[0].src.includes('/sichuan-male/last1.mp3'));
    assert(sound.previewSeat(1));assert(players[1].src.includes('/sichuan-male/preview.mp3'));
  });
  await check('jiefeng uses the chosen language and gender of both actual participants',({context,sound,say,players,advance})=>{
    context.GD.VOICE_PACKS={'cantonese-female':{ready:true},'dongbei-male':{ready:true}};
    const prefs=context.GD.voicePreferences.normalize(null);
    prefs[0]={language:'cantonese',gender:'female'};prefs[2]={language:'dongbei',gender:'male'};
    sound.setVoice(true,'roles',prefs);assert(say({ok:true,kind:'pass',seat:1,event:{type:'jiefeng',outSeat:0,seat:2}}));
    assert(players[0].src.includes('/cantonese-female/jiefeng-handoff.mp3'));advance(520);
    assert(players[1].src.includes('/dongbei-male/jiefeng-reply.mp3'));
  });
  await check('all unavailable preferences and malformed preview seats remain silent without throwing',({context,sound,say,action})=>{
    sound.setVoice(true,'roles',Array.from({length:4},()=>({language:'yangzhou',gender:'female'})));
    for(let seat=0;seat<4;seat++)assert.equal(say(action('steel',seat)),false);
    assert.equal(sound.preview('roles'),false);
    for(const seat of [-1,4,NaN,'0',null])assert.equal(sound.previewSeat(seat),false);
    assert.equal(sound.getVoiceState().activeCount,0);
  });
  await check('passes alternate without inventing a partner interaction',({say,players})=>{
    const pass={ok:true,kind:'pass',seat:1};say(pass,{sequence:2});assert.equal(clip(players[0]),'pass-0');
    say(pass,{sequence:3});assert.equal(clip(players[0]),'pass-1');
    assert(!say({...pass,event:{type:'jiefeng'}}));
  });
  await check('each seat exhausts its own six pass lines independently of the global action sequence',({say,players})=>{
    for(let round=0;round<6;round++)for(let seat=0;seat<4;seat++){
      say({ok:true,kind:'pass',seat},{sequence:round*4+seat});
      assert.equal(clip(players[seat]),'pass-'+round);
    }
  });
  await check('pass bags vary their order and avoid repeats across refills and response modes',({context,say,players})=>{
    const pass={ok:true,kind:'pass',seat:0,followed:{seat:1,play:{type:'single',value:7,size:1}}};
    let previous=null;const cycles=[];
    for(let round=0;round<3;round++){
      context.Math.random=round%2?()=>0:()=>.999;
      const cycle=[];
      for(let i=0;i<6;i++){say(pass,{canBeat:true});const id=clip(players[0]);assert.notEqual(id,previous);previous=id;cycle.push(id);}
      assert.equal(new Set(cycle).size,6);cycles.push(cycle.join(','));
    }
    assert.notEqual(cycles[0],cycles[1]);
    for(let i=0;i<30;i++){
      say(pass,{canBeat:i%3!==0});const id=clip(players[0]);assert.notEqual(id,previous);previous=id;
      if(i%3!==0)assert(!id.startsWith('pass-unable-'));
    }
  });
  for(const scenario of [
    {name:'confirmed inability to beat an opponent',target:1,canBeat:false,expected:'pass-unable-0'},
    {name:'strategically declining a playable response',target:1,canBeat:true,expected:'pass-0'},
    {name:'letting a partner keep control',target:2,canBeat:false,expected:'pass-0'},
    {name:'unknown response availability',target:1,expected:'pass-0'},
    {name:'missing previous play context',target:null,canBeat:false,expected:'pass-0'},
  ])await check('pass chatter handles '+scenario.name,({say,players})=>{
    const followed=scenario.target===null?null:{seat:scenario.target,play:{type:'single',value:7,size:1}};
    say({ok:true,kind:'pass',seat:0,followed},{canBeat:scenario.canBeat});
    assert.equal(clip(players[0]),scenario.expected);
  });
  await check('ordinary replies choose one short call or the card name without appending both',({sound,say,action,players})=>{
    const r={...action('pair',0,13,2),followed:{seat:1,play:{type:'pair',value:12,size:2}}};
    for(const expected of ['beat-0','beat-1','pair-13','beat-2','beat-0','pair-13']){
      say(r,{remaining:5});
      assert.deepEqual(Array.from(sound.getVoiceState().ids),[expected]);
      assert.equal(clip(players[0]),expected);players[0].onended();
      assert(!sound.getVoiceState().active,'a short reply never queues the card name');
    }
  });
  await check('every seat uses short replies twice in three turns and rotates its own variants',({sound,say,action})=>{
    for(let seat=0;seat<4;seat++){
      const calls=[];
      for(let i=0;i<9;i++){
        say({...action('single',seat,13,1),followed:{seat:seat^1,play:{type:'single',value:12,size:1}}},{remaining:6});
        const ids=sound.getVoiceState().voices.find(v=>v.seat===seat).ids;
        assert.equal(ids.length,1);calls.push(ids[0]);
      }
      assert.equal(calls.filter(id=>id.startsWith('beat-')).length,6);
      assert.equal(calls.filter(id=>id==='single-13').length,3);
      const short=calls.filter(id=>id.startsWith('beat-'));
      assert.equal(new Set(short).size,3);
      assert(short.every((id,i)=>!i||id!==short[i-1]));
    }
  });
  await check('leads and responses to a partner never claim to beat an opponent',({sound,say,action})=>{
    for(const followed of [null,{seat:2,play:{type:'single',value:3,size:1}},{seat:5,play:{type:'single'}},{seat:1}]){
      say({...action('single'),followed},{remaining:5});
      assert.deepEqual(Array.from(sound.getVoiceState().ids),['single-7']);
    }
  });
  await check('special plays and finishing calls retain priority over generic chatter',({sound,say,action})=>{
    const followed={seat:1,play:{type:'single',value:3,size:1}};
    for(const type of ['straight','steel','dpairs','sflush','bomb','jokers']){
      say({...action(type),followed},{remaining:8});
      assert(sound.getVoiceState().ids.every(id=>!id.startsWith('beat-')));
    }
    say({...action('single'),followed},{remaining:0});
    assert.deepEqual(Array.from(sound.getVoiceState().ids),['single-7']);
  });
  await check('ordinary low-card plays only warn about the remaining cards',({sound,say,action})=>{
    for(const remaining of [1,2])for(const type of ['single','pair','triple','fullhouse'])for(const followed of [null,{seat:1,play:{type,value:6,size:1}}]){
      say({...action(type),followed},{remaining});
      assert.deepEqual(Array.from(sound.getVoiceState().ids),['last'+remaining]);
    }
  });
  await check('special plays keep their actual call before a low-card warning',({sound,say,action})=>{
    say(action('bomb',0,9,8),{remaining:1});
    assert.deepEqual(Array.from(sound.getVoiceState().ids),['bomb-8','last1']);
  });
  await check('duplicate notifications cannot consume the next reply variation',({sound,say,action})=>{
    const r={...action('single'),followed:{seat:1,play:{type:'single',value:3,size:1}}};
    say(r,{key:'chatter-duplicate',remaining:5});
    assert(!say(r,{key:'chatter-duplicate',remaining:5}));
    say(r,{remaining:5});assert.deepEqual(Array.from(sound.getVoiceState().ids),['beat-1']);
    say(r,{remaining:5});assert.deepEqual(Array.from(sound.getVoiceState().ids),['single-7']);
    say(r,{remaining:5});assert.deepEqual(Array.from(sound.getVoiceState().ids),['beat-2']);
  });
  for(const from of [0,1,2,3])await check('jiefeng '+from+' uses the actual finishing partner and recipient voices',({context,sound,say,players,advance})=>{
    const to=from^2,passer=(from+1)%4;
    assert(say({ok:true,kind:'pass',seat:passer,event:{type:'jiefeng',outSeat:from,seat:to}}));
    assert.equal(clip(players[0]),'jiefeng-handoff');assert(players[0].src.includes('/'+context.GD.VOICE_SEATS[from]+'/'));
    assert(players[1].paused);advance(519);assert(players[1].paused);advance(1);
    assert.equal(clip(players[1]),'jiefeng-reply');assert(players[1].src.includes('/'+context.GD.VOICE_SEATS[to]+'/'));
    assert(players.every(p=>!p.paused));assert.equal(sound.getVoiceState().activeCount,2);
    assert.deepEqual(Array.from(sound.getVoiceState().voices,v=>v.seat),[from,to]);
  });
  await check('recipient finishes its reply before its own next call while another seat can speak',({sound,say,action,players,advance})=>{
    say({ok:true,kind:'pass',seat:0,event:{type:'jiefeng',outSeat:1,seat:3}});
    say(action('steel',3));say(action('single',0));advance(520);
    assert.equal(clip(players[1]),'jiefeng-reply');assert.equal(sound.getVoiceState().activeCount,3);
    players[1].onended();assert.equal(clip(players[1]),'steel');assert(!players[0].paused);assert(!players[2].paused);
  });
  for(const stop of ['cancel','mute','voice-off'])await check(stop+' cancels a pending reply and cannot restart it later',({sound,say,players,advance})=>{
    say({ok:true,kind:'pass',seat:0,event:{type:'jiefeng',outSeat:1,seat:3}});
    if(stop==='cancel')sound.cancel();else if(stop==='mute')sound.setMuted(true);else sound.setVoice(false);
    advance(2000);assert(players.every(p=>p.paused));assert.equal(players[1].plays,0);assert(!sound.getVoiceState().active);
  });
  await check('duplicate or invalid jiefeng events cannot replay either participant',({sound,say,players})=>{
    const event={ok:true,kind:'pass',seat:0,event:{type:'jiefeng',outSeat:1,seat:3}};
    say(event,{key:'relay'});assert(!say(event,{key:'relay'}));assert.equal(players[0].plays,1);
    sound.cancel();assert(!say({...event,event:{type:'jiefeng',outSeat:1,seat:2}}));assert(!sound.getVoiceState().active);
  });
  await check('role preview auditions the four speakers without stealing a game channel',({sound,say,players,context})=>{
    say();const game=players[0];assert(sound.preview('roles'));const preview=players[1];const profiles=[];
    for(let i=0;i<4;i++){profiles.push(sound.getVoiceState().profile);preview.onended();}
    assert.deepEqual(profiles,Array.from(context.GD.VOICE_SEATS));assert(!game.paused);
    assert.equal(sound.getVoiceState().activeCount,1);
  });
  await check('fast game mode does not accelerate recorded voices',({say,players})=>{
    say(undefined,{speed:'fast'});assert.equal(players[0].playbackRate,1);
  });
  await check('all calls including straights use the selected character with natural timing',({context})=>{
    const m=JSON.parse(fs.readFileSync(path.join(root,'audio/voice/manifest.json'),'utf8'));
    const characters=JSON.parse(fs.readFileSync(path.join(root,'tools/voice-characters.json'),'utf8'));
    assert.equal(m.engine,'Microsoft stock neural speech');
    assert.equal(m.delivery,'standard-mandarin');
    const seatGenders=context.GD.VOICE_PROFILES.map(p=>m.profiles[p].gender);
    assert.equal(seatGenders.filter(g=>g==='female').length,2,'two female seats');
    assert.equal(seatGenders.filter(g=>g==='male').length,2,'two male seats');
    for(const profile of context.GD.VOICE_PROFILES){
      assert.equal(m.profiles[profile].locale,'zh-CN',profile+' standard Mandarin locale');
      assert.match(m.profiles[profile].voice,/^zh-CN-[A-Za-z]+Neural$/,profile+' no dialect speaker');
      assert(m.clips[profile+'/steel'].durationMs>=250);
      assert(m.clips[profile+'/jokers'].durationMs>=450);
      assert(m.clips[profile+'/bomb-8'].durationMs>=450);
      assert.equal(m.profiles[profile].voice,characters[profile].voice);
      for(const id of Object.keys(context.GD.VOICE_LINES)){
        const record=m.clips[profile+'/'+id];
        if(id==='preview')continue;
        assert.equal(record.speaker,characters[profile].voice,profile+'/'+id);
        assert.equal(record.tempo,1);
        assert.equal(record.playbackRate,1);
      }
    }
  });
  await check('mix gain is bounded and returns to normal when one speaker finishes',({sound,say,action,players})=>{
    say();assert.equal(players[0].volume,.6);say(action('steel',1));
    assert(players.every(p=>p.volume>0&&p.volume<.6));players[1].onended();assert.equal(players[0].volume,.6);
    sound.setVolume(.3);assert.equal(players[0].volume,.3);
  });
  await check('voice off stops every seat and blocks preview',({sound,say,action,players})=>{
    say();say(action('straight',1));sound.setVoice(false);
    assert(!sound.getVoiceState().active);assert(players.every(p=>p.paused));assert(!sound.preview('roles'));assert(!say());
  });
  await check('master mute stops all seats and preview',({sound,say,action,players})=>{
    say();say(action('straight',1));sound.preview('roles');sound.setMuted(true);
    assert(!sound.getVoiceState().active);assert(players.every(p=>p.paused));assert(!sound.preview('bright'));
  });
  await check('volume zero and cancellation cannot leave a late low-card warning',({sound,say,action,players})=>{
    say(undefined,{remaining:1});const stale=players[0].onended;say(action('steel',1));
    sound.setVolume(0);stale();assert(!sound.getVoiceState().active);assert(!say());
    sound.setVolume(.3);say();sound.cancel();assert(players.every(p=>p.paused));
  });
  await check('media failure only stops the failed seat',({sound,say,action,players})=>{
    say();say(action('dpairs',1));players[0].onerror();
    assert.equal(sound.getVoiceState().activeCount,1);assert(!players[1].paused);assert(say(action('straight')));
  });
  await check('stale rejected playback cannot cancel a newer line or other seat',async({sound,say,action,players})=>{
    say();let reject;players[0].play=()=>new Promise((_,r)=>{reject=r;});say(action('straight'));
    players[0].play=()=>Promise.resolve();say(action('dpairs'));say(action('steel',1));
    reject(Error('old attempt'));await Promise.resolve();await Promise.resolve();
    assert.equal(sound.getVoiceState().activeCount,2);assert.equal(clip(players[0]),'dpairs');
  });
  await check('gesture primes four seats and preview without later pausing speech',async({sound,say,players})=>{
    sound.unlock();assert.equal(players.length,5);say();await Promise.resolve();await Promise.resolve();
    assert(!players[0].paused);assert(players.slice(1).every(p=>p.paused));assert.equal(sound.getVoiceState().activeCount,1);
  });
  await check('invalid submissions, seats and unknown types never invent reports',({say,action})=>{
    assert(!say({...action(),ok:false}));assert(!say(action('unknown')));assert(!say(action('steel',5)));
  });
  console.log(n+' voice checks passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
