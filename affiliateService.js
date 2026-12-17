// Central Amazon marketplace routing and tag selection.
const AMAZON_LISTING_MARKETPLACES = Object.freeze({
  us:'amazon.com', uk:'amazon.co.uk', gb:'amazon.co.uk', ca:'amazon.ca',
  de:'amazon.de', fr:'amazon.fr', it:'amazon.it', es:'amazon.es', nl:'amazon.nl',
  se:'amazon.se', pl:'amazon.pl', au:'amazon.com.au', br:'amazon.com.br',
  in:'amazon.in', jp:'amazon.co.jp', ae:'amazon.ae', sa:'amazon.sa',
  sg:'amazon.sg', mx:'amazon.com.mx', tr:'amazon.com.tr', ie:'amazon.ie',
  be:'amazon.com.be', za:'amazon.co.za', eg:'amazon.eg'
});
const AMAZON_TRACKING_IDS = Object.freeze({
  'amazon.com':'priceengine08-20', 'amazon.co.uk':'priceengine21-21',
  'amazon.de':'priceengine0d-21', 'amazon.fr':'priceengine0d-21',
  'amazon.it':'priceengine0d-21', 'amazon.es':'priceengine0d-21',
  'amazon.nl':'priceengine0d-21', 'amazon.se':'priceengine0d-21',
  'amazon.pl':'priceengine0d-21', 'amazon.ie':'priceengine0d-21',
  'amazon.com.be':'priceengine0d-21'
});
const AMAZON_KNOWN_HOSTS = new Set(Object.values(AMAZON_LISTING_MARKETPLACES));

function getAmazonMarketplace(value) {
  try {
    const u = new URL(value);
    if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.port) return null;
    const host = u.hostname.toLowerCase().replace(/^(?:www|m|smile)\./, '');
    return AMAZON_KNOWN_HOSTS.has(host) ? host : null;
  } catch (e) { return null; }
}
function isAmazonSource(source) {
  if (typeof source !== 'string') return false;
  const name=source.trim().toLowerCase();
  if (name==='amazon' || /^amazon\s+[\w\s-]+$/.test(name)) return true;
  return [...AMAZON_KNOWN_HOSTS].some(host=>name===host||name.startsWith(host+' ')||name.startsWith(host+'-'));
}
function getAmazonDestination(country) {
  const market = AMAZON_LISTING_MARKETPLACES[String(country || '').toLowerCase()];
  // Canada and all non-UK/non-European markets route to Amazon US.
  return market && Object.prototype.hasOwnProperty.call(AMAZON_TRACKING_IDS, market) ? market : 'amazon.com';
}
function getAmazonListingMarketplace(country, source) {
  const name=String(source || '').toLowerCase().trim();
  const host=[...AMAZON_KNOWN_HOSTS].sort((a,b)=>b.length-a.length)
    .find(h=>name===h||name.startsWith(h+' ')||name.startsWith(h+'-'));
  if(host)return host;
  const alias=name.match(/^amazon\s+(us|usa|uk|gb|ca|canada|de|germany|fr|it|es|nl|au|jp|br|in|sg|mx|pl|se|ae|sa|tr)\b/);
  const code=alias?({usa:'us',canada:'ca',germany:'de'}[alias[1]]||alias[1]):String(country||'').toLowerCase();
  return Object.prototype.hasOwnProperty.call(AMAZON_LISTING_MARKETPLACES,code)?AMAZON_LISTING_MARKETPLACES[code]:'amazon.com';
}
function buildAmazonSearch(marketplace,title) {
  if(!AMAZON_KNOWN_HOSTS.has(marketplace)||typeof title!=='string'||!title.trim())return null;
  const url=new URL('https://www.'+marketplace+'/s');
  url.searchParams.set('k',title.trim());
  return url.toString();
}
function normalizeAmazonUrl(value,country,title) {
  const origin=getAmazonMarketplace(value);
  if(!origin)return null;
  const target=country?getAmazonDestination(country):
    (Object.prototype.hasOwnProperty.call(AMAZON_TRACKING_IDS,origin)?origin:'amazon.com');
  const original=new URL(value);
  const asin=original.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?:\/|$)/i);
  const keyword=original.searchParams.get('k')||original.searchParams.get('field-keywords');
  let url;
  if(origin!==target){
    // Preserve a known ASIN; discard market-specific parameters when crossing marketplaces.
    if(asin)url=new URL('https://www.'+target+'/dp/'+asin[1].toUpperCase());
    else {
      const fallback=buildAmazonSearch(target,keyword||title);
      if(!fallback)return null;
      url=new URL(fallback);
    }
  }else if(!asin&&!keyword&&typeof title==='string'&&title.trim()){
    url=new URL(buildAmazonSearch(target,title));
  }else{
    url=original; url.protocol='https:'; url.hostname='www.'+target;
  }
  // Replace, never append, any existing tag.
  for(const key of [...url.searchParams.keys()])if(key.toLowerCase()==='tag')url.searchParams.delete(key);
  url.searchParams.set('tag',AMAZON_TRACKING_IDS[target]);
  return {url:url.toString().replace(/'/g,'%27'),destination:target,listingMarketplace:origin,
    crossMarketplace:origin!==target,searchFallback:!/\/(?:dp|gp\/product)\/[A-Z0-9]{10}(?:\/|$)/i.test(url.pathname)};
}

const AFFILIATE_PROGRAMS = {
  // eBay domains — now include mkrid (marketplace referrer) and siteid for proper tracking
  // mkrid and siteid are REQUIRED for eBay Partner Network to attribute clicks correctly
  'ebay.com':    { tag: '?campid=5339220900&mkevt=1&toolid=10001&mkcid=1&mkrid=711-53200-19255-0&siteid=0' },   // US
  'ebay.co.uk':  { tag: '?campid=5339220900&mkevt=1&toolid=10001&mkcid=1&mkrid=710-53481-19255-0&siteid=3' },   // UK
  'ebay.de':     { tag: '?campid=5339220900&mkevt=1&toolid=10001&mkcid=1&mkrid=707-53477-19255-0&siteid=77' },  // DE
  'ebay.fr':     { tag: '?campid=5339220900&mkevt=1&toolid=10001&mkcid=1&mkrid=709-53476-19255-0&siteid=71' },   // FR
  'ebay.it':     { tag: '?campid=5339220900&mkevt=1&toolid=10001&mkcid=1&mkrid=724-53480-19255-0&siteid=101' }, // IT
  'ebay.es':     { tag: '?campid=5339220900&mkevt=1&toolid=10001&mkcid=1&mkrid=1185-53479-19255-0&siteid=186' },// ES
  'ebay.com.au': { tag: '?campid=5339220900&mkevt=1&toolid=10001&mkcid=1&mkrid=705-53470-19255-0&siteid=15' },  // AU
  'ebay.ca':     { tag: '?campid=5339220900&mkevt=1&toolid=10001&mkcid=1&mkrid=706-53473-19255-0&siteid=2' },   // CA
  'ebay.nl':     { tag: '?campid=5339220900&mkevt=1&toolid=10001&mkcid=1&mkrid=1349-53478-19255-0&siteid=146' },// NL
  'ebay.at':     { tag: '?campid=5339220900&mkevt=1&toolid=10001&mkcid=1&mkrid=707-53477-19255-0&siteid=77' },  // AT → DE marketplace
  'ebay.be':     { tag: '?campid=5339220900&mkevt=1&toolid=10001&mkcid=1&mkrid=710-53481-19255-0&siteid=3' },   // BE → UK marketplace
  'ebay.ch':     { tag: '?campid=5339220900&mkevt=1&toolid=10001&mkcid=1&mkrid=707-53477-19255-0&siteid=77' },  // CH → DE marketplace
  'ebay.ie':     { tag: '?campid=5339220900&mkevt=1&toolid=10001&mkcid=1&mkrid=710-53481-19255-0&siteid=3' },   // IE → UK marketplace
  'ebay.pl':     { tag: '?campid=5339220900&mkevt=1&toolid=10001&mkcid=1' },                                      // PL
  'ebay.com.br': { tag: '?campid=5339220900&mkevt=1&toolid=10001&mkcid=1' },                                      // BR
  'ebay.in':     { tag: '?campid=5339220900&mkevt=1&toolid=10001&mkcid=1' },                                      // IN
  'ebay.co.jp':  { tag: '?campid=5339220900&mkevt=1&toolid=10001&mkcid=1' },                                      // JP

  // Walmart domains
  'walmart.com': { tag: '?affp1=priceengine' },

  // Target domains
  'target.com': { tag: '?afid=priceengine' },

  // Best Buy domains
  'bestbuy.com': { tag: '?ref=priceengine' },

  // AliExpress
  'aliexpress.com': { tag: '?aff_fcid=priceengine' },

  // Shein (Awin) — Awin Publisher ID: 3122659
  // Format: ?awc=PUBLISHER_ID
  // Note: Full Awin deep links require program ID (awinmid) — update when Shein approves
  'shein.com': { tag: '?awc=3122659' },
  'shein.co.uk': { tag: '?awc=3122659' },
  'shein.us': { tag: '?awc=3122659' },
  'shein.de': { tag: '?awc=3122659' },
  'shein.fr': { tag: '?awc=3122659' },
  'shein.it': { tag: '?awc=3122659' },
  'shein.es': { tag: '?awc=3122659' },
  'shein.nl': { tag: '?awc=3122659' },
  'shein.pl': { tag: '?awc=3122659' },
  'shein.se': { tag: '?awc=3122659' },
  'shein.com.au': { tag: '?awc=3122659' },
  'shein.co.jp': { tag: '?awc=3122659' },
  'shein.com.mx': { tag: '?awc=3122659' },
  'shein.com.br': { tag: '?awc=3122659' },
  'shein.com.tr': { tag: '?awc=3122659' },
  'shein.ae': { tag: '?awc=3122659' },
  'shein.sa': { tag: '?awc=3122659' },
  'shein.com.sg': { tag: '?awc=3122659' },
  'shein.com.my': { tag: '?awc=3122659' },
  'shein.co.id': { tag: '?awc=3122659' },
  'shein.co.th': { tag: '?awc=3122659' },
  'shein.com.ph': { tag: '?awc=3122659' },
  'shein.vn': { tag: '?awc=3122659' },
  'shein.kr': { tag: '?awc=3122659' },
  'shein.tw': { tag: '?awc=3122659' },
  'shein.hk': { tag: '?awc=3122659' },
  'shein.in': { tag: '?awc=3122659' }
};

// Map merchant names from SerpAPI "source" field to affiliate programs
// This is the PRIMARY matching method since SerpAPI returns Google Shopping redirect URLs
const MERCHANT_MAP = {
  // eBay — all regional domains
  'ebay': 'ebay.com',
  'ebay.com': 'ebay.com',
  'ebay.co.uk': 'ebay.co.uk',
  'ebay.de': 'ebay.de',
  'ebay.fr': 'ebay.fr',
  'ebay.it': 'ebay.it',
  'ebay.es': 'ebay.es',
  'ebay.com.au': 'ebay.com.au',
  'ebay.ca': 'ebay.ca',
  'ebay.nl': 'ebay.nl',
  'ebay.at': 'ebay.at',
  'ebay.be': 'ebay.be',
  'ebay.ch': 'ebay.ch',
  'ebay.ie': 'ebay.ie',
  'ebay.pl': 'ebay.pl',
  'ebay.com.br': 'ebay.com.br',
  'ebay.in': 'ebay.in',
  'ebay.co.jp': 'ebay.co.jp',

  // Walmart
  'walmart': 'walmart.com',
  'walmart.com': 'walmart.com',

  // Best Buy
  'best buy': 'bestbuy.com',
  'bestbuy': 'bestbuy.com',
  'bestbuy.com': 'bestbuy.com',

  // Target
  'target': 'target.com',
  'target.com': 'target.com',

  // Staples
  'staples': 'staples.com',
  'staples.com': 'staples.com',

  // Newegg
  'newegg': 'newegg.com',
  'newegg.com': 'newegg.com',

  // AliExpress
  'aliexpress': 'aliexpress.com',
  'aliexpress.com': 'aliexpress.com',

  // Shein — all regional domains
  'shein': 'shein.com',
  'shein.com': 'shein.com',
  'shein.co.uk': 'shein.co.uk',
  'shein.us': 'shein.us',
  'shein.de': 'shein.de',
  'shein.fr': 'shein.fr',
  'shein.it': 'shein.it',
  'shein.es': 'shein.es',
  'shein.nl': 'shein.nl',
  'shein.pl': 'shein.pl',
  'shein.se': 'shein.se',
  'shein.com.au': 'shein.com.au',
  'shein.co.jp': 'shein.co.jp',
  'shein.com.mx': 'shein.com.mx',
  'shein.com.br': 'shein.com.br',
  'shein.com.tr': 'shein.com.tr',
  'shein.ae': 'shein.ae',
  'shein.sa': 'shein.sa',
  'shein.com.sg': 'shein.com.sg',
  'shein.com.my': 'shein.com.my',
  'shein.co.id': 'shein.co.id',
  'shein.co.th': 'shein.co.th',
  'shein.com.ph': 'shein.com.ph',
  'shein.vn': 'shein.vn',
  'shein.kr': 'shein.kr',
  'shein.tw': 'shein.tw',
  'shein.hk': 'shein.hk',
  'shein.in': 'shein.in',

  // HP
  'hp': 'hp.com',
  'hp.com': 'hp.com',

  // Lenovo
  'lenovo': 'lenovo.com',
  'lenovo.com': 'lenovo.com',

  // Microsoft
  'microsoft': 'microsoft.com',
  'microsoft store': 'microsoft.com',
  'microsoft.com': 'microsoft.com',

  // Apple
  'apple': 'apple.com',
  'apple.com': 'apple.com',

  // Office Depot
  'office depot': 'officedepot.com',
  'officedepot.com': 'officedepot.com',

  // Razer
  'razer': 'razer.com',
  'razer.com': 'razer.com',
};

function normalizeMerchantName(source) {
  if (!source) return '';
  // Remove suffixes like "Walmart - Cell Surfers" → "Walmart"
  // Remove domain suffixes like "Newegg.com - DemProductSales" → "Newegg.com"
  return source.split(' - ')[0].trim().toLowerCase();
}

function getAffiliateBySource(source) {
  const normalized = normalizeMerchantName(source);
  const domain = MERCHANT_MAP[normalized];
  return domain ? AFFILIATE_PROGRAMS[domain] : null;
}

function getAffiliateByUrl(urlString) {
  try {
    const url = new URL(urlString);
    const domain = url.hostname.replace(/^www\./, '');
    return AFFILIATE_PROGRAMS[domain] || null;
  } catch (e) {
    return null;
  }
}

function addAffiliateLink(product, country) {
  if (!product || !product.product_url) return product;
  const amazon = normalizeAmazonUrl(product.product_url, country, product.title);
  if (amazon) {
    product.original_url = product.original_url || product.product_url;
    product.product_url = amazon.url;
    product.amazon_destination = amazon.destination;
    product.amazon_listing_marketplace = product.amazon_listing_marketplace || amazon.listingMarketplace;
    product.amazon_cross_market = !!product.amazon_cross_market || amazon.crossMarketplace;
    product.amazon_search_fallback = amazon.searchFallback;
    return product;
  }
  if (isAmazonSource(product.source) || getAmazonMarketplace(product.product_url)) return product;

  // eBay: preserve the existing verified marketplace parameters.
  try {
    const parsed = new URL(product.product_url);
    const hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const isEbay = hostname === 'ebay.com' || hostname.startsWith('ebay.');
    if (isEbay && (parsed.protocol === 'https:' || parsed.protocol === 'http:')) {
      if (!/^\/(?:itm|sch)\//i.test(parsed.pathname)) return product;
      // Only UK/DE search-page tracking has been confirmed against generated EPN links.
      if (/^\/sch\//i.test(parsed.pathname) && !['ebay.co.uk', 'ebay.de'].includes(hostname)) return product;
      const config = AFFILIATE_PROGRAMS[hostname];
      if (!config) return product;
      const originalUrl = product.product_url;
      const configured = new URLSearchParams(config.tag.replace(/^\?/, ''));
      for (const [key, value] of configured) {
        parsed.searchParams.delete(key);
        parsed.searchParams.set(key, value);
      }
      product.original_url = originalUrl;
      product.product_url = parsed.toString();
      return product;
    }
    // Do not append eBay tracking to non-eBay destinations labelled as eBay.
    if (product.source && /ebay/i.test(product.source)) return product;
  } catch (e) { return product; }


  // Try matching by merchant name (source field) first — this is the primary method
  // because SerpAPI returns Google Shopping redirect URLs, not direct merchant URLs
  let affiliate = null;
  let matchedBySource = false;

  if (product.source) {
    affiliate = getAffiliateBySource(product.source);
    if (affiliate) matchedBySource = true;
  }

  // Fallback: try matching by URL domain (for direct merchant links)
  if (!affiliate) {
    affiliate = getAffiliateByUrl(product.product_url);
  }

  if (affiliate) {
    product.original_url = product.product_url;
    const url = product.product_url;

    // If we matched by source name, verify the URL actually belongs to that merchant.
    // SerpAPI sometimes returns Google Shopping redirect URLs with merchant source names.
    // Don't add eBay campid to Google Shopping URLs!
    if (matchedBySource) {
      const urlAffiliate = getAffiliateByUrl(url);
      if (!urlAffiliate || urlAffiliate.name !== affiliate.name) {
        return product; // URL doesn't match the claimed merchant — skip
      }
    }

    // eBay search pages (/sch/) BREAK when campid is added — skip them
    const isEbaySearchPage = url.includes('ebay.') && url.includes('/sch/');
    if (isEbaySearchPage) {
      return product; // Skip adding affiliate tag to eBay search pages
    }

    if (affiliate.tag.startsWith('?')) {
      const separator = url.includes('?') ? '&' : '?';
      product.product_url = url + separator + affiliate.tag.substring(1);
    } else {
      product.product_url = url + affiliate.tag;
    }
  }

  return product;
}

const amazonAffiliateApi = { getAmazonMarketplace, getAmazonDestination, getAmazonListingMarketplace, isAmazonSource, buildAmazonSearch, normalizeAmazonUrl };
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { addAffiliateLink, ...amazonAffiliateApi };
} else if (typeof window !== 'undefined') {
  window.PriceEngineAmazon = amazonAffiliateApi;
}
