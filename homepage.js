/* Real market discovery: never display a price from sample data, other markets,
   expired cache, monthly payments, or a missing retailer listing. */
'use strict';
var homeRotation=0,homeOffers=new Map(),homeFetchGeneration=0,homeController=null;
var homeExpiryTimer=null,homeFeedLoading=false;
function activeHome(){return document.body.classList.contains('pe-home-mode');}
function homeOfferValid(offer,market){
  const ts=Date.parse(offer?.checked_at);
  return !!offer && offer.currency===PriceEngineOffers.markets[market] &&
    Number.isFinite(offer.price) && offer.price>0 && typeof offer.title==='string' &&
    typeof offer.retailer==='string' && Number.isFinite(ts) && ts<=Date.now() &&
    Date.now()-ts<600000;
}
function clearHomeRequest(){
  homeFetchGeneration++;
  if(homeController)homeController.abort();
  homeController=null;
  clearTimeout(homeExpiryTimer);
}
function addHomeText(parent,tag,cls,txt){
  const el=document.createElement(tag);el.className=cls;el.textContent=txt;parent.append(el);return el;
}
function renderHome(){
  if(!activeHome())return;
  clearTimeout(homeExpiryTimer);
  const grid=document.getElementById('homeProductGrid');
  const market=document.getElementById('countrySelect').value;
  const ordered=[...PriceEngineHomeCatalog.slice(homeRotation),...PriceEngineHomeCatalog.slice(0,homeRotation)];
  const focused=document.activeElement?.dataset?.query;
  grid.replaceChildren();
  let expiry=Infinity,count=0;
  ordered.forEach((item,index)=>{
    const entry=homeOffers.get(item.key);
    const offer=homeOfferValid(entry,market)?entry:null;
    if(offer){count++;expiry=Math.min(expiry,Date.parse(offer.checked_at)+600000);}
    const card=document.createElement('button');card.className='pe-product-card';card.type='button';card.dataset.query=item.query;
    const image=document.createElement('div');image.className='pe-home-image';image.style.setProperty('--discovery-colour',item.color);
    const fallback=document.createElement('i');fallback.className='fas '+item.icon+' home-image-fallback';fallback.setAttribute('aria-hidden','true');image.append(fallback);
    if(offer && /^https:\/\//i.test(offer.image||'')){
      const img=document.createElement('img');img.alt='';img.loading=index<6?'eager':'lazy';img.decoding='async';img.referrerPolicy='no-referrer';
      img.onerror=()=>image.classList.add('missing');img.src=safeOfferImage(offer.image);image.append(img);
    }else image.classList.add('missing');
    card.append(image);
    const info=document.createElement('div');info.className='pe-home-product-info';
    addHomeText(info,'span','pe-home-category',item.category);
    addHomeText(info,'span','pe-home-name',offer?offer.title:item.name);
    if(offer){
      addHomeText(info,'span','pe-home-price',money(offer.price,offer.currency));
      addHomeText(info,'span','pe-home-detail',offer.retailer+' · '+(PriceEngineOffers.conditionNames[offer.condition]||'Condition unknown'));
      addHomeText(info,'span','pe-home-detail','Checked '+new Date(offer.checked_at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}));
    }else{
      addHomeText(info,'span','pe-home-detail','Find current retailer prices');
    }
    const action=addHomeText(info,'span','pe-home-compare','Compare prices');
    const icon=document.createElement('i');icon.className='fas fa-search';icon.setAttribute('aria-hidden','true');action.append(icon);card.append(info);
    card.addEventListener('click',()=>{
      document.getElementById('searchInput').value=item.query;
      hideSuggestions();doSearch();window.scrollTo({top:0,behavior:'auto'});
    });
    grid.append(card);
    if(focused===item.query)card.focus({preventScroll:true});
  });
  document.getElementById('homeFeedStatus').textContent=homeFeedLoading?'Finding recent retailer offers…':count?'Prices shown are recently retrieved listings. Check final price and availability with the seller.':'Choose a product to compare current retailer offers.';
  if(Number.isFinite(expiry))homeExpiryTimer=setTimeout(renderHome,Math.max(100,expiry-Date.now()+20));
}
async function requestHomeFeed(){
  clearHomeRequest();const token=homeFetchGeneration,market=document.getElementById('countrySelect').value;
  homeOffers=new Map();homeFeedLoading=true;
  homeController=typeof AbortController==='function'?new AbortController():null;
  renderHome();
  try{
    const r=await fetch('/api/search/home-feed?country='+encodeURIComponent(market),{signal:homeController?.signal,cache:'no-store'});
    if(!r.ok)throw Error('Homepage feed unavailable');
    const data=await r.json();
    if(token!==homeFetchGeneration||!activeHome()||document.getElementById('countrySelect').value!==market)return;
    if(data.success&&data.country===market&&Array.isArray(data.offers)){
      for(const entry of data.offers)if(homeOfferValid(entry,market))homeOffers.set(entry.key,entry);
    }
  }catch(_){/* suggestions remain clickable when API is unavailable */}
  if(token!==homeFetchGeneration||!activeHome())return;
  homeFeedLoading=false;renderHome();
}
function rotateHome(){homeRotation=(homeRotation+3)%PriceEngineHomeCatalog.length;renderHome();}
function showHome(){
  if(!countryReady)return;
  invalidateOfferSearch();stopAutoRotate();hideSuggestions();removeImage();
  document.getElementById('searchInput').value='';
  document.body.classList.add('pe-home-mode');document.getElementById('peHome').hidden=false;
  document.getElementById('heroSection').style.display='block';
  document.getElementById('categoriesSection').style.display='block';
  ['storeSection','categoryCarousel','carouselDots','loadMoreWrap','adTop','adBottom'].forEach(id=>document.getElementById(id).style.display='none');
  document.getElementById('stats').textContent='';document.getElementById('results').replaceChildren();
  document.getElementById('offerFilters').open=false;
  document.getElementById('minPrice').value='';document.getElementById('maxPrice').value='';
  allSearchResults=[];currentSearchQuery='';activeStoreFilter=null;clearCompare();resetOfferFilters(false);
  document.querySelectorAll('#categoryChips .category-chip').forEach(chip=>{
    const active=chip.dataset.cat==='-1';chip.classList.toggle('active',active);chip.setAttribute('aria-pressed',String(active));
  });
  requestHomeFeed();window.scrollTo({top:0,behavior:'auto'});
}
function hideHome(){
  clearHomeRequest();document.body.classList.remove('pe-home-mode');document.getElementById('peHome').hidden=true;
  const q=document.getElementById('searchInput').value.trim();
  const idx=TRENDING_CATEGORIES.findIndex(c=>c.query===q);
  if(idx>=0){currentCategoryIndex=idx;updateCategoryIndicator();}
  else{
    document.querySelectorAll('#categoryChips .category-chip').forEach(chip=>{chip.classList.remove('active');chip.setAttribute('aria-pressed','false');});
    document.getElementById('indicatorText').textContent='Browse categories';
  }
}
