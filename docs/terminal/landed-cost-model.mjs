// Prix rendu Casablanca : FOB + fret + assurance = CIF, converti en dirhams, plus droit d’importation et frais de port.
export const OILS={sbo:'Huile de soja',sfo:'Huile de tournesol',palm:'Huile de palme'};
// leg : série FOB quotidienne du site ; sans leg, l’offre utilise une cotation publique datée ou un prix saisi.
export const OFFERS=[
  {id:'sbo-arg',oil:'sbo',origin:'Argentine',route:'arg',leg:'arSoyOil'},
  {id:'sfo-arg',oil:'sfo',origin:'Argentine',route:'arg',leg:'arSunOil'},
  {id:'sfo-ukr',oil:'sfo',origin:'Ukraine',route:'ukr'},
  {id:'sfo-rus',oil:'sfo',origin:'Russie',route:'rus'},
  {id:'sfo-bgr',oil:'sfo',origin:'Bulgarie',route:'bgr'},
  {id:'palm-idn',oil:'palm',origin:'Indonésie',route:'idn',leg:'idPalmFob'},
  {id:'palm-mys',oil:'palm',origin:'Malaisie',route:'mys',leg:'myPalmFob'},
  {id:'palm-col',oil:'palm',origin:'Colombie',route:'col'},
];
// [clé, libellé, unité, min, max, valeur par défaut]
export const PARAMS=[
  ['insurance','Assurance','% de la valeur CIF',0,3,.15],
  ['dutySbo','Droit d’importation · soja','% de la valeur CIF',0,100,0],
  ['dutySfo','Droit d’importation · tournesol','% de la valeur CIF',0,100,0],
  ['dutyPalm','Droit d’importation · palme','% de la valeur CIF',0,100,0],
  ['port','Port, déchargement et transit','MAD/t',0,5000,0],
];
export const landedDefaults=Object.fromEntries(PARAMS.map(([key,,,,,value])=>[key,value]));
const dutyKey={sbo:'dutySbo',sfo:'dutySfo',palm:'dutyPalm'};
export const OLD_QUOTE_DAYS=10;
export const ageDays=(date,today)=>Math.round((Date.parse(today+'T12:00:00Z')-Date.parse(date+'T12:00:00Z'))/86_400_000);

export function landedCost({oil,fob,freight,rate},params){
  if(![fob,freight].every(v=>Number.isFinite(v)&&v>=0)||!(fob>0))return null;
  const cfr=fob+freight;
  const cif=cfr/(1-params.insurance/100); // l’assurance est une part de la valeur CIF
  const result={fob,freight,insurance:cif-cfr,cif,cifMad:null,duty:null,port:params.port,landedMad:null};
  if(!(rate>0))return result;
  result.cifMad=cif*rate;
  result.duty=result.cifMad*params[dutyKey[oil]]/100;
  result.landedMad=result.cifMad+result.duty+params.port;
  return result;
}
// Classe les offres d’une même huile de la moins chère à la plus chère et donne l’écart avec la meilleure.
export function rankOffers(rows){
  const best={};
  for(const row of rows)if(row.cost&&(best[row.oil]===undefined||row.cost.cif<best[row.oil]))best[row.oil]=row.cost.cif;
  return rows.map(row=>({...row,gap:row.cost?row.cost.cif-best[row.oil]:null,best:!!row.cost&&row.cost.cif===best[row.oil]}))
    .sort((a,b)=>Object.keys(OILS).indexOf(a.oil)-Object.keys(OILS).indexOf(b.oil)||(a.cost?.cif??Infinity)-(b.cost?.cif??Infinity));
}
export function readLandedStore(raw){
  const store={params:{...landedDefaults},fob:{},freight:{},rate:null};
  let data;
  try{data=JSON.parse(raw||'null');}catch{return store;}
  if(!data||typeof data!=='object')return store;
  for(const [key,,,min,max] of PARAMS)if(Number.isFinite(data.params?.[key])&&data.params[key]>=min&&data.params[key]<=max)store.params[key]=data.params[key];
  for(const {id} of OFFERS){
    if(validPrice('fob',data.fob?.[id]))store.fob[id]=data.fob[id];
    if(validPrice('freight',data.freight?.[id]))store.freight[id]=data.freight[id];
  }
  if(validPrice('rate',data.rate))store.rate=data.rate;
  return store;
}
const LIMITS={fob:[100,5000],freight:[0,1000],rate:[5,20]};
export const validPrice=(kind,value)=>Number.isFinite(value)&&value>=LIMITS[kind][0]&&value<=LIMITS[kind][1];
export const priceLimits=kind=>LIMITS[kind];
