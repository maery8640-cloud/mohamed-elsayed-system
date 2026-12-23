// يستورد التكعيب وفهرس المخططات المجهّزة في قاعدة بيانات السيستم (مرة واحدة، من غير تكرار بالاسم)
const fs=require('fs'),path=require('path');
const DATA_DIR=process.env.DATA_DIR?path.resolve(process.env.DATA_DIR):__dirname;
const f=path.join(DATA_DIR,'data.json');
let db=fs.existsSync(f)?JSON.parse(fs.readFileSync(f)):{users:[],sessions:{},sites:['اتشيدي','الأوبروي','أمان سمر زون 2','فاهينا','البولو'].map((name,i)=>({id:i+1,name})),drawings:[],takeoff:[],chat:[],attendance:[],warehouse:[],buildings:[]};
db.takeoff=db.takeoff||[];db.drawings=db.drawings||[];
const tk=JSON.parse(fs.readFileSync(path.join(__dirname,'takeoff','takeoff.json')));
let added=0;
for(const site of tk.sites||[])for(const b of site.buildings||[])for(const el of b.elements||[])for(const r of el.lines||[]){
  const key=[site.site,b.building,el.element,r.description].join('|');
  if(db.takeoff.some(x=>x.seedKey===key))continue;
  db.takeoff.push({id:Date.now()+added,seedKey:key,site:site.site,building:b.building,element:el.element,...r,by:'seed'});added++;
}
const seed=JSON.parse(fs.readFileSync(path.join(__dirname,'drawings-seed.json')));
let dadded=0;
for(const files of Object.values(seed))for(const d of files){
  const key=d.site+'|'+d.rel;
  if(db.drawings.some(x=>x.seedKey===key))continue;
  db.drawings.push({id:Date.now()+100000+dadded,seedKey:key,site:d.site,building:d.building,band:d.ext.toUpperCase(),fileName:d.fileName,rel:d.rel,size:d.size,stored:null,pendingFile:true,by:'seed'});dadded++;
}
fs.writeFileSync(f,JSON.stringify(db,null,2));
console.log('takeoff added',added,'drawings indexed',dadded,'total takeoff',db.takeoff.length,'total drawings',db.drawings.length);
