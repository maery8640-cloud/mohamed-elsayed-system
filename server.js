const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const PORT=process.env.PORT||3000,ROOT=__dirname,DATA=path.join(ROOT,'data.json'),UP=path.join(ROOT,'uploads');
fs.mkdirSync(UP,{recursive:true});
let db=fs.existsSync(DATA)?JSON.parse(fs.readFileSync(DATA)):null;
if(!db){db={users:[],sessions:{},invite:crypto.randomBytes(4).toString('hex').toUpperCase(),sites:['اتشيدي','الأوبروي','أمان سمر زون 2','فاهينا','البولو'].map((name,i)=>({id:i+1,name})),drawings:[],sheets:[]};save();}
function save(){fs.writeFileSync(DATA,JSON.stringify(db,null,2));}
function hash(p,s){return crypto.scryptSync(p,s,64).toString('hex');}
function send(res,code,obj){res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(obj));}
function body(req){return new Promise(r=>{let d='';req.on('data',c=>d+=c);req.on('end',()=>{try{r(JSON.parse(d||'{}'))}catch{r({})}});});}
function user(req){const t=(req.headers.authorization||'').replace('Bearer ','');const id=db.sessions[t];return db.users.find(u=>u.id===id);}
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.svg':'image/svg+xml'};
http.createServer(async(req,res)=>{
 const url=new URL(req.url,'http://x');
 if(url.pathname.startsWith('/api/')){
  const b=req.method==='POST'?await body(req):{};
  if(url.pathname==='/api/register'){
   if(db.users.find(u=>u.username===b.username))return send(res,400,{error:'اسم المستخدم موجود'});
   if(db.users.length&&b.invite!==db.invite)return send(res,400,{error:'كود دعوة الطقم غير صحيح'});
   const salt=crypto.randomBytes(16).toString('hex');
   const u={id:Date.now(),username:b.username,salt,pass:hash(b.password,salt),admin:db.users.length===0};
   db.users.push(u);const t=crypto.randomBytes(32).toString('hex');db.sessions[t]=u.id;save();
   return send(res,200,{token:t,username:u.username,admin:u.admin,invite:u.admin?db.invite:undefined});
  }
  if(url.pathname==='/api/login'){
   const u=db.users.find(x=>x.username===b.username);
   if(!u||hash(b.password||'',u.salt)!==u.pass)return send(res,401,{error:'اسم المستخدم أو كلمة المرور غير صحيحة'});
   const t=crypto.randomBytes(32).toString('hex');db.sessions[t]=u.id;save();
   return send(res,200,{token:t,username:u.username,admin:u.admin,invite:u.admin?db.invite:undefined});
  }
  const u=user(req);if(!u)return send(res,401,{error:'سجل الدخول الأول'});
  if(url.pathname==='/api/state')return send(res,200,{sites:db.sites,drawings:db.drawings,sheets:db.sheets,username:u.username,admin:u.admin,invite:u.admin?db.invite:undefined});
  if(url.pathname==='/api/upload'){
   const buf=Buffer.from(b.dataBase64||'','base64');
   if(!buf.length)return send(res,400,{error:'ملف فاضي'});
   const safe=path.basename(b.fileName||'drawing').replace(/[^\w.\- ]/g,'_');
   const stored=Date.now()+'-'+safe;fs.writeFileSync(path.join(UP,stored),buf);
   const d={id:Date.now(),siteId:+b.siteId,building:b.building||'',band:b.band||'إنشائي',fileName:b.fileName,stored,size:buf.length,by:u.username,at:new Date().toISOString()};
   db.drawings.push(d);save();return send(res,200,d);
  }
  if(url.pathname==='/api/sheet'){const s={id:Date.now(),siteId:+b.siteId,building:b.building||'',element:b.element,kind:b.kind,rows:b.rows||[],by:u.username};db.sheets.push(s);save();return send(res,200,s);}
  return send(res,404,{error:'مش موجود'});
 }
 let file=url.pathname==='/'?'index.html':url.pathname.slice(1);
 const fp=path.join(ROOT,'public',file);
 if(!fp.startsWith(path.join(ROOT,'public'))||!fs.existsSync(fp)){res.writeHead(404);return res.end('404');}
 res.writeHead(200,{'Content-Type':mime[path.extname(fp)]||'application/octet-stream'});fs.createReadStream(fp).pipe(res);
}).listen(PORT,()=>console.log('Mohamed Elsayed System on',PORT));
