/* Real UI preview recording; synthetic Chrome frames, not a device performance test. */
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {launch}=require('./cdp.cjs');
const {enter}=require('./bomb-tiers.cjs');
const url='file://'+path.resolve(__dirname,'../../index.html');
const royal=process.argv.includes('--jokers');
const combos=process.argv.includes('--combos');
const out=path.resolve(__dirname,combos?'../combo-evidence':'../bomb-tiers-evidence');
const durations={4:640,5:740,6:840,7:940,8:1080,jokers:1380,straight:900,dpairs:960,steel:1040};
(async()=>{
  const cdp=await launch(url,{width:1000,height:700}),lines=['ffconcat version 1.0'];
  try{
    for(const size of combos?['straight','dpairs','steel']:royal?['jokers']:[4,5,6,7,8]){
      await enter(cdp,url,size,{},false);
      const dir=path.join(out,'record-'+size);fs.mkdirSync(dir,{recursive:true});
      const frames=[];
      const handler=event=>{
        const message=JSON.parse(event.data);
        if(message.method!=='Page.screencastFrame')return;
        const {data,metadata,sessionId}=message.params;
        const file=path.join(dir,String(frames.length).padStart(4,'0')+'.jpg');
        fs.writeFileSync(file,Buffer.from(data,'base64'));frames.push({file,time:metadata.timestamp});
        cdp.send('Page.screencastFrameAck',{sessionId}).catch(()=>{});
      };
      cdp.ws.addEventListener('message',handler);
      await cdp.send('Page.startScreencast',{format:'jpeg',quality:90,everyNth:1});
      await cdp.click('#btnPlay');
      await cdp.eval('new Promise(r=>setTimeout(r,'+(durations[size]+350)+'))',true);
      await cdp.send('Page.stopScreencast');cdp.ws.removeEventListener('message',handler);
      if(!frames.length)throw Error('No recorded frames for bomb '+size);
      for(let i=0;i<frames.length;i++){
        lines.push("file '"+frames[i].file+"'");
        lines.push('duration '+(i+1<frames.length?Math.max(1/60,frames[i+1].time-frames[i].time):.12).toFixed(5));
      }
      console.log(size+' cards: '+frames.length+' frames');
    }
  }finally{cdp.close();await cdp.shutdown();}
  const manifest=path.join(out,royal?'record-jokers.ffconcat':'record.ffconcat');fs.writeFileSync(manifest,lines.join('\n')+'\n');
  const preview=path.join(out,combos?'combos.gif':royal?'four-kings.gif':'bomb-tiers.gif');
  execFileSync('/opt/homebrew/bin/ffmpeg',['-hide_banner','-loglevel','error','-y','-f','concat','-safe','0','-i',manifest,
    '-filter_complex','[0:v]crop=720:480:(iw-720)/2:60,fps=20,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=3',
    '-loop','0',preview],{stdio:'inherit'});
  console.log('Preview: '+preview);
})().catch(e=>{console.error(e);process.exitCode=1;});
