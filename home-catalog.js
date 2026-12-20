/* Shared discovery catalogue. Queries are suggestions, never invented listings. */
(function(root,factory){
  const catalog=factory();
  if(typeof module==='object'&&module.exports)module.exports=catalog;
  else root.PriceEngineHomeCatalog=catalog;
})(typeof globalThis==='undefined'?this:globalThis,function(){
  return [
    {key:'laptops',category:'Computing',name:'HP EliteBook laptops',query:'HP laptop',icon:'fa-laptop',color:'#2563eb',match:/\bHP\b.*\b(?:laptop|elitebook|probook|pavilion|notebook)\b|\b(?:laptop|elitebook|probook|pavilion|notebook)\b.*\bHP\b/i,exclude:/\b(?:case|charger|adapter|battery|keyboard|screen replacement|hinge)\b/i},
    {key:'trainers',category:'Fashion',name:'Nike Air Max trainers',query:'Nike Air Max shoes',icon:'fa-shoe-prints',color:'#9333ea',match:/\bNike\b.*\bAir Max\b/i},
    {key:'vacuum',category:'Home & Garden',name:'Dyson V8 vacuum cleaner',query:'Dyson V8 vacuum cleaner',icon:'fa-home',color:'#15803d',match:/\bDyson\b.*\bV8\b/i,exclude:/\b(?:filter|battery|attachment|charger|replacement|brush head|spare)\b/i},
    {key:'airfryer',category:'Kitchen',name:'Ninja Dual Zone air fryer',query:'Ninja Dual Zone air fryer',icon:'fa-utensils',color:'#0f766e',match:/\bNinja\b.*\b(?:air fryer|airfryer|dual zone|dualzone)\b/i,exclude:/\b(?:liner|accessory|rack|replacement|basket only)\b/i},
    {key:'fitness',category:'Sports & Fitness',name:'Adjustable dumbbells',query:'Adjustable dumbbells',icon:'fa-dumbbell',color:'#c2410c',match:/\badjustable\b.*\bdumbbells?\b|\bdumbbells?\b.*\badjustable\b/i},
    {key:'drill',category:'DIY & Tools',name:'DeWalt cordless drill',query:'DeWalt cordless drill',icon:'fa-tools',color:'#a16207',match:/\bDeWalt\b.*\bdrill\b/i,exclude:/\b(?:drill bits?|chuck only|replacement motor)\b/i},
    {key:'tv',category:'Electronics',name:'Samsung 55-inch smart TV',query:'Samsung 55 inch smart TV',icon:'fa-tv',color:'#2563eb',match:/\bSamsung\b.*\b55\b/i,exclude:/\b(?:stand|wall mount|remote control|replacement screen)\b/i},
    {key:'toys',category:'Toys',name:'LEGO Star Wars sets',query:'LEGO Star Wars set',icon:'fa-puzzle-piece',color:'#b45309',match:/\bLEGO\b.*\bStar Wars\b/i,exclude:/\b(?:instructions only|box only|sticker sheet)\b/i},
    {key:'beauty',category:'Beauty',name:'MAC lipstick sets',query:'MAC lipstick set',icon:'fa-magic',color:'#be185d',match:/\bMAC\b.*\blipstick\b/i},
    {key:'auto',category:'Auto',name:'Bosch car brake pads',query:'Bosch car brake pads',icon:'fa-car',color:'#334155',match:/\bBosch\b.*\bbrake pads?\b/i},
    {key:'books',category:'Books',name:'Brimstone hardcover books',query:'Brimstone hardcover book',icon:'fa-book',color:'#4338ca',match:/\bBrimstone\b/i},
    {key:'health',category:'Health',name:'Digital blood pressure monitors',query:'Digital blood pressure monitor',icon:'fa-heartbeat',color:'#b91c1c',match:/\bblood pressure\b/i,exclude:/\b(?:cuff only|replacement cuff|adapter)\b/i},
    {key:'phones',category:'Mobile phones',name:'Apple iPhone 15',query:'Apple iPhone 15',icon:'fa-mobile-alt',color:'#0e7490',match:/\biPhone\s*15\b/i,exclude:/\b(?:case|cover|screen protector|charger|replacement|parts only)\b/i}
  ];
});
