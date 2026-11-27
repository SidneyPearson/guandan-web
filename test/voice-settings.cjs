/* Storage migration, untrusted preferences and complete asset registration. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');let passed=0;
function fixture(raw){
  const memory=new Map();if(raw!==undefined)memory.set('gd-settings-v1',raw);
  const box={console,localStorage:{getItem:k=>memory.get(k)||null,setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)}};box.window=box;
  vm.createContext(box);
  for(const name of ['util','cards','voice-lines','voice-config','voice-packs','game'])vm.runInContext(fs.readFileSync(path.join(root,'js',name+'.js'),'utf8'),box);
  return {GD:box.GD,memory};
}
function check(name,fn){fn();passed++;console.log('✓ '+name);}
const plain=value=>JSON.parse(JSON.stringify(value));
check('requested languages retain Yangzhou and add the newly prioritized Funing choice',()=>{
  const {GD}=fixture();assert.deepEqual(Array.from(GD.voicePreferences.languages,v=>v.name),['普通话','四川话','沪语','扬州话','盐城阜宁话','粤语','河南话','东北话']);
});
for(const style of ['roles','bright','calm'])check('legacy '+style+' settings retire into per-round random mode',()=>{
  const {GD}=fixture(JSON.stringify({voiceStyle:style,sound:false,volume:.35})),s=GD.store.loadSettings();
  assert.equal(s.sound,false);assert.equal(s.volume,.35);assert(s.seatVoices.every(v=>v.language==='mandarin'));
  assert.equal(s.voiceStyle,'random');assert.equal(s.seatVoiceCustom,false);
});
check('default settings start in the per-round random mode with 2 female 2 male seats',()=>{
  const {GD}=fixture(),s=GD.store.loadSettings();
  assert.equal(s.voiceStyle,'random');assert.equal(s.seatVoiceCustom,false);
  assert.equal(s.seatVoices.filter(v=>v.gender==='female').length,2);
});
check('four independent choices survive save and repeated loads',()=>{
  const {GD}=fixture(),s=GD.store.loadSettings();
  s.seatVoices=[{language:'yangzhou',gender:'male'},{language:'cantonese',gender:'female'},{language:'shanghai',gender:'male'},{language:'dongbei',gender:'female'}];
  GD.store.saveSettings(s);assert.deepEqual(plain(GD.store.loadSettings().seatVoices),s.seatVoices);
  const changed=GD.store.loadSettings();changed.seatVoices[0].language='henan';
  assert.equal(GD.store.loadSettings().seatVoices[0].language,'yangzhou','loads must not alias saved preferences');
});
for(const raw of ['{broken','null','[]','17','"text"',JSON.stringify({seatVoices:['x',null,{language:'../../secret',gender:'robot'},{}]})])
  check('corrupt preference input is normalized: '+raw.slice(0,28),()=>{
    const {GD}=fixture(raw),s=GD.store.loadSettings();assert.equal(s.seatVoices.length,4);
    s.seatVoices.forEach((v,seat)=>{
      assert(GD.voicePreferences.languages.some(x=>x.id===v.language));assert(['male','female'].includes(v.gender));
      assert(/^[a-z]+(?:-[a-z]+)?$/.test(GD.voicePreferences.resolve(seat,v).profile));
    });
  });
check('normalized arrays and entries never share mutable defaults',()=>{
  const {GD}=fixture(),a=GD.voicePreferences.normalize(null),b=GD.voicePreferences.normalize(null);
  a[0].language='henan';a[1].gender='female';assert.equal(b[0].language,'mandarin');assert.equal(b[1].gender,'male');
});
for(const pick of [0,1,2,3])check('randomBalanced arrangement '+pick+' is mandarin 2-female 2-male with four distinct voices',()=>{
  const {GD}=fixture();let calls=0;
  const arrangement=GD.voicePreferences.randomBalanced(()=>{calls++;return pick*0.25;});
  assert.equal(calls,1);
  assert.equal(arrangement.length,4);assert(arrangement.every(v=>v.language==='mandarin'));
  assert.equal(arrangement.filter(v=>v.gender==='female').length,2);
  assert.equal(arrangement.filter(v=>v.gender==='male').length,2);
  const profiles=arrangement.map((v,seat)=>GD.voicePreferences.resolve(seat,v).profile);
  assert.equal(new Set(profiles).size,4,'four seats must use four distinct Mandarin voices');
});
check('randomBalanced covers all four valid arrangements and stays normalized',()=>{
  const {GD}=fixture(),seen=new Set();
  for(let i=0;i<200;i++)seen.add(GD.voicePreferences.randomBalanced().map(v=>v.gender).join(','));
  assert.equal(seen.size,4);
  for(const genders of seen){
    const seats=genders.split(',').map((g,seat)=>GD.voicePreferences.resolve(seat,{language:'mandarin',gender:g}).profile);
    assert.equal(new Set(seats).size,4);
  }
});
for(let seat=0;seat<4;seat++)check('seat '+seat+' respects every language/gender combination and actual availability',()=>{
  const {GD}=fixture();
  for(const language of GD.voicePreferences.languages)for(const gender of ['male','female']){
    const route=GD.voicePreferences.resolve(seat,{language:language.id,gender});
    assert.equal(route.language,language.id);assert.equal(route.gender,gender);
    assert.equal(route.ready,language.id==='mandarin'||!!GD.VOICE_PACKS[language.id+'-'+gender]?.ready);
  }
  for(const invalid of [-1,4,NaN,'0',null])assert.equal(GD.voicePreferences.resolve(invalid,{}),null);
});
check('only complete installed dialect packs are registered, with correct gender and unshifted pitch',()=>{
  const {GD}=fixture();const file=path.join(root,'audio/voice/dialect-manifest.json');
  const manifest=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)): {packs:{},clips:{}};
  assert.deepEqual(plain(GD.VOICE_PACKS),manifest.packs);
  const profiles=GD.voicePreferences.installedProfiles();assert.equal(new Set(profiles).size,profiles.length);
  for(const [profile,pack]of Object.entries(manifest.packs)){
    if(!pack.ready){
      assert.equal(pack.reviewStatus,'rejected');assert.equal(pack.clipCount,0);
      assert(!fs.existsSync(path.join(root,'audio/voice',profile)),'retired audio must not ship');
      assert(!Object.keys(manifest.clips).some(key=>key.startsWith(profile+'/')));continue;
    }
    assert.equal(profile,pack.language+'-'+pack.gender);assert.equal(pack.clipCount,Object.keys(GD.VOICE_LINES).length);assert(pack.ready);
    for(const id of Object.keys(GD.VOICE_LINES)){
      const record=manifest.clips[profile+'/'+id],audio=fs.readFileSync(path.join(root,'audio/voice',profile,id+'.mp3'));
      assert(record,profile+'/'+id);assert(audio.length>1000);assert(record.durationMs>=120&&record.durationMs<18000);
      assert.equal(record.rate,1);assert.equal(record.pitchHz,0);assert.equal(record.voice,pack.voice);
      assert.equal(crypto.createHash('sha256').update(audio).digest('hex'),record.sha256);
    }
    assert.deepEqual(manifest.clips[profile+'/preview'].parts,['pass-unable-0','beat-0','straight','jokers']);
  }
});
check('accepted Cantonese retains every approved recording',()=>{
  const shared=require('../tools/voice-pack-utils.cjs'),expected=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/voice-approved-recordings.json')));
  for(const [profile,wanted]of Object.entries(expected)){
    const clips=Object.fromEntries(Object.keys(fixture().GD.VOICE_LINES).map(id=>[id,{sha256:shared.sha256(path.join(root,'audio/voice',profile,id+'.mp3'))}]));
    assert.equal(shared.fingerprint(clips),wanted,profile);
  }
});
check('Shanghai packs use the approved Xiaotong and Yunzhe sources for the correct genders',()=>{
  const shared=require('../tools/voice-pack-utils.cjs');
  const manifest=JSON.parse(fs.readFileSync(path.join(root,'audio/voice/dialect-manifest.json')));
  const directory=path.join(__dirname,'fixtures/voice-auditions/2026-10-27');
  const auditions=JSON.parse(fs.readFileSync(path.join(directory,'samples.json'))).samples;
  for(const [gender,voice]of [['female','wuu-CN-XiaotongNeural'],['male','wuu-CN-YunzheNeural']]){
    const profile='shanghai-'+gender,pack=manifest.packs[profile];
    const audition=auditions.find(sample=>sample.voice===voice);
    assert.equal(pack.ready,true);assert.equal(pack.voice,voice);assert.equal(pack.locale,'wuu-CN');
    assert.equal(pack.reviewStatus,'sample-approved');assert.equal(audition.reviewStatus,'accepted');
    assert.equal(pack.reviewEvidence.sampleSha256,shared.sha256(path.join(directory,audition.file)));
    assert.equal(pack.reviewEvidence.sampleSha256,audition.sha256);
    for(const old of manifest.rejectedPacks[profile])assert.notEqual(pack.clipSetSha256,old.clipSetSha256);
  }
  const rejected=auditions.find(sample=>sample.id==='sichuan-female-xiaoxiao-dialects');
  assert.equal(rejected.reviewStatus,'rejected');assert.equal(manifest.packs['sichuan-female'].ready,false);
  assert.equal(manifest.packs['sichuan-female'].lastRejectedAudition.sha256,rejected.sha256);
});
check('every Mandarin male seat uses a separate speaker and recording from Sichuan Eric',()=>{
  const {GD}=fixture(),manifest=JSON.parse(fs.readFileSync(path.join(root,'audio/voice/manifest.json')));
  const dialect=JSON.parse(fs.readFileSync(path.join(root,'audio/voice/dialect-manifest.json')));
  assert.equal(dialect.packs['sichuan-male'].voice,'Eric');
  for(let seat=0;seat<4;seat++){
    const ordinary=GD.voicePreferences.resolve(seat,{language:'mandarin',gender:'male'});
    const regional=GD.voicePreferences.resolve(seat,{language:'sichuan',gender:'male'});
    assert.notEqual(ordinary.profile,regional.profile);
    assert.notEqual(manifest.profiles[ordinary.profile].voice,'Eric');
    for(const id of Object.keys(GD.VOICE_LINES))assert.notEqual(manifest.clips[ordinary.profile+'/'+id].sha256,dialect.clips[regional.profile+'/'+id].sha256);
  }
  assert.equal(manifest.profiles.calm.voice,'zh-CN-YunyangNeural');
  const seats=GD.VOICE_PROFILES;
  assert.equal(seats.filter(p=>manifest.profiles[p].gender==='female').length,2,'two female Mandarin seats');
  assert.equal(seats.filter(p=>manifest.profiles[p].gender==='male').length,2,'two male Mandarin seats');
  assert.equal(new Set(seats.map(p=>manifest.profiles[p].voice)).size,4,'four distinct speakers');
  for(const p of seats){
    assert.equal(manifest.profiles[p].locale,'zh-CN',p+' no dialect locale');
    assert.match(manifest.profiles[p].voice,/^zh-CN-[A-Za-z]+Neural$/,p+' standard Mandarin speaker');
    assert.equal(manifest.profileSources[p].engine,'Microsoft stock neural speech',p+' source recorded');
  }
});
check('rejected generations cannot be restored by changing their metadata',()=>{
  const shared=require('../tools/voice-pack-utils.cjs'),manifest=JSON.parse(fs.readFileSync(path.join(root,'audio/voice/dialect-manifest.json')));
  for(const [profile,reviews]of Object.entries(manifest.rejectedPacks))for(const review of reviews)
    assert.throws(()=>shared.assertGenerationAllowed(manifest,profile,review.clipSetSha256),/rejected by the user/);
  shared.assertGenerationAllowed(manifest,'sichuan-female','new-audio-fingerprint');
});
check('rejected regional sources stay disabled; only the approved replacement becomes available',()=>{
  const {GD}=fixture(),manifest=JSON.parse(fs.readFileSync(path.join(root,'audio/voice/dialect-manifest.json')));
  const local=JSON.parse(fs.readFileSync(path.join(root,'tools/local-dialect-voices.json')));
  const stock=JSON.parse(fs.readFileSync(path.join(root,'tools/dialect-voices.json')));
  for(const language of ['henan','dongbei'])for(const gender of ['male','female']){
    const profile=language+'-'+gender,pack=manifest.packs[profile];
    assert.equal((local[profile]||stock[profile]).enabled,false);
    const replaced=profile!=='dongbei-female';
    assert.equal(pack.ready,replaced);
    if(replaced){
      if(profile==='henan-female'){
        const source=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/voice-auditions/henan-dongbei-2026-10-27/samples.json'))).samples.find(s=>s.language==='henan');
        assert.equal(pack.voice,'zh-CN-XiaoxiaoDialectsNeural');assert.equal(pack.locale,'zh-CN-henan');
        assert.equal(source.reviewStatus,'accepted');assert.equal(pack.reviewStatus,'sample-approved');
        assert.equal(pack.reviewEvidence.sampleSha256,source.sha256);
      }else{
        const voice=profile==='henan-male'?'zh-CN-henan-YundengNeural':'zh-CN-liaoning-YunbiaoNeural';
        const locale=profile==='henan-male'?'zh-CN-henan':'zh-CN-liaoning';
        const source=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/voice-auditions/2026-11-14/samples.json'))).samples.find(s=>s.language===language);
        assert.equal(pack.voice,voice);assert.equal(pack.locale,locale);
        assert.equal(source.reviewStatus,'accepted');assert.equal(pack.reviewStatus,'sample-approved');
        assert.equal(pack.reviewEvidence.sampleSha256,source.sha256);
      }
      assert(manifest.rejectedPacks[profile].every(review=>review.clipSetSha256!==pack.clipSetSha256));
    }else{
      assert.equal(pack.reviewStatus,'rejected');
      assert(manifest.rejectedPacks[profile].some(review=>review.clipSetSha256===pack.clipSetSha256));
    }
    for(let seat=0;seat<4;seat++){
      const route=GD.voicePreferences.resolve(seat,{language,gender});
      assert.equal(route.ready,replaced);assert.equal(route.language,language);assert.equal(route.gender,gender);
    }
  }
});
console.log(passed+' voice preference checks passed.');
