// يستورد التكعيب وفهرس المخططات المجهّزة في قاعدة بيانات السيستم (من غير تكرار، وبإصلاح أي سطور قديمة من غير siteId)
const fs=require('fs'),path=require('path');
const DATA_DIR=process.env.DATA_DIR?path.resolve(process.env.DATA_DIR):__dirname;
const f=path.join(DATA_DIR,'data.json');
const SITE_ID={'اتشيدي':1,'الأوبروي':2,'أمان سمر زون 2':3,'فاهينا':4,'البولو':5,'Chedi':1,'Oberoi':2,'Aman Samar':3,'Faena':4,'Polo':5};
const SITE_AR={1:'اتشيدي',2:'الأوبروي',3:'أمان سمر زون 2',4:'فاهينا',5:'البولو'};
let db=fs.existsSync(f)?JSON.parse(fs.readFileSync(f)):{users:[],sessions:{},sites:Object.entries(SITE_AR).map(([id,name])=>({id:+id,name})),drawings:[],takeoff:[],chat:[],attendance:[],warehouse:[],buildings:[],sheets:[]};
db.takeoff=db.takeoff||[];db.drawings=db.drawings||[];db.buildings=db.buildings||[];
const siteIdOf=name=>SITE_ID[String(name||'').trim()]||0;
let fixed=0;
for(const x of [...db.takeoff,...db.drawings]){
  if(!x.siteId){const id=siteIdOf(x.site)||siteIdOf(String(x.seedKey||'').split('|')[0]);
    if(id){x.siteId=id;x.site=SITE_AR[id];fixed++;}}
}
const ensureBuilding=(siteId,name)=>{name=String(name||'').trim();
  if(name&&siteId&&!db.buildings.find(b=>b.siteId===siteId&&b.name===name))
    db.buildings.push({id:Date.now()*1000+db.buildings.length,siteId,name});};
const tk=JSON.parse(fs.readFileSync(path.join(__dirname,'takeoff','takeoff.json')));
let added=0,seen={},nextId=Math.max(0,...db.takeoff.map(x=>+x.id||0))+1;
for(const site of tk.sites||[])for(const b of site.buildings||[])for(const el of b.elements||[])for(const r of el.lines||[]){
  const baseKey=[site.site,b.building,el.element,r.description||r.label].join('|');seen[baseKey]=(seen[baseKey]||0)+1;const key=seen[baseKey]>1?baseKey+'#'+seen[baseKey]:baseKey;
  if(db.takeoff.some(x=>x.seedKey===key))continue;
  const siteId=siteIdOf(site.site);
  db.takeoff.push({id:nextId++,seedKey:key,siteId,site:SITE_AR[siteId],building:b.building,element:el.element,
    label:r.description||r.label||'',length:+r.lengthM||+r.length||0,width:+r.widthM||+r.width||0,
    height:+r.heightM||+r.height||0,count:+r.count||0,concrete:+r.concreteM3||0,formwork:+r.formworkM2||0,
    needsReview:!!r.needsReview,note:[r.source,r.reviewReason].filter(Boolean).join(' — '),by:'تكعيب مجهز'});
  ensureBuilding(siteId,b.building);added++;
}
const seed=JSON.parse(fs.readFileSync(path.join(__dirname,'drawings-seed.json')));
let dadded=0,nextD=Math.max(0,...db.drawings.map(x=>+x.id||0))+1;
for(const files of Object.values(seed))for(const d of files){
  const key=d.site+'|'+d.rel;
  if(db.drawings.some(x=>x.seedKey===key))continue;
  const siteId=siteIdOf(d.site);
  db.drawings.push({id:nextD++,seedKey:key,siteId,site:SITE_AR[siteId],building:d.building,
    band:String(d.ext||'').toUpperCase(),fileName:d.fileName,rel:d.rel,size:d.size,
    stored:null,pendingFile:true,by:'فهرس المخططات المجهزة'});
  ensureBuilding(siteId,d.building);dadded++;
}
fs.writeFileSync(f,JSON.stringify(db,null,2));
const bySite=a=>a.reduce((m,x)=>(m[x.siteId]=(m[x.siteId]||0)+1,m),{});
console.log('fixed',fixed,'takeoff added',added,'drawings indexed',dadded,'total takeoff',db.takeoff.length,bySite(db.takeoff),'total drawings',db.drawings.length,bySite(db.drawings));
