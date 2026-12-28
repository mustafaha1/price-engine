const { getJson } = require('serpapi');
const affiliateService = require('./affiliateService');
const crypto = require('crypto');
const Offers = require('./offer-tools');
const priceHistory = require('./price-history');

// === Search Cache ===
// Caches SerpAPI results for 10 minutes to save API credits
var searchCache = new Map();
var pendingSearches = new Map();
const MAX_CACHE_ENTRIES = 200;
var CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

function getCacheKey(query, options) {
  return JSON.stringify({
    q: query.toLowerCase().trim().replace(/\s+/g,' '),
    c: options.country || 'US',
    min: options.minPrice || '',
    max: options.maxPrice || '',
    l: options.limit || 60
  });
}

function getCached(key) {
  var entry = searchCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.time > CACHE_TTL_MS) {
    searchCache.delete(key);
    return null;
  }
  searchCache.delete(key); searchCache.set(key,entry);
  return entry.data;
}
function setCached(key, data) {
  searchCache.delete(key);
  searchCache.set(key, { time: Date.now(), data: data });
  while(searchCache.size>MAX_CACHE_ENTRIES)searchCache.delete(searchCache.keys().next().value);
}
function deadline(promise, milliseconds, name) {
  let timer;
  return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(name+' timed out')),milliseconds);})]).finally(()=>clearTimeout(timer));
}
function ordered(data,options){
  const mode=options.sort||'relevance';
  return data.slice().sort((a,b)=>Offers.compare(a,b,mode,options.country||'US')).slice(0,options.limit||60);
}

const SUPPORTED_COUNTRIES = {
  'US': { gl: 'us', hl: 'en', ebay: 'EBAY_US' },
  'UK': { gl: 'uk', hl: 'en', ebay: 'EBAY_GB' },
  'CA': { gl: 'ca', hl: 'en', ebay: 'EBAY_CA' },
  'AU': { gl: 'au', hl: 'en', ebay: 'EBAY_AU' },
  'DE': { gl: 'de', hl: 'de', ebay: 'EBAY_DE' },
  'FR': { gl: 'fr', hl: 'fr', ebay: 'EBAY_FR' },
  'IT': { gl: 'it', hl: 'it', ebay: 'EBAY_IT' },
  'ES': { gl: 'es', hl: 'es', ebay: 'EBAY_ES' },
  'NL': { gl: 'nl', hl: 'nl', ebay: 'EBAY_NL' },
  'BR': { gl: 'br', hl: 'pt', ebay: 'EBAY_BR' },
  'IN': { gl: 'in', hl: 'en', ebay: 'EBAY_IN' },
  'JP': { gl: 'jp', hl: 'ja', ebay: 'EBAY_JP' },
  'AE': { gl: 'ae', hl: 'en', ebay: 'EBAY_US' },
  'SA': { gl: 'sa', hl: 'ar', ebay: 'EBAY_US' },
  'SG': { gl: 'sg', hl: 'en', ebay: 'EBAY_US' },
  'SE': { gl: 'se', hl: 'sv', ebay: 'EBAY_SE' },
  'PL': { gl: 'pl', hl: 'pl', ebay: 'EBAY_PL' },
  'MX': { gl: 'mx', hl: 'es', ebay: 'EBAY_US' },
  'TR': { gl: 'tr', hl: 'tr', ebay: 'EBAY_US' }
};

async function search(query, options={}) {
  const key=getCacheKey(query,options);
  const cached=getCached(key);
  if(cached)return ordered(cached,options);
  if(!pendingSearches.has(key)){
    const pending=fetchOffers(query,options,key).finally(()=>pendingSearches.delete(key));
    pendingSearches.set(key,pending);
  }
  return ordered(await pendingSearches.get(key),options);
}
async function fetchOffers(query,options,cacheKey) {
  try {
    var countryConfig = SUPPORTED_COUNTRIES[options.country] || SUPPORTED_COUNTRIES['US'];
    var limit = options.limit || 60;
    // Search SerpAPI Google Shopping, eBay, AND AliExpress in parallel
    // Cap eBay at 10 so it doesn't overwhelm other sources
    var [googleResults, ebayResults, aliResults] = await Promise.allSettled([
      deadline(searchGoogleShopping(query, countryConfig, options, limit),15000,'Shopping'),
      deadline(searchEbay(query, countryConfig, options, 10),10000,'eBay'),
      deadline(searchAliExpress(query, options, limit),10000,'AliExpress')
    ]);

    var googleProducts = [];
    var ebayProducts = [];
    var aliProducts = [];

    // Add Google Shopping results
    if (googleResults.status === 'fulfilled' && googleResults.value) {
      console.log('[SEARCH] Google Shopping returned', googleResults.value.length, 'results');
      googleProducts = googleResults.value;
    } else if (googleResults.status === 'rejected') {
      console.error('[SEARCH] Google Shopping failed:', googleResults.reason.message);
    }

    // Add eBay results
    if (ebayResults.status === 'fulfilled' && ebayResults.value) {
      console.log('[SEARCH] eBay API returned', ebayResults.value.length, 'results');
      ebayProducts = ebayResults.value;
    } else if (ebayResults.status === 'rejected') {
      console.error('[SEARCH] eBay API failed:', ebayResults.reason.message);
    } else {
      console.log('[SEARCH] eBay API returned 0 results (EBAY_APP_ID may not be set)');
    }

    // Add AliExpress results
    if (aliResults.status === 'fulfilled' && aliResults.value) {
      console.log('[SEARCH] AliExpress API returned', aliResults.value.length, 'results');
      aliProducts = aliResults.value;
    } else if (aliResults.status === 'rejected') {
      console.error('[SEARCH] AliExpress API failed:', aliResults.reason.message);
    }

    // Interleave results so no single source dominates
    // Order: Google, eBay, Ali, Google, eBay, Ali... (round-robin)
    var products = [];
    var maxLen = Math.max(googleProducts.length, ebayProducts.length, aliProducts.length);
    for (var i = 0; i < maxLen; i++) {
      if (i < googleProducts.length) products.push(googleProducts[i]);
      if (i < ebayProducts.length) products.push(ebayProducts[i]);
      if (i < aliProducts.length) products.push(aliProducts[i]);
    }

    // Only include listings with a real, positive price supplied by a retailer/feed.
    products = products.filter(item => item && Number.isFinite(item.price) && item.price > 0);
    if (products.length === 0) {
      console.log('[SEARCH] No retailer listings with valid prices — returning no results');
      return [];
    }

    // Preserve the full fetched batch and stable relevance order, not a sort-specific cache.
    // Browser filters operate on these returned offers; no extra paid requests on change.
    var result = products.map((p,index)=>Object.assign(Offers.normalize(p),{result_order:index,checked_at:new Date().toISOString()}));
    result = priceHistory.addHistory(result,options.country||'US');
    if (result.length > 0) {
      setCached(cacheKey,result);
      rememberHomeOffer(query,options,result);
    }
    return result;
  } catch (error) {
    console.error('Search service error:', error);
    return [];
  }
}

// An eBay result must link to an individual listing, never a search page.
function isDirectEbayItemUrl(value) {
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    return ['http:', 'https:'].includes(parsed.protocol) &&
      (host === 'ebay.com' || host.startsWith('ebay.')) &&
      /^\/itm\/(?:[^/?#]+\/)?\d+\/?$/i.test(parsed.pathname);
  } catch (e) {
    return false;
  }
}

// Require a genuine Amazon product ASIN URL, not an Amazon search page.
function isDirectAmazonProductUrl(value) {
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    return ['http:', 'https:'].includes(parsed.protocol) &&
      (host === 'amazon.com' || host.startsWith('amazon.')) &&
      /\/(?:dp|gp\/product)\/[A-Z0-9]{10}(?:[/?#]|$)/i.test(parsed.pathname);
  } catch (e) { return false; }
}

async function searchGoogleShopping(query, countryConfig, options, limit) {
  var params = {
    engine: 'google_shopping',
    q: query,
    api_key: process.env.SERPAPI_KEY,
    gl: countryConfig.gl,
    hl: countryConfig.hl,
    num: Math.min(limit, 60)
  };

  if (options.minPrice !== undefined) params.min_price = options.minPrice;
  if (options.maxPrice !== undefined) params.max_price = options.maxPrice;

  var response = await new Promise((resolve, reject) => {
    getJson(params, (json) => {
      if (json.error) {
        reject(new Error(json.error));
      } else {
        resolve(json);
      }
    });
  });

  if (!response.shopping_results || !Array.isArray(response.shopping_results)) {
    return [];
  }

  return response.shopping_results
    .filter(item => item.link || item.product_link || item.direct_link)
    .map((item, index) => {
      // Try to get direct merchant URL first, fall back to Google redirect
      var rawUrl = item.direct_link || item.product_link || item.link || '#';
      var url = extractDirectUrl(rawUrl);
      var originalDirectUrl = url;

      // Detect source from item.source or URL
      var detectedSource = (item.source || '').toLowerCase();
      var isGoogleUrl = url.includes('google.com/search') || url.includes('google.com/shopping');
      var amazonListing = !!affiliateService.getAmazonMarketplace(url) || affiliateService.isAmazonSource(item.source);
      if (amazonListing && !affiliateService.getAmazonMarketplace(url)) {
        // Only use the known merchant label for missing or intermediary (Google/Amazon short) URLs.
        // Never turn an unrelated merchant's real direct URL into an Amazon offer.
        var fallbackAllowed = url === '#' || !url.startsWith('http');
        try { var proxy = new URL(url); var proxyHost = proxy.hostname.toLowerCase().replace(/^www\./,''); fallbackAllowed = fallbackAllowed || ['google.com','google.co.uk','google.ca','google.de','amzn.to','a.co'].includes(proxyHost); } catch(e) {}
        if (!fallbackAllowed) return null;
        // Preserve the source marketplace when building a title-based search fallback.
        var sourceMarket = affiliateService.getAmazonListingMarketplace(countryConfig.gl, item.source);
        url = affiliateService.buildAmazonSearch(sourceMarket, item.title || query);
        if (!url) return null;
      }

      // Map eBay domains to correct regional domain (prevents eBay redirect kick-out)
      var ebayDomainMap = {
        'uk': 'ebay.co.uk', 'de': 'ebay.de', 'fr': 'ebay.fr',
        'ca': 'ebay.ca', 'au': 'ebay.com.au', 'it': 'ebay.it',
        'es': 'ebay.es', 'nl': 'ebay.nl', 'br': 'ebay.com.br',
        'in': 'ebay.in', 'jp': 'ebay.co.jp', 'se': 'ebay.se',
        'pl': 'ebay.pl'
      };
      if (!amazonListing && url.includes('ebay.com') && ebayDomainMap[countryConfig.gl]) {
        var targetEbay = ebayDomainMap[countryConfig.gl];
        if (!url.includes(targetEbay)) {
          url = url.replace('ebay.com', targetEbay);
        }
      }

      // Map Shein domains to correct regional domain
      var sheinDomainMap = {
        'uk': 'shein.co.uk', 'de': 'shein.de', 'fr': 'shein.fr',
        'us': 'shein.com', 'ca': 'shein.com', 'au': 'shein.com.au',
        'it': 'shein.it', 'es': 'shein.es', 'nl': 'shein.nl',
        'se': 'shein.se', 'pl': 'shein.pl', 'jp': 'shein.co.jp',
        'mx': 'shein.com.mx', 'br': 'shein.com.br', 'ae': 'shein.ae',
        'sa': 'shein.sa', 'sg': 'shein.com.sg', 'tr': 'shein.com.tr'
      };

      // If Google gives us a redirect URL (not a direct merchant link),
      // try to build a direct merchant link for known partners
      if (!amazonListing && (isGoogleUrl || url === '#' || !url.startsWith('http'))) {
        var searchQuery = encodeURIComponent(item.title || query);

        if (detectedSource.includes('walmart')) {
          url = 'https://www.walmart.com/search?q=' + searchQuery;
        } else if (detectedSource.includes('best buy')) {
          url = 'https://www.bestbuy.com/site/searchpage.jsp?st=' + searchQuery;
        } else if (detectedSource.includes('target')) {
          url = 'https://www.target.com/s?searchTerm=' + searchQuery;
        } else if (detectedSource.includes('ebay')) {
          // eBay: prefer direct product URL, fallback to eBay search — NEVER keep Google URLs
          if (url && url.includes('ebay.') && url.startsWith('http') && !url.includes('google.com')) {
            // Direct eBay product URL — add our campid if not present
            if (!url.includes('campid=')) {
              url += (url.includes('?') ? '&' : '?') + 'campid=5339220900&mkevt=1&toolid=80005&mkcid=1';
            }
          } else {
            // No direct eBay URL — build eBay search link so users go to eBay directly
            // (not Google Shopping). Campid is added by affiliateService.js.
            var ebayDomain = ebayDomainMap[countryConfig.gl] || 'ebay.com';
            url = 'https://www.' + ebayDomain + '/sch/i.html?_nkw=' + searchQuery;
          }
        } else if (detectedSource.includes('shein')) {
          // Direct Shein search with Awin affiliate tag
          var sheinDomain = sheinDomainMap[countryConfig.gl] || 'shein.com';
          url = 'https://www.' + sheinDomain + '/search?q=' + searchQuery;
        } else if (rawUrl && rawUrl.startsWith('http')) {
          // Unknown source but we have a Google redirect URL — keep it!
          // It will redirect to the merchant. Don't send users to Google search.
          url = rawUrl;
        } else {
          // No usable URL at all — skip this product by returning null
          // (filtered out below)
          return null;
        }
      }

      // Skip eBay offers without a real, direct item URL.
      // Do not substitute a /sch/ search page for a product listing.
      // Only advertise Amazon/eBay products when a specific listing is known.
      // Missing product URLs cannot safely be reconstructed from a title.
      if ((detectedSource.includes('ebay') || /https?:\/\/(?:www\.)?ebay\./i.test(url)) &&
          !isDirectEbayItemUrl(url)) return null;
      

      var thumbnail = item.thumbnail || item.image || null;
      var images = [thumbnail];
      if (item.inline_images && Array.isArray(item.inline_images)) {
        for (var ii = 0; ii < item.inline_images.length && ii < 4; ii++) {
          if (item.inline_images[ii] && item.inline_images[ii] !== thumbnail) {
            images.push(item.inline_images[ii]);
          }
        }
      }

      var stockStatus = Offers.googleStock(item);
      var currency = /^[A-Z]{3}$/.test(String(item.currency||'')) ? item.currency : extractCurrency(item.price, countryConfig.gl);

      var product = {
        id: 'gshop_' + index + '_' + Date.now(),
        title: item.title || 'Unknown Product',
        description: item.snippet || item.description || '',
        price: typeof item.extracted_price==='number' && Number.isFinite(item.extracted_price) && item.extracted_price>0 ? item.extracted_price : parsePrice(item.price),
        currency: currency,
        raw_price: String(item.price||'').slice(0,120),
        provider: 'google_shopping',
        direct_offer_url: url===originalDirectUrl && !isGoogleUrl && /^https:\/\//i.test(url),
        condition: Offers.condition(item.second_hand_condition || item.condition,item.title),
        payment_type: Offers.payment(item.title,item.price),
        shipping_cost: Offers.googleShipping(item,currency),
        specs: Offers.specs(item.title,item.snippet||item.description,item.brand),
        image: thumbnail,
        images: images,
        product_url: url,
        source: item.source || extractDomain(url) || 'Google Shopping',
        rating: item.rating ? parseFloat(item.rating) : null,
        reviews: item.reviews ? parseInt(item.reviews) : null,
        stock: stockStatus,
        position: index + 1
      };

      if (amazonListing && affiliateService.isAmazonSource(item.source)) {
        product.amazon_listing_marketplace = affiliateService.getAmazonListingMarketplace(countryConfig.gl, item.source);
      }
      var merchantIcon = item.source ? safeMerchantIcon(item.source_icon) : null;
      if (merchantIcon) product.source_icon = merchantIcon;
      var taggedProduct = affiliateService.addAffiliateLink(product, countryConfig.gl);
      if (amazonListing) {
        if (!taggedProduct.amazon_destination) return null;
        if (taggedProduct.amazon_listing_marketplace !== taggedProduct.amazon_destination) taggedProduct.amazon_cross_market = true;
      }
      var activity = Offers.googleActivity(item, taggedProduct);
      if (activity) taggedProduct.retailer_activity = activity;
      return taggedProduct;
    })
    .filter(item => item && Number.isFinite(item.price) && item.price > 0);
}

/* ========== EBAY BROWSE API (OAuth) ========== */
var ebayOAuthToken = null;
var ebayTokenExpiry = 0;

async function getEbayOAuthToken() {
  var clientId = process.env.EBAY_APP_ID;
  var clientSecret = process.env.EBAY_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    throw new Error('EBAY_APP_ID or EBAY_CLIENT_SECRET not set');
  }

  // Return cached token if still valid (with 5 min buffer)
  if (ebayOAuthToken && Date.now() < (ebayTokenExpiry - 300000)) {
    return ebayOAuthToken;
  }

  var credentials = Buffer.from(clientId + ':' + clientSecret).toString('base64');

  var response = await fetch('https://api.ebay.com/identity/v1/oauth2/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Authorization': 'Basic ' + credentials
    },
    body: 'grant_type=client_credentials&scope=https://api.ebay.com/oauth/api_scope'
  });

  if (!response.ok) {
    var errText = await response.text();
    throw new Error('eBay OAuth failed: ' + response.status + ' ' + errText);
  }

  var data = await response.json();
  ebayOAuthToken = data.access_token;
  // expires_in is in seconds, convert to ms
  ebayTokenExpiry = Date.now() + (data.expires_in * 1000);
  console.log('[EBAY] OAuth token obtained, expires in', data.expires_in, 'seconds');
  return ebayOAuthToken;
}

async function searchEbay(query, countryConfig, options, limit) {
  var clientId = process.env.EBAY_APP_ID;
  var clientSecret = process.env.EBAY_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    console.log('EBAY_APP_ID or EBAY_CLIENT_SECRET not set, skipping eBay search');
    return [];
  }

  try {
    var token = await getEbayOAuthToken();
    var marketplaceId = countryConfig.ebay || 'EBAY_US';
    var entriesPerPage = Math.min(limit, 30);

    var url = 'https://api.ebay.com/buy/browse/v1/item_summary/search?' +
      'q=' + encodeURIComponent(query) +
      '&limit=' + entriesPerPage;

    if (options.minPrice !== undefined && options.maxPrice !== undefined) {
      url += '&filter=price:[' + options.minPrice + '..' + options.maxPrice + ']';
    } else if (options.minPrice !== undefined) {
      url += '&filter=price:[' + options.minPrice + '..' + ']';
    } else if (options.maxPrice !== undefined) {
      url += '&filter=price:[..' + options.maxPrice + ']';
    }

    var response = await fetch(url, {
      method: 'GET',
      headers: {
        'Authorization': 'Bearer ' + token,
        'X-EBAY-C-MARKETPLACE-ID': marketplaceId,
        'Content-Type': 'application/json'
      }
    });

    if (!response.ok) {
      var errText = await response.text();
      throw new Error('eBay Browse API error: ' + response.status + ' ' + errText);
    }

    var data = await response.json();

    if (!data.itemSummaries || data.itemSummaries.length === 0) {
      return [];
    }

    return data.itemSummaries.map((item, index) => {
      var title = item.title || 'Unknown Product';
      var price = item.price ? parseFloat(item.price.value) : null;
      var currency = item.price ? item.price.currency : 'USD';
      var image = item.image ? item.image.imageUrl : null;
      var itemUrl = item.itemWebUrl || '#';
      if (!isDirectEbayItemUrl(itemUrl)) return null;
      var condition = item.condition || '';
      var seller = item.seller && item.seller.username ? item.seller.username : 'eBay Seller';
      var topRated = item.topRatedBuyingExperience || false;

      var product = {
        id: 'ebay_' + (item.itemId || index) + '_' + Date.now(),
        title: title,
        description: condition,
        provider: 'ebay',
        condition: Offers.condition(item.condition,title),
        payment_type: Offers.payment(title,'',item.buyingOptions),
        shipping_cost: Offers.ebayShipping(item,currency),
        specs: Offers.specs(title,''),
        price: price,
        currency: currency,
        image: image,
        images: [image],
        product_url: itemUrl,
        source: 'eBay - ' + seller,
        rating: null, // Top-rated seller status is not a numerical product review score.
        reviews: null,
        stock: 'unknown',
        position: index + 1
      };

      return affiliateService.addAffiliateLink(product);
    }).filter(item => item && Number.isFinite(item.price) && item.price > 0);

  } catch (error) {
    console.error('eBay search error:', error.message);
    return [];
  }
}

/* ========== URL HELPERS ========== */
// Google Shopping returns google.com redirect URLs — extract the real merchant URL
function extractDirectUrl(googleUrl) {
  if (!googleUrl || googleUrl === '#') return '#';

  try {
    // Pattern 1: google.com/aclk?...&adurl=https://real-site.com/...
    var adurlMatch = googleUrl.match(/[?&]adurl=([^&]+)/i);
    if (adurlMatch) {
      return decodeURIComponent(adurlMatch[1]);
    }

    // Pattern 2: google.com/url?...&url=https://real-site.com/...
    var urlMatch = googleUrl.match(/[?&]url=([^&]+)/i);
    if (urlMatch) {
      return decodeURIComponent(urlMatch[1]);
    }

    // Pattern 3: google.com/shopping/product/... with merchant link
    var merchantMatch = googleUrl.match(/[?&]merchant_link=([^&]+)/i);
    if (merchantMatch) {
      return decodeURIComponent(merchantMatch[1]);
    }

    // If it's already a direct link (not google.com), return as-is
    if (!googleUrl.includes('google.com')) {
      return googleUrl;
    }

    // Google knowledge panel URLs can't be decoded — return as-is
    return googleUrl;
  } catch (e) {
    return googleUrl;
  }
}

/* ========== ALIEXPRESS AFFILIATE API ========== */
// Docs: https://portals.aliexpress.com/helpcenter/api/doku.php?id=products
// Requires env vars: ALIEXPRESS_APP_KEY, ALIEXPRESS_APP_SECRET, ALIEXPRESS_TRACKING_ID

async function searchAliExpress(query, options, limit) {
  var appKey = process.env.ALIEXPRESS_APP_KEY;
  var appSecret = process.env.ALIEXPRESS_APP_SECRET;
  var trackingId = process.env.ALIEXPRESS_TRACKING_ID;

  if (!appKey || !appSecret) {
    console.log('AliExpress API keys not set, skipping AliExpress search');
    return [];
  }

  try {
    var timestamp = Date.now().toString();
    var pageSize = Math.min(limit, 50);

    // Build params for signature (alphabetical order, no sign yet)
    var params = {
      app_key: appKey,
      format: 'json',
      keywords: query,
      method: 'aliexpress.affiliate.product.query',
      page_size: String(pageSize),
      sign_method: 'md5',
      timestamp: timestamp,
      tracking_id: trackingId || 'priceengine',
      v: '2.0'
    };

    // Build signature string: secret + sorted(key+value) + secret
    var sortedKeys = Object.keys(params).sort();
    var signStr = appSecret;
    for (var i = 0; i < sortedKeys.length; i++) {
      var k = sortedKeys[i];
      signStr += k + params[k];
    }
    signStr += appSecret;

    var sign = crypto.createHash('md5').update(signStr).digest('hex').toUpperCase();

    // Build query string (same alphabetical order)
    var qsParts = [];
    for (var j = 0; j < sortedKeys.length; j++) {
      var sk = sortedKeys[j];
      qsParts.push(encodeURIComponent(sk) + '=' + encodeURIComponent(params[sk]));
    }
    qsParts.push('sign=' + encodeURIComponent(sign));

    var url = 'https://api-sg.aliexpress.com/sync?' + qsParts.join('&');

    var response = await fetch(url, {
      method: 'GET',
      headers: { 'Accept': 'application/json' }
    });

    if (!response.ok) {
      throw new Error('AliExpress API HTTP ' + response.status);
    }

    var data = await response.json();

    // Parse AliExpress response
    var respResult = data.aliexpress_affiliate_product_query_response ||
                     data.resp_result ||
                     data;

    var result = respResult.result || respResult;
    if (!result) {
      console.log('AliExpress API: no result field');
      return [];
    }

    var productsData = result.products || (result.product ? { product: result.product } : null);
    if (!productsData) {
      console.log('AliExpress API: no products found');
      return [];
    }

    var items = Array.isArray(productsData.product) ? productsData.product : (productsData.product ? [productsData.product] : []);

    return items.map(function(item, index) {
      var title = item.product_title || 'AliExpress Product';
      var priceStr = item.sale_price || item.target_sale_price;
      var price = priceStr == null || priceStr === '' ? null : Number(priceStr);
      var currency = 'USD';
      var image = item.product_main_image_url || item.product_small_image_urls?.string?.[0] || null;
      var productUrl = item.product_detail_url || item.promotion_link || '#';
      var rating = item.evaluate_rate ? parseFloat(item.evaluate_rate) : null;
      var sales = item.lastest_volume ? parseInt(item.lastest_volume) : null;
      var shop = item.shop_name || item.store_name || 'AliExpress';

      // Add affiliate tracking to URL
      if (productUrl && productUrl !== '#' && trackingId) {
        var sep = productUrl.includes('?') ? '&' : '?';
        productUrl = productUrl + sep + 'aff_fcid=' + encodeURIComponent(trackingId);
      }

      return {
        id: 'ali_' + (item.product_id || index) + '_' + Date.now(),
        title: title,
        description: '',
        provider: 'aliexpress',
        condition: Offers.condition(item.condition,title),
        payment_type: Offers.payment(title,priceStr),
        shipping_cost: null,
        specs: Offers.specs(title,''),
        price: price,
        currency: currency,
        image: image,
        images: [image],
        product_url: productUrl,
        source: 'AliExpress',
        rating: rating,
        reviews: null, // Sales volume is not a review count.
        stock: 'unknown',
        position: index + 1
      };
    }).filter(function(item) { return Number.isFinite(item.price) && item.price > 0; });

  } catch (error) {
    console.error('AliExpress search error:', error.message);
    return [];
  }
}

function parsePrice(priceStr) {
  if (!priceStr && priceStr !== 0) return null;
  var str = priceStr.toString().trim();

  // European format: "177,00", "EUR 177,00", "1.234,56", "177,00 €"
  // Comma + exactly 2 digits, followed by non-digit (or end of string)
  var euroMatch = str.match(/([\d.]+),(\d{2})(?!\d)/);
  if (euroMatch) {
    var whole = euroMatch[1].replace(/\./g, ''); // Remove dot thousands separators
    return parseFloat(whole + '.' + euroMatch[2]);
  }

  // US format: "1,234.56", "$1234.56", "177.00"
  var usMatch = str.match(/[\d,]+\.\d{2}(?!\d)/);
  if (usMatch) {
    return parseFloat(usMatch[0].replace(/,/g, ''));
  }

  // Plain integer or number without decimals
  var simpleMatch = str.match(/[\d,]+(?!\d)/);
  if (simpleMatch) {
    return parseFloat(simpleMatch[0].replace(/,/g, ''));
  }

  return null;
}

function extractCurrency(priceStr, country) {
  const value = String(priceStr || '').toUpperCase();
  // Explicit currency symbols/codes take precedence over a bare dollar sign.
  if (/\bCAD\b|CA\$|C\$/.test(value)) return 'CAD';
  if (/\bUSD\b|US\$/.test(value)) return 'USD';
  if (/\bAUD\b|AU\$|A\$/.test(value)) return 'AUD';
  if (/\bBRL\b|R\$/.test(value)) return 'BRL';
  if (/\bSGD\b|S\$/.test(value)) return 'SGD';
  if (/\bMXN\b|MX\$/.test(value)) return 'MXN';
  if (value.includes('$')) return ({ca:'CAD',au:'AUD',sg:'SGD',mx:'MXN',br:'BRL'}[country] || 'USD');
  if (value.includes('£') || /\bGBP\b/.test(value)) return 'GBP';
  if (value.includes('€') || /\bEUR\b/.test(value)) return 'EUR';
  if (value.includes('¥') || value.includes('￥') || /\bJPY\b/.test(value)) return 'JPY';
  if (value.includes('₹') || /\bINR\b/.test(value)) return 'INR';
  if (/\bAED\b|د\.إ/.test(value)) return 'AED';
  if (/\bSAR\b|ر\.س/.test(value)) return 'SAR';
  if (/\bPLN\b|ZŁ/.test(value)) return 'PLN';
  if (/\bSEK\b/.test(value) || (country==='se' && /\bKR\b/.test(value))) return 'SEK';
  if (/\bTRY\b|₺/.test(value)) return 'TRY';
  return ({us:'USD',uk:'GBP',ca:'CAD',au:'AUD',de:'EUR',fr:'EUR',it:'EUR',es:'EUR',nl:'EUR',br:'BRL',in:'INR',jp:'JPY',ae:'AED',sa:'SAR',sg:'SGD',se:'SEK',pl:'PLN',mx:'MXN',tr:'TRY'}[country] || 'USD');
}

// Use only trusted image patterns returned in Google Shopping's existing source_icon field.
// In particular, never expose an API key, an arbitrary URL or non-image data.
function safeMerchantIcon(value) {
  if (typeof value !== 'string' || value.length > 24000) return null;
  try {
    var u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port || u.hash) return null;
    if (u.hostname === 'serpapi.com' && !u.search) {
      if (/^\/searches\/[a-f0-9]{24}\/images\/[a-f0-9]{32,256}\.(?:png|webp|jpe?g|gif)$/i.test(u.pathname)) return u.href;
      var match = u.pathname.match(/^\/images\/i\/([A-Za-z0-9_-]{16,22000})\.png$/);
      if (match) {
        var png = Buffer.from(match[1], 'base64url');
        if (png.length < 33 || png.length > 16384 || png.subarray(0,8).toString('hex') !== '89504e470d0a1a0a' ||
            png.readUInt32BE(8) !== 13 || png.subarray(12,16).toString('ascii') !== 'IHDR') return null;
        var w = png.readUInt32BE(16), h = png.readUInt32BE(20);
        if (!w || !h || w > 256 || h > 256) return null;
        return 'data:image/png;base64,' + png.toString('base64');
      }
    }
    if (/^encrypted-tbn[0-3]\.gstatic\.com$/.test(u.hostname) && u.pathname === '/favicon-tbn' &&
        [...u.searchParams.keys()].length === 1 &&
        /^tbn:[A-Za-z0-9_-]{8,300}$/.test(u.searchParams.get('q') || '')) return u.href;
  } catch (e) {}
  return null;
}

function extractDomain(url) {
  try {
    if (!url || url === '#') return null;
    var u = new URL(url);
    return u.hostname.replace(/^www\./, '');
  } catch (e) {
    return null;
  }
}

async function searchByImage(imageUrl, options) {
  try {
    var params = {
      engine: 'google_lens',
      url: imageUrl,
      api_key: process.env.SERPAPI_KEY
    };

    var response = await new Promise((resolve, reject) => {
      getJson(params, (json) => {
        if (json.error) {
          reject(new Error(json.error));
        } else {
          resolve(json);
        }
      });
    });

    var productName = extractProductNameFromLens(response);
    if (!productName) {
      return { recognized: false, message: 'Could not identify the product in your photo. Try typing the product name.' };
    }

    var results = await search(productName, options);
    return { recognized: true, query: productName, results: results };
  } catch (error) {
    console.error('Image search service error:', error);
    return { recognized: false, message: 'Photo analysis failed. Please type the product name instead.' };
  }
}

function extractProductNameFromLens(response) {
  if (!response.visual_matches || !Array.isArray(response.visual_matches) || response.visual_matches.length === 0) {
    return null;
  }

  var skipPhrases = ['view on', 'visit', 'site', 'similar', 'images', 'click here', 'shop now', 'buy now', 'learn more'];
  var bestTitle = null;
  var bestScore = 0;

  for (var i = 0; i < Math.min(response.visual_matches.length, 8); i++) {
    var match = response.visual_matches[i];
    var title = match.title;
    if (!title || title.length < 3) continue;

    var lower = title.toLowerCase();
    var skip = false;
    for (var j = 0; j < skipPhrases.length; j++) {
      if (lower.includes(skipPhrases[j])) { skip = true; break; }
    }
    if (skip) continue;

    var words = title.split(/\s+/).length;
    var score = words * 2;
    if (/\d/.test(title)) score += 3;
    if (title.length > 10 && title.length < 120) score += 2;
    if (match.source && match.source.length > 2) score += 1;

    if (score > bestScore) {
      bestScore = score;
      bestTitle = title;
    }
  }

  return bestTitle;
}

// Home discovery retains real title/image previews separately from the ten-minute price lifetime.
// Preview retention never extends the search cache or the price lifetime.
// Automatic seed is limited to six queries per market per UTC day and twelve
// across the process by default. A regular user search is unaffected. There is
// no background polling. Refresh in the browser only reorders current cards.
const HomeCatalog=require('./home-catalog');
const homePending=new Map();
const homePreviews=new Map();
const HOME_PREVIEW_TTL_MS=7*24*60*60*1000;
function homeKey(item,country){return country+":"+item.key;}
let homeDay='',homeUsed=0,homeSeeded=new Set();
function homeAllowance(){
  const raw=process.env.PRICEENGINE_HOME_DAILY_SEARCH_LIMIT;
  if(raw===undefined||raw==='')return 12;
  const n=Number(raw);return Number.isInteger(n)&&n>=0?Math.min(n,24):0;
}
function selectHomeOffer(item,country,offers){
  const eligible=offers.filter(p=>
    p && p.currency===Offers.markets[country] && p.payment_type==='listed' &&
    p.condition!=='parts' && p.stock!=='out' && !p.amazon_cross_market && !p.amazon_search_fallback &&
    Number.isFinite(p.price) && p.price>0 && (p.direct_offer_url===true || (p.provider==='ebay' && isDirectEbayItemUrl(p.product_url))) &&
    typeof p.title==='string' && item.match.test(p.title) && (!item.exclude||!item.exclude.test(p.title)) &&
    typeof p.image==='string' && /^https:\/\//i.test(p.image) &&
    Number.isFinite(Date.parse(p.checked_at)) && Date.now()-Date.parse(p.checked_at)<=CACHE_TTL_MS &&
    Date.parse(p.checked_at)<=Date.now()
  );
  // Show an actual retrieved offer, rather than claiming the cheapest across
  // different models/variants. Normal comparison starts when the card is tapped.
  eligible.sort((a,b)=>Offers.compare(a,b,'relevance',country));
  const p=eligible[0];
  return p?{key:item.key,title:p.title,price:p.price,currency:p.currency,image:p.image,
    retailer:String(p.source||''),condition:p.condition,checked_at:p.checked_at}:null;
}
function rememberHomeOffer(query,options,offers){
  const country=options.country||'US';
  if(!Object.hasOwn(SUPPORTED_COUNTRIES,country)||options.minPrice!=null||options.maxPrice!=null)return;
  const normalized=String(query).trim().toLowerCase().replace(/\s+/g,' ');
  const item=HomeCatalog.find(x=>x.query.toLowerCase()===normalized);
  if(!item)return;
  const offer=selectHomeOffer(item,country,offers);
  if(offer)homePreviews.set(homeKey(item,country),offer);
}
function cachedHomeOffer(item,country){
  const key=homeKey(item,country);
  const cached=getCached(getCacheKey(item.query,{country,limit:100}))||[];
  const candidate=selectHomeOffer(item,country,cached);
  const previous=homePreviews.get(key);
  if(candidate&&(!previous||Date.parse(candidate.checked_at)>=Date.parse(previous.checked_at)))homePreviews.set(key,candidate);
  const offer=homePreviews.get(key);
  if(!offer)return null;
  const age=Date.now()-Date.parse(offer.checked_at);
  if(!Number.isFinite(age)||age<0||age>=HOME_PREVIEW_TTL_MS){homePreviews.delete(key);return null;}
  if(age<CACHE_TTL_MS)return {...offer};
  // Never send an expired price, retailer or condition in a preview.
  return {key:item.key,title:offer.title,currency:offer.currency,image:offer.image,checked_at:offer.checked_at,preview_only:true,price:null};
}
function homeSnapshot(country){
  return HomeCatalog.map(item=>cachedHomeOffer(item,country)).filter(Boolean);
}
async function getHomeFeed(country){
  if(!Object.hasOwn(SUPPORTED_COUNTRIES,country))return [];
  const day=new Date().toISOString().slice(0,10);
  if(day!==homeDay){homeDay=day;homeUsed=0;homeSeeded=new Set();}
  if(homePending.has(country)){await homePending.get(country);return homeSnapshot(country);}
  if(!homeSeeded.has(country)){
    homeSeeded.add(country);
    const slots=Math.min(6,Math.max(0,homeAllowance()-homeUsed));
    if(slots>0 && process.env.SERPAPI_KEY){
      // Skip already cached and in-flight queries; reserve budget before starting.
      const candidates=HomeCatalog.filter(item=>{
        const k=getCacheKey(item.query,{country,limit:100});
        const preview=cachedHomeOffer(item,country);
        return !getCached(k)&&!pendingSearches.has(k)&&(!preview||preview.preview_only);
      }).sort((a,b)=>Number(homePreviews.has(homeKey(a,country)))-Number(homePreviews.has(homeKey(b,country)))).slice(0,slots);
      homeUsed+=candidates.length;
      const job=Promise.allSettled(candidates.map(item=>search(item.query,{country,limit:100,sort:'relevance'})));
      homePending.set(country,job);
      try{await job;}finally{homePending.delete(country);}
    }
  }
  return homeSnapshot(country);
}

module.exports = { search, searchByImage, getHomeFeed };
