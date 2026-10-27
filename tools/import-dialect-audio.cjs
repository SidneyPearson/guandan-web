/* Split an ordered, generated master recording at explicit two-second SSML pauses.
 * node tools/import-dialect-audio.cjs request.json master.mp3
 * Refuse to register a pack if one phrase or boundary is missing.
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawnSync}=require('node:child_process');
const pack=require('./voice-pack-utils.cjs');
function boundariesFromReport(report,seconds,phraseCount){
  const silences=[];let start=null;
  for(const line of report.split('\n')){
    const begins=line.match(/silence_start: ([\d.]+)/),ends=line.match(/silence_end: ([\d.]+) \| silence_duration: ([\d.]+)/);
    if(begins)start=Number(begins[1]);
    if(ends&&start!==null){silences.push({start,end:Number(ends[1]),duration:Number(ends[2])});start=null;}
  }
  const internal=silences.filter(g=>g.start>.05&&g.end<seconds-.05);
  if(internal.length!==phraseCount-1)throw Error('Expected '+(phraseCount-1)+' separating pauses; found '+internal.length+'. Master not installed.');
  return [0,...internal.map(g=>(g.start+g.end)/2),seconds];
}
function build(requestFile,master){
  const request=JSON.parse(fs.readFileSync(requestFile,'utf8')),expected=pack.ids.filter(id=>id!=='preview');
  if(!Array.isArray(request.entries)||request.entries.length!==expected.length||new Set(request.entries.map(x=>x.id)).size!==expected.length||
    request.entries.some(e=>!expected.includes(e.id)||typeof e.text!=='string'||!e.text.trim()))
    throw Error('A master recording must contain every non-preview phrase exactly once.');
  const detection=spawnSync(pack.ffmpeg,['-hide_banner','-i',master,'-af','silencedetect=noise=-42dB:d=1.35','-f','null','-'],{encoding:'utf8',maxBuffer:1024*1024});
  if(detection.status!==0)throw Error(detection.stderr);
  const seconds=pack.duration(master),boundaries=boundariesFromReport(detection.stderr,seconds,expected.length);
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'guandan-import-voice-')),records={};
  for(let i=0;i<request.entries.length;i++){
    const {id,text}=request.entries[i];
    pack.run(['-ss',String(boundaries[i]),'-t',String(boundaries[i+1]-boundaries[i]),'-i',master,
      '-af','silenceremove=start_periods=1:start_threshold=-48dB,areverse,silenceremove=start_periods=1:start_threshold=-48dB,areverse,loudnorm=I=-16:TP=-2:LRA=6,apad=pad_dur=0.03',
      '-ac','1','-ar','32000','-b:a','64k','-map_metadata','-1',path.join(directory,id+'.mp3')]);
    records[id]={text,masterSha256:pack.sha256(master),masterStartMs:Math.round(boundaries[i]*1000),masterEndMs:Math.round(boundaries[i+1]*1000)};
  }
  records.preview={parts:pack.makePreview(directory)};
  pack.install(directory,{language:request.language,gender:request.gender,voice:request.voice,
    locale:request.locale,reviewStatus:request.reviewStatus||'unreviewed',reviewEvidence:request.reviewEvidence,
    engine:request.engine||'Microsoft Azure neural speech',sourceUrl:request.sourceUrl||'https://fuym.cn/',
    licenseUrl:request.licenseUrl||'https://fuym.cn/faq.html',delivery:'AI-generated',generationScriptSha256:pack.sha256(requestFile)},records);
}
if(require.main===module){if(process.argv.length!==4)throw Error('Usage: node tools/import-dialect-audio.cjs request.json master.mp3');build(process.argv[2],process.argv[3]);}
module.exports=build;module.exports.boundariesFromReport=boundariesFromReport;
