'use strict';
/* سيستم محمد السيد — سيرفر مستقل بدون مكتبات خارجية (pg اختياري عند وجود DATABASE_URL) */
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const {autoTakeoff}=require('./auto-takeoff');
const VERSION='9.0.0-templates-open-fix';
const PORT=process.env.PORT||3000, ROOT=__dirname;
const DATA_DIR=process.env.DATA_DIR?path.resolve(process.env.DATA_DIR):ROOT;
const DATA_FILE=path.join(DATA_DIR,'data.json'), UP_DIR=path.join(DATA_DIR,'uploads');
const LEGACY_DATA=path.join(ROOT,'data.json'), LEGACY_UP=path.join(ROOT,'uploads');
const SITES=['اتشيدي','الأوبروي','أمان سمر زون 2','فاهينا','البولو'];
const ELEMENTS=['قواعد','رقاب','ميدا','عمود','سقف'];
const ALLOWED_EXT=['.dwg','.pdf','.zip','.dxf'];
const SESSION_DAYS=180;

function emptyDb(){return{users:[],sessions:{},sites:SITES.map((name,i)=>({id:i+1,name})),
  buildings:[],drawings:[],takeoff:[],chat:[],attendance:[],warehouse:[],sheets:[]};}
function migrate(db){const d=Object.assign(emptyDb(),db||{});delete d.invite;
  if(!d.sites||!d.sites.length)d.sites=emptyDb().sites;
  for(const k of['users','buildings','drawings','takeoff','chat','attendance','warehouse','sheets'])if(!Array.isArray(d[k]))d[k]=[];
  if(!d.sessions||typeof d.sessions!=='object')d.sessions={};
  for(const s of d.sheets||[]){for(const r of s.rows||[])d.takeoff.push(normRow({siteId:s.siteId,building:s.building,
    element:s.element||'قواعد',label:r.label||'',length:r.length,width:r.width,height:r.height,count:r.count,
    needsReview:true,note:'منقول من قالب قديم — يحتاج مراجعة',by:s.by}));}
  d.sheets=[];return d;}

/* التخزين: Postgres لو DATABASE_URL موجود، وإلا ملف في DATA_DIR */
let db=emptyDb(), pgPool=null, saveTimer=null, saveChain=Promise.resolve();
async function initStorage(){
  if(process.env.DATABASE_URL){
    let pg; try{pg=require('pg');}catch(e){console.error('DATABASE_URL موجود لكن مكتبة pg مش مثبّتة. شغّل: npm install');process.exit(1);}
    pgPool=new pg.Pool({connectionString:process.env.DATABASE_URL,
      ssl:/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)?false:{rejectUnauthorized:false}});
    await pgPool.query('CREATE TABLE IF NOT EXISTS app_state(id INT PRIMARY KEY,data JSONB NOT NULL)');
    await pgPool.query('CREATE TABLE IF NOT EXISTS app_files(stored TEXT PRIMARY KEY,data BYTEA NOT NULL)');
    const r=await pgPool.query('SELECT data FROM app_state WHERE id=1');
    if(r.rows.length)db=migrate(r.rows[0].data);
    else{const src=fs.existsSync(DATA_FILE)?DATA_FILE:(fs.existsSync(LEGACY_DATA)?LEGACY_DATA:null);
      db=migrate(src?JSON.parse(fs.readFileSync(src,'utf8')):null);await persistNow();}
    console.log('التخزين: Postgres (DATABASE_URL)');
  }else{
    fs.mkdirSync(UP_DIR,{recursive:true});
    if(fs.existsSync(DATA_FILE))db=migrate(JSON.parse(fs.readFileSync(DATA_FILE,'utf8')));
    else if(fs.existsSync(LEGACY_DATA)){db=migrate(JSON.parse(fs.readFileSync(LEGACY_DATA,'utf8')));await persistNow();
      console.log('اترحّلت البيانات القديمة إلى',DATA_FILE);}
    else await persistNow();
    console.log('التخزين: ملف في',DATA_DIR,process.env.DATA_DIR?'(DATA_DIR)':'(المجلد الحالي — على Render لازم قرص دائم أو Postgres)');
  }
}
async function persistNow(){
  if(pgPool){await pgPool.query('INSERT INTO app_state(id,data) VALUES(1,$1) ON CONFLICT(id) DO UPDATE SET data=$1',[JSON.stringify(db)]);return;}
  fs.mkdirSync(DATA_DIR,{recursive:true});
  const tmp=DATA_FILE+'.tmp';fs.writeFileSync(tmp,JSON.stringify(db,null,2));fs.renameSync(tmp,DATA_FILE);
}
function save(){clearTimeout(saveTimer);saveTimer=setTimeout(()=>{saveChain=saveChain.then(persistNow).catch(e=>console.error('save:',e.message));},50);}
async function storeFile(stored,buf){
  if(pgPool){await pgPool.query('INSERT INTO app_files(stored,data) VALUES($1,$2) ON CONFLICT(stored) DO UPDATE SET data=$2',[stored,buf]);return;}
  fs.mkdirSync(UP_DIR,{recursive:true});fs.writeFileSync(path.join(UP_DIR,stored),buf);}
async function readStoredFile(stored){
  if(pgPool){const r=await pgPool.query('SELECT data FROM app_files WHERE stored=$1',[stored]);return r.rows.length?r.rows[0].data:null;}
  for(const dir of[UP_DIR,LEGACY_UP]){const p=path.join(dir,stored);if(fs.existsSync(p))return fs.readFileSync(p);}
  return null;}
async function deleteStoredFile(stored){
  if(pgPool){await pgPool.query('DELETE FROM app_files WHERE stored=$1',[stored]);return;}
  const p=path.join(UP_DIR,stored);if(fs.existsSync(p))fs.unlinkSync(p);}

const uid=()=>Date.now()*1000+Math.floor(Math.random()*1000);
const hash=(p,s)=>crypto.scryptSync(String(p),s,64).toString('hex');
function send(res,code,obj,headers){res.writeHead(code,Object.assign({'Content-Type':'application/json; charset=utf-8'},headers||{}));res.end(JSON.stringify(obj));}
function readBody(req){return new Promise((resolve,reject)=>{const chunks=[];let size=0;
  req.on('data',c=>{size+=c.length;if(size>80*1024*1024){reject(new Error('الملف كبير زيادة'));req.destroy();}chunks.push(c);});
  req.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}'));}catch{resolve({});}});
  req.on('error',reject);});}
function cookies(req){const o={};for(const part of(req.headers.cookie||'').split(';')){const i=part.indexOf('=');if(i>0)o[part.slice(0,i).trim()]=decodeURIComponent(part.slice(i+1).trim());}return o;}
function tokenOf(req){return (req.headers.authorization||'').replace(/^Bearer\s+/i,'')||cookies(req).session||'';}
function currentUser(req){const t=tokenOf(req),s=db.sessions[t];if(!s)return null;
  if(s.exp&&s.exp<Date.now()){delete db.sessions[t];save();return null;}
  return db.users.find(u=>u.id===(s.userId??s))||null;}
function startSession(u){const t=crypto.randomBytes(32).toString('hex');
  db.sessions[t]={userId:u.id,exp:Date.now()+SESSION_DAYS*864e5};save();
  const secure=(process.env.NODE_ENV==='production'||process.env.RENDER)?' Secure;':'';
  return{token:t,headers:{'Set-Cookie':`session=${t}; HttpOnly; Path=/; Max-Age=${SESSION_DAYS*86400}; SameSite=Lax;${secure}`}};}
const pubUser=u=>({id:u.id,username:u.username,admin:!!u.admin});
const num=v=>{const n=parseFloat(v);return Number.isFinite(n)?n:0;};
const round=(n,d=3)=>Math.round(n*10**d)/10**d;

/* التكعيب: خرسانة = طول×عرض×ارتفاع×عدد (م³)
   شطر: قواعد/رقاب/ميدا/عمود = جوانب 2×(طول+عرض)×ارتفاع×عدد (م²)
          سقف = بطن السقف طول×عرض×عدد (م²) — ويمكن تجاوزها يدويًا بحقل formwork */
function calcRow(r){const L=num(r.length),W=num(r.width),H=num(r.height),C=(r.count===undefined||r.count===null||r.count==='')?1:num(r.count);
  const autoForm=r.element==='سقف'?L*W*C:2*(L+W)*H*C;
  return{concrete:round(L*W*H*C),
    formwork:(r.formwork!==undefined&&r.formwork!==null&&r.formwork!=='')?round(num(r.formwork)):round(autoForm)};}
function normRow(b,by){const r={id:b.id||uid(),siteId:+b.siteId||0,building:String(b.building||'').trim(),
  element:ELEMENTS.includes(b.element)?b.element:'قواعد',label:String(b.label||'').trim(),
  length:num(b.length),width:num(b.width),height:num(b.height),count:(b.count===undefined||b.count===null||b.count==='')?1:num(b.count),
  needsReview:!!b.needsReview,note:String(b.note||''),by:by||b.by||'',at:b.at||new Date().toISOString(),
    auto:!!b.auto,drawingId:b.drawingId||null,sourceFile:b.sourceFile||''};
  if(b.formwork!==undefined&&b.formwork!==null&&b.formwork!=='')r.formwork=num(b.formwork);
  return Object.assign(r,calcRow(r));}
function totals(rows){const t={rows:rows.length,concrete:0,formwork:0,needsReview:0,byElement:{},byBuilding:{},bySite:{}};
  for(const r of rows){t.concrete+=r.concrete;t.formwork+=r.formwork;if(r.needsReview)t.needsReview++;
    for(const[key,bucket]of[[r.element,t.byElement],[r.building||'(بدون مبنى)',t.byBuilding],[String(r.siteId),t.bySite]]){
      bucket[key]=bucket[key]||{rows:0,concrete:0,formwork:0};bucket[key].rows++;
      bucket[key].concrete=round(bucket[key].concrete+r.concrete);bucket[key].formwork=round(bucket[key].formwork+r.formwork);}}
  t.concrete=round(t.concrete);t.formwork=round(t.formwork);return t;}
function ensureBuilding(siteId,name){name=String(name||'').trim();if(!name||!siteId)return;
  if(!db.buildings.find(b=>b.siteId===+siteId&&b.name===name))db.buildings.push({id:uid(),siteId:+siteId,name});}

/* ---------- توليد Excel (XLSX) من السيرفر بدون مكتبات: ZIP بطريقة STORE ---------- */
const CRC_TABLE=(()=>{const t=[];for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0;}return t;})();
function crc32(buf){let c=0xFFFFFFFF;for(const b of buf)c=CRC_TABLE[(c^b)&0xFF]^(c>>>8);return (c^0xFFFFFFFF)>>>0;}
function zipStore(files){const locals=[],centrals=[];let offset=0;
  for(const{name,data}of files){const nameBuf=Buffer.from(name),crc=crc32(data);
    const lh=Buffer.alloc(30);lh.writeUInt32LE(0x04034b50,0);lh.writeUInt16LE(20,4);lh.writeUInt16LE(0x0800,6);
    lh.writeUInt32LE(crc,14);lh.writeUInt32LE(data.length,18);lh.writeUInt32LE(data.length,22);lh.writeUInt16LE(nameBuf.length,26);
    locals.push(lh,nameBuf,data);
    const ch=Buffer.alloc(46);ch.writeUInt32LE(0x02014b50,0);ch.writeUInt16LE(20,4);ch.writeUInt16LE(20,6);ch.writeUInt16LE(0x0800,8);
    ch.writeUInt32LE(crc,16);ch.writeUInt32LE(data.length,20);ch.writeUInt32LE(data.length,24);ch.writeUInt16LE(nameBuf.length,28);
    ch.writeUInt32LE(offset,42);centrals.push(ch,nameBuf);offset+=30+nameBuf.length+data.length;}
  const central=Buffer.concat(centrals),end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);
  end.writeUInt32LE(central.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...locals,central,end]);}
const xmlEsc=s=>String(s??'').replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));
function makeXlsxSheets(sheets){ // [{name,rows}] كل قالب شيت لوحده
  const colName=i=>{let s='';i++;while(i>0){const m=(i-1)%26;s=String.fromCharCode(65+m)+s;i=(i-m-1)/26;}return s;};
  const sheetXml=rows=>{const sheetRows=rows.map((r,ri)=>'<row r="'+(ri+1)+'">'+r.map((c,ci)=>{
      const ref=colName(ci)+(ri+1);
      return typeof c==='number'?`<c r="${ref}"><v>${c}</v></c>`:`<c r="${ref}" t="inlineStr"><is><t>${xmlEsc(c)}</t></is></c>`;
    }).join('')+'</row>').join('');
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0" rightToLeft="1"/></sheetViews><sheetData>'+sheetRows+'</sheetData></worksheet>';};
  const safeName=n=>String(n||'قالب').replace(/[\\/?*\[\]:]/g,'-').slice(0,31)||'قالب';
  const names=sheets.map((sh,i)=>{let n=safeName(sh.name),k=2;
    while(sheets.slice(0,i).some(x=>safeName(x.name)===n))n=safeName(sh.name).slice(0,27)+' '+(k++);
    return n;});
  const files=[
    {name:'[Content_Types].xml',data:Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'+
      sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')+'</Types>')},
    {name:'_rels/.rels',data:Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')},
    {name:'xl/workbook.xml',data:Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'+
      names.map((n,i)=>`<sheet name="${xmlEsc(n)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')+'</sheets></workbook>')},
    {name:'xl/_rels/workbook.xml.rels',data:Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+
      sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')+'</Relationships>')},
    ...sheets.map((sh,i)=>({name:`xl/worksheets/sheet${i+1}.xml`,data:Buffer.from(sheetXml(sh.rows))}))];
  return zipStore(files);}
function makeXlsx(rows){return makeXlsxSheets([{name:'حصر الكميات',rows}]);}
function takeoffTable(rows){const siteName=id=>(db.sites.find(s=>s.id===+id)||{}).name||'';
  const head=['الموقع','المبنى','العنصر','الوصف','الطول (م)','العرض (م)','الارتفاع (م)','العدد','خرسانة (م³)','شطر (م²)','يحتاج مراجعة','ملاحظة','بواسطة'];
  const body=rows.map(r=>[siteName(r.siteId),r.building,r.element,r.label,r.length,r.width,r.height,r.count,
    r.concrete,r.formwork,r.needsReview?'نعم':'',r.note,r.by]);
  const t=totals(rows);
  body.push([]);body.push(['الإجمالي','','','','','','','',t.concrete,t.formwork,t.needsReview+' سطر للمراجعة','','']);
  for(const el of ELEMENTS)if(t.byElement[el])body.push(['إجمالي '+el,'','','','','','','',t.byElement[el].concrete,t.byElement[el].formwork,'','','']);
  return[head,...body];}

/* قوالب الحصر بالتسلسل لكل مبنى: قواعد ← رقاب ← ميدا ← عمود ← سقف، كل قالب لوحده بالتفاصيل والشطر */
const tplOf=r=>r.element==='عمود+رقبة'?'رقاب':(ELEMENTS.includes(r.element)?r.element:'قواعد');
function templateSheet(rows,siteLabel,building,element){
  const v=rows.filter(r=>(!building||(r.building||'بدون مبنى')===building)&&tplOf(r)===element);
  const head=['م','الوصف','طول (م)','عرض (م)','ارتفاع (م)','العدد','خرسانة (م³)','شطر (م²)','يحتاج مراجعة','ملاحظة / مصدر اللوحة','بواسطة'];
  const body=v.map((r,i)=>[i+1,r.label+(r.element!==element?' ('+r.element+')':''),r.length,r.width,r.height,r.count,
    r.concrete,r.formwork,r.needsReview?'نعم':'',r.note||r.sourceFile||'',r.by]);
  const t=totals(v);
  return[['قالب '+element+(building?' — '+building:'')+' — '+siteLabel],
    ['التسلسل: 1 قواعد ← 2 رقاب ← 3 ميدا ← 4 عمود ← 5 سقف'],
    [],head,...body,[],
    ['توتال قالب '+element,'','','','','',t.concrete,t.formwork,t.needsReview+' سطر للمراجعة','','']];}
function templateSheets(rows,siteLabel,building,element){
  const sheets=[];
  const buildings=building?[building]:[...new Set(rows.map(r=>r.building||'بدون مبنى'))].sort();
  const sumRows=[['ملخص قوالب الحصر — '+siteLabel+(building?' — '+building:'')],
    ['التسلسل لكل مبنى: 1 قواعد ← 2 رقاب ← 3 ميدا ← 4 عمود ← 5 سقف'],[],
    ['المبنى','القالب','عدد السطور','خرسانة (م³)','شطر (م²)','سطور للمراجعة']];
  for(const b of buildings)for(const el of ELEMENTS){
    const v=rows.filter(r=>(r.building||'بدون مبنى')===b&&tplOf(r)===el);const t=totals(v);
    sumRows.push([b,'قالب '+el,t.rows,t.concrete,t.formwork,t.needsReview]);}
  const all=totals(rows.filter(r=>!building||(r.building||'بدون مبنى')===building));
  sumRows.push([],['الإجمالي','','',all.concrete,all.formwork,all.needsReview]);
  sheets.push({name:'ملخص القوالب',rows:sumRows});
  if(element){sheets.push({name:'قالب '+element,rows:templateSheet(rows,siteLabel,building,element)});return sheets;}
  if(building){for(const el of ELEMENTS)sheets.push({name:'قالب '+el,rows:templateSheet(rows,siteLabel,building,el)});return sheets;}
  for(const el of ELEMENTS)sheets.push({name:'قالب '+el,rows:templateSheet(rows,siteLabel,null,el)});
  return sheets;}

/* التكعيب التلقائي: أي مخطط يترفع السيستم نفسه يقراه ويكعّبه */
function runAutoTakeoff(d,buf,username){
  db.takeoff=db.takeoff.filter(r=>!(r.auto&&r.drawingId===d.id));
  let result;
  try{result=autoTakeoff(buf,d.fileName,{band:d.band,building:d.building});}
  catch(e){result={rows:[],status:'محتاج مراجعة — تعذرت قراءة اللوحة',element:'قواعد',reason:e.message,extractedChars:0};}
  const rows=result.rows.length?result.rows:[{element:result.element||'قواعد',label:d.fileName,
    length:0,width:0,height:0,count:0,needsReview:true,note:result.reason||'ما اتقريتش أبعاد واضحة — للمراجعة من غير تخمين'}];
  const added=rows.map(r=>normRow({siteId:d.siteId,building:d.building,...r,auto:true,drawingId:d.id,
    sourceFile:d.fileName},'تكعيب تلقائي — '+username));
  db.takeoff.push(...added);
  d.takeoffStatus=result.status;d.takeoffRows=added.length;
  d.takeoffConcrete=round(added.reduce((a,r)=>a+r.concrete,0));
  d.takeoffFormwork=round(added.reduce((a,r)=>a+r.formwork,0));
  d.takeoffReview=added.filter(r=>r.needsReview).length;
  d.takeoffAt=new Date().toISOString();
  return{status:result.status,rows:added.length,concrete:d.takeoffConcrete,
    formwork:d.takeoffFormwork,needsReview:d.takeoffReview,extractedChars:result.extractedChars||0};
}

/* ---------- API ---------- */
async function api(req,res,url){
  const p=url.pathname, method=req.method;
  if(p==='/api/health')return send(res,200,{ok:true,storage:pgPool?'postgres':(process.env.DATA_DIR?'data-dir':'local-file'),
    users:db.users.length,drawings:db.drawings.length,takeoff:db.takeoff.length,version:VERSION,time:new Date().toISOString()});
  const b=(method==='POST'||method==='PUT')?await readBody(req):{};

  if(p==='/api/register'&&method==='POST'){
    const username=String(b.username||b.identifier||b.email||'').trim();
    if(username.length<2)return send(res,400,{error:'اكتب اسم المستخدم أو الإيميل'});
    if(!b.password||String(b.password).length<6)return send(res,400,{error:'كلمة المرور 6 حروف على الأقل'});
    if(b.confirmPassword!==undefined&&b.password!==b.confirmPassword)
      return send(res,400,{error:'كلمة المرور وتأكيدها مش متطابقين'});
    if(db.users.find(u=>u.username.toLowerCase()===username.toLowerCase()))
      return send(res,400,{error:'الاسم ده مسجل قبل كده — سجّل دخول'});
    const salt=crypto.randomBytes(16).toString('hex');
    const u={id:uid(),username,salt,pass:hash(b.password,salt),admin:db.users.length===0,at:new Date().toISOString()};
    db.users.push(u);const s=startSession(u);
    return send(res,201,{token:s.token,...pubUser(u)},s.headers);
  }
  if(p==='/api/login'&&method==='POST'){
    const username=String(b.username||b.identifier||b.email||'').trim();
    const u=db.users.find(x=>x.username.toLowerCase()===username.toLowerCase());
    if(!u||hash(b.password||'',u.salt)!==u.pass)return send(res,401,{error:'اسم المستخدم أو كلمة المرور غير صحيحة'});
    const s=startSession(u);return send(res,200,{token:s.token,...pubUser(u)},s.headers);
  }
  const u=currentUser(req);
  if(!u)return send(res,401,{error:'سجّل الدخول الأول'});
  if(p==='/api/logout'&&method==='POST'){delete db.sessions[tokenOf(req)];save();
    return send(res,200,{ok:true},{'Set-Cookie':'session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax'});}
  if(p==='/api/me')return send(res,200,pubUser(u));
  if(p==='/api/state')return send(res,200,{...pubUser(u),sites:db.sites,buildings:db.buildings,
    elements:ELEMENTS,drawings:db.drawings,takeoff:db.takeoff,totals:totals(db.takeoff),
    attendance:db.attendance.slice(-200),warehouse:db.warehouse});

  if(p==='/api/buildings'&&method==='POST'){ensureBuilding(+b.siteId,b.name);save();
    return send(res,201,db.buildings.filter(x=>x.siteId===+b.siteId));}

  /* المخططات */
  if(p==='/api/upload'&&method==='POST'){
    const fileName=String(b.fileName||'drawing'),ext=path.extname(fileName).toLowerCase();
    if(!ALLOWED_EXT.includes(ext))return send(res,400,{error:'المسموح مخططات بس: DWG / PDF / ZIP / DXF — الصور لأ'});
    const buf=Buffer.from(b.dataBase64||'','base64');
    if(!buf.length)return send(res,400,{error:'ملف فاضي'});
    if(buf.length>60*1024*1024)return send(res,400,{error:'الملف أكبر من 60MB'});
    const safe=path.basename(fileName).replace(/[^\w.\- ]/g,'_');
    const stored=uid()+'-'+safe;
    await storeFile(stored,buf);
    const d={id:uid(),siteId:+b.siteId||0,building:String(b.building||'').trim(),
      band:String(b.band||'إنشائي').trim(),fileName,stored,size:buf.length,by:u.username,at:new Date().toISOString()};
    db.drawings.push(d);ensureBuilding(d.siteId,d.building);
    const takeoff=runAutoTakeoff(d,buf,u.username);save();
    return send(res,201,{...d,takeoff});
  }
  if(p==='/api/drawings'&&method==='GET'){
    const q=(url.searchParams.get('q')||'').toLowerCase(),siteId=url.searchParams.get('siteId');
    let list=db.drawings;
    if(siteId)list=list.filter(d=>d.siteId===+siteId);
    if(q)list=list.filter(d=>(d.fileName+' '+d.building+' '+d.band+' '+d.by).toLowerCase().includes(q));
    return send(res,200,list);}
  const dl=p.match(/^\/api\/drawings\/(\d+)\/download$/);
  if(dl&&method==='GET'){const d=db.drawings.find(x=>x.id===+dl[1]);
    if(!d)return send(res,404,{error:'المخطط مش موجود'});
    const buf=await readStoredFile(d.stored);
    if(!buf)return send(res,404,{error:'ملف المخطط مش موجود على التخزين'});
    res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':buf.length,
      'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(d.fileName)});
    return res.end(buf);}
  const dt=p.match(/^\/api\/drawings\/(\d+)\/takeoff$/);
  if(dt&&method==='POST'){const d=db.drawings.find(x=>x.id===+dt[1]);
    if(!d)return send(res,404,{error:'المخطط مش موجود'});
    if(!d.stored)return send(res,400,{error:'ملف المخطط ده فهرس بس ولسه ما اترفعش فعليًا على السيرفر'});
    const buf=await readStoredFile(d.stored);
    if(!buf)return send(res,404,{error:'ملف المخطط مش موجود على التخزين'});
    const takeoff=runAutoTakeoff(d,buf,u.username);save();
    return send(res,200,{drawing:d,takeoff,totals:totals(db.takeoff.filter(x=>x.siteId===d.siteId))});}
  const dd=p.match(/^\/api\/drawings\/(\d+)$/);
  if(dd&&method==='DELETE'){const i=db.drawings.findIndex(x=>x.id===+dd[1]);
    if(i<0)return send(res,404,{error:'مش موجود'});
    await deleteStoredFile(db.drawings[i].stored);db.takeoff=db.takeoff.filter(r=>!(r.auto&&r.drawingId===db.drawings[i].id));db.drawings.splice(i,1);save();return send(res,200,{ok:true});}

  /* التكعيب */
  if(p==='/api/takeoff'&&method==='GET'){
    let rows=db.takeoff;const siteId=url.searchParams.get('siteId'),building=url.searchParams.get('building');
    if(siteId)rows=rows.filter(r=>r.siteId===+siteId);
    if(building)rows=rows.filter(r=>r.building===building);
    return send(res,200,{rows,totals:totals(rows),elements:ELEMENTS});}
  if(p==='/api/takeoff'&&method==='POST'){
    if(!+b.siteId)return send(res,400,{error:'اختار الموقع'});
    const r=normRow(b,u.username);db.takeoff.push(r);ensureBuilding(r.siteId,r.building);save();
    return send(res,201,{row:r,totals:totals(db.takeoff.filter(x=>x.siteId===r.siteId))});}
  const td=p.match(/^\/api\/takeoff\/(\d+)$/);
  if(td&&(method==='PUT'||method==='DELETE')){const i=db.takeoff.findIndex(x=>x.id===+td[1]);
    if(i<0)return send(res,404,{error:'السطر مش موجود'});
    if(method==='DELETE'){db.takeoff.splice(i,1);save();return send(res,200,{ok:true});}
    db.takeoff[i]=normRow({...db.takeoff[i],...b,id:db.takeoff[i].id},db.takeoff[i].by);save();
    return send(res,200,{row:db.takeoff[i]});}

  /* تصدير قوالب الحصر: كل مبنى لوحده وجواه بالتسلسل قواعد ← رقاب ← ميدا ← عمود ← سقف */
  const exp=p.match(/^\/api\/export\/takeoff\.(csv|xlsx)$/);
  if(exp&&method==='GET'){let rows=db.takeoff;const siteId=url.searchParams.get('siteId');
    const building=url.searchParams.get('building')||null,element=url.searchParams.get('element')||null;
    if(siteId)rows=rows.filter(r=>r.siteId===+siteId);
    const siteLabel=siteId?((db.sites.find(x=>x.id===+siteId)||{}).name||''):'كل المواقع';
    const fname='قوالب-حصر-'+siteLabel+(building?'-'+building:'')+(element?'-قالب-'+element:'');
    if(exp[1]==='csv'){let v=rows.filter(r=>(!building||(r.building||'بدون مبنى')===building)&&(!element||tplOf(r)===element));
      v=[...v].sort((a,b)=>String(a.building).localeCompare(String(b.building),'ar')||
        ELEMENTS.indexOf(tplOf(a))-ELEMENTS.indexOf(tplOf(b)));
      const table=takeoffTable(v);
      const csv='\uFEFF'+table.map(r=>r.map(c=>'"'+String(c??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');
      res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8',
        'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(fname+'.csv')});
      return res.end(csv);}
    const xlsx=makeXlsxSheets(templateSheets(rows,siteLabel,building,element));
    res.writeHead(200,{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Length':xlsx.length,
      'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(fname+'.xlsx')});
    return res.end(xlsx);}

  /* الشات: channel=hasr (شغل الحصر) أو group (الجماعي) */
  if(p==='/api/chat'&&method==='GET'){const ch=url.searchParams.get('channel')||'group';
    const after=+url.searchParams.get('after')||0;
    return send(res,200,db.chat.filter(m=>m.channel===ch&&m.id>after).slice(-200));}
  if(p==='/api/chat'&&method==='POST'){const text=String(b.text||'').trim();
    if(!text)return send(res,400,{error:'رسالة فاضية'});
    const m={id:uid(),channel:b.channel==='hasr'?'hasr':'group',text:text.slice(0,2000),
      by:u.username,at:new Date().toISOString()};
    db.chat.push(m);if(db.chat.length>5000)db.chat=db.chat.slice(-5000);save();return send(res,201,m);}

  /* التمام الميداني */
  if(p==='/api/attendance'&&method==='GET')return send(res,200,db.attendance.slice(-200));
  if(p==='/api/attendance'&&method==='POST'){
    const a={id:uid(),siteId:+b.siteId||0,date:String(b.date||new Date().toISOString().slice(0,10)),
      present:num(b.present),absent:num(b.absent),note:String(b.note||''),by:u.username,at:new Date().toISOString()};
    db.attendance.push(a);save();return send(res,201,a);}

  /* المستودع */
  if(p==='/api/warehouse'&&method==='GET')return send(res,200,db.warehouse);
  if(p==='/api/warehouse'&&method==='POST'){if(!String(b.name||'').trim())return send(res,400,{error:'اكتب اسم الصنف'});
    const w={id:uid(),name:String(b.name).trim(),qty:num(b.qty),unit:String(b.unit||'عدد'),
      siteId:+b.siteId||0,note:String(b.note||''),by:u.username,at:new Date().toISOString()};
    db.warehouse.push(w);save();return send(res,201,w);}
  const wd=p.match(/^\/api\/warehouse\/(\d+)$/);
  if(wd&&(method==='PUT'||method==='DELETE')){const i=db.warehouse.findIndex(x=>x.id===+wd[1]);
    if(i<0)return send(res,404,{error:'الصنف مش موجود'});
    if(method==='DELETE'){db.warehouse.splice(i,1);save();return send(res,200,{ok:true});}
    const w=db.warehouse[i];
    if(b.qty!==undefined)w.qty=num(b.qty);
    if(b.delta!==undefined)w.qty=round(w.qty+num(b.delta));
    for(const k of['name','unit','note'])if(b[k]!==undefined)w[k]=String(b[k]);
    w.by=u.username;w.at=new Date().toISOString();save();return send(res,200,w);}

  return send(res,404,{error:'مش موجود'});
}

/* ---------- الملفات الثابتة + صفحة التنزيل ---------- */
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css',
  '.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png',
  '.svg':'image/svg+xml','.ico':'image/x-icon','.apk':'application/vnd.android.package-archive'};
function serveStatic(req,res,url){
  let file=url.pathname==='/'?'index.html':decodeURIComponent(url.pathname.slice(1));
  if(url.pathname==='/download')file='download.html';
  const pub=path.join(ROOT,'public'),fp=path.normalize(path.join(pub,file));
  if(!fp.startsWith(pub)||!fs.existsSync(fp)||fs.statSync(fp).isDirectory()){
    if(url.pathname==='/app.apk'){res.writeHead(404,{'Content-Type':'text/html; charset=utf-8'});
      return res.end('<meta charset="utf-8"><div dir="rtl" style="font-family:system-ui;padding:24px">ملف البرنامج (APK) لسه ما اترفعش. <a href="/download">ارجع لصفحة التنزيل</a></div>');}
    res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'});return res.end('404 — الصفحة مش موجودة');}
  const headers={'Content-Type':MIME[path.extname(fp).toLowerCase()]||'application/octet-stream'};
  if(['index.html','sw.js','manifest.webmanifest','download.html'].includes(file))headers['Cache-Control']='no-cache, no-store, must-revalidate';
  if(file==='app.apk')headers['Content-Disposition']='attachment; filename="mohamed-elsayed-system.apk"';
  if(file==='app-windows.exe')headers['Content-Disposition']='attachment; filename="MohamedElsayedSystem-Setup.exe"';
  res.writeHead(200,headers);fs.createReadStream(fp).pipe(res);
}

(async()=>{
  await initStorage();
  http.createServer(async(req,res)=>{
    const url=new URL(req.url,'http://x');
    try{
      if(url.pathname.startsWith('/api/'))await api(req,res,url);
      else serveStatic(req,res,url);
    }catch(e){console.error(e);if(!res.headersSent)send(res,500,{error:e.message||'غلطة في السيرفر'});}
  }).listen(PORT,()=>console.log('سيستم محمد السيد شغال على المنفذ',PORT));
})().catch(e=>{console.error('فشل التشغيل:',e);process.exit(1);});
