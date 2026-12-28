/* PriceEngine refinement UI. Uses already retrieved offers; no API calls here. */
'use strict';
var offerSpecLabels={ram:'RAM',storage:'Storage',processor:'Processor',size:'Shoe size',brand:'Brand'};
var offerSpecState={}, renderedOffers=[], historyReturnFocus=null;
function htmlEscape(value){return String(value==null?'':value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function safeOfferURL(value){try{if(typeof value!=='string'||!/^https?:\/\//i.test(value))return '#';const u=new URL(value);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?u.href:'#';}catch(e){return '#';}}
function safeOfferImage(value){if(value===NO_IMAGE)return NO_IMAGE;const u=safeOfferURL(value||'#');return u==='#'||u===location.href+'#'?NO_IMAGE:u;}
function money(value,currency){return getCurrencySymbol(currency)+' '+Number(value).toFixed(2);}
function offerCurrency(){return PriceEngineOffers.markets[document.getElementById('countrySelect').value]||'USD';}
function readRange(id){const raw=document.getElementById(id).value.trim();if(raw==='')return null;const n=Number(raw);return Number.isFinite(n)&&n>=0?n:null;}
function offerFilterState(){return {payment:document.getElementById('paymentFilter').value,condition:document.getElementById('conditionFilter').value,free:document.getElementById('freeShippingFilter').checked,min:readRange('minPrice'),max:readRange('maxPrice'),currency:offerCurrency(),specs:offerSpecState};}
function getRefinedOffers(){
  const f=offerFilterState(),sort=document.getElementById('sortSelect').value,market=document.getElementById('countrySelect').value;
  return allSearchResults.map(PriceEngineOffers.normalize).filter(p=>PriceEngineOffers.matches(p,f)).sort((a,b)=>PriceEngineOffers.compare(a,b,sort,market));
}
function fillSelect(select,values,names,selected){
  select.replaceChildren(new Option('All','all'));
  for(const value of values)select.append(new Option(names[value]||value,value));
  select.value=values.includes(selected)?selected:'all';
}
function buildOfferFacets(){
  const list=allSearchResults.map(PriceEngineOffers.normalize),parent=document.getElementById('specFilters');
  parent.replaceChildren();
  for(const key of Object.keys(offerSpecLabels)){
    const values=[...new Set(list.map(p=>p.specs[key]).filter(v=>typeof v==='string'&&v.length<=60))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
    if(!values.length){delete offerSpecState[key];continue;}
    const label=document.createElement('label'),select=document.createElement('select');
    label.textContent=offerSpecLabels[key];select.setAttribute('aria-label',offerSpecLabels[key]);select.id='offer-spec-'+key;
    fillSelect(select,values,{},offerSpecState[key]);if(select.value==='all')delete offerSpecState[key];
    select.addEventListener('change',()=>{if(select.value==='all')delete offerSpecState[key];else offerSpecState[key]=select.value;applyOfferFilters();});
    label.append(select);parent.append(label);
  }
}
function resetOfferFilters(allPayments=false){
  document.getElementById('conditionFilter').value='all';
  document.getElementById('paymentFilter').value=allPayments?'all':'listed';
  document.getElementById('freeShippingFilter').checked=false;
  offerSpecState={};buildOfferFacets();
}
function updateOfferSummary(){
  const f=offerFilterState(),plans=allSearchResults.filter(p=>PriceEngineOffers.normalize(p).payment_type!=='listed').length;
  const n=(f.condition!=='all'?1:0)+(f.payment!=='listed'?1:0)+(f.free?1:0)+Object.keys(offerSpecState).length;
  document.getElementById('offerFilterSummary').textContent='More filters'+(n?' ('+n+' active)':'')+(f.payment==='listed'&&plans?' · '+plans+' payment / bid offers separated':'');
}
function clearOfferFilters(){
  resetOfferFilters(true);document.getElementById('minPrice').value='';document.getElementById('maxPrice').value='';
  activeStoreFilter=null;applyOfferFilters();
}
function applyOfferFilters(){
  if(!countryReady||searchPending)return;
  if(typeof activeHome==='function'&&activeHome()){renderHome();return;}
  if(!allSearchResults.length&&!currentSearchQuery){doSearch();return;}
  const f=offerFilterState(),results=getRefinedOffers();
  const status=document.getElementById('offerFilterStatus');
  updateOfferSummary();
  status.textContent=f.min!==null&&f.max!==null&&f.min>f.max?'Minimum price cannot exceed maximum price.':'Filters apply to retrieved offers. Unknown details are not assumed.';
  if(activeStoreFilter!==null&&!results.some(p=>(p.source||'Other').split('-')[0].trim()===activeStoreFilter))activeStoreFilter=null;
  visibleCount=ITEMS_PER_PAGE;renderVisible();buildStoreFilters(results);initGalleries();
}
function safeSavedOffer(p){
  return {id:p.id,title:p.title,price:p.price,currency:p.currency,image:p.image||NO_IMAGE,url:p.product_url||p.url,source:p.source,condition:p.condition,payment_type:p.payment_type,shipping_cost:p.shipping_cost,stock:p.stock,specs:p.specs,raw_price:p.raw_price,checked_at:p.checked_at,amazon_cross_market:!!p.amazon_cross_market,amazon_search_fallback:!!p.amazon_search_fallback};
}
function priceLabel(p){
  return p.payment_type==='monthly'?' / month':p.payment_type==='contract'?' (contract / instalments)':p.payment_type==='auction'?' (bid)':'';
}
function stockText(p){return p.stock==='in'?t('inStock'):p.stock==='out'?t('outStock'):p.stock==='low'?t('lowStock'):'Check availability';}
function shippingText(p){
  if(p.payment_type!=='listed')return 'Check payment and delivery terms';
  if(p.amazon_cross_market||p.amazon_search_fallback)return 'Delivery: check with seller';
  if(!Number.isFinite(p.shipping_cost))return 'Delivery: check with seller';
  return (p.shipping_cost===0?'Free delivery reported':'Delivery: '+money(p.shipping_cost,p.currency))+' · Est. total: '+money(PriceEngineOffers.total(p),p.currency);
}
function offerCardAction(e,i,action,el){
  if(e)e.stopPropagation();
  const p=renderedOffers[i];if(!p)return;
  const product=safeSavedOffer(p),url=safeOfferURL(product.url);
  if(action==='fav')toggleGuestFav(el,product);
  else if(action==='share')openShare(url,p.title,money(p.price,p.currency)+priceLabel(p)+(amazonPriceNotice(p)?' ('+amazonPriceNotice(p)+')':''));
  else if(action==='copy')copyProductLink(url);
  else if(action==='alert'){openPriceAlert(p.title,p.price,url);document.getElementById('alertTarget').placeholder='Target price ('+p.currency+')';}
  else if(action==='compare'){
    if(el.checked&&compareList.length>=3){el.checked=false;alert(t('upTo3'));return;}
    toggleCompare(product,el.checked);
  }
  else if(action==='history')showOfferHistory(p,el);
  else if(action==='visit'){
    const card=document.getElementById('offer-card-'+i);
    if(card&&card.dataset.swiped==='true'){card.dataset.swiped='false';if(e)e.preventDefault();return;}
    if(card)trackProductClick(card);
    addRecentlyViewed(product);
    if(el&&el.tagName!=='A'){if(e)e.preventDefault();const target=safeOfferURL(getRedirectUrl(url));if(target!=='#')window.open(target,'_blank','noopener');}
  }
}
function retailerActivityBadge(p){
  const label=PriceEngineOffers.activityLabel(p);
  if(!label)return '';
  const detail='Report from Google Shopping, retrieved '+new Date(p.checked_at).toLocaleString()+'. Not a live PriceEngine count.';
  return '<span class="view-badge retailer-activity" title="'+htmlEscape(detail)+'" aria-label="'+htmlEscape(label+'. '+detail)+'"><i class="fas fa-fire" aria-hidden="true"></i><span>'+htmlEscape(label)+' <small>· reported</small></span></span>';
}
function renderEnhancedProducts(products,query){
  const rd=document.getElementById('results');
  renderedOffers=products.map(PriceEngineOffers.normalize);
  document.getElementById('stats').textContent=t('foundResults')+' '+currentResultTotal+' results for "'+query+'"';
  // Existing AdSense slots remain off until approved/configured.
  document.getElementById('adTop').style.display='none';document.getElementById('adBottom').style.display='none';
  if(!products.length){
    rd.innerHTML='<div class="no-results"><i class="fas fa-search fa-2x"></i><p>No offers match these filters.</p><button type="button" class="offer-reset" onclick="clearOfferFilters()">Clear filters</button></div>';return;
  }
  let html='';
  renderedOffers.forEach((p,i)=>{
    const id='offer-card-'+i,url=safeOfferURL(p.product_url||p.url),redirect=safeOfferURL(getRedirectUrl(url)),title=htmlEscape(p.title||'Unknown product'),source=htmlEscape(p.source||'Unknown store'),notice=amazonPriceNotice(p);
    const images=(p.images&&p.images.length?p.images:[p.image||NO_IMAGE]).map(safeOfferImage), checked=compareList.some(c=>c.id===p.id), fav=isGuestFav(p.id);
    const photos=images.map((img,n)=>'<div class="gallery-slide"><img loading="'+(i<4&&n===0?'eager':'lazy')+'" decoding="async" src="'+htmlEscape(img)+'" alt="'+title+'" onerror="this.onerror=null;this.src=NO_IMAGE"></div>').join('');
    const dots=images.length>1?'<div class="gallery-dots" onclick="event.stopPropagation()">'+images.map((_,j)=>'<div class="gallery-dot '+(j===0?'active':'')+'" data-index="'+j+'"></div>').join('')+'</div>':'';
    const arrows=images.length>1?'<button aria-label="Previous product image" class="gallery-arrow prev" onclick="event.stopPropagation();galleryPrev(\''+id+'\')"><i class="fas fa-chevron-left"></i></button><button aria-label="Next product image" class="gallery-arrow next" onclick="event.stopPropagation();galleryNext(\''+id+'\')"><i class="fas fa-chevron-right"></i></button>':'';
    const act=(a)=>'offerCardAction(event,'+i+',\''+a+'\',this)';
    const btn=(a,label,icon)=>'<button type="button" class="action-btn" onclick="'+act(a)+'"><i class="'+icon+'" aria-hidden="true"></i> '+label+'</button>';
    const spec=Object.entries(p.specs||{}).filter(([k,v])=>offerSpecLabels[k]&&typeof v==='string').map(([k,v])=>htmlEscape(v)).join(' · ');
    const rating=Number.isFinite(p.rating)&&p.rating>0&&p.rating<=5?'<div class="rating-row"><span class="rating-stars"><i class="fas fa-star"></i> '+p.rating+'</span>'+(Number.isFinite(p.reviews)&&p.reviews>0?'<span class="rating-count">('+p.reviews+' reviews)</span>':'')+'</div>':'';
    html+='<div class="product-card-link" id="'+id+'" data-product-id="'+htmlEscape(p.id)+'" data-url="'+htmlEscape(url)+'" data-redirect="'+htmlEscape(redirect)+'" data-title="'+title+'" data-source="'+source+'" onclick="'+act('visit')+'">'+
      '<div class="product-card"><div class="product-image-wrap" data-images="'+images.length+'"><a href="'+htmlEscape(redirect)+'" target="_blank" rel="noopener" class="image-gallery image-gallery-link" onclick="'+act('visit')+'" id="gallery_'+id+'">'+photos+'</a>'+arrows+dots+retailerActivityBadge(p)+
      '<button type="button" aria-label="'+(fav?'Remove favourite':'Save favourite')+'" class="product-fav-btn '+(fav?'saved':'')+'" onclick="'+act('fav')+'"><i class="'+(fav?'fas':'far')+' fa-heart"></i></button></div>'+
      '<div class="product-info"><div class="product-source">'+source+'</div><a href="'+htmlEscape(redirect)+'" target="_blank" rel="noopener" class="product-title" onclick="'+act('visit')+'">'+title+'</a>'+
      '<div class="price-row"><span class="price-current">'+htmlEscape(money(p.price,p.currency))+'</span></div>'+
      (p.payment_type!=='listed'?'<div class="offer-payment-label">'+htmlEscape(PriceEngineOffers.paymentNames[p.payment_type])+'</div>':'')+
      (notice?'<div class="amazon-price-note offer-note">'+htmlEscape(notice)+'</div>':'')+
      '<div class="offer-meta"><span class="offer-condition">'+htmlEscape(PriceEngineOffers.conditionNames[p.condition])+'</span><span>'+htmlEscape(stockText(p))+'</span></div>'+
      '<p class="offer-note">'+htmlEscape(shippingText(p))+'</p>'+
      (spec?'<p class="offer-note">'+spec+'</p>':'')+
      (p.checked_at?'<p class="offer-note offer-checked">Retrieved '+htmlEscape(new Date(p.checked_at).toLocaleString())+'</p>':'')+
      rating+'<div class="compare-wrap pe-mobile-compare" onclick="event.stopPropagation()"><input type="checkbox" id="cmp_'+id+'" '+(checked?'checked':'')+' onchange="'+act('compare')+'"><label for="cmp_'+id+'">'+htmlEscape(t('compare'))+'</label></div>'+
      '<div class="action-row pe-mobile-actions">'+btn('share','Share','fab fa-whatsapp')+btn('alert','Alert','fas fa-bell')+btn('copy','Copy','fas fa-link')+'</div>'+
      (Array.isArray(p.price_history)&&p.price_history.length?'<button class="offer-history-btn" type="button" onclick="'+act('history')+'"><i class="fas fa-chart-line"></i> Price history</button>':'')+
      '<a href="'+htmlEscape(redirect)+'" target="_blank" rel="noopener" class="btn-buy" onclick="'+act('visit')+'">'+(notice?'View on Amazon':htmlEscape(t('buyNow')))+' <i class="fas fa-external-link-alt" aria-hidden="true"></i></a></div></div></div>';
  });
  rd.innerHTML=html;
}
function showOfferHistory(p,trigger){
  const dialog=document.getElementById('offerHistoryModal'),label=document.getElementById('historyProduct'),points=(p.price_history||[]).filter(x=>x&&/^\d{4}-\d{2}-\d{2}$/.test(x.date)&&Number.isFinite(x.price)&&x.price>0).slice(-90);
  historyReturnFocus=trigger;label.textContent=p.title;const content=document.getElementById('historyPoints');content.replaceChildren();
  const note=document.getElementById('historyNote');note.textContent=points.length<2?'Only one observation is available. The graph grows as this exact offer is observed on later days.':'Observed listed prices for this exact retailer offer. Missing days are not estimated. Not a guarantee of today’s price.';
  if(points.length){
    const summary=document.createElement('p');summary.className='offer-history-summary';summary.textContent='Lowest observed: '+money(Math.min(...points.map(x=>x.price)),p.currency)+' · Latest: '+money(points[points.length-1].price,p.currency);content.append(summary);
    const graph=document.createElement('div');graph.className='offer-history-bars';graph.setAttribute('aria-label','Price observations by day');const max=Math.max(...points.map(x=>x.price));
    for(const point of points){const bar=document.createElement('div');bar.className='offer-history-bar';const val=document.createElement('span');val.style.height=Math.max(1,100*point.price/max)+'%';bar.title=point.date+': '+money(point.price,p.currency);bar.append(val);graph.append(bar);}
    content.append(graph);
    const data=document.createElement('details');const s=document.createElement('summary');s.textContent='View observed prices';data.append(s);
    const list=document.createElement('ul');for(const point of points){const li=document.createElement('li');li.textContent=point.date+' — '+money(point.price,p.currency);list.append(li);}data.append(list);content.append(data);
  }
  dialog.classList.add('show');document.getElementById('closeOfferHistory').focus();
}
function closeOfferHistory(){document.getElementById('offerHistoryModal').classList.remove('show');if(historyReturnFocus)historyReturnFocus.focus();}
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&document.getElementById('offerHistoryModal')?.classList.contains('show'))closeOfferHistory();});
