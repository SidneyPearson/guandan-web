/* Construction only: re-render the four Mandarin seat voices with standard
 * (non-dialect) Microsoft neural speakers via edge-tts, validate every clip,
 * then replace the four installed MP3 packs. The game itself never contacts a
 * speech service and ships only recorded MP3s.
 *
 *   GUANDAN_VOICE_PYTHON=/path/to/venv/bin/python   (edge-tts installed)
 *   GUANDAN_FFMPEG=/path/to/ffmpeg
 *   GUANDAN_FFPROBE=/path/to/ffprobe
 *   node tools/build-mandarin-voices.cjs
 *
 * The four profile directory names (bright/bold/spark/calm) and every custom
 * line in tools/voice-characters.json are kept, so routing, offline cache and
 * saved games need no migration. Dialect packs are copied through untouched.
 */
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), vm = require('node:vm');
const crypto = require('node:crypto'), { execFileSync, spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const context = { self: {} };
vm.runInNewContext(fs.readFileSync(path.join(root, 'js/voice-lines.js'), 'utf8'), context);
const GD = context.self.GD;
const chars = JSON.parse(fs.readFileSync(path.join(__dirname, 'voice-characters.json'), 'utf8'));
const ffmpeg = process.env.GUANDAN_FFMPEG || 'ffmpeg';
const ffprobe = process.env.GUANDAN_FFPROBE || 'ffprobe';
const python = process.env.GUANDAN_VOICE_PYTHON || 'python3';
const ENGINE = 'Microsoft stock neural speech';
const BACKEND = 'edge-tts (development only; the game ships recorded MP3s)';
const SOURCE_URL = 'https://learn.microsoft.com/en-us/azure/ai-services/speech-service/language-support?tabs=tts';
const DELIVERY = 'standard-mandarin';
const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const run = args => execFileSync(ffmpeg, ['-v', 'error', '-y', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });

const seats = GD.VOICE_SEATS;
if (JSON.stringify(Object.keys(chars)) !== JSON.stringify(seats)) throw Error('Voice characters must match VOICE_SEATS exactly.');
const voices = seats.map(p => chars[p].voice);
if (new Set(voices).size !== 4) throw Error('Four seats need four distinct speakers.');
if (seats.filter(p => chars[p].gender === 'female').length !== 2 ||
    seats.filter(p => chars[p].gender === 'male').length !== 2) throw Error('Exactly two female and two male seats are required.');
for (const p of seats) {
  const c = chars[p];
  if (!/^zh-CN-[A-Za-z]+Neural$/.test(c.voice) || c.locale !== 'zh-CN')
    throw Error('Mandarin seats must use a standard zh-CN speaker with no dialect locale: ' + p);
  if (/dialect|sichuan|henan|liaoning|shaanxi|shanghai|cantonese|wuu|yue/i.test(JSON.stringify(c)))
    throw Error('Dialect instruction leaked into standard Mandarin: ' + p);
}

const ids = Object.keys(GD.VOICE_LINES), playIds = ids.filter(id => id !== 'preview');
const cache = process.env.GUANDAN_MANDARIN_CACHE || path.join(os.tmpdir(), 'guandan-mandarin-cache');
fs.mkdirSync(cache, { recursive: true });
const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'guandan-mandarin-pack-'));
const jobs = [];
for (const profile of seats) for (const id of playIds) {
  const text = chars[profile].lines[id] || GD.VOICE_LINES[id].replace(/。$/, '！');
  const key = crypto.createHash('sha256').update(JSON.stringify([chars[profile].voice, text, '+0%', '+0Hz'])).digest('hex');
  jobs.push({ profile, id, text, voice: chars[profile].voice, rate: '+0%', pitch: '+0Hz',
    target: path.join(cache, key + '.mp3'), sourceKey: key });
}
const request = path.join(staging, 'jobs.json');
fs.writeFileSync(request, JSON.stringify(jobs));
console.log('Rendering ' + jobs.length + ' standard-Mandarin calls; cache: ' + cache);
execFileSync(python, [path.join(__dirname, 'synth-voices.py'), request], { stdio: 'inherit' });

const manifest = { engine: ENGINE, backend: BACKEND, sourceUrl: SOURCE_URL, delivery: DELIVERY,
  profiles: {}, clips: {}, profileSources: {} };
const previewIds = ['pass-unable-0', 'beat-0', 'straight', 'jokers'];
for (const profile of seats) {
  const dir = path.join(staging, profile);
  fs.mkdirSync(dir, { recursive: true });
  const c = chars[profile];
  manifest.profiles[profile] = { voice: c.voice, gender: c.gender, character: c.character,
    locale: c.locale, instruct: c.instruct, lines: c.lines };
  manifest.profileSources[profile] = { engine: ENGINE, backend: BACKEND, sourceUrl: SOURCE_URL,
    voice: c.voice, locale: c.locale, generatedOn: new Date().toISOString().slice(0, 10) };
  for (const job of jobs.filter(j => j.profile === profile)) {
    const target = path.join(dir, job.id + '.mp3');
    run(['-i', job.target, '-af',
      'silenceremove=start_periods=1:start_threshold=-48dB,areverse,silenceremove=start_periods=1:start_threshold=-48dB,areverse,loudnorm=I=-16:TP=-2:LRA=6,apad=pad_dur=0.03',
      '-ac', '1', '-ar', '32000', '-b:a', '64k', '-map_metadata', '-1', target]);
    if (fs.statSync(target).size < 1000) throw Error('Silent clip: ' + profile + '/' + job.id);
  }
  // The audition is literally the game recordings, not a separate take.
  const inputs = previewIds.flatMap(id => ['-i', path.join(dir, id + '.mp3')]);
  run([...inputs, '-filter_complex', '[0:a][1:a][2:a][3:a]concat=n=4:v=0:a=1[out]',
    '-map', '[out]', '-b:a', '64k', '-map_metadata', '-1', path.join(dir, 'preview.mp3')]);
  for (const id of ids) {
    const file = path.join(dir, id + '.mp3');
    const seconds = Number(execFileSync(ffprobe,
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], { encoding: 'utf8' }));
    if (!Number.isFinite(seconds) || seconds < 0.12 || seconds > 18) throw Error('Invalid duration: ' + profile + '/' + id);
    run(['-i', file, '-f', 'null', '-']); // full decode before publishing
    const probe = spawnSync(ffmpeg, ['-hide_banner', '-i', file, '-af', 'volumedetect', '-f', 'null', '-'],
      { encoding: 'utf8' });
    if (probe.status !== 0) throw Error('Peak measurement failed: ' + profile + '/' + id);
    const detect = (probe.stdout || '') + (probe.stderr || '');
    const max = /max_volume:\s*(-?[\d.]+) dB/.exec(detect);
    if (!max) throw Error('Cannot measure peak: ' + profile + '/' + id);
    const peak = Number((10 ** (Number(max[1]) / 20)).toFixed(4));
    if (id === 'preview') manifest.clips[profile + '/' + id] = { parts: previewIds,
      durationMs: Math.round(seconds * 1000), delivery: 'actual-game-clips', sha256: sha256(file), peak };
    else {
      const job = jobs.find(j => j.profile === profile && j.id === id);
      manifest.clips[profile + '/' + id] = { text: job.text, speaker: c.voice,
        durationMs: Math.round(seconds * 1000), tempo: 1, playbackRate: 1, delivery: DELIVERY,
        sourceKey: job.sourceKey, sha256: sha256(file), peak };
    }
  }
  console.log('Validated ' + profile + ' (' + c.voice + ', ' + c.gender + '): ' + ids.length + ' clips');
}

// Install atomically: old packs are preserved outside the game directory.
const pack = path.join(root, 'audio/voice');
const next = path.join(root, 'audio', '.voice-mandarin-next-' + process.pid);
const backup = path.join(root, 'audio', '.voice-mandarin-previous-' + process.pid);
fs.mkdirSync(next, { recursive: true });
const replaced = new Set(['manifest.json', ...seats]);
for (const entry of fs.readdirSync(pack)) {
  if (replaced.has(entry)) continue;
  fs.cpSync(path.join(pack, entry), path.join(next, entry), { recursive: true });
}
for (const profile of seats) fs.cpSync(path.join(staging, profile), path.join(next, profile), { recursive: true });
fs.writeFileSync(path.join(next, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
for (const profile of seats) for (const id of ids) {
  const file = path.join(next, profile, id + '.mp3');
  if (sha256(file) !== manifest.clips[profile + '/' + id].sha256) throw Error('Install hash mismatch: ' + profile + '/' + id);
}
fs.renameSync(pack, backup);
try { fs.renameSync(next, pack); }
catch (error) { fs.renameSync(backup, pack); throw error; }
const previous = path.join(staging, 'previous-voice');
try { fs.renameSync(backup, previous); } // move, never bulk-delete inside the repo
catch (error) {
  fs.cpSync(backup, previous, { recursive: true });
  console.log('Old backup also kept at ' + backup + ' (cross-volume copy).');
}
console.log('Installed ' + (seats.length * ids.length) + ' standard-Mandarin clips. Backup: ' + previous);
