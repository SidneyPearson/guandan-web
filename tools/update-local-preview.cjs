/* Keep the already shared localhost preview URL on the current validated build. */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),base=path.join(root,'dist/单机掼蛋');
const target=path.join(root,'test/voice-settings-evidence/funing-preview-app'),marker='.generated-funing-preview';
const versionOf=file=>fs.readFileSync(file,'utf8').match(/GD\.VERSION\s*=\s*"([^"]+)"/)[1];
const version=versionOf(path.join(root,'js/version.js'));
if(versionOf(path.join(base,'js/version.js'))!==version)throw Error('Build the current release first.');
if(fs.existsSync(target)&&!fs.existsSync(path.join(target,marker)))throw Error('Refusing to replace an unrelated directory.');
const oldZip=path.join(root,'dist/guandan-funing-preview.zip');
if(fs.existsSync(oldZip)){
  const archive=path.join(root,'test/voice-settings-evidence/rejected-2026-10-26');fs.mkdirSync(archive,{recursive:true});
  const saved=path.join(archive,'guandan-funing-preview-v1242-test1.zip');
  if(fs.existsSync(saved))throw Error('Resolve the existing preview archive before replacing it.');
  fs.renameSync(oldZip,saved);
}
fs.rmSync(target,{recursive:true,force:true});
fs.cpSync(base,target,{recursive:true});
fs.writeFileSync(path.join(target,marker),'Current local preview '+version+'; retired Funing generation removed.\n');
console.log(JSON.stringify({version,app:target,url:'http://127.0.0.1:8896/test/voice-settings-evidence/funing-preview-app/index.html'},null,2));
