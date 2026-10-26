/* Render the four character voices before installing a complete offline pack.
 * GUANDAN_VOICE_PYTHON: Python environment with mlx-audio (Apple Silicon).
 * GUANDAN_VOICE_MODEL: local Qwen3-TTS 1.7B CustomVoice MLX model directory.
 * No model or speech service is needed by the game itself.
 */
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const os = require('node:os'), crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..'), context = { self: {} };
vm.runInNewContext(fs.readFileSync(path.join(root, 'js/voice-lines.js'), 'utf8'), context);
const model = process.env.GUANDAN_VOICE_MODEL;
if (!model || !fs.existsSync(path.join(model, 'model.safetensors')))
  throw Error('Set GUANDAN_VOICE_MODEL to the local Qwen3-TTS 1.7B CustomVoice MLX model directory.');
const profiles = JSON.parse(fs.readFileSync(path.join(__dirname, 'voice-characters.json'), 'utf8'));
const gd = context.self.GD, ids = Object.keys(gd.VOICE_LINES);
const selectedAt=process.argv.indexOf('--profile'),selected=selectedAt<0?null:process.argv[selectedAt+1];
if(selectedAt>=0&&(!selected||!gd.VOICE_SEATS.includes(selected)))throw Error('Unknown --profile.');
if (JSON.stringify(Object.keys(profiles)) !== JSON.stringify(gd.VOICE_SEATS) ||
    new Set(Object.values(profiles).map(p => p.voice.toLowerCase())).size !== 4 ||
    Object.values(profiles).filter(p => p.gender === 'male').length !== 2 ||
    Object.values(profiles).filter(p => p.gender === 'female').length !== 2)
  throw Error('Four seats require four distinct speakers, two male and two female.');
if(Object.values(profiles).some(p=>p.voice.toLowerCase()==='eric'||p.dialect))
  throw Error('Mandarin character profiles must not use the Sichuan Eric speaker or dialect instructions.');
const requestedProfiles=selected?{[selected]:profiles[selected]}:profiles;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'guandan-character-pack-'));
const output = path.join(scratch, 'voice');
const jobs = Object.entries(requestedProfiles).flatMap(([profile, config]) => ids.filter(id => id !== 'preview')
  .map(id => ({ profile, id, text: config.lines[id] || gd.VOICE_LINES[id].replace(/。$/, '！') })));
const request = { model, output, profiles:requestedProfiles, jobs, previewIds: ['pass-unable-0', 'beat-0', 'straight', 'jokers'],
  cache: process.env.GUANDAN_VOICE_CACHE || path.join(os.tmpdir(), 'guandan-qwen-production-cache') };
const requestFile = path.join(scratch, 'jobs.json');
fs.writeFileSync(requestFile, JSON.stringify(request));
console.log('Building '+Object.keys(requestedProfiles).length+' character pack(s) in ' + scratch);
// Failed generation leaves the installed pack intact and keeps reusable source WAVs.
execFileSync(process.env.GUANDAN_VOICE_PYTHON || 'python3',
  [path.join(__dirname, 'synth-character-voices.py'), requestFile], { stdio: 'inherit' });
const manifest = JSON.parse(fs.readFileSync(path.join(output, 'manifest.json'), 'utf8'));
if (Object.keys(manifest.clips).length !== Object.keys(requestedProfiles).length * ids.length) throw Error('Incomplete character pack');
for (const profile of Object.keys(requestedProfiles)) for (const id of ids) {
  const file = path.join(output, profile, id + '.mp3'), record = manifest.clips[profile + '/' + id];
  if (!record || fs.statSync(file).size < 1000 ||
      crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== record.sha256)
    throw Error('Invalid recording: ' + profile + '/' + id);
}
const pack = path.join(root, 'audio/voice');
const next = path.join(root, 'audio', '.voice-next-' + process.pid);
const backup = path.join(root, 'audio', '.voice-previous-' + process.pid);
if(selected){
  const previousManifest=JSON.parse(fs.readFileSync(path.join(pack,'manifest.json'),'utf8'));
  const sourceOf=m=>Object.fromEntries(['engine','backend','quantizationBits','modelSha256','tokenizerSha256'].map(k=>[k,m[k]]));
  const profileSources=previousManifest.profileSources||Object.fromEntries(Object.keys(previousManifest.profiles).map(p=>[p,sourceOf(previousManifest)]));
  profileSources[selected]=sourceOf(manifest);
  fs.cpSync(pack,next,{recursive:true});
  fs.rmSync(path.join(next,selected),{recursive:true,force:true});
  fs.cpSync(path.join(output,selected),path.join(next,selected),{recursive:true});
  fs.writeFileSync(path.join(next,'manifest.json'),JSON.stringify({...previousManifest,
    profiles:{...previousManifest.profiles,...manifest.profiles},profileSources,
    clips:{...previousManifest.clips,...manifest.clips}},null,2)+'\n');
}else fs.cpSync(output, next, { recursive: true });
// Regenerating Mandarin must retain separately installed dialect packs and provenance.
for(const entry of fs.readdirSync(pack))if(!selected&&!gd.VOICE_SEATS.includes(entry)&&entry!=='manifest.json')
  fs.cpSync(path.join(pack,entry),path.join(next,entry),{recursive:true});
try {
  fs.renameSync(pack, backup);
  try { fs.renameSync(next, pack); }
  catch (error) { fs.renameSync(backup, pack); throw error; }
  fs.cpSync(backup, path.join(scratch, 'previous-voice'), { recursive: true });
} finally {
  fs.rmSync(next, { recursive: true, force: true });
  // A successful install retains a recoverable copy outside the game directory.
  if (fs.existsSync(pack) && fs.existsSync(path.join(scratch, 'previous-voice')))
    fs.rmSync(backup, { recursive: true, force: true });
}
console.log('Installed ' + jobs.length + ' new calls and '+Object.keys(requestedProfiles).length+' preview(s). Backup: ' + path.join(scratch, 'previous-voice'));
