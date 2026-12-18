const { getJson } = require('serpapi');
const affiliateService = require('./affiliateService');
const crypto = require('crypto');

// === Search Cache ===
// Caches SerpAPI results for 10 minutes to save API credits
var searchCache = {};
var CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

function getCacheKey(query, options) {
  return JSON.stringify({
    q: query.toLowerCase().trim(),
    c: options.country || 'US',
    s: options.sort || 'relevance',
    min: options.minPrice || '',
    max: options.maxPrice || '',
    l: options.limit || 60
  });
}

function getCached(key) {
  var entry = searchCache[key];
  if (!entry) return null;
  if (Date.now() - entry.time > CACHE_TTL_MS) {
    delete searchCache[key];
    return null;
  }
  return entry.data;
}

function setCached(key, data) {
  searchCache[key] = { time: Date.now(), data: data };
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

async function search(query, options) {
  try {
    var countryConfig = SUPPORTED_COUNTRIES[options.country] || SUPPORTED_COUNTRIES['US'];
    var limit = options.limit || 60;
    var cacheKey = getCacheKey(query, options);

    // Check cache first (saves SerpAPI credits!)
    var cached = getCached(cacheKey);
    if (cached) {
      console.log('[CACHE HIT] Returning cached results for:', query);
      return cached;
    }

    // Search SerpAPI Google Shopping, eBay, AND AliExpress in parallel
    // Cap eBay at 10 so it doesn't overwhelm other sources
    var [googleResults, ebayResults, aliResults] = await Promise.allSettled([
      searchGoogleShopping(query, countryConfig, options, limit),
      searchEbay(query, countryConfig, options, 10),
      searchAliExpress(query, options, limit)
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

    // Sort by price if requested
    if (options.sort === 'price_asc') {
      products.sort((a, b) => (a.price || Infinity) - (b.price || Infinity));
    } else if (options.sort === 'price_desc') {
      products.sort((a, b) => (b.price || 0) - (a.price || 0));
    } else if (options.sort === 'rating') {
      products.sort((a, b) => (b.rating || 0) - (a.rating || 0));
    }
    // 'relevance' sort keeps original API order (no sorting)

    var result = products.slice(0, limit);

    // Cache successful results (10 min TTL)
    if (result.length > 0) {
      setCached(cacheKey, result);
      console.log('[CACHE SET] Cached', result.length, 'results for:', query);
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

      var stockStatus = 'unknown';
      if (item.in_stock !== undefined) stockStatus = item.in_stock ? 'in' : 'out';
      else if (item.availability && item.availability.toLowerCase().includes('out')) stockStatus = 'out';
      else if (item.availability && item.availability.toLowerCase().includes('in')) stockStatus = 'in';
      else if (item.availability && item.availability.toLowerCase().includes('low')) stockStatus = 'low';

      var product = {
        id: 'gshop_' + index + '_' + Date.now(),
        title: item.title || 'Unknown Product',
        description: item.snippet || item.description || '',
        price: parsePrice(item.price),
        currency: extractCurrency(item.price, countryConfig.gl) || 'USD',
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
        price: price,
        currency: currency,
        image: image,
        images: [image],
        product_url: itemUrl,
        source: 'eBay - ' + seller,
        rating: topRated ? 4.5 : null,
        reviews: null,
        stock: 'in',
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
        price: price,
        currency: currency,
        image: image,
        images: [image],
        product_url: productUrl,
        source: 'AliExpress',
        rating: rating,
        reviews: sales,
        stock: 'in',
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
  return 'USD';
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

module.exports = { search, searchByImage };
