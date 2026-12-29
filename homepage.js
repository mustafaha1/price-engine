/* Real market discovery: never display a price from sample data, other markets,
   expired cache, monthly payments, or a missing retailer listing. */
'use strict';
var homeRotation=0,homeOffers=new Map(),homeFetchGeneration=0,homeController=null;
var homeExpiryTimer=null,homeFeedLoading=false,homeMarket=null;
var homeFailedImages=new Set();
var HOME_PRICE_TTL=600000,HOME_PREVIEW_TTL=7*24*60*60*1000;
function activeHome(){return document.body.classList.contains('pe-home-mode');}
function homePreviewValid(offer,market){
  const ts=Date.parse(offer?.checked_at);
  return !!offer && !!PriceEngineOffers.markets[market] && offer.currency===PriceEngineOffers.markets[market] &&
    typeof offer.title==='string' && typeof offer.image==='string' && /^https:\/\//i.test(offer.image) &&
    Number.isFinite(ts) && ts<=Date.now() && Date.now()-ts<HOME_PREVIEW_TTL;
}
function homeOfferValid(offer,market){
  return homePreviewValid(offer,market) && !offer.preview_only &&
    Number.isFinite(offer.price) && offer.price>0 && typeof offer.retailer==='string' &&
    Date.now()-Date.parse(offer.checked_at)<HOME_PRICE_TTL;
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
  const min=readRange('minPrice'),max=readRange('maxPrice'),sort=document.getElementById('sortSelect').value;
  const invalidRange=min!==null&&max!==null&&min>max;
  const budget=min!==null||max!==null;
  const focused=document.activeElement?.dataset?.query;
  grid.replaceChildren();
  let expiry=Infinity,count=0;
  const cards=ordered.map(item=>{
    const entry=homeMarket===market?homeOffers.get(item.key):null;
    const preview=homePreviewValid(entry,market)&&!homeFailedImages.has(entry.image)&&/^https:\/\//i.test(safeOfferImage(entry.image))?entry:null;
    const offer=preview&&homeOfferValid(entry,market)?entry:null;
    if(preview)expiry=Math.min(expiry,Date.parse(preview.checked_at)+HOME_PREVIEW_TTL);
    if(offer)expiry=Math.min(expiry,Date.parse(offer.checked_at)+HOME_PRICE_TTL);
    return {item,preview,offer};
  }).filter(({offer})=>!offer||(!invalidRange&&(min===null||offer.price>=min)&&(max===null||offer.price<=max)));
  if(sort==='price_asc'||sort==='price_desc')cards.sort((a,b)=>{
    if(!a.offer||!b.offer)return Number(!!b.offer)-Number(!!a.offer);
    return (a.offer.price-b.offer.price)*(sort==='price_desc'?-1:1);
  });
  cards.forEach(({item,preview,offer},index)=>{
    if(offer)count++;
    const card=document.createElement('button');card.className='pe-product-card';card.type='button';card.dataset.query=item.query;card.dataset.category=item.key;
    const image=document.createElement('div');image.className='pe-home-image';image.style.setProperty('--discovery-colour',item.color);
    const fallback=document.createElement('i');fallback.className='fas '+item.icon+' home-image-fallback';fallback.setAttribute('aria-hidden','true');image.append(fallback);
    const example=typeof PriceEngineHomePhotos==='undefined'?null:PriceEngineHomePhotos[item.key];
    if(preview||example){
      const img=document.createElement('img');img.alt=preview?'':example.label+' (example photo)';img.loading=index<6?'eager':'lazy';img.decoding='async';img.referrerPolicy='no-referrer';
      img.onerror=()=>{
        if(preview){
          // A broken retailer photo must not be replaced by an unrelated photo
          // alongside the original offer price/title. Redraw as a search suggestion.
          if(!card.isConnected||homeFailedImages.has(preview.image))return;
          homeFailedImages.add(preview.image);renderHome();
        }else image.classList.add('missing');
      };
      img.src=preview?safeOfferImage(preview.image):example.src;image.append(img);
    }else image.classList.add('missing');
    card.append(image);
    const info=document.createElement('div');info.className='pe-home-product-info';
    addHomeText(info,'span','pe-home-category',item.category);
    addHomeText(info,'span','pe-home-name',preview?preview.title:item.name);
    if(offer){
      addHomeText(info,'span','pe-home-price',money(offer.price,offer.currency));
      addHomeText(info,'span','pe-home-detail',offer.retailer+' · '+(PriceEngineOffers.conditionNames[offer.condition]||'Condition unknown'));
      addHomeText(info,'span','pe-home-detail','Checked '+new Date(offer.checked_at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}));
    }else{
      if(!preview&&example)addHomeText(info,'span','pe-example-label','Example photo · model may differ');
      addHomeText(info,'span','pe-home-detail',budget?'Check prices in your range':'Find current retailer prices');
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
  document.getElementById('homeFeedStatus').textContent=invalidRange?'Minimum price cannot exceed maximum price.':homeFeedLoading?'Finding recent retailer offers…':count?(budget?'Showing known prices within your range. Cards without prices are suggestions.':'Prices shown are recently retrieved listings. Check final price and availability with the seller.'):budget?'Price limits apply to your search. Cards without prices are suggestions.':'Choose a product to compare current retailer offers.';
  if(Number.isFinite(expiry))homeExpiryTimer=setTimeout(renderHome,Math.max(100,expiry-Date.now()+20));
}
async function requestHomeFeed(){
  clearHomeRequest();const token=homeFetchGeneration,market=document.getElementById('countrySelect').value;
  if(homeMarket!==market){homeOffers=new Map();homeMarket=market;homeFailedImages.clear();}homeFeedLoading=true;
  homeController=typeof AbortController==='function'?new AbortController():null;
  renderHome();
  try{
    const r=await fetch('/api/search/home-feed?country='+encodeURIComponent(market),{signal:homeController?.signal,cache:'no-store'});
    if(!r.ok)throw Error('Homepage feed unavailable');
    const data=await r.json();
    if(token!==homeFetchGeneration||!activeHome()||document.getElementById('countrySelect').value!==market)return;
    if(data.success&&data.country===market&&Array.isArray(data.offers)){
      const nextOffers=new Map();
      for(const entry of data.offers)if(homePreviewValid(entry,market))nextOffers.set(entry.key,entry);
      homeOffers=nextOffers;homeFailedImages.clear();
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
