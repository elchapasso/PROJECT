// Cotations quotidiennes du bandeau, des rapports et du simulateur. Elles reprennent les flux déjà contrôlés du site :
// contrats à terme (futures-live), prix FOB et fixings (prices-live), pétrole spot FRED (energy-news-live), dirham (futures-live).
const DAY=86_400_000;
export const STALE_DAYS=12;
export const validRows=rows=>Array.isArray(rows)?rows.filter(r=>Array.isArray(r)&&/^\d{4}-\d{2}-\d{2}$/.test(r[0])&&Number.isFinite(r[1])&&r[1]>0).sort((a,b)=>a[0].localeCompare(b[0])):[];

// BOPO du terminal : huile de soja Argentine moins huile de palme Indonésie, aux dates communes.
export function bopoRows(prices){
  const palm=new Map(validRows(prices.idPalmFob).map(r=>[r[0],r[1]]));
  return validRows(prices.arSoyOil).filter(([d])=>palm.has(d)).map(([d,v])=>[d,v-palm.get(d)]);
}
// [identifiant, libellé, unité, décimales, page ouverte au clic]
export const TICKS=[
  ['zl','Huile de soja · CBOT','¢/lb',2,'cbot-arg'],['arSoyOil','Huile de soja · FOB Argentine','USD/t',0,'rendu'],
  ['arSunOil','Tournesol · FOB Argentine','USD/t',0,'rendu'],['fcpo','Palme · FCPO','MYR/t',0,'palm'],
  ['idPalmFob','Palme · FOB Indonésie','USD/t',0,'rendu'],['bopo','BOPO · ARG − IDN','USD/t',0,'cross'],
  ['zs','Graines de soja · CBOT','¢/bu',2,'soy'],['zm','Tourteau de soja · CBOT','USD/st',1,'soy'],
  ['usdMad','USD/MAD','MAD',4,'change'],['eurMad','EUR/MAD','MAD',4,'change'],['eurUsd','EUR/USD · BCE','USD',4,'bce'],
  ['brent','Brent · spot','USD/b',2,'macro'],['wti','WTI · spot','USD/b',2,'macro'],
  ['gasoil','Gasoil · ICE','USD/t',2,'macro'],['ho','Heating Oil · NYMEX','USD/gal',4,'macro'],
];
export function buildTicks(rowsById,today){
  const limit=new Date(Date.parse(today+'T12:00:00Z')-STALE_DAYS*DAY).toISOString().slice(0,10);
  return TICKS.flatMap(([id,name,unit,digits,page])=>{
    const rows=(rowsById[id]??[]).filter(r=>r[0]<=today),last=rows.at(-1),previous=rows.at(-2);
    if(!last||last[0]<limit)return []; // une cotation périmée n’est jamais présentée comme un cours du jour
    // Un écart entre deux huiles se lit en valeur ; un prix se lit en variation relative.
    const change=!previous?null:id==='bopo'?last[1]-previous[1]:(last[1]/previous[1]-1)*100;
    return [{id,name,unit,digits,page,date:last[0],value:last[1],previousDate:previous?.[0]??null,change,absolute:id==='bopo'}];
  });
}

const LINKS={brent:['EIA via FRED','https://fred.stlouisfed.org/series/DCOILBRENTEU'],wti:['EIA via FRED','https://fred.stlouisfed.org/series/DCOILWTICO'],
  eurUsd:['BCE','https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html'],
  usdMad:['TradingView · FX_IDC','https://www.tradingview.com/symbols/USDMAD/']};
const NOTES={usdMad:'Cours de marché relevé chaque matin, hors fixing de Bank Al-Maghrib.',eurUsd:'Cours de référence quotidien de la BCE.',brent:'Prix spot quotidien, Europe.',wti:'Prix spot quotidien, Cushing.'};
// Anciennes clés de seedPrices → flux quotidien correspondant.
const REPLACED={
  bo:['zl','Huile de soja · CBOT (1re échéance)','¢/lb'],zs:['zs','Graines de soja · CBOT (1re échéance)','¢/bu'],sm:['zm','Tourteau de soja · CBOT (1re échéance)','USD/short ton'],
  'fcpo-jan27':['fcpo','Huile de palme · FCPO (1re échéance)','MYR/t'],
  'sbo-arg-official':['arSoyOil','Huile de soja Argentine · FOB officiel','USD/t'],go:['gasoil','Gasoil · ICE (1re échéance)','USD/t'],ho:['ho','Heating Oil · NYMEX (1re échéance)','USD/gal'],
  'fx-eur':['eurUsd','EUR/USD · Réf. BCE','USD/EUR'],'fx-mad':['usdMad','USD/MAD','MAD/USD'],
  'brent-daily':['brent','Brent · spot Europe','USD/b'],'wti-daily':['wti','WTI · spot Cushing','USD/b'],
};
const ADDED={
  'sfo-arg-fob':['arSunOil','Huile de tournesol Argentine · FOB officiel','USD/t','sfo','arg'],
  'palm-idn-fob':['idPalmFob','Huile de palme · FOB Indonésie (Belawan)','USD/t','palm','idn'],
  'palm-mys-fob':['myPalmFob','Huile de palme · FOB Malaisie (Port Klang)','USD/t','palm','mys'],
};
export function applyLiveQuotes(seedPrices,rowsById,spreadLegs){
  const put=(key,[id,name,unit,product,origin])=>{
    const rows=rowsById[id]??[];
    if(!rows.length)return;
    const base=seedPrices[key]??{},leg=spreadLegs[id];
    const [source,url]=LINKS[id]??[leg?.source,leg?.url];
    seedPrices[key]={name,unit,product:product??base.product,origin:origin??base.origin,grain:'day',source,url,
      definition:leg?.description??NOTES[id]??base.definition??'',values:Object.fromEntries(rows.map(r=>[r[0],r[1]]))};
  };
  for(const [key,spec] of Object.entries(REPLACED))put(key,spec);
  for(const [key,spec] of Object.entries(ADDED))put(key,spec);
}
