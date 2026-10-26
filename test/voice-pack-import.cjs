'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const build=require('../tools/import-dialect-audio.cjs'),pack=require('../tools/voice-pack-utils.cjs');let passed=0;
function check(name,fn){fn();passed++;console.log('PASS '+name);}
const gap=(a,b)=>'[silencedetect] silence_start: '+a+'\n[silencedetect] silence_end: '+b+' | silence_duration: '+(b-a)+'\n';
check('split at the middle of each explicit gap, preserving both adjacent words',()=>{
  assert.deepEqual(build.boundariesFromReport(gap(1,3)+gap(4,6),7,3),[0,2,5,7]);
});
check('leading and trailing silence cannot create extra reports',()=>{
  assert.deepEqual(build.boundariesFromReport(gap(0,1.5)+gap(2,4)+gap(5,7),7,2),[0,3,7]);
});
for(const [label,report]of [['missing gap',gap(1,3)],['extra gap',gap(1,3)+gap(4,6)+gap(7,9)],['no gaps','']])
  check(label+' rejects the whole master before any registration',()=>assert.throws(()=>build.boundariesFromReport(report,10,3),/Master not installed/));
const manifest=path.resolve(__dirname,'../audio/voice/dialect-manifest.json'),before=pack.sha256(manifest);
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'guandan-import-test-'));
for(const [label,entries]of [['incomplete',[{id:'straight',text:'顺子！'}]],['duplicate',Array.from({length:72},()=>({id:'straight',text:'顺子！'}))],
  ['invalid text',pack.ids.filter(id=>id!=='preview').map(id=>({id,text:id==='straight'?{}:'牌！'}))]])
  check(label+' phrase manifest leaves installed voices intact',()=>{
    const request=path.join(scratch,label+'.json');fs.writeFileSync(request,JSON.stringify({entries}));
    assert.throws(()=>build(request,path.join(scratch,'missing.mp3')),/every non-preview phrase/);assert.equal(pack.sha256(manifest),before);
  });
check('invalid language cannot turn a path into a registered pack',()=>{
  assert.throws(()=>pack.install(scratch,{language:'../../outside',gender:'male',voice:'bad',engine:'bad',sourceUrl:'https://example.test'},{}),/provenance/);
  assert.equal(pack.sha256(manifest),before);
});
console.log(passed+' voice import checks passed.');
