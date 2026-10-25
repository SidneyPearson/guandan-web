/* Music lifecycle, voice ducking, settings migration and file-playback fallback. */
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
function fixture({file=false,graph=true}={}){
  const players=[],sources=[],memory=new Map(),docEvents={},windowEvents={};
  class Audio {
    constructor(){this.paused=true;this.currentTime=0;this.duration=68.57;this.plays=0;players.push(this);}
    play(){this.plays++;this.paused=false;return this.nextPlay?this.nextPlay():Promise.resolve();}
    pause(){this.paused=true;}
  }
  class AudioContext {
    constructor(){this.currentTime=0;this.state='running';this.destination={};}
    resume(){this.state='running';return Promise.resolve();}
    createGain(){return {gain:{value:1,cancelScheduledValues(){},setTargetAtTime(v){this.value=v;}},connect(){}};}
    createMediaElementSource(audio){assert(!sources.includes(audio),'one source per media element');sources.push(audio);return {connect(){}};}
  }
  const document={hidden:false,currentScript:null,addEventListener(name,fn){docEvents[name]=fn;}};
  const c={document,URL,Audio,AudioContext:graph?AudioContext:undefined,console,
    location:{protocol:file?'file:':'https:'},setTimeout,clearTimeout,
    localStorage:{getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,String(v)),removeItem:k=>memory.delete(k)},
    addEventListener(name,fn){windowEvents[name]=fn;}};
  c.window=c;vm.createContext(c);
  for(const name of ['version','util','cards','rules','flow','voice-lines','music','sound','stats','game']){
    document.currentScript={src:(file?'file:///project/':'https://example.test/sub/')+'js/'+name+'.js'};
    vm.runInContext(fs.readFileSync(path.join(root,'js',name+'.js'),'utf8'),c);
  }
  const getPlayer=()=>players.find(p=>p.src?.includes('/audio/music/'));
  return {GD:c.GD,players,sources,memory,document,docEvents,windowEvents,getPlayer};
}
let passed=0;
async function check(name,fn){await fn(fixture());passed++;console.log('PASS '+name);}
(async()=>{
 await check('does not autoplay before the first gesture',({GD,players})=>{
   GD.music.configure(true,.35);GD.sound.setVolume(.6);
   assert.equal(players.length,0);assert(!GD.music.getState().playing);
 });
 await check('starts one looping player and repeated gestures keep its position',({GD,getPlayer,sources})=>{
   GD.sound.unlock();const p=getPlayer();p.currentTime=23;
   GD.sound.unlock();GD.sound.unlock();
   assert(p.loop);assert.equal(p.plays,1);assert.equal(p.currentTime,23);assert.equal(sources.length,1);
   assert(p.src.includes('/sub/audio/music/table-loop.mp3?v='+GD.VERSION));
 });
 await check('voice ducks the music and finishing restores it without stopping the loop',({GD,getPlayer,players})=>{
   GD.sound.unlock();const p=getPlayer(),normal=GD.music.getState().level;p.currentTime=19;
   GD.sound.announce({ok:true,kind:'play',seat:0,play:{type:'steel',value:7,size:6}},{key:'duck'});
   assert(GD.music.getState().ducked);assert(GD.music.getState().level<normal*.5);assert(!p.paused);
   players.find(a=>a.src?.includes('/audio/voice/bright/steel')).onended();
   assert(!GD.music.getState().ducked);assert.equal(GD.music.getState().level,normal);assert.equal(p.currentTime,19);
 });
 await check('menus and round-transition sound cancellation keep the music going',({GD,getPlayer})=>{
   GD.sound.unlock();const p=getPlayer();p.currentTime=17;GD.sound.cancel();
   assert(!p.paused);assert.equal(p.currentTime,17);assert.equal(p.plays,1);
 });
 await check('music switch and music volume are independent of the voice switch',({GD,getPlayer})=>{
   GD.sound.unlock();GD.sound.setVoice(false);assert(!getPlayer().paused);
   GD.music.configure(false,.5);assert(getPlayer().paused);GD.music.configure(true,.5);assert(!getPlayer().paused);
   assert.equal(GD.music.getState().volume,.5);
 });
 await check('master mute and zero volume stop music; restoring them resumes its position',({GD,getPlayer})=>{
   GD.sound.unlock();const p=getPlayer();p.currentTime=29;
   GD.sound.setMuted(true);assert(p.paused);GD.sound.setMuted(false);assert(!p.paused);
   GD.sound.setVolume(0);assert(p.paused);GD.sound.setVolume(.4);assert(!p.paused);assert.equal(p.currentTime,29);
 });
 await check('visibility and page lifecycle pause without forgetting an off preference',({GD,getPlayer,document,docEvents,windowEvents})=>{
   GD.sound.unlock();const p=getPlayer();document.hidden=true;docEvents.visibilitychange();assert(p.paused);
   document.hidden=false;docEvents.visibilitychange();assert(!p.paused);
   windowEvents.pagehide();assert(p.paused);windowEvents.pageshow();assert(!p.paused);
   GD.music.configure(false,.35);document.hidden=true;docEvents.visibilitychange();document.hidden=false;docEvents.visibilitychange();assert(p.paused);
 });
 await check('local files and unavailable Web Audio retain native media playback',()=>{
   for(const options of [{file:true},{graph:false}]){
     const {GD,getPlayer,sources}=fixture(options);GD.sound.unlock();
     assert(!getPlayer().paused);assert.equal(sources.length,0);assert(!GD.music.getState().viaWebAudio);
   }
 });
 await check('an older failed play attempt cannot interrupt a later restart',async({GD,getPlayer})=>{
   GD.sound.unlock();await Promise.resolve();const p=getPlayer();GD.music.configure(false,.35);
   let reject;p.nextPlay=()=>new Promise((_,r)=>reject=r);GD.music.configure(true,.35);
   GD.music.configure(false,.35);p.nextPlay=null;GD.music.configure(true,.35);
   reject(Error('cancelled download'));await Promise.resolve();await Promise.resolve();
   assert(!p.paused);assert.equal(GD.music.getState().lastError,null);
 });
 await check('old settings gain music defaults while existing sound preferences survive',({GD,memory})=>{
   memory.set('gd-settings-v1',JSON.stringify({sound:false,volume:.25,voice:false}));
   const s=GD.store.loadSettings();assert.equal(s.music,true);assert.equal(s.musicVolume,.35);
   assert.equal(s.sound,false);assert.equal(s.voice,false);assert.equal(s.volume,.25);
 });
 await check('music settings persist and invalid volumes are repaired',({GD,memory})=>{
   GD.store.saveSettings({...GD.store.loadSettings(),music:false,musicVolume:.55});
   assert.equal(GD.store.loadSettings().music,false);assert.equal(GD.store.loadSettings().musicVolume,.55);
   for(const [value,expected]of [[9,1],[-1,0],['invalid',.35],[null,.35]]){
     memory.set('gd-settings-v1',JSON.stringify({musicVolume:value}));assert.equal(GD.store.loadSettings().musicVolume,expected);
   }
 });
 await check('original loop has headroom, a continuous boundary and a complete encoded asset',()=>{
   const m=JSON.parse(fs.readFileSync(path.join(root,'audio/music/manifest.json'),'utf8'));
   assert(m.original);assert(m.durationSeconds>60&&m.durationSeconds<90);
   assert(m.peak<=.6&&m.rms>.05&&m.loopBoundaryStep<.01);
   const data=fs.readFileSync(path.join(root,'audio/music/table-loop.mp3'));
   assert(data.length>100000);assert.equal(require('node:crypto').createHash('sha256').update(data).digest('hex'),m.sha256);
 });
 console.log(passed+' music checks passed.');
})().catch(error=>{console.error(error);process.exitCode=1;});
