/* Preserve the approved Henan speaker while making the complete pack less hurried. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const pack=require('./voice-pack-utils.cjs');
const root=path.resolve(__dirname,'..'),profile='henan-female';
const manifest=JSON.parse(fs.readFileSync(path.join(root,'audio/voice/dialect-manifest.json'),'utf8'));
const sourcePack=manifest.packs[profile],tempo=.85,leadingSeconds=.04,trailingSeconds=.06;
if(!sourcePack?.ready||sourcePack.voice!=='zh-CN-XiaoxiaoDialectsNeural'||sourcePack.locale!=='zh-CN-henan')
  throw Error('Expected the approved, complete Henan female source.');
if(sourcePack.postProcessing)throw Error('This pack has already been processed; refusing to slow it twice.');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'guandan-henan-slower-'));
const filter='atempo='+tempo+',adelay='+Math.round(leadingSeconds*1000)+',apad=pad_dur='+trailingSeconds;
try{
  const records={};
  for(const id of pack.ids.filter(id=>id!=='preview')){
    const source=path.join(root,'audio/voice',profile,id+'.mp3'),record=manifest.clips[profile+'/'+id];
    if(!record||pack.sha256(source)!==record.sha256)throw Error('Source hash mismatch: '+id);
    const output=path.join(directory,id+'.mp3'),pcm=path.join(directory,id+'.wav');
    // A PCM boundary also avoids encoder frame-padding errors on some FFmpeg builds.
    pack.run(['-i',source,'-af',filter,'-ac','1','-ar','32000','-c:a','pcm_s16le','-map_metadata','-1',pcm]);
    pack.run(['-i',pcm,'-b:a','64k','-map_metadata','-1',output]);
    fs.unlinkSync(pcm);
    const seconds=pack.duration(output),before=pack.duration(source);
    if(seconds<=before||Math.abs(seconds-(before/tempo+leadingSeconds+trailingSeconds))>.12)
      throw Error('Unexpected processed duration: '+id);
    records[id]={...record,postProcessing:{inputSha256:record.sha256,filter,tempo,preservesPitch:true}};
  }
  records.preview={parts:pack.makePreview(directory)};
  pack.install(directory,{...sourcePack,postProcessing:{
    date:'2026-10-27',reason:'User requested slower Henan female announcements.',
    sourceClipSetSha256:sourcePack.clipSetSha256,tempo,preservesPitch:true,leadingSeconds,trailingSeconds,
    filter,scriptSha256:pack.sha256(__filename)
  }},records);
}finally{fs.rmSync(directory,{recursive:true,force:true});}
