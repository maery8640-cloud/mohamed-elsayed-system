'use strict';
/* محرك التكعيب التلقائي داخل السيستم: يقرأ نص المخطط (PDF/DWG/DXF/ZIP)
   ويستخرج جداول العناصر والأبعاد والعدد من تكرار العلامة في المسقط.
   اللي مش مؤكد يتعلم للمراجعة، ومافيش رقم مخترع. */
const zlib=require('zlib'),path=require('path');

const ELEMENT_RULES=[
  ['قواعد',/FOOTING|FOUNDATION|PAD\s*FOOTING|قواعد|أساسات|اساسات/i],
  ['رقاب',/PEDESTAL|NECK\s*COLUMN|STARTER\s*COLUMN|رقاب/i],
  ['ميدا',/GRADE\s*BEAM|GROUND\s*BEAM|TIE\s*BEAM|ميدا|سمل/i],
  ['عمود',/COLUMN\s*SCHEDULE|COLUMNS?\b|أعمدة|اعمدة|عمود/i],
  ['سقف',/SLAB|ROOF|CEILING|سقف|بلاطة/i],
];
function inferElement(text,fileName,band){
  const hay=(fileName||'')+' '+(band||'')+' '+String(text||'').slice(0,20000);
  // عنوان الجدول أقوى إشارة
  const sched=hay.match(/(FOOTING|FOUNDATION|COLUMN|PEDESTAL|GRADE\s*BEAM|GROUND\s*BEAM|SLAB|ROOF)[^\n]{0,30}SCHEDULE/i);
  if(sched){const s=sched[1].toUpperCase();
    if(/FOOTING|FOUNDATION/.test(s))return'قواعد';
    if(/PEDESTAL/.test(s))return'رقاب';
    if(/BEAM/.test(s))return'ميدا';
    if(/COLUMN/.test(s))return'عمود';
    return'سقف';}
  for(const[el,re]of ELEMENT_RULES)if(re.test(hay))return el;
  return'قواعد';
}

/* ---------- استخراج النص ---------- */
function decodePdfLiteral(s){
  return s.replace(/\\([nrtbf()\\])/g,(m,c)=>({n:'\n',r:'\r',t:'\t',b:'\b',f:'\f','(':'(',')':')','\\':'\\'}[c]))
    .replace(/\\([0-7]{1,3})/g,(m,o)=>String.fromCharCode(parseInt(o,8)))
    .replace(/\\\r?\n/g,'');
}
function decodeHex(h){
  h=h.replace(/\s+/g,'');if(h.length%2)h+='0';
  const buf=Buffer.from(h,'hex');
  if(buf.length>=2&&buf[0]===0xFE&&buf[1]===0xFF)return buf.subarray(2).swap16().toString('utf16le');
  // نصوص CID أحيانًا بايتات مفردة
  return buf.toString('latin1');
}
function parseCMap(content){
  const map=new Map();
  const uni=h=>{let out='';for(let i=0;i+4<=h.length;i+=4)out+=String.fromCharCode(parseInt(h.slice(i,i+4),16));return out;};
  let m;const bf=/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
  const charBlocks=content.match(/beginbfchar[\s\S]*?endbfchar/g)||[];
  for(const block of charBlocks)while((m=bf.exec(block)))map.set(m[1].toUpperCase().padStart(4,'0'),uni(m[2]));
  const rangeBlocks=content.match(/beginbfrange[\s\S]*?endbfrange/g)||[];
  for(const block of rangeBlocks){
    const rr=/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([^\]]+)\])/g;
    while((m=rr.exec(block))){
      const a=parseInt(m[1],16),b=parseInt(m[2],16);
      if(m[3]){const base=parseInt(m[3].slice(-4),16),pre=m[3].slice(0,-4);
        for(let c=a;c<=b&&c-a<10000;c++)map.set(c.toString(16).toUpperCase().padStart(4,'0'),uni(pre+(base+c-a).toString(16).padStart(4,'0')));}
      else{const vals=[...m[4].matchAll(/<([0-9A-Fa-f]+)>/g)];
        vals.forEach((v,i)=>map.set((a+i).toString(16).toUpperCase().padStart(4,'0'),uni(v[1])));}
    }
  }
  return map;
}
function decodeWithCMap(bytes,cmap){
  if(!cmap||!cmap.size)return null;
  let out='',hit=0;
  for(let i=0;i+1<bytes.length;i+=2){
    const code=((bytes[i]<<8)|bytes[i+1]).toString(16).toUpperCase().padStart(4,'0');
    const ch=cmap.get(code);if(ch!==undefined){out+=ch;hit++;}else out+=' ';
  }
  return hit?out:null;
}
function pdfStreamItems(content,fontCmaps){
  const out=[];let cmap=null,pos=null;
  // نمشي بالترتيب: اختيار الخط /Fx Tf ثم النصوص
  const token=/(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+Tm|\/([A-Za-z0-9]+)\s+[\d.]+\s+Tf|\(((?:\\.|[^\\()])*)\)\s*(?:Tj|'|")|<([0-9A-Fa-f\s]{4,})>\s*(?:Tj|'|")|\[((?:[^\[\]]|\][^\s]){0,4000}?)\]\s*TJ/g;
  let m;
  while((m=token.exec(content))){
    if(m[1]!==undefined){pos={a:+m[1],b:+m[2],c:+m[3],d:+m[4],x:+m[5],y:+m[6]};continue;}
    if(m[7]){cmap=(fontCmaps&&fontCmaps[m[7]])||cmap;continue;}
    if(m[8]!==undefined){
      const lit=decodePdfLiteral(m[8]);
      const bytes=Buffer.from(lit,'latin1');
      out.push({text:decodeWithCMap(bytes,cmap)||lit,...pos});
    }else if(m[9]!==undefined){
      const bytes=Buffer.from(m[9].replace(/\s+/g,''),'hex');
      out.push({text:decodeWithCMap(bytes,cmap)||decodeHex(m[9]),...pos});
    }else if(m[10]!==undefined){
      const parts=[];const tok=/\(((?:\\.|[^\\()])*)\)|<([0-9A-Fa-f\s]+)>/g;let t;
      while((t=tok.exec(m[10]))){
        if(t[1]!==undefined){const lit=decodePdfLiteral(t[1]);
          parts.push(decodeWithCMap(Buffer.from(lit,'latin1'),cmap)||lit);}
        else{const bytes=Buffer.from(t[2].replace(/\s+/g,''),'hex');
          parts.push(decodeWithCMap(bytes,cmap)||decodeHex(t[2]));}
      }
      if(parts.length)out.push({text:parts.join(''),...pos});
    }
  }
  return out.filter(i=>i.text&&i.text.trim());
}
function layoutText(items){
  if(!items.length)return'';
  const horiz=items.filter(i=>Math.abs(i.a||0)>=Math.abs(i.b||0)).length>=items.length/2;
  const key=i=>horiz?i.y:i.x, along=i=>horiz?i.x:(i.b<0?-i.y:i.y);
  const sorted=[...items].sort((p,q)=>(key(q)-key(p))||(along(p)-along(q)));
  const lines=[];let cur=null;
  for(const it of sorted){
    if(it.x===undefined){lines.push(it.text);continue;}
    if(!cur||Math.abs(key(it)-cur.key)>45){cur={key:key(it),items:[]};lines.push(cur);}
    cur.items.push(it);
  }
  return lines.map(l=>typeof l==='string'?l:l.items.sort((p,q)=>along(p)-along(q)).map(i=>i.text.trim()).join(' ')).join('\n');
}
function pdfObjects(buf){
  const raw=buf.toString('latin1');const objects=new Map();
  const re=/(\d+)\s+\d+\s+obj\b/g;let m;
  while((m=re.exec(raw))){
    const id=+m[1],start=m.index+m[0].length;
    const end=raw.indexOf('endobj',start);if(end<0)break;
    const body=raw.slice(start,end);
    let stream=null;const si=body.indexOf('stream');
    if(si>=0){
      let ds=start+si+6;if(raw[ds]==='\r')ds++;if(raw[ds]==='\n')ds++;
      const de=raw.indexOf('endstream',ds);
      let data=buf.subarray(ds,de<0?end:de);
      while(data.length&&(data[data.length-1]===10||data[data.length-1]===13))data=data.subarray(0,-1);
      try{stream=zlib.inflateSync(data).toString('latin1');}
      catch{try{stream=zlib.inflateRawSync(data).toString('latin1');}catch{stream=data.toString('latin1');}}
    }
    objects.set(id,{dict:si>=0?body.slice(0,si):body,stream});
    re.lastIndex=end+6;
  }
  return{raw,objects};
}
function extractPdfText(buf){
  const{raw,objects}=pdfObjects(buf);
  // اسم الخط في الموارد -> كائن الخط -> ToUnicode
  const fontCmaps={};
  const fontRef=/\/([A-Za-z0-9]+)\s+(\d+)\s+0\s+R/g;let m;
  while((m=fontRef.exec(raw))){
    const obj=objects.get(+m[2]);if(!obj||!/\/Type\s*\/Font/.test(obj.dict))continue;
    const tu=obj.dict.match(/\/ToUnicode\s+(\d+)\s+0\s+R/);
    if(tu&&objects.get(+tu[1])&&objects.get(+tu[1]).stream)
      fontCmaps[m[1]]=parseCMap(objects.get(+tu[1]).stream);
  }
  const texts=[];
  for(const obj of objects.values()){
    if(obj.stream&&(obj.stream.includes('Tj')||obj.stream.includes('TJ'))&&!/beginbf/.test(obj.stream)){
      const items=pdfStreamItems(obj.stream,fontCmaps);texts.push(layoutText(items));}
  }
  let text=texts.join('\n');
  if(text.replace(/\s/g,'').length<40){
    const plain=raw.replace(/[^\x20-\x7E\u0600-\u06FF\n]/g,' ');
    if(plain.length>text.length)text=plain;
  }
  return text;
}
function extractBinaryStrings(buf){
  const ascii=buf.toString('latin1').match(/[\x20-\x7E]{4,}/g)||[];
  let uni='';
  try{uni=buf.toString('utf16le');}catch{}
  const uniParts=uni.match(/[\x20-\x7E\u0600-\u06FF]{4,}/g)||[];
  return ascii.concat(uniParts).join('\n');
}
function unzipEntries(buf){
  // قارئ ZIP بسيط: local headers، STORE وDEFLATE
  const entries=[];let off=0;
  while(off+30<=buf.length&&buf.readUInt32LE(off)===0x04034b50){
    const method=buf.readUInt16LE(off+8);
    const compSize=buf.readUInt32LE(off+18);
    const nameLen=buf.readUInt16LE(off+26),extraLen=buf.readUInt16LE(off+28);
    const name=buf.subarray(off+30,off+30+nameLen).toString('utf8');
    const dataStart=off+30+nameLen+extraLen;
    if(compSize===0&&buf.readUInt16LE(off+6)&0x08)break; // data descriptor: مش مدعوم هنا
    const comp=buf.subarray(dataStart,dataStart+compSize);
    let data=null;
    try{data=method===0?Buffer.from(comp):method===8?zlib.inflateRawSync(comp):null;}catch{data=null;}
    if(data&&name&&!name.endsWith('/'))entries.push({name,data});
    off=dataStart+compSize;
    if(entries.length>=200)break;
  }
  return entries;
}
function extractText(buf,fileName){
  const ext=path.extname(fileName||'').toLowerCase();
  if(ext==='.pdf')return{text:extractPdfText(buf),files:[fileName]};
  if(ext==='.zip'){
    const parts=[],files=[];
    for(const e of unzipEntries(buf)){
      const eext=path.extname(e.name).toLowerCase();
      if(!['.pdf','.dwg','.dxf'].includes(eext))continue;
      files.push(e.name);
      parts.push('\n<<<'+e.name+'>>>\n'+(eext==='.pdf'?extractPdfText(e.data):extractBinaryStrings(e.data)));
      if(files.length>=60)break;
    }
    return{text:parts.join('\n'),files};
  }
  return{text:extractBinaryStrings(buf),files:[fileName]};
}

/* ---------- تحليل الأبعاد ---------- */
const toM=v=>{v=parseFloat(v);if(!Number.isFinite(v)||v<=0)return 0;
  return v>=50?v/1000:v;}; // 1400 => 1.4م ، 1.4 => 1.4م
const plausible=(v,max)=>v>0.03&&v<=max;
function countLabel(text,label){
  const esc=label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  return (text.match(new RegExp('\\b'+esc+'\\b','gi'))||[]).length;
}
const LABEL_RE=/\b(F|CF|RF|C|NC|PC|GB|TB|B|P|SL|S)\s?-?(\d{1,3})\b/gi;
function elementForLabel(prefix,fallback){
  prefix=prefix.toUpperCase();
  if(['F','CF','RF','P'].includes(prefix))return'قواعد';
  if(['NC','PC'].includes(prefix))return'رقاب';
  if(['GB','TB','B'].includes(prefix))return'ميدا';
  if(prefix==='C')return'عمود';
  if(['SL','S'].includes(prefix))return'سقف';
  return fallback;
}
function parseScheduleRows(text,fallbackElement){
  const rows=[],seen=new Set();
  const headings=[...text.matchAll(/(FOOTING|FOUNDATION|COLUMN|PEDESTAL|GRADE\s*BEAM|GROUND\s*BEAM|SLAB|ROOF)?[^\n]{0,40}SCHEDULE/gi)];
  for(const h of headings){
    const seg=text.slice(h.index,h.index+8000);
    const el=h[1]?elementForLabel({FOOTING:'F',FOUNDATION:'F',COLUMN:'C',PEDESTAL:'NC','GRADE BEAM':'GB','GROUND BEAM':'GB',SLAB:'SL',ROOF:'SL'}[h[1].toUpperCase().replace(/\s+/g,' ')]||'F',fallbackElement):fallbackElement;
    for(const line of seg.split('\n').slice(0,80)){
      if(/^(LEGEND|NOTES?|GENERAL NOTES)\b/i.test(line.trim())&&rows.length)break;
      const lm=line.trim().match(/^(F|CF|RF|C|NC|PC|GB|TB|B|P|SL|S)\s?-?(\d{1,3})\b(.*)$/i);
      if(!lm)continue;
      const label=(lm[1]+lm[2]).toUpperCase(),rest=lm[3]||'';
      if(seen.has(label))continue;
      if(/REFER\s*PLAN/i.test(rest)){
        seen.add(label);
        const count=Math.max(0,countLabel(text,label)-1);
        rows.push({element:el,label,length:0,width:0,height:0,count,needsReview:true,
          note:'الجدول كاتب REFER PLAN — الأبعاد من المسقط، للمراجعة من غير تخمين'});
        continue;
      }
      if(!/^[\d\s.]+$/.test(rest.trim()))continue;
      const nums=[...rest.matchAll(/\d+(?:\.\d+)?/g)].map(x=>toM(x[0]));
      if(nums.length<3)continue;
      const[W,L,H]=nums;
      if(!plausible(L,30)||!plausible(W,30)||!plausible(H,12))continue;
      seen.add(label);
      const count=Math.max(0,countLabel(text,label)-1);
      rows.push({element:el,label,length:L,width:W,height:H,count,
        needsReview:count===0,
        note:count?`من جدول اللوحة، العدد ${count} من تكرار العلامة في المسقط`:'في الجدول ومش ظاهر في المسقط — العدد صفر للمراجعة'});
      if(rows.length>=200)break;
    }
  }
  return rows;
}
function parseDimensionTriples(text,fallbackElement){
  const rows=[],seen=new Set();
  const re=/(\d+(?:\.\d+)?)\s*[xX×]\s*(\d+(?:\.\d+)?)\s*[xX×]\s*(\d+(?:\.\d+)?)/g;let m;
  while((m=re.exec(text))&&rows.length<100){
    const L=toM(m[1]),W=toM(m[2]),H=toM(m[3]);
    if(!plausible(L,60)||!plausible(W,60)||!plausible(H,12))continue;
    const key=L+'|'+W+'|'+H;if(seen.has(key))continue;seen.add(key);
    // عدد صريح قريب؟
    const around=text.slice(Math.max(0,m.index-80),m.index+120);
    const q=around.match(/(?:QTY|NOS?\.?|عدد|العدد)\s*[:=]?\s*(\d{1,4})/i)||around.match(/(\d{1,4})\s*(?:NOS?\.?|عدد)/i);
    rows.push({element:fallbackElement,label:'عنصر '+m[1]+'×'+m[2]+'×'+m[3],
      length:L,width:W,height:H,count:q?+q[1]:1,needsReview:true,
      note:q?'أبعاد وعدد صريحين من اللوحة — اعتماد بعد المراجعة':'أبعاد من اللوحة والعدد مفترض 1 — للمراجعة'});
  }
  return rows;
}
function parsePairsWithHeight(text,fallbackElement){
  // أعمدة/رقاب: علامة + بعدين، والارتفاع من HEIGHT/H= في اللوحة
  const rows=[],seen=new Set();
  const hMatch=text.match(/(?:HEIGHT|ارتفاع|H)\s*[:=]?\s*(\d{3,5}|\d+\.\d{1,3})\s*(?:MM|M)?\b/i);
  const H=hMatch?toM(hMatch[1]):0;
  const re=new RegExp(LABEL_RE.source+'[^A-Za-z0-9.]{0,30}?(\\d{2,4}(?:\\.\\d+)?)\\s*[xX×]\\s*(\\d{2,4}(?:\\.\\d+)?)','gi');
  let m;
  while((m=re.exec(text))&&rows.length<100){
    const label=(m[1]+m[2]).toUpperCase(),L=toM(m[3]),W=toM(m[4]);
    if(!plausible(L,5)||!plausible(W,5))continue;
    const key=label+'|'+L+'|'+W;if(seen.has(key))continue;seen.add(key);
    const count=Math.max(0,countLabel(text,label)-1);
    rows.push({element:elementForLabel(m[1],fallbackElement),label,length:L,width:W,
      height:plausible(H,12)?H:0,count,
      needsReview:true,
      note:H?`قطاع من اللوحة وارتفاع ${H}م — للمراجعة`:'قطاع من اللوحة والارتفاع مش مكتوب — للمراجعة'});
  }
  return rows;
}
function autoTakeoff(buf,fileName,meta={}){
  const{text,files}=extractText(buf,fileName);
  const clean=String(text||'').replace(/\u0000/g,' ');
  const element=inferElement(clean,fileName,meta.band);
  let rows=parseScheduleRows(clean,element);
  if(!rows.length)rows=parseDimensionTriples(clean,element);
  if(!rows.length)rows=parsePairsWithHeight(clean,element);
  const status=rows.length?(rows.some(r=>r.needsReview)?'اتكعّب — فيه سطور للمراجعة':'اتكعّب تلقائيًا')
    :'محتاج مراجعة — ما اتقريتش أبعاد';
  return{rows,status,element,files,extractedChars:clean.replace(/\s/g,'').length,
    reason:rows.length?'':'السيستم قرأ اللوحة وما لقاش جدول أبعاد واضح، فاتسجلت للمراجعة من غير تخمين'};
}
module.exports={autoTakeoff,extractText,inferElement};
