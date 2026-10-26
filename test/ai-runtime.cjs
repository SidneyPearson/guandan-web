'use strict';
const path=require('node:path');
global.window=global;
global.localStorage=global.localStorage||{getItem:()=>null,setItem(){},removeItem(){}};
for(const name of ['util','cards','rules','flow','ai','ai-memory','ai-search','ai-client','game'])
  require(path.join(__dirname,'../js',name+'.js'));
module.exports=global.GD;
