/* Shared complete-pack validation and registration for online and local generation. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),box={self:{}};
for(const name of ['voice-lines','voice-config'])vm.runInNewContext(fs.readFileSync(path.join(root,'js',name+'.js'),'utf8'),box);
const GD=box.self.GD,ids=Object.keys(GD.VOICE_LINES);
const sha256=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const fingerprint=clips=>crypto.createHash('sha256').update(ids.map(id=>id+':'+clips[id].sha256).join('\n')).digest('hex');
function assertGenerationAllowed(manifest,profile,clipSetSha256){
  if(manifest.rejectedPacks?.[profile]?.some(p=>p.clipSetSha256===clipSetSha256))throw Error('This voice generation was rejected by the user: '+profile);
}
function writeManifest(manifest){
  const manifestPath=path.join(root,'audio/voice/dialect-manifest.json'),registryPath=path.join(root,'js/voice-packs.js');
  const registry='/* Generated after complete voice-pack validation. */\n(function(){\n  const root=typeof window!==\'undefined\'?window:self,GD=root.GD=root.GD||{};\n  GD.VOICE_PACKS=Object.freeze('+JSON.stringify(manifest.packs,null,2)+');\n})();\n';
  fs.writeFileSync(manifestPath+'.next',JSON.stringify(manifest,null,2)+'\n');fs.renameSync(manifestPath+'.next',manifestPath);
  fs.writeFileSync(registryPath+'.next',registry);fs.renameSync(registryPath+'.next',registryPath);
}
const ffmpeg=process.env.GUANDAN_FFMPEG||'ffmpeg',ffprobe=process.env.GUANDAN_FFPROBE||'ffprobe';
function run(args){return execFileSync(ffmpeg,['-v','error','-y',...args],{stdio:['ignore','pipe','pipe']});}
function duration(file){return Number(execFileSync(ffprobe,['-v','error','-show_entries','format=duration','-of','default=nw=1:nk=1',file],{encoding:'utf8'}));}
function makePreview(directory){
  const parts=['pass-unable-0','beat-0','straight','jokers'];
  run([...parts.flatMap(id=>['-i',path.join(directory,id+'.mp3')]),'-filter_complex','[0:a][1:a][2:a][3:a]concat=n=4:v=0:a=1[out]',
    '-map','[out]','-b:a','64k','-map_metadata','-1',path.join(directory,'preview.mp3')]);
  return parts;
}
function install(directory,metadata,records){
  const {language,gender,voice}=metadata,profile=language+'-'+gender;
  if(!GD.voicePreferences.languages.some(v=>v.id===language&&v.id!=='mandarin')||!['male','female'].includes(gender)||!voice||!metadata.sourceUrl||!metadata.engine)
    throw Error('Missing or invalid voice provenance');
  const clips={};
  for(const id of ids){
    const file=path.join(directory,id+'.mp3'),seconds=duration(file);
    if(fs.statSync(file).size<1000||!Number.isFinite(seconds)||seconds<.12||seconds>18||!records[id])throw Error('Invalid clip '+profile+'/'+id);
    run(['-i',file,'-f','null','-']);
    clips[profile+'/'+id]={...records[id],voice,rate:1,pitchHz:0,durationMs:Math.round(seconds*1000),sha256:sha256(file)};
  }
  const pack={reviewStatus:'unreviewed',...metadata,ready:true,clipCount:ids.length};
  const base=path.join(root,'audio/voice'),destination=path.join(base,profile),next=path.join(root,'audio','.voice-next-'+profile),previous=path.join(root,'audio','.voice-previous-'+profile);
  const manifestPath=path.join(base,'dialect-manifest.json');
  const manifest=fs.existsSync(manifestPath)?JSON.parse(fs.readFileSync(manifestPath,'utf8')):{packs:{},clips:{}};
  const clipSetSha256=fingerprint(Object.fromEntries(ids.map(id=>[id,clips[profile+'/'+id]])));
  assertGenerationAllowed(manifest,profile,clipSetSha256);
  pack.clipSetSha256=clipSetSha256;
  if(fs.existsSync(next)||fs.existsSync(previous))throw Error('Previous install staging must be resolved before replacing '+profile);
  fs.cpSync(directory,next,{recursive:true});
  const hadPrevious=fs.existsSync(destination);if(hadPrevious)fs.renameSync(destination,previous);
  try{fs.renameSync(next,destination);}catch(error){if(hadPrevious)fs.renameSync(previous,destination);throw error;}
  // A mixed-engine manifest records each pack's actual source, never a blanket provider claim.
  for(const p of Object.values(manifest.packs)){
    if(!p.engine)p.engine=manifest.engine||'Microsoft stock neural speech';
    if(!p.sourceUrl)p.sourceUrl=manifest.sourceUrl;
  }
  manifest.schema=2;manifest.engine='multiple speech engines';delete manifest.sourceUrl;
  manifest.packs[profile]=pack;Object.assign(manifest.clips,clips);
  writeManifest(manifest);
  if(hadPrevious)fs.rmSync(previous,{recursive:true});
  console.log('Installed verified '+profile+': '+ids.length+' clips ('+metadata.engine+').');
}
module.exports={GD,ids,sha256,fingerprint,assertGenerationAllowed,writeManifest,ffmpeg,ffprobe,run,duration,makePreview,install};
