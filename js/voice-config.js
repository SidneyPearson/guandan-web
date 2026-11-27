/* Per-seat voice preferences and honest installed-pack routing. No network TTS. */
(function(){
  const root=typeof window!=='undefined'?window:self,GD=root.GD=root.GD||{};
  const languages=Object.freeze([
    {id:'mandarin',name:'普通话'},{id:'sichuan',name:'四川话'},{id:'shanghai',name:'沪语'},
    {id:'yangzhou',name:'扬州话'},{id:'funing',name:'盐城阜宁话'},{id:'cantonese',name:'粤语'},
    {id:'henan',name:'河南话'},{id:'dongbei',name:'东北话'},
  ].map(Object.freeze));
  const languageIds=new Set(languages.map(x=>x.id)),genders=new Set(['female','male']);
  const defaults=['female','male','female','male'];
  function normalize(value,legacyStyle){
    return defaults.map((gender,seat)=>{
      const oldGender=legacyStyle==='bright'?'female':legacyStyle==='calm'?'male':gender;
      const v=Array.isArray(value)&&value[seat]&&typeof value[seat]==='object'?value[seat]:{};
      return {language:languageIds.has(v.language)?v.language:'mandarin',gender:genders.has(v.gender)?v.gender:oldGender};
    });
  }
  function resolve(seat,preference){
    if(!Number.isInteger(seat)||seat<0||seat>3)return null;
    const normalized=normalize([0,1,2,3].map(s=>s===seat?preference:null))[seat];
    const {language,gender}=normalized;
    const profile=language==='mandarin'?(gender==='female'?['bright','spark','spark','bright'][seat]:['calm','bold','bold','calm'][seat]):language+'-'+gender;
    const ready=language==='mandarin'||!!GD.VOICE_PACKS?.[profile]?.ready;
    return {...normalized,profile,ready,name:languages.find(x=>x.id===language).name,genderName:gender==='female'?'女声':'男声'};
  }
  function installedProfiles(){return [...(GD.VOICE_PROFILES||[]),...Object.keys(GD.VOICE_PACKS||{}).filter(k=>GD.VOICE_PACKS[k].ready)];}
  /* 默认报牌：四家标准普通话（zh-CN 无方言口音）、每局随机 2 男 2 女且四个声线各不相同。
   * 座位→声线映射是固定的（女 bright/spark、男 calm/bold），因此只有 4 种排布
   * 能保证四音色齐全：女声座位 {0,1} {0,2} {1,3} {2,3}，其余组合会出现重复声线。 */
  function randomBalanced(rand){
    const r=typeof rand==='function'?rand:Math.random;
    const femaleSeats=[[0,1],[0,2],[1,3],[2,3]][Math.min(3,Math.floor(r()*4))];
    return normalize([0,1,2,3].map(seat=>({language:'mandarin',gender:femaleSeats.includes(seat)?'female':'male'})));
  }
  GD.voicePreferences={languages,normalize,resolve,installedProfiles,randomBalanced};
})();
