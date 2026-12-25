// Observations mensuelles publiées après la copie historique du site (MPOB, SEA India, NOPA, douanes chinoises, EIA,
// Banque mondiale) et cotations FOB publiques sans flux quotidien. Elles arrivent par fundamentals-feed.json :
// la version la plus récente entre la branche news-live et la copie intégrée au site est appliquée aux séries existantes.
const MONTH=/^\d{4}-(0[1-9]|1[0-2])$/,DAY=/^\d{4}-\d{2}-\d{2}$/;
const BU_TO_MT=.0272155422,LB_TO_MT=.00045359237;
// Bornes de vraisemblance de chaque grandeur, dans l’unité du flux.
const FIELDS={
  mpob:{stocks:[5e5,6e6],production:[5e5,3e6],exports:[3e5,3e6]},
  india:{palm:[5e4,2e6],sun:[1e4,1e6],soy:[1e4,1.2e6]},
  nopa:{crushMbu:[100,350],stocksMlb:[500,4000]},
  china:{soybeans:[.5,25]},
  eia:{soybean:[200,4000],canola:[20,2000]},
};
const NULLABLE=new Set(['canola']);
const WB_BOUNDS={'wb-sbo':[300,4000],'wb-palm':[300,3000],'wb-pko':[300,5000],'wb-soy':[150,1200],'wb-sm':[120,1000],brent:[20,250],wti:[20,250]};
// Prix FOB officiels argentins (USD/t) repris d’une republication quand le serveur du ministère ne répond pas.
const AR_FOB={arSoyOil:[400,3000],arSunOil:[400,3500],arSoyMeal:[120,900],arSoySeed:[180,1000],arSunMeal:[60,700],arSunSeed:[200,1400]};
const inside=(v,[min,max])=>Number.isFinite(v)&&v>=min&&v<=max;

export function checkFundamentals(feed,{today}={}){
  const errors=[];
  if(!feed||feed.schema!==1||typeof feed.updatedAt!=='string')return ['Format inattendu : « schema » et « updatedAt » obligatoires.'];
  const common=(row,where,date)=>{
    if(typeof row.url!=='string'||!row.url.startsWith('https://'))errors.push(where+' : lien https:// obligatoire');
    if(!DAY.test(date??''))errors.push(where+' : date de publication invalide');
    else if(today&&date>today)errors.push(where+' : date future '+date);
  };
  for(const [block,fields] of Object.entries(FIELDS)){
    const seen=new Set();
    for(const row of feed[block]??[]){
      const where=block+' '+(row?.month??'?');
      if(!MONTH.test(row?.month??'')){errors.push(where+' : mois invalide');continue;}
      if(seen.has(row.month))errors.push(where+' : mois en double');
      seen.add(row.month);
      if(typeof row.source!=='string'||!row.source)errors.push(where+' : source manquante');
      common(row,where,row.published);
      for(const [key,bounds] of Object.entries(fields)){
        if(row[key]===null&&NULLABLE.has(key))continue;
        if(!inside(row[key],bounds))errors.push(where+' : '+key+' hors bornes ('+bounds.join('–')+')');
      }
    }
  }
  for(const row of feed.worldBank??[]){
    const where='worldBank '+(row?.month??'?');
    if(!MONTH.test(row?.month??'')){errors.push(where+' : mois invalide');continue;}
    common(row,where,row.published);
    for(const [id,value] of Object.entries(row.values??{}))if(!WB_BOUNDS[id]||!inside(value,WB_BOUNDS[id]))errors.push(where+' : '+id+' inconnu ou hors bornes');
  }
  for(const row of feed.fob??[]){
    const where='fob '+(row?.route??'?');
    common(row,where,row?.date);
    if(!row?.route||!row?.product||!row?.source||!row?.basis)errors.push(where+' : route, produit, base et source obligatoires');
    if(!inside(row?.low,[300,3500])||!inside(row?.high,[300,3500])||row.high<row.low)errors.push(where+' : prix invalide');
  }
  for(const row of feed.arFob??[]){
    const where='arFob '+(row?.series??'?')+' '+(row?.date??'?');
    common(row,where,row?.date);
    if(!AR_FOB[row?.series]||!inside(row.value,AR_FOB[row.series]))errors.push(where+' : série inconnue ou prix hors bornes');
  }
  return errors;
}
export const latestFundamentals=(feeds,options)=>feeds.filter(feed=>feed&&!checkFundamentals(feed,options).length)
  .sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))[0]??null;

function upsert(rows,row){
  const index=rows.findIndex(r=>r[0]===row[0]);
  if(index>=0)rows[index]=row;else rows.push(row);
  rows.sort((a,b)=>a[0].localeCompare(b[0]));
}
function setYear(list,month,value){
  const [year,m]=month.split('-');
  let entry=list.find(item=>String(item.year)===year);
  if(!entry){entry={year,volumes:Array(12).fill(null)};list.push(entry);list.sort((a,b)=>String(a.year).localeCompare(String(b.year)));}
  entry.volumes[Number(m)-1]=value;
}
// Complète sur place les séries déjà chargées par le site. Sans effet si la même version est appliquée deux fois.
export function applyFundamentals(feed,{mpobHistory,seaHistory,nopaHistory,chinaSoybeanImports,biofuelNativeSeries,biofuelSeries,seedPrices,spreadPrices,liveRows}){
  // Secours : seulement aux dates que la source officielle n’a pas fournies.
  for(const r of feed.arFob??[])for(const target of [spreadPrices,liveRows]){
    const rows=target?.[r.series];
    if(rows&&!rows.some(row=>row[0]===r.date))upsert(rows,[r.date,r.value,r.url]);
  }
  for(const r of feed.mpob??[])upsert(mpobHistory,[r.month,r.stocks,r.production,r.exports]);
  for(const r of feed.india??[])upsert(seaHistory,[r.month,r.palm,r.sun,r.soy]);
  for(const r of feed.nopa??[])nopaHistory.set(r.month,{crush:r.crushMbu*BU_TO_MT,stocks:r.stocksMlb*LB_TO_MT,source:[r.source,r.url]});
  for(const r of feed.china??[])setYear(chinaSoybeanImports,r.month,r.soybeans);
  for(const r of feed.eia??[])for(const oil of ['soybean','canola']){
    if(!Number.isFinite(r[oil]))continue;
    const [year,m]=r.month.split('-');
    (biofuelNativeSeries[oil][year]??=Array(12).fill(null))[Number(m)-1]=r[oil];
    setYear(biofuelSeries[oil],r.month,r[oil]*LB_TO_MT);
  }
  for(const r of feed.worldBank??[])for(const [id,value] of Object.entries(r.values??{})){
    const series=seedPrices[id];
    if(!series)continue;
    series.values[r.month]=value;
    (series.pointSources??={})[r.month]=r.url;
  }
}
