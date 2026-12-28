// Shared, conservative offer metadata. Never modifies a seller's listed price.
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.PriceEngineOffers=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const markets={US:'USD',UK:'GBP',CA:'CAD',AU:'AUD',DE:'EUR',FR:'EUR',IT:'EUR',ES:'EUR',NL:'EUR',BR:'BRL',IN:'INR',JP:'JPY',AE:'AED',SA:'SAR',SG:'SGD',SE:'SEK',PL:'PLN',MX:'MXN',TR:'TRY'};
  const conditionNames={new:'New',refurbished:'Refurbished',used:'Used',parts:'For parts',unknown:'Condition unknown'};
  const paymentNames={listed:'Listed price',monthly:'Monthly payment',contract:'Contract / instalment offer',auction:'Auction / bid'};
  function condition(explicit,title){
    const a=String(explicit||'').toLowerCase(), b=String(title||'').toLowerCase();
    function classify(s){
      if(/\b(for parts|not working|spares or repair|parts only|defective)\b/.test(s))return 'parts';
      if(/\b(refurbished|refurb|renewed|reconditioned|recertified|reconditionné|generalüberholt)\b/.test(s))return 'refurbished';
      if(/\b(pre[- ]?owned|second[- ]?hand|used|open box|gebraucht|occasion)\b/.test(s))return 'used';
      if(/\b(brand new|new|sealed|neu|neuf|nouveau)\b/.test(s))return 'new';
      return 'unknown';
    }
    const x=classify(a);if(x!=='unknown')return x;
    const titleOnly=b.replace(/\bnew balance\b/g,'');
    const y=classify(titleOnly);
    if(y==='new'&&!/\b(brand new|sealed|new in box|new with tags|new without tags|factory new)\b|(?:^|[\[(,–—-])\s*new(?:\s*[\]),–—-]|$)/i.test(titleOnly))return 'unknown';
    return y;
  }
  function payment(title,rawPrice,buyingOptions){
    const s=String(title||'')+' '+String(rawPrice||'');
    if(/(?:\/\s*(?:mo|month)\b|per\s+month\b|\bmonthly\b|\bmonatlich\b|\/\s*mes\b|\/\s*mois\b|par mois\b)/i.test(s))return 'monthly';
    if(/\b(?:instal+l?ment(?:s| payments?)?|payment plan|with (?:a |an )?(?:\d+[- ]month )?(?:carrier |mobile |wireless |service )?plan|contract required|with (?:a |an )?contract|contract only|on (?:a |an )?\d+[- ]month contract|\d+[- ]month contract|available with [\w &.-]+ plan|pay monthly|financing required|down payment|upfront payment|upfront cost|deposit only|lease payment)\b/i.test(s))return 'contract';
    if(Array.isArray(buyingOptions)&&buyingOptions.includes('AUCTION')&&!buyingOptions.includes('FIXED_PRICE'))return 'auction';
    return 'listed';
  }
  function normalizeStock(status){
    return ['in','out','low'].includes(status)?status:'unknown';
  }
  function googleStock(item){
    if(typeof item.in_stock==='boolean')return item.in_stock?'in':'out';
    const s=String(item.availability||'').toLowerCase().trim();
    if(/\b(out of stock|sold out|unavailable|not in stock)\b/.test(s))return 'out';
    if(/\b(low stock|limited stock|only \d+ left)\b/.test(s))return 'low';
    if(/\bin stock\b/.test(s))return 'in';
    return 'unknown';
  }
  // Activity is optional feed evidence, not a generated popularity score or live viewer count.
  // Keep only explicit, unambiguous English count labels; never infer counts from ratings/reviews.
  function parseActivity(value){
    if(typeof value!=='string'||value.length>120)return null;
    const label=value.trim().replace(/\s+/g,' ').replace(/[.!]$/,'');
    const match=label.match(/^((?:\d{1,3}(?:,\d{3})+|\d+)(?:\+)?|\d+(?:\.\d+)?[kKmM]\+?)\s+(?:(?:people|shoppers|customers|person)\s+)?(?:(?:are|is|have)\s+)?(viewing|watching|viewed|sold|bought|purchased)(?:\s+(?:this (?:item|product|listing)|it))?(?:\s+(right now|now|today|in the (?:past|last) (?:hour|day|week|month|24 hours|7 days|30 days)|(?:in )?(?:past|last) (?:hour|day|week|month|24 hours|7 days|30 days)))?$/i);
    if(!match||!/[1-9]/.test(match[1]))return null;
    // Preserve the feed's exact quantity (including + and K/M), verb and time window.
    return {quantity:match[1],kind:match[2].toLowerCase(),period:(match[3]||'').toLowerCase(),feed:'google_shopping'};
  }
  function directActivityURL(value){
    try{
      const u=new URL(value),host=u.hostname.toLowerCase(),path=u.pathname.toLowerCase();
      if(u.protocol!=='https:'||u.username||u.password||!path||path==='/'||
         /(^|\.)(google\.[a-z.]+|googleadservices\.com|gstatic\.com|amzn\.to|a\.co|bing\.com|bit\.ly)$/.test(host)||
         /(?:^|\/)(?:search[^/]*|shopping|sch|s|browse|collections?|category|categories|redirect|url|click|go|link)(?:\/|$)/.test(path))return false;
      if([...u.searchParams.keys()].some(k=>/^(?:q|query|search|searchterm|keyword|_nkw|st)$/i.test(k)))return false;
      if(/(^|\.)amazon\.[a-z.]+$/.test(host))return /\/(?:dp|gp\/product)\/[a-z0-9]{10}(?:\/|$)/.test(path);
      if(/(^|\.)ebay\.[a-z.]+$/.test(host))return /\/itm\/(?:[^/]+\/)?\d+\/?$/.test(path);
      return true;
    }catch(e){return false;}
  }
  function googleActivity(item,offer){
    if(!offer||!offer.direct_offer_url||offer.amazon_cross_market||offer.amazon_search_fallback||
       item.multiple_sources||!item.source||/google shopping/i.test(item.source)||
       !directActivityURL(offer.product_url))return null;
    const values=[item.tag,item.badge,...(Array.isArray(item.extensions)?item.extensions:[])];
    const matches=values.map(parseActivity).filter(Boolean);
    if(!matches.length)return null;
    // Conflicting quantities for the same metric/time window are not safe to display.
    const seen=new Map();
    for(const a of matches){
      const key=a.kind+'|'+a.period;
      if(seen.has(key)&&seen.get(key)!==a.quantity)return null;
      seen.set(key,a.quantity);
    }
    // Prefer the original viewing-style metric without mislabelling sales or watchers.
    return matches.find(a=>a.kind==='viewing')||matches[0];
  }
  function activityLabel(p,now=Date.now()){
    const a=p&&p.retailer_activity;
    if(!a||a.feed!=='google_shopping'||p.provider!=='google_shopping'||
       !p.direct_offer_url||p.amazon_cross_market||p.amazon_search_fallback||
       !directActivityURL(p.product_url)||!/^\d{4}-\d{2}-\d{2}T/.test(p.checked_at||''))return null;
    const age=now-Date.parse(p.checked_at);
    if(!Number.isFinite(age)||age<0||age>10*60*1000)return null;
    // Revalidate cached/API metadata before displaying; do not trust arbitrary label HTML.
    const clean=parseActivity([a.quantity,a.kind,a.period].filter(Boolean).join(' '));
    if(!clean)return null;
    const words=(clean.kind==='viewing'||clean.kind==='watching'||clean.kind==='viewed')?' people ':' ';
    return clean.quantity+words+clean.kind+(clean.period?' '+clean.period:'');
  }
  function currencyToken(code){
    return ({GBP:'(?:£|GBP)',EUR:'(?:€|EUR)',USD:'(?:US\\$|USD|\\$)',CAD:'(?:CA\\$|CAD|C\\$)',AUD:'(?:A\\$|AUD|AU\\$)',INR:'(?:₹|INR)',JPY:'(?:¥|JPY)',BRL:'(?:R\\$|BRL)',SGD:'(?:S\\$|SGD)',MXN:'(?:MX\\$|MXN)'})[code]||(/^[A-Z]{3}$/.test(code||'')?code:'(?!)');
  }
  function parseMoneyNumber(s){
    s=String(s).trim();
    if(/^\d{1,3}(?:\.\d{3})+,\d{2}$/.test(s)||/^\d+,\d{2}$/.test(s))s=s.replace(/\./g,'').replace(',','.');
    else if(/^\d{1,3}(?:,\d{3})+(?:\.\d{2})?$/.test(s))s=s.replace(/,/g,'');
    if(!/^\d+(?:\.\d{1,2})?$/.test(s))return null;
    const n=Number(s);return Number.isFinite(n)&&n>=0?n:null;
  }
  function googleShipping(item,currency){
    // No inference from delivery dates, threshold offers or a different currency.
    const s=String(item.delivery||item.shipping||'').trim().replace(/\s+/g,' ');
    if(/^free (?:shipping|delivery)(?:[.!])?$/i.test(s))return 0;
    const tok=currencyToken(currency),num='([0-9][0-9.,]*)';
    let m=s.match(new RegExp('^(?:'+tok+'\\s*'+num+'|'+num+'\\s*'+tok+')\\s+(?:shipping|delivery)[.!]?$','i'));
    if(!m)m=s.match(new RegExp('^(?:shipping|delivery)\\s*:?\\s*(?:'+tok+'\\s*'+num+'|'+num+'\\s*'+tok+')[.!]?$','i'));
    return m?parseMoneyNumber(m[1]||m[2]):null;
  }
  function ebayShipping(item,currency){
    const values=(Array.isArray(item.shippingOptions)?item.shippingOptions:[]).filter(x=>x&&x.shippingCost&&x.shippingCost.currency===currency&&String(x.shippingCostType||'').toUpperCase()==='FIXED').map(x=>parseMoneyNumber(x.shippingCost.value)).filter(x=>x!==null);
    return values.length?Math.min(...values):null;
  }
  function specs(title,description,brand){
    const t=String(title||'')+' '+String(description||'').slice(0,500),out={};
    const ram=t.match(/\b(\d{1,3})\s*GB\s*(?:RAM|DDR[345]|LPDDR[345X]+)\b|\b(?:RAM|DDR[345]|LPDDR[345X]+)\s*[:=]?\s*(\d{1,3})\s*GB\b/i);
    const storage=t.match(/\b(\d{1,4})\s*(TB|GB)\s*(?:SSD|HDD|NVMe|storage)\b|\b(?:SSD|HDD|NVMe|storage)\s*[:=]?\s*(\d{1,4})\s*(TB|GB)\b/i);
    const phone=/\b(?:iphone|galaxy\s+[saz]\d|pixel\s+\d|smartphone)\b/i.test(t);
    const phoneStorage=phone&&!storage?t.match(/\b(64|128|256|512|1024)\s*GB\b(?!\s*(?:RAM|DDR|LPDDR))/i):null;
    const cpu=t.match(/\b(?:Intel\s+)?Core\s+Ultra\s+([3579])\b|\b(?:Intel\s+)?(?:Core\s+)?i([3579])(?:[-\s]|\b)|\b(?:AMD\s+)?Ryzen\s+([3579])\b/i);
    if(ram&&Number(ram[1]||ram[2])>0)out.ram=String(Number(ram[1]||ram[2]))+' GB';
    if(storage){const n=Number(storage[1]||storage[3]),unit=(storage[2]||storage[4]).toUpperCase();if(n>0)out.storage=n+' '+unit;}
    else if(phoneStorage)out.storage=phoneStorage[1]+' GB';
    if(cpu)out.processor=cpu[1]?'Core Ultra '+cpu[1]:cpu[2]?'Core i'+cpu[2]:'Ryzen '+cpu[3];
    const size=t.match(/\b(?:size\s*)?(UK|US|EU)\s*(?:size\s*)?(\d{1,2}(?:\.5)?)\b/i);
    if(size&&/\b(?:shoe|shoes|trainer|trainers|sneaker|sneakers|boot|boots|air max)\b/i.test(t))out.size=size[1].toUpperCase()+' '+size[2];
    if(typeof brand==='string'&&/^[\p{L}\p{N} .&+-]{1,40}$/u.test(brand.trim()))out.brand=brand.trim();
    return out;
  }
  function total(p){return p.payment_type==='listed'&&!p.amazon_cross_market&&!p.amazon_search_fallback&&Number.isFinite(p.price)&&p.price>0&&Number.isFinite(p.shipping_cost)&&p.shipping_cost>=0?Math.round((p.price+p.shipping_cost)*100)/100:null;}
  function normalize(p){
    return Object.assign({},p,{condition:conditionNames[p.condition]?p.condition:condition(p.condition,p.title),payment_type:paymentNames[p.payment_type]?p.payment_type:payment(p.title,p.raw_price),stock:normalizeStock(p.stock),shipping_cost:Number.isFinite(p.shipping_cost)&&p.shipping_cost>=0?p.shipping_cost:null,specs:p.specs&&typeof p.specs==='object'?p.specs:specs(p.title,p.description)});
  }
  function compare(a,b,mode,market){
    // Never compare dissimilar currencies as if their numbers were equivalent.
    if(mode==='relevance')return (a.result_order??0)-(b.result_order??0);
    if(mode==='rating')return (b.rating||0)-(a.rating||0);
    const c=markets[market]||market;
    if(a.currency!==b.currency){if(a.currency===c)return -1;if(b.currency===c)return 1;return String(a.currency).localeCompare(String(b.currency));}
    if(a.payment_type!==b.payment_type){if(a.payment_type==='listed')return -1;if(b.payment_type==='listed')return 1;return String(a.payment_type).localeCompare(String(b.payment_type));}
    if(mode==='total_asc'){
      const x=total(a),y=total(b);if(x===null&&y!==null)return 1;if(y===null&&x!==null)return -1;if(x!==null&&y!==null)return x-y;
    }
    return mode==='price_desc'?b.price-a.price:a.price-b.price;
  }
  function matches(p,f){
    if(f.payment&&f.payment!=='all'&&p.payment_type!==f.payment)return false;
    if(f.condition&&f.condition!=='all'&&p.condition!==f.condition)return false;
    if(f.currency&&(f.min!==null||f.max!==null)&&p.currency!==f.currency)return false;
    if(f.min!==null&&p.price<f.min||f.max!==null&&p.price>f.max)return false;
    if(f.free&&(p.shipping_cost!==0||total(p)===null))return false;
    if(f.specs)for(const key of Object.keys(f.specs))if(f.specs[key]&&p.specs[key]!==f.specs[key])return false;
    return true;
  }
  return {markets,conditionNames,paymentNames,condition,payment,normalizeStock,googleStock,googleActivity,activityLabel,googleShipping,ebayShipping,specs,total,normalize,compare,matches};
});
