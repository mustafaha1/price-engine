// Optional history only for a specifically authorised source/retailer.
// No extra provider calls, no user identifiers, no fabricated past points.
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const O=require('./offer-tools');
const MAX_OFFERS=3000, MAX_DAYS=90;
let state=null,loadedFile=null;
function config(){
  const file=process.env.PRICE_HISTORY_FILE;
  const hosts=new Set(String(process.env.PRICE_HISTORY_ALLOWED_HOSTS||'').split(',').map(s=>s.trim().toLowerCase()).filter(s=>/^[a-z0-9.-]+\.[a-z]{2,}$/.test(s)));
  // Deliberately refuse known marketplace sources and files under public static root.
  if(!file||!hosts.size||!path.isAbsolute(file))return null;
  const resolved=path.resolve(file),root=path.resolve(__dirname);
  if(resolved===root||resolved.startsWith(root+path.sep))return null;
  return {file:resolved,hosts};
}
function eligible(p,country,cfg){
  if(!cfg||p.provider!=='google_shopping'||p.direct_offer_url!==true||p.payment_type!=='listed'||p.condition==='unknown'||p.condition==='parts'||!Number.isFinite(p.price)||p.price<=0||!p.currency||p.amazon_cross_market||p.amazon_search_fallback)return null;
  try{
    const u=new URL(p.product_url);
    if(u.protocol!=='https:'||u.username||u.password||!cfg.hosts.has(u.hostname.toLowerCase())||/(^|\.)(amazon\.|ebay\.|aliexpress\.|google\.|amzn\.|a\.co)/i.test(u.hostname)||/amazon|ebay|aliexpress/i.test(p.source||'')||u.pathname==='/'||/\/(search|searchpage\.jsp|shopping|s|sch)(?:\/|$)/i.test(u.pathname))return null;
    // Preserve variant query parameters, ignore fragments only. Exact offer, not similar products.
    u.hash='';
    return crypto.createHash('sha256').update(JSON.stringify([country,p.currency,u.href,p.title,p.condition,p.source])).digest('hex');
  }catch(_){return null;}
}
function load(file){
  if(loadedFile===file&&state)return state;
  let raw={};
  try{const st=fs.statSync(file);if(st.size>20*1024*1024)throw Error('History file too large');raw=JSON.parse(fs.readFileSync(file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Invalid history data');
  state=raw;loadedFile=file;return state;
}
function addHistory(products,country,now=new Date()){
  const cfg=config();if(!cfg)return products;
  try{
    const parent=path.dirname(cfg.file);
    if(fs.existsSync(parent)){
      const real=fs.realpathSync(parent),root=fs.realpathSync(__dirname);
      if(real===root||real.startsWith(root+path.sep))throw Error('Public directory refused');
    }
    if(fs.existsSync(cfg.file)&&fs.lstatSync(cfg.file).isSymbolicLink())throw Error('Symlink history file refused');
    const data=load(cfg.file),day=now.toISOString().slice(0,10),cutoff=new Date(now.getTime()-(MAX_DAYS-1)*86400000).toISOString().slice(0,10);
    let changed=false;
    for(const k of Object.keys(data)){
      if(!Array.isArray(data[k])){delete data[k];changed=true;continue;}
      const old=data[k];data[k]=old.filter(v=>v&&typeof v.date==='string'&&v.date>=cutoff&&v.date<=day&&Number.isFinite(v.price)&&v.price>0);
      if(!data[k].length)delete data[k];
      if(!data[k]||old.length!==data[k].length)changed=true;
    }
    const keys=products.map(p=>eligible(p,country,cfg));
    products.forEach((p,i)=>{
      const key=keys[i];if(!key)return;
      if(!data[key]){if(Object.keys(data).length>=MAX_OFFERS)return;data[key]=[];}
      const arr=data[key],last=arr[arr.length-1];
      if(!last||last.date!==day){arr.push({date:day,price:p.price});changed=true;}
      else if(last.price!==p.price){last.price=p.price;changed=true;}
    });
    if(changed){
      // Refuse symlinked parent paths resolving under the public app root.
      fs.mkdirSync(path.dirname(cfg.file),{recursive:true,mode:0o700});
      const realDir=fs.realpathSync(path.dirname(cfg.file)),root=fs.realpathSync(__dirname);
      if(realDir===root||realDir.startsWith(root+path.sep))throw Error('Public directory refused');
      if(fs.existsSync(cfg.file)&&fs.lstatSync(cfg.file).isSymbolicLink())throw Error('Symlink history file refused');
      const temp=cfg.file+'.'+process.pid+'.tmp';
      fs.writeFileSync(temp,JSON.stringify(data),{mode:0o600});fs.renameSync(temp,cfg.file);
    }
    return products.map((p,i)=>keys[i]&&Array.isArray(data[keys[i]])?Object.assign({},p,{price_history:data[keys[i]].map(v=>({date:v.date,price:v.price}))}):p);
  }catch(e){state=null;loadedFile=null;console.warn('Price history unavailable:',e.message);return products;}
}
module.exports={addHistory,eligible,config};
