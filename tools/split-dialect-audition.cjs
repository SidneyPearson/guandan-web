/* Split a continuous audition only when every phrase has a clear boundary.
 * Output stays in test evidence; nothing becomes an installed voice here.
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawnSync}=require('node:child_process');
const shared=require('./voice-pack-utils.cjs'),{boundariesFromReport}=require('./import-dialect-audio.cjs');
const evidence=path.resolve(__dirname,'../test/voice-settings-evidence');
function split(requestFile){
  const request=JSON.parse(fs.readFileSync(requestFile,'utf8')),ids=request.ids,destination=path.resolve(request.output);
  if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||ids.some(id=>!shared.ids.includes(id)||id==='preview'))throw Error('Expected unique canonical report IDs.');
  if(!destination.startsWith(evidence+path.sep))throw Error('Audition output must stay in test evidence.');
  const silenceSeconds=request.silenceSeconds??.12;
  if(silenceSeconds<.1||silenceSeconds>1)throw Error('Invalid minimum pause.');
  const result=spawnSync(shared.ffmpeg,['-hide_banner','-i',request.audio,'-af','silencedetect=noise=-40dB:d='+silenceSeconds,'-f','null','-'],{encoding:'utf8'});
  if(result.status!==0)throw Error('Cannot decode the master audition.');
  const bounds=boundariesFromReport(result.stderr,shared.duration(request.audio),ids.length);
  const stage=fs.mkdtempSync(path.join(os.tmpdir(),'guandan-split-audition-')),clips={};
  try{
    const masterSha256=shared.sha256(request.audio);
    for(let i=0;i<ids.length;i++){
      const id=ids[i],file=path.join(stage,id+'.mp3');
      shared.run(['-ss',String(bounds[i]),'-t',String(bounds[i+1]-bounds[i]),'-i',request.audio,'-af',
        'silenceremove=start_periods=1:start_threshold=-48dB,areverse,silenceremove=start_periods=1:start_threshold=-48dB,areverse,loudnorm=I=-16:TP=-2:LRA=6',
        '-ac','1','-ar','32000','-b:a','64k','-map_metadata','-1',file]);
      const seconds=shared.duration(file);
      if(seconds<.12||seconds>4||fs.statSync(file).size<1000)throw Error('Invalid split phrase: '+id);
      shared.run(['-i',file,'-f','null','-']);
      clips[id]={text:shared.GD.VOICE_LINES[id],durationMs:Math.round(seconds*1000),sha256:shared.sha256(file),
        masterSha256,rangeSeconds:[bounds[i],bounds[i+1]]};
    }
    fs.writeFileSync(path.join(stage,'manifest.json'),JSON.stringify({scope:'audition only',runtimeInstalled:false,clips},null,2));
    fs.mkdirSync(destination,{recursive:true});fs.cpSync(stage,destination,{recursive:true});
    console.log('Validated and split '+ids.length+' continuous reports: '+destination);
    return clips;
  }finally{fs.rmSync(stage,{recursive:true,force:true});}
}
if(require.main===module)split(process.argv[2]);module.exports=split;
