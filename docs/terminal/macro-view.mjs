// Rubrique « Macro & taux » : pages Fed · États-Unis, BCE · zone euro et Risque de change (EUR/USD, EUR/MAD, USD/MAD).
// Données : branche macro-live (FRED, BCE, Bank Al-Maghrib, workflow update-macro.yml) et branche futures-live
// (contrats Fed Funds, €STR et cours du dirham relevés sur TradingView, scripts/rates-runbook.md), avec copies intégrées.
import * as M from './macro-model.mjs?v=20261206-macro';

const RAW = 'https://raw.githubusercontent.com/elchapasso/PROJECT/';
const LIVE_MACRO = RAW+'macro-live/docs/terminal/live/macro-feed.json';
const LIVE_STATUS = RAW+'macro-live/docs/terminal/live/macro-status.json';
const LIVE_RATES = RAW+'futures-live/docs/terminal/live/rates-futures.json';
const BUNDLED_MACRO = new URL('./macro/macro-feed.json', import.meta.url).href;
const BUNDLED_RATES = new URL('./macro/rates-futures.json', import.meta.url).href;
const STORE = 'olea-macro-v1';
const CME = ['CME FedWatch','https://www.cmegroup.com/markets/interest-rates/cme-fedwatch-tool.html'];
const CME_METHOD = ['Méthode FedWatch (CME)','https://www.cmegroup.com/articles/2023/understanding-the-cme-group-fedwatch-tool-methodology.html'];
const TV = ['TradingView · CBOT, Eurex, FX_IDC','https://www.tradingview.com/symbols/CBOT-ZQ1!/'];

// ---------- État ----------
let feed = {series:{}};
let status = null;
let rates = {series:{}};
let loadState = 'loading';
let pending = null;
let lastRead = 0;
let rerender = () => {};
const defaults = () => ({
  fed:{rstar:1.2,a:.5,b:.5}, ecb:{rstar:.5,a:.5,b:.5,nairu:6.5},
  fx:{tons:6000,price:1150,days:60,currency:'USD',fedShock:0,ecbShock:0,horizon:90,beta:null},
});
function loadPrefs(){
  const base=defaults();
  try{
    const raw=JSON.parse(localStorage.getItem(STORE)||'null');
    if(raw&&typeof raw==='object')for(const k of Object.keys(base))if(raw[k]&&typeof raw[k]==='object')
      for(const [f,v] of Object.entries(raw[k]))if(f in base[k]&&(typeof v===typeof base[k][f]||base[k][f]===null))base[k][f]=v;
  }catch{}
  return base;
}
let prefs = loadPrefs();
const savePrefs = () => {try{localStorage.setItem(STORE,JSON.stringify(prefs));}catch{}};

async function readJSON(url,timeout=8000){
  try{
    const response=await fetch(url,{cache:'no-cache',signal:AbortSignal.timeout(timeout)});
    return response.ok?await response.json():null;
  }catch{return null;}
}
function mergeRates(base,live){
  const out={...base,series:{...base?.series}};
  if(!live?.series)return out;
  for(const [k,rows] of Object.entries(live.series)){
    const map=new Map((out.series[k]??[]).map(r=>[r[0],r[1]]));
    for(const [d,v] of rows)map.set(d,v);
    out.series[k]=[...map].sort((a,b)=>a[0].localeCompare(b[0]));
  }
  if((live.asOf??'')>=(out.asOf??''))Object.assign(out,{asOf:live.asOf,updatedAt:live.updatedAt,status:live.status});
  return out;
}
export function refreshMacro(force=false){
  if(pending)return pending;
  if(!force&&loadState!=='loading'&&Date.now()-lastRead<10*60*1000)return Promise.resolve();
  pending=(async()=>{
    const [liveMacro,bundledMacro,liveStatus,liveRates,bundledRates]=await Promise.all([
      readJSON(LIVE_MACRO,12000),readJSON(BUNDLED_MACRO),readJSON(LIVE_STATUS),readJSON(LIVE_RATES),readJSON(BUNDLED_RATES)]);
    const candidates=[liveMacro,bundledMacro].filter(f=>f?.series&&Object.keys(f.series).length);
    candidates.sort((a,b)=>(b.generatedAt??'').localeCompare(a.generatedAt??''));
    if(candidates[0])feed=candidates[0];
    status=liveStatus;
    rates=mergeRates(bundledRates??{series:{}},liveRates);
    loadState=candidates.length?(liveMacro?'live':'bundled'):'unavailable';
    lastRead=Date.now();
  })().finally(()=>{pending=null;rerender();});
  return pending;
}

// ---------- Accès aux données ----------
const S = key => feed.series?.[key]?.rows ?? [];
const meta = key => feed.series?.[key];
const R = sym => rates.series?.[sym] ?? [];
const today = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Casablanca'}).format(new Date());
const ym = rows => rows.map(([d,v])=>[d.slice(0,7),v]);
const toPoints = rows => rows.map(([date,value])=>({date,value}));
const ref = key => meta(key)?[meta(key).source+' · '+meta(key).id,meta(key).url]:null;
const refs = keys => keys.map(ref).filter(Boolean);
function rolling(rows,n){
  const out=[];let sum=0;
  for(let i=0;i<rows.length;i++){sum+=rows[i][1];if(i>=n)sum-=rows[i-n][1];if(i>=n-1)out.push([rows[i][0],sum/n]);}
  return out;
}
const yoy = key => M.pctChange(S(key),12);
const monthsAgo = (rows,n) => rows.length>n?rows[rows.length-1-n]:null;
function futuresPrices(prefix){
  const out={};
  for(const [sym,rows] of Object.entries(rates.series??{})){
    const c=M.parseContract(sym);
    if(c&&sym.startsWith(prefix)&&rows.length){const last=rows[rows.length-1];if(last[0]>=addDaysSafe(rates.asOf,-10))out[c.ym]=last[1];}
  }
  return out;
}
const addDaysSafe = (d,n) => d?M.addDays(d,n):'0000-01-01';
function priceAt(sym,date){return M.valueAt(R(sym),date);}

// ---------- Calculs partagés ----------
function fedModel(){
  const effrRow=M.last(S('usEffr'));
  const low=M.last(S('usTargetLow'))?.[1],high=M.last(S('usTargetHigh'))?.[1];
  const asOf=rates.asOf??today();
  const prices=futuresPrices('CBOT:ZQ');
  const meetings=M.FOMC_MEETINGS.filter(d=>d>=asOf);
  if(!effrRow||!Number.isFinite(low)||!Object.keys(prices).length)return null;
  const tree=M.meetingTree(M.fedPath({prices,meetings,effr:effrRow[1]}));
  const mid=(low+high)/2,spread=effrRow[1]-mid;
  return {tree,effr:effrRow,low,high,mid,spread,asOf,prices};
}
function ecbModel(){
  const dfrRow=M.last(S('eaDfr')),estr=S('eaEstr');
  const asOf=rates.asOf??today();
  const futures=Object.entries(futuresPrices('EUREX:FST3')).map(([month,price])=>({symbol:M.contractSymbol('FST3',month),ym:month,price}));
  if(!dfrRow||!estr.length||!futures.length)return null;
  const dfr=S('eaDfr'),recent=estr.slice(-20);
  const spread=recent.reduce((s,[d,v])=>s+v-(M.valueAt(dfr,d)??dfrRow[1]),0)/recent.length;
  const solved=M.ecbPath({futures,meetings:M.ECB_MEETINGS,dfr:dfrRow[1],spread,asOf,estr});
  return {...solved,tree:M.meetingTree(solved.meetings),dfr:dfrRow,spread,asOf,mro:M.last(S('eaMro')),mlf:M.last(S('eaMlf')),estr:M.last(estr)};
}
// Taux moyen attendu sur un horizon (jours) à partir d’une trajectoire de réunions [{date|effective, end}].
function expectedRate(path,startRate,days,{effectiveKey='date',lag=1,offset=0}={}){
  const t0=today(),t1=M.addDays(t0,days);
  const steps=[{from:t0,rate:startRate},...path.map(m=>({from:M.addDays(m[effectiveKey],lag),rate:m.end+offset}))].filter((s,i)=>i===0||s.from>t0);
  return M.pathAverage(steps,t0,t1);
}

// ---------- Mise en forme ----------
const formats={};
const nf=(v,d)=>(formats[d]??=new Intl.NumberFormat('fr-FR',{minimumFractionDigits:d,maximumFractionDigits:d})).format(v).replace('-','−');
function fmt(ui,v,d=2,unit=''){return Number.isFinite(v)?nf(v,d)+(unit?' '+unit:''):'—';}
function bp(ui,v){if(!Number.isFinite(v))return '—';const r=Math.round(v*100);return (r>0?'+':r<0?'−':'')+nf(Math.abs(r),0)+' pb';}
function signedPct(v,d=2){return Number.isFinite(v)?(v>0?'+':v<0?'−':'')+nf(Math.abs(v),d)+' %':'—';}
function pctCell(ui,p){return Number.isFinite(p)?nf(M.pct(p),1)+' %':'—';}
const dayLabel = d => d?new Intl.DateTimeFormat('fr-FR',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(d+'T12:00:00Z')):'—';
const monthLabel = d => d?new Intl.DateTimeFormat('fr-FR',{month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(d.slice(0,7)+'-01T12:00:00Z')):'—';
const freqDate = (key,d) => ['m','q','a'].includes(meta(key)?.freq)?monthLabel(d):dayLabel(d);
const SIGNALS = {up:['↑','Pousse à des taux plus hauts','mc-up'],down:['↓','Pousse à des taux plus bas','mc-down'],flat:['→','Neutre','mc-flat']};
function signal(ui,kind){const [arrow,text,klass]=SIGNALS[kind]??SIGNALS.flat;return '<span class="mc-signal '+klass+'" title="'+ui.e(text)+'">'+arrow+' '+ui.e(text)+'</span>';}
const rule = (v,up,down) => !Number.isFinite(v)?'flat':v>up?'up':v<down?'down':'flat';
function kpi(ui,label,value,detail='',lead=false){
  return '<article class="mc-kpi'+(lead?' lead':'')+'"><span>'+ui.e(label)+'</span><strong class="num">'+value+'</strong>'+(detail?'<small>'+detail+'</small>':'')+'</article>';
}
function statusLine(ui){
  if(loadState==='loading')return '<span class="dot"></span> Chargement des séries officielles et des contrats…';
  if(loadState==='unavailable')return 'Données momentanément indisponibles. Réessayez dans quelques minutes.';
  const checked=status?.checkedAt?new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short',timeZone:'Africa/Casablanca'}).format(new Date(status.checkedAt)):null;
  return '<span class="dot"></span> '+ui.e((loadState==='live'?'Séries officielles vérifiées le '+(checked??dayLabel(feed.generatedAt?.slice(0,10))):'Copie intégrée des séries officielles')+
    ' · contrats et dirham au '+dayLabel(rates.asOf));
}
function head(ui,eyebrow,title,description){
  return '<header class="mc-head"><div><span class="eyebrow">'+ui.e(eyebrow)+'</span><h1>'+ui.e(title)+'</h1><p>'+ui.e(description)+'</p></div>'+
    '<div class="mc-head-side"><p class="mc-status" role="status">'+statusLine(ui)+'</p><button type="button" class="button" data-macro-refresh>'+ui.icon('refresh')+' Relire les données</button></div></header>';
}
function lineChart(ui,lines,opts){
  const valid=lines.filter(l=>l.rows?.length);
  if(!valid.length)return ui.empty('Série non disponible pour le moment.');
  const start=valid.map(l=>l.rows[0][0]).sort()[0];
  return ui.chart(valid.map((l,i)=>({label:l.label,color:l.color??ui.colors[i%ui.colors.length],dashed:l.dashed,width:l.width,points:toPoints(l.rows)})),
    {height:210,quickRanges:true,...opts,startDate:opts.periodType==='month'?undefined:(opts.startDate??start)});
}
const chartPanel = (ui,title,note,body) => '<section class="panel mc-chart"><h3>'+ui.e(title)+'</h3>'+(note?'<p class="small">'+ui.e(note)+'</p>':'')+body+'</section>';
function indicatorTable(ui,rows){
  return '<div class="scroll"><table class="table mc-table"><thead><tr><th>Indicateur</th><th>Dernier</th><th>Période</th><th>Précédent</th><th>Il y a 1 an</th><th>Lecture pour la banque centrale</th><th>Source</th></tr></thead><tbody>'+
    rows.filter(Boolean).map(r=>'<tr><td><strong>'+ui.e(r.label)+'</strong>'+(r.note?'<small>'+ui.e(r.note)+'</small>':'')+'</td><td class="num">'+r.value+'</td><td>'+ui.e(r.period)+'</td><td class="num">'+r.previous+'</td><td class="num">'+r.yearAgo+'</td><td>'+signal(ui,r.signal)+'</td><td>'+(r.ref?ui.link(r.ref[1],r.ref[0]):'—')+'</td></tr>').join('')+
    '</tbody></table></div>';
}
// Ligne de tableau pour une série transformée (rows déjà calculées) ; lag = nombre d’observations pour « il y a 1 an ».
function indicatorRow(ui,{label,rows,key,digits=1,unit='',lag=12,signal:sig,note}){
  const last=M.last(rows),prev=rows.length>1?rows[rows.length-2]:null,year=monthsAgo(rows,lag);
  if(!last)return {label,value:'—',period:'Non disponible',previous:'—',yearAgo:'—',signal:'flat',ref:ref(key),note};
  return {label,note,value:fmt(ui,last[1],digits,unit),period:freqDate(key,last[0]),previous:fmt(ui,prev?.[1],digits,unit),yearAgo:fmt(ui,year?.[1],digits,unit),
    signal:typeof sig==='function'?sig(last[1]):sig??'flat',ref:ref(key)};
}

// ---------- Probabilités par réunion ----------
function oddsTable(ui,tree,{base,label,effective}){
  if(!tree?.length)return ui.empty('Contrats de taux non disponibles.');
  return '<div class="scroll"><table class="table mc-table mc-odds"><thead><tr><th>Réunion</th>'+(effective?'<th>En vigueur</th>':'')+'<th>'+ui.e(label)+' attendu après</th><th>Variation attendue</th><th>Hausse</th><th>Statu quo</th><th>Baisse</th><th>Issue la plus probable</th></tr></thead><tbody>'+
    tree.map(m=>{
      const o=M.moveOdds(m.move);
      const [k,p]=[...m.dist].sort((a,b)=>b[1]-a[1])[0];
      return '<tr><td><strong>'+dayLabel(m.date)+'</strong></td>'+(effective?'<td>'+dayLabel(m.effective)+'</td>':'')+'<td class="num">'+fmt(ui,m.end,3,'%')+'</td><td class="num">'+bp(ui,m.change)+'</td>'+
        '<td class="num mc-cell" style="--p:'+o.hike+'">'+pctCell(ui,o.hike)+'</td><td class="num mc-cell" style="--p:'+o.hold+'">'+pctCell(ui,o.hold)+'</td><td class="num mc-cell" style="--p:'+o.cut+'">'+pctCell(ui,o.cut)+'</td>'+
        '<td>'+ui.e(base(k))+' <span class="small">('+pctCell(ui,p)+')</span></td></tr>';
    }).join('')+'</tbody></table></div>';
}
function matrix(ui,tree,{levels,caption}){
  if(!tree?.length)return '';
  const keys=[...new Set(tree.flatMap(m=>[...m.dist].filter(([,p])=>p>=.005).map(([k])=>k)))].sort((a,b)=>a-b);
  return '<div class="scroll"><table class="table mc-table mc-matrix"><caption class="small">'+ui.e(caption)+'</caption><thead><tr><th>Réunion</th>'+keys.map(k=>'<th class="num">'+ui.e(levels(k))+'</th>').join('')+'</tr></thead><tbody>'+
    tree.map(m=>'<tr><td><strong>'+dayLabel(m.date)+'</strong></td>'+keys.map(k=>{const p=m.dist.get(k)??0;return '<td class="num mc-cell" style="--p:'+p+'">'+(p>=.0005?ui.num(M.pct(p),1):'')+'</td>';}).join('')+'</tr>').join('')+
    '</tbody></table></div>';
}
function moveDetail(ui,move){
  return Object.entries(move).sort((a,b)=>b[1]-a[1]).map(([k,p])=>(+k?(k>0?'+':'−')+Math.abs(k)*25+' pb':'statu quo')+' '+pctCell(ui,p)).join(' · ');
}
function reading(ui,html){return '<div class="mc-reading">'+html+'</div>';}

// ---------- Page Fed ----------
export function renderMacroFed(ui){
  const {e}=ui;
  const fed=fedModel();
  const corePce=yoy('usCorePce'),pce=yoy('usPce'),cpi=yoy('usCpi'),coreCpi=yoy('usCoreCpi');
  const core3=M.pctChange(S('usCorePce'),3,4),core6=M.pctChange(S('usCorePce'),6,2);
  const payrollChange=M.diff(S('usPayrolls')),payroll3=rolling(payrollChange,3);
  const wages=yoy('usWages'),claims4=rolling(S('usClaims'),4);
  const unrate=S('usUnrate'),nairu=S('usNairu');
  const next=fed?.tree?.[0];
  const odds=next?M.moveOdds(next.move):null;
  const nextLow=fed&&next?fed.low+Math.round(next.change/.25)*.25:null;
  const days=next?M.daysBetween(today(),next.date):null;
  const kpis='<div class="mc-kpis">'+
    kpi(ui,'Fourchette des fed funds',fed?M.rangeLabel(fed.low):'—','depuis le '+dayLabel(lastChange(S('usTargetLow'))),true)+
    kpi(ui,'Taux effectif (EFFR)',fmt(ui,fed?.effr?.[1],2,'%'),fed?dayLabel(fed.effr[0])+' · IORB '+fmt(ui,M.last(S('usIorb'))?.[1],2,'%'):'')+
    kpi(ui,'Prochaine réunion',next?dayLabel(next.date):'—',next?(days>0?'dans '+days+' jour'+(days>1?'s':''):days===0?'aujourd’hui':'')+' · annonce '+nyTwoPm(next.date)+' (Casablanca)':'')+
    kpi(ui,'Probabilité de hausse',odds?pctCell(ui,odds.hike):'—',next?moveDetail(ui,next.move):'contrats en attente')+
    kpi(ui,'PCE sous-jacent',fmt(ui,M.last(corePce)?.[1],1,'%'),M.last(corePce)?monthLabel(M.last(corePce)[0])+' · 3 mois annualisé '+fmt(ui,M.last(core3)?.[1],1,'%'):'')+
    kpi(ui,'Chômage',fmt(ui,M.last(unrate)?.[1],1,'%'),M.last(unrate)?monthLabel(M.last(unrate)[0])+' · NAIRU CBO '+fmt(ui,M.last(nairu)?.[1],1,'%'):'')+
    kpi(ui,'Treasury 2 ans',fmt(ui,M.last(S('us2y'))?.[1],2,'%'),M.last(S('us2y'))?dayLabel(M.last(S('us2y'))[0])+' · 10 ans '+fmt(ui,M.last(S('us10y'))?.[1],2,'%'):'')+
    '</div>';
  let lecture='';
  if(fed&&next){
    const end=fed.tree.find(m=>m.date.startsWith('2027-11'))??fed.tree.at(-1);
    const cum=end.end-fed.effr[1];
    lecture='<p>Les contrats Fed Funds donnent <strong>'+pctCell(ui,odds.hike)+'</strong> de probabilité de hausse le '+e(dayLabel(next.date))+
      ' (fourchette la plus probable : '+e(M.rangeLabel(nextLow))+'). D’ici le '+e(dayLabel(end.date))+', le marché attend un taux effectif de '+fmt(ui,end.end,2,'%')+
      ', soit '+bp(ui,cum)+' par rapport au taux actuel.</p>'+
      '<p>Inflation : PCE sous-jacent à '+fmt(ui,M.last(corePce)?.[1],1,'%')+' sur un an, '+fmt(ui,M.last(core3)?.[1],1,'%')+' en rythme annualisé sur 3 mois, pour une cible de 2 %. Emploi : chômage à '+
      fmt(ui,M.last(unrate)?.[1],1,'%')+', créations d’emplois de '+fmt(ui,M.last(payroll3)?.[1],0)+' k par mois en moyenne sur 3 mois.</p>';
  }
  const levels=k=>fed?M.rangeLabel(fed.low+k*.25):String(k);
  const sep=S('sepRate'),sepLr=M.last(S('sepRateLongRun'));
  const pathRows=fed?[[today(),fed.mid],...fed.tree.map(m=>[M.addDays(m.date,1),m.end-fed.spread])]:[];
  const lastMonth=fed?.tree?.at(-1)?.date.slice(0,7)??today().slice(0,7);
  const marketPath=monthsBetween(today().slice(0,7),lastMonth).map(m=>[m,M.valueAt(pathRows,m+'-28')??fed?.mid]).filter(r=>Number.isFinite(r[1]));
  const sepPoints=sep.map(([d,v])=>[d.slice(0,4)+'-12',v]).filter(([d])=>d>=today().slice(0,4)&&d<=(+lastMonth.slice(0,4)+1)+'-12');
  const axisEnd=sepPoints.at(-1)?.[0]??lastMonth;
  const history=['CBOT:ZQF2027','CBOT:ZQM2027','CBOT:ZQZ2027'].map((sym,i)=>({label:'Taux implicite '+['janv.','juin','déc.'][i]+' 2027',rows:R(sym).filter(r=>r[1]>80).map(([d,v])=>[d,100-v])}));
  const effrHistory=M.since(S('usEffr'),history[0].rows[0]?.[0]??'2026-03-01');
  const taylorIn={inflation:corePce,unemployment:unrate,nairu,rstar:prefs.fed.rstar,a:prefs.fed.a};
  const taylor93=M.since(M.taylorSeries({...taylorIn,b:.5}),'2015-01-01'),taylorBal=M.since(M.taylorSeries({...taylorIn,b:1}),'2015-01-01');
  const policy=monthlySteps(midRows(S('usTargetLow'),S('usTargetHigh')),'2015-01');
  const lastTaylor=M.last(taylor93),lastBal=M.last(taylorBal);

  const indicators=[
    indicatorRow(ui,{label:'PCE sous-jacent',note:'Mesure de référence de la Fed, cible 2 %',rows:corePce,key:'usCorePce',unit:'%',signal:v=>rule(v,2.6,2)}),
    indicatorRow(ui,{label:'PCE sous-jacent, 3 mois annualisé',rows:core3,key:'usCorePce',unit:'%',signal:v=>rule(v,3,2)}),
    indicatorRow(ui,{label:'PCE total',rows:pce,key:'usPce',unit:'%',signal:v=>rule(v,2.8,1.8)}),
    indicatorRow(ui,{label:'IPC sous-jacent',rows:coreCpi,key:'usCoreCpi',unit:'%',signal:v=>rule(v,3,2.3)}),
    indicatorRow(ui,{label:'IPC total',rows:cpi,key:'usCpi',unit:'%',signal:v=>rule(v,3,2)}),
    indicatorRow(ui,{label:'Taux de chômage',note:'Comparé au chômage non inflationniste du CBO',rows:unrate,key:'usUnrate',unit:'%',signal:v=>{const n=M.last(nairu)?.[1]??4.2;return v<n-.3?'up':v>n+.5?'down':'flat';}}),
    indicatorRow(ui,{label:'Créations d’emplois (moyenne 3 mois)',rows:payroll3,key:'usPayrolls',digits:0,unit:'k',signal:v=>rule(v,150,50)}),
    indicatorRow(ui,{label:'Salaire horaire moyen, sur un an',rows:wages,key:'usWages',unit:'%',signal:v=>rule(v,3.8,3)}),
    indicatorRow(ui,{label:'Offres d’emploi (JOLTS)',rows:S('usJolts'),key:'usJolts',digits:0,unit:'k',signal:v=>rule(v,8000,6500)}),
    indicatorRow(ui,{label:'Inscriptions au chômage (moyenne 4 semaines)',rows:claims4,key:'usClaims',digits:0,lag:52,signal:v=>v<220000?'up':v>280000?'down':'flat'}),
    indicatorRow(ui,{label:'Règle de Sahm',note:'0,5 point ou plus : signal de récession',rows:S('usSahm'),key:'usSahm',digits:2,unit:'pt',signal:v=>v>=.5?'down':'flat'}),
    indicatorRow(ui,{label:'PIB réel, trimestre annualisé',rows:S('usGdp'),key:'usGdp',unit:'%',lag:4,signal:v=>rule(v,2.5,1)}),
    indicatorRow(ui,{label:'Ventes au détail, sur un an',rows:yoy('usRetail'),key:'usRetail',unit:'%',signal:v=>rule(v,5,1.5)}),
    indicatorRow(ui,{label:'Inflation anticipée 5 ans dans 5 ans',rows:S('us5y5y'),key:'us5y5y',digits:2,unit:'%',lag:252,signal:v=>rule(v,2.6,2)}),
    indicatorRow(ui,{label:'Inflation attendue à 1 an (Michigan)',rows:S('usMichigan'),key:'usMichigan',unit:'%',signal:v=>rule(v,3.5,2.5)}),
    indicatorRow(ui,{label:'Conditions financières (NFCI)',note:'Négatif = plus souples que la moyenne',rows:S('usNfci'),key:'usNfci',digits:2,lag:52,signal:v=>v<-.3?'up':v>0?'down':'flat'}),
    indicatorRow(ui,{label:'Spread high yield',rows:S('usHighYield'),key:'usHighYield',digits:2,unit:'pt',lag:252,signal:v=>v<3.5?'up':v>5?'down':'flat'}),
    indicatorRow(ui,{label:'Taux réel 10 ans',rows:S('usReal10'),key:'usReal10',digits:2,unit:'%',lag:252,signal:'flat'}),
  ];
  const c=ui.colors;
  return '<div class="mc-page">'+head(ui,'Macro & taux · États-Unis','Fed · taux directeurs et anticipations','Ce que le marché anticipe pour chaque réunion du FOMC, les indicateurs que la Fed suit pour ses deux mandats (prix et emploi) et les règles de politique monétaire.')+
    kpis+(lecture?reading(ui,lecture):'')+
    ui.section('Probabilités implicites des décisions du FOMC','Recalcul de la méthode CME FedWatch à partir des contrats Fed Funds 30 jours (CBOT · ZQ).')+
    '<section class="panel">'+oddsTable(ui,fed?.tree,{base:levels,label:'Taux effectif'})+
    matrix(ui,fed?.tree,{levels,caption:'Probabilité (%) de chaque fourchette cible après chaque réunion, en cumulant les décisions précédentes.'})+
    '<p class="small mc-note">Contrats au '+e(dayLabel(rates.asOf))+' · point de départ : EFFR du '+e(dayLabel(fed?.effr?.[0]))+'. Le nouveau taux s’applique le lendemain de la décision ; la réunion d’octobre 2027, consacrée à la stratégie, n’a pas de décision. '+
    'Les résultats peuvent différer de quelques points de l’outil officiel (cours retenus, arrondis). '+ui.link(CME[1],'Comparer avec CME FedWatch')+' · '+ui.link(CME_METHOD[1],'Méthode')+' · '+ui.link(M.FOMC_SOURCE[1],'Calendrier du FOMC')+'</p></section>'+
    '<div class="mc-grid">'+
    chartPanel(ui,'Trajectoire attendue par le marché et projections du FOMC','Milieu de fourchette : marché (contrats ZQ) et médiane des projections du FOMC en fin d’année.',
      lineChart(ui,[{label:'Marché · milieu de fourchette attendu',rows:marketPath,color:c[0]},{label:'FOMC · médiane fin d’année',rows:sepPoints,color:c[2]},
        ...(sepLr?[{label:'FOMC · long terme ('+fmt(ui,sepLr[1],2,'%')+')',rows:monthsBetween(today().slice(0,7),axisEnd).map(m=>[m,sepLr[1]]),color:c[5],dashed:true}]:[])],
        {unit:'%',periodType:'month',quickRanges:false,label:'Trajectoire des fed funds',sourceLinks:[TV,...refs(['sepRate','sepRateLongRun'])]}))+
    chartPanel(ui,'Évolution des anticipations','Taux moyen implicite de trois échéances (100 − cours), face au taux effectif.',
      lineChart(ui,[...history,{label:'EFFR',rows:effrHistory,color:c[5]}],{unit:'%',periodType:'day',label:'Anticipations de fed funds',sourceLinks:[TV,ref('usEffr')]}))+
    '</div>'+
    ui.section('Tableau de bord du double mandat','Dernière publication de chaque indicateur suivi par la Fed. La lecture applique des repères indicatifs, à confronter aux communiqués du FOMC.')+
    '<section class="panel">'+indicatorTable(ui,indicators)+'</section>'+
    '<div class="mc-grid">'+
    chartPanel(ui,'Inflation','Glissement annuel. Cible de la Fed : 2 % sur le PCE.',lineChart(ui,[
      {label:'PCE sous-jacent',rows:ym(M.since(corePce,'2019-01-01'))},{label:'PCE',rows:ym(M.since(pce,'2019-01-01'))},
      {label:'IPC sous-jacent',rows:ym(M.since(coreCpi,'2019-01-01'))},{label:'Cible 2 %',rows:ym(M.since(corePce,'2019-01-01')).map(([d])=>[d,2]),color:c[5],dashed:true,width:1.5}],
      {unit:'%',periodType:'month',label:'Inflation américaine',sourceLinks:refs(['usCorePce','usPce','usCoreCpi'])}))+
    chartPanel(ui,'Rythme de l’inflation sous-jacente','PCE sous-jacent en rythme annualisé : signal plus rapide que le glissement annuel.',lineChart(ui,[
      {label:'3 mois annualisé',rows:ym(M.since(core3,'2021-01-01'))},{label:'6 mois annualisé',rows:ym(M.since(core6,'2021-01-01'))},{label:'Sur un an',rows:ym(M.since(corePce,'2021-01-01'))}],
      {unit:'%',periodType:'month',label:'Rythme de l’inflation',sourceLinks:refs(['usCorePce'])}))+
    chartPanel(ui,'Marché du travail','Chômage et chômage non inflationniste (CBO).',lineChart(ui,[
      {label:'Chômage',rows:ym(M.since(unrate,'2021-07-01'))},{label:'NAIRU (CBO)',rows:ym(M.since(nairu,'2021-07-01')),dashed:true}],
      {unit:'%',periodType:'month',label:'Chômage américain',sourceLinks:refs(['usUnrate','usNairu'])}))+
    chartPanel(ui,'Créations d’emplois','Variation mensuelle des emplois non agricoles et moyenne sur 3 mois (milliers).',lineChart(ui,[
      {label:'Variation mensuelle',rows:ym(M.since(payrollChange,'2022-01-01'))},{label:'Moyenne 3 mois',rows:ym(M.since(payroll3,'2022-01-01'))}],
      {unit:'k',periodType:'month',zeroLine:true,label:'Créations d’emplois',sourceLinks:refs(['usPayrolls'])}))+
    chartPanel(ui,'Anticipations d’inflation','Points morts du marché obligataire et enquête de l’université du Michigan.',lineChart(ui,[
      {label:'Point mort 5 ans',rows:M.thin(S('usBreakeven5'))},{label:'5 ans dans 5 ans',rows:M.thin(S('us5y5y'))}],
      {unit:'%',periodType:'day',label:'Anticipations d’inflation',sourceLinks:refs(['usBreakeven5','us5y5y'])}))+
    chartPanel(ui,'Courbe des taux','Treasuries 2 et 10 ans, taux effectif des fed funds.',lineChart(ui,[
      {label:'2 ans',rows:M.thin(S('us2y'))},{label:'10 ans',rows:M.thin(S('us10y'))},{label:'EFFR',rows:M.thin(S('usEffr'))}],
      {unit:'%',periodType:'day',label:'Taux américains',sourceLinks:refs(['us2y','us10y','usEffr'])}))+
    '</div>'+
    ui.section('Règles de Taylor','Taux directeur que suggéreraient l’inflation et le chômage. Paramètres modifiables, enregistrés dans ce navigateur.')+
    '<section class="panel"><form class="mc-form" data-macro-form="fed">'+
    field(ui,'fed.rstar','Taux neutre réel r*',prefs.fed.rstar,'%',-1,4,.1,'Médiane long terme du FOMC − 2 % = '+fmt(ui,(sepLr?.[1]??3)-2,2,'%'))+
    field(ui,'fed.a','Réaction à l’inflation',prefs.fed.a,'',0,2,.1,'Taylor (1993) : 0,5')+
    '</form>'+
    '<div class="mc-kpis mc-kpis-3">'+kpi(ui,'Taylor (1993)',fmt(ui,lastTaylor?.[1],2,'%'),lastTaylor?monthLabel(lastTaylor[0])+' · écart '+bp(ui,lastTaylor[1]-(fed?.mid??NaN)):'')+
    kpi(ui,'Approche équilibrée (chômage × 2)',fmt(ui,lastBal?.[1],2,'%'),lastBal?'écart '+bp(ui,lastBal[1]-(fed?.mid??NaN)):'')+
    kpi(ui,'Milieu de fourchette actuel',fmt(ui,fed?.mid,3,'%'),'écart positif = politique plus souple que la règle')+'</div>'+
    lineChart(ui,[{label:'Milieu de fourchette',rows:ym(policy)},{label:'Taylor (1993)',rows:ym(taylor93),dashed:true},{label:'Approche équilibrée',rows:ym(taylorBal),dashed:true}],
      {unit:'%',periodType:'month',label:'Règles de Taylor',sourceLinks:refs(['usCorePce','usUnrate','usNairu','usEffr'])})+
    '<p class="small mc-note">i = r* + π + a × (π − 2 %) + b × écart de production, avec π = PCE sous-jacent sur un an et écart de production ≈ −2 × (chômage − NAIRU du CBO) (loi d’Okun). Taylor (1993) : b = 0,5 ; approche équilibrée : b = 1.</p></section>'+
    sourcesPanel(ui,['usTargetLow','usEffr','usCorePce','usCpi','usUnrate','usPayrolls','usJolts','usClaims','usGdp','us5y5y','usMichigan','us2y','us10y','usNfci','usHighYield','sepRate'])+
    '</div>';
}
// Valeur d’un taux en escalier au 28 de chaque mois, de startYM au mois en cours : [[AAAA-MM-01, taux]].
function monthlySteps(rows,startYM){
  const out=[],end=today().slice(0,7);
  for(let m=startYM;m<=end;m=M.addMonths(m,1)){const v=M.valueAt(rows,m+'-28');if(v!==null)out.push([m+'-01',v]);}
  return out;
}
function lastChange(rows){
  for(let i=rows.length-1;i>0;i--)if(rows[i][1]!==rows[i-1][1])return rows[i][0];
  return rows[0]?.[0];
}
// Heure de Casablanca d’une annonce à 14 h à New York (heure d’hiver ou d’été américaine).
function nyTwoPm(date){
  const fmt=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',hourCycle:'h23'});
  const utc=['18','19'].map(h=>new Date(date+'T'+h+':00:00Z')).find(t=>fmt.format(t)==='14');
  return utc?new Intl.DateTimeFormat('fr-FR',{hour:'2-digit',minute:'2-digit',timeZone:'Africa/Casablanca'}).format(utc).replace(':',' h '):'';
}
function monthsBetween(a,b){const out=[];for(let m=a;m<=b;m=M.addMonths(m,1))out.push(m);return out;}
function midRows(low,high){
  const end=today();
  return M.stepsToDaily(low,end).map(([d,v])=>[d,(v+(M.valueAt(high,d)??v))/2]);
}
function field(ui,key,label,value,unit,min,max,step,help=''){
  return '<label class="mc-field"><span>'+ui.e(label)+'</span><span class="mc-input"><input type="number" inputmode="decimal" data-macro-pref="'+ui.e(key)+'" value="'+ui.e(value??'')+'" min="'+min+'" max="'+max+'" step="'+step+'">'+(unit?'<em>'+ui.e(unit)+'</em>':'')+'</span>'+(help?'<small>'+ui.e(help)+'</small>':'')+'</label>';
}
function sourcesPanel(ui,keys){
  const rows=keys.map(k=>meta(k)?[ui.e(meta(k).label),ui.link(meta(k).url,meta(k).source+' · '+meta(k).id),ui.e(freqDate(k,M.last(meta(k).rows)?.[0])),statusBadge(ui,k)]:null).filter(Boolean);
  return '<details class="panel mc-sources"><summary>Sources, fréquences et état des séries</summary><div class="scroll"><table class="table mc-table"><thead><tr><th>Série</th><th>Source officielle</th><th>Dernière observation</th><th>État</th></tr></thead><tbody>'+
    rows.map(r=>'<tr>'+r.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'+
    '<p class="small">Collecte automatique quatre fois par jour (workflow « Actualiser la macro et les taux ») ; contrats de taux et dirham relevés chaque matin sur TradingView. Aucune valeur n’est saisie à la main.</p></details>';
}
function statusBadge(ui,key){
  const s=status?.series?.[key]?.status;
  const label={ok:'À jour',stale:'Publication attendue',error:'Lecture en échec, dernière version conservée'}[s]??'—';
  return '<span class="badge '+(s==='ok'?'positive':s==='error'?'negative':'mixed')+'"><span class="dot"></span>'+ui.e(label)+'</span>';
}

// ---------- Page BCE ----------
export function renderMacroBce(ui){
  const {e}=ui;
  const ecb=ecbModel();
  const next=ecb?.tree?.[0],odds=next?M.moveOdds(next.move):null;
  const days=next?M.daysBetween(today(),next.date):null;
  const hicp=S('eaHicp'),core=S('eaCoreHicp'),services=S('eaServices'),energy=S('eaEnergy');
  const unemp=S('eaUnemployment');
  const levels=k=>ecb?(ecb.dfr[1]+k*.25).toFixed(2).replace('.',',')+' %':String(k);
  const kpis='<div class="mc-kpis">'+
    kpi(ui,'Taux de la facilité de dépôt',fmt(ui,ecb?.dfr?.[1],2,'%'),'MRO '+fmt(ui,ecb?.mro?.[1],2,'%')+' · prêt marginal '+fmt(ui,ecb?.mlf?.[1],2,'%'),true)+
    kpi(ui,'€STR',fmt(ui,ecb?.estr?.[1],3,'%'),ecb?dayLabel(ecb.estr[0])+' · écart au taux de dépôt '+bp(ui,ecb.spread):'')+
    kpi(ui,'Prochaine réunion',next?dayLabel(next.date):'—',next?(days>0?'dans '+days+' jour'+(days>1?'s':''):'aujourd’hui')+' · effet le '+dayLabel(next.effective):'')+
    kpi(ui,'Probabilité de hausse',odds?pctCell(ui,odds.hike):'—',next?moveDetail(ui,next.move):'contrats en attente')+
    kpi(ui,'IPCH',fmt(ui,M.last(hicp)?.[1],1,'%'),M.last(hicp)?monthLabel(M.last(hicp)[0])+' · sous-jacent '+fmt(ui,M.last(core)?.[1],1,'%'):'')+
    kpi(ui,'Chômage',fmt(ui,M.last(unemp)?.[1],1,'%'),M.last(unemp)?monthLabel(M.last(unemp)[0]):'')+
    kpi(ui,'Taux AAA 2 ans',fmt(ui,M.last(S('ea2y'))?.[1],2,'%'),M.last(S('ea2y'))?dayLabel(M.last(S('ea2y'))[0])+' · 10 ans '+fmt(ui,M.last(S('ea10y'))?.[1],2,'%'):'')+
    '</div>';
  let lecture='';
  if(ecb&&next){
    const end=ecb.tree.at(-1);
    lecture='<p>Les contrats €STR 3 mois donnent <strong>'+pctCell(ui,odds.hike)+'</strong> de probabilité de hausse le '+e(dayLabel(next.date))+'. Fin 2027, le taux de dépôt attendu est de '+
      fmt(ui,end.end,2,'%')+' ('+bp(ui,end.end-ecb.dfr[1])+' par rapport aux '+fmt(ui,ecb.dfr[1],2,'%')+' actuels).</p>'+
      '<p>Inflation : IPCH à '+fmt(ui,M.last(hicp)?.[1],1,'%')+' sur un an, '+fmt(ui,M.last(core)?.[1],1,'%')+' hors énergie et alimentation, services '+fmt(ui,M.last(services)?.[1],1,'%')+'. Chômage : '+fmt(ui,M.last(unemp)?.[1],1,'%')+'.</p>';
  }
  const pathRows=ecb?[[today(),ecb.dfr[1]],...ecb.tree.map(m=>[m.effective,m.end])]:[];
  const path=ecb?monthsBetween(today().slice(0,7),ecb.tree.at(-1)?.effective.slice(0,7)??today().slice(0,7)).map(m=>[m,M.valueAt(pathRows,m+'-28')??ecb.dfr[1]]):[];
  const contracts=(ecb?.fitted??[]).map(w=>[e(w.symbol),dayLabel(w.start)+' → '+dayLabel(w.end),fmt(ui,w.price,4),fmt(ui,w.quoted??w.rate,3,'%'),w.realized!==undefined?fmt(ui,w.rate,3,'%')+' <small>après fixings publiés</small>':'—',fmt(ui,w.model,3,'%')]);
  const history=['EUREX:FST3H2027','EUREX:FST3U2027','EUREX:FST3H2028'].map((sym,i)=>({label:'€STR implicite '+['mars – juin 2027','sept. – déc. 2027','mars – juin 2028'][i],rows:R(sym).filter(r=>r[1]>80).map(([d,v])=>[d,100-v])}));
  const estrHistory=M.since(S('eaEstr'),history[0].rows[0]?.[0]??'2026-03-01');
  const coreM=M.since(core,'2015-01-01');
  const taylorIn={inflation:coreM,unemployment:unemp,rstar:prefs.ecb.rstar,a:prefs.ecb.a,nairuDefault:prefs.ecb.nairu};
  const taylorLine=M.taylorSeries({...taylorIn,b:prefs.ecb.b});
  const dfrMonthly=monthlySteps(S('eaDfr'),'2015-01');
  const lastTaylor=M.last(taylorLine);
  const c=ui.colors;
  const indicators=[
    indicatorRow(ui,{label:'IPCH',note:'Cible de la BCE : 2 % à moyen terme',rows:hicp,key:'eaHicp',unit:'%',signal:v=>rule(v,2.5,1.7)}),
    indicatorRow(ui,{label:'IPCH hors énergie, alimentation, alcool et tabac',rows:core,key:'eaCoreHicp',unit:'%',signal:v=>rule(v,2.5,1.8)}),
    indicatorRow(ui,{label:'IPCH services',rows:services,key:'eaServices',unit:'%',signal:v=>rule(v,3.5,2.5)}),
    indicatorRow(ui,{label:'IPCH énergie',rows:energy,key:'eaEnergy',unit:'%',signal:v=>rule(v,5,-5)}),
    indicatorRow(ui,{label:'Taux de chômage',rows:unemp,key:'eaUnemployment',unit:'%',signal:v=>v<6.2?'up':v>7?'down':'flat'}),
    indicatorRow(ui,{label:'PIB réel, sur un an',rows:S('eaGdp'),key:'eaGdp',unit:'%',lag:4,signal:v=>rule(v,1.5,.5)}),
    indicatorRow(ui,{label:'Masse monétaire M3, sur un an',rows:S('eaM3'),key:'eaM3',unit:'%',signal:v=>rule(v,6,2)}),
    indicatorRow(ui,{label:'Crédit aux entreprises, sur un an',rows:S('eaLoansNfc'),key:'eaLoansNfc',unit:'%',signal:v=>rule(v,5,1)}),
    indicatorRow(ui,{label:'Inflation attendue à long terme (SPF)',note:'Enquête trimestrielle de la BCE auprès des prévisionnistes',rows:S('eaSpfLongTerm'),key:'eaSpfLongTerm',digits:2,unit:'%',lag:4,signal:v=>rule(v,2.2,1.8)}),
    indicatorRow(ui,{label:'Euribor 3 mois (moyenne mensuelle)',rows:S('eaEuribor3m'),key:'eaEuribor3m',digits:3,unit:'%',signal:'flat'}),
    indicatorRow(ui,{label:'Stress systémique (CISS)',note:'0 = calme ; au-delà de 0,3 : tensions',rows:S('eaCiss'),key:'eaCiss',digits:3,lag:255,signal:v=>v>.3?'down':'flat'}),
  ];
  const wages=S('eaWages');
  if(wages.length&&M.daysBetween(M.last(wages)[0],today())<300)indicators.splice(5,0,indicatorRow(ui,{label:'Salaires négociés, sur un an',rows:wages,key:'eaWages',unit:'%',lag:4,signal:v=>rule(v,4,2.5)}));
  return '<div class="mc-page">'+head(ui,'Macro & taux · Zone euro','BCE · taux directeurs et anticipations','Ce que le marché anticipe pour chaque réunion de la BCE, les indicateurs d’inflation, d’activité et de crédit qu’elle suit, et une règle de Taylor paramétrable.')+
    kpis+(lecture?reading(ui,lecture):'')+
    ui.section('Probabilités implicites des décisions de la BCE','Trajectoire du taux de dépôt déduite des contrats €STR 3 mois (Eurex), même arbre de probabilités que FedWatch.')+
    '<section class="panel">'+oddsTable(ui,ecb?.tree,{base:levels,label:'Taux de dépôt',effective:true})+
    matrix(ui,ecb?.tree,{levels,caption:'Probabilité (%) de chaque niveau du taux de dépôt après chaque réunion.'})+
    '<p class="small mc-note">Les contrats €STR couvrent des trimestres : leur moyenne est observée, la répartition entre les réunions d’un même trimestre est estimée (la plus régulière compatible avec tous les prix). €STR = taux de dépôt '+bp(ui,ecb?.spread)+' (écart moyen des 20 derniers fixings). '+
    ui.link(M.ECB_SOURCE[1],'Calendrier de la BCE')+' · '+ui.link('https://www.eurex.com/ex-en/markets/int/mon/three-month-euro-short-term-rate-estr-futures','Contrats €STR 3 mois (Eurex)')+'</p>'+
    (contracts.length?'<details><summary>Contrats utilisés</summary>'+ui.table?.(['Contrat','Période','Cours','Taux implicite','Partie à venir','Modèle'],contracts)+'</details>':'')+'</section>'+
    '<div class="mc-grid">'+
    chartPanel(ui,'Trajectoire attendue du taux de dépôt','Niveau attendu en fin de mois, compte tenu des réunions déjà passées.',
      lineChart(ui,[{label:'Taux de dépôt attendu (fin de mois)',rows:path,color:c[1]},{label:'Taux de dépôt actuel',rows:path.map(([m])=>[m,ecb.dfr[1]]),color:c[5],dashed:true}],
        {unit:'%',periodType:'month',quickRanges:false,label:'Trajectoire du taux de dépôt',sourceLinks:[TV,ref('eaDfr')]}))+
    chartPanel(ui,'Évolution des anticipations','€STR moyen implicite de trois échéances (100 − cours), face au fixing €STR.',
      lineChart(ui,[...history,{label:'€STR',rows:estrHistory,color:c[5]}],{unit:'%',periodType:'day',label:'Anticipations d’€STR',sourceLinks:[TV,ref('eaEstr')]}))+
    '</div>'+
    ui.section('Tableau de bord de la BCE','Dernière publication de chaque indicateur. Repères indicatifs, à confronter aux déclarations de politique monétaire.')+
    '<section class="panel">'+indicatorTable(ui,indicators)+'</section>'+
    '<div class="mc-grid">'+
    chartPanel(ui,'Inflation','IPCH, glissement annuel. Cible : 2 %.',lineChart(ui,[
      {label:'IPCH',rows:ym(M.since(hicp,'2019-01-01'))},{label:'Sous-jacent',rows:ym(M.since(core,'2019-01-01'))},{label:'Services',rows:ym(M.since(services,'2019-01-01'))},
      {label:'Cible 2 %',rows:ym(M.since(hicp,'2019-01-01')).map(([d])=>[d,2]),color:c[5],dashed:true,width:1.5}],
      {unit:'%',periodType:'month',label:'Inflation de la zone euro',sourceLinks:refs(['eaHicp','eaCoreHicp','eaServices'])}))+
    chartPanel(ui,'Énergie','IPCH énergie, glissement annuel : premier canal du conflit au Moyen-Orient.',lineChart(ui,[{label:'IPCH énergie',rows:ym(M.since(energy,'2019-01-01'))}],
      {unit:'%',periodType:'month',zeroLine:true,label:'Inflation de l’énergie',sourceLinks:refs(['eaEnergy'])}))+
    chartPanel(ui,'Activité et emploi','Chômage (mensuel) et PIB réel sur un an (trimestriel).',lineChart(ui,[
      {label:'Chômage',rows:ym(M.since(unemp,'2019-01-01'))},{label:'PIB sur un an',rows:ym(M.since(S('eaGdp'),'2019-01-01'))}],
      {unit:'%',periodType:'month',zeroLine:true,label:'Activité de la zone euro',sourceLinks:refs(['eaUnemployment','eaGdp'])}))+
    chartPanel(ui,'Monnaie et crédit','M3 et crédit aux entreprises, sur un an.',lineChart(ui,[
      {label:'M3',rows:ym(M.since(S('eaM3'),'2019-01-01'))},{label:'Crédit aux entreprises',rows:ym(M.since(S('eaLoansNfc'),'2019-01-01'))}],
      {unit:'%',periodType:'month',zeroLine:true,label:'Monnaie et crédit',sourceLinks:refs(['eaM3','eaLoansNfc'])}))+
    chartPanel(ui,'Taux de marché','Courbe souveraine AAA 2 et 10 ans, €STR.',lineChart(ui,[
      {label:'AAA 2 ans',rows:M.thin(S('ea2y'))},{label:'AAA 10 ans',rows:M.thin(S('ea10y'))},{label:'€STR',rows:M.thin(S('eaEstr'))}],
      {unit:'%',periodType:'day',label:'Taux de la zone euro',sourceLinks:refs(['ea2y','ea10y','eaEstr'])}))+
    chartPanel(ui,'Stress financier (CISS)','Indice composite de stress systémique de la BCE.',lineChart(ui,[{label:'CISS',rows:M.thin(S('eaCiss'))}],
      {unit:'',periodType:'day',label:'Stress systémique',sourceLinks:refs(['eaCiss'])}))+
    '</div>'+
    ui.section('Règle de Taylor pour la BCE','r* et NAIRU de la zone euro ne sont pas publiés officiellement : ajustez-les selon votre hypothèse.')+
    '<section class="panel"><form class="mc-form" data-macro-form="ecb">'+
    field(ui,'ecb.rstar','Taux neutre réel r*',prefs.ecb.rstar,'%',-2,3,.1,'Estimations de l’Eurosystème : environ −0,5 % à +0,5 %')+
    field(ui,'ecb.nairu','Chômage d’équilibre',prefs.ecb.nairu,'%',4,10,.1,'Hypothèse')+
    field(ui,'ecb.b','Poids de l’écart de production',prefs.ecb.b,'',0,2,.1,'0,5 (Taylor) ou 1')+
    '</form><div class="mc-kpis mc-kpis-3">'+kpi(ui,'Règle de Taylor',fmt(ui,lastTaylor?.[1],2,'%'),lastTaylor?monthLabel(lastTaylor[0]):'')+
    kpi(ui,'Taux de dépôt',fmt(ui,ecb?.dfr?.[1],2,'%'),lastTaylor&&ecb?'écart à la règle '+bp(ui,lastTaylor[1]-ecb.dfr[1]):'')+
    kpi(ui,'Inflation retenue',fmt(ui,M.last(coreM)?.[1],1,'%'),'IPCH sous-jacent sur un an')+'</div>'+
    lineChart(ui,[{label:'Taux de dépôt',rows:ym(dfrMonthly)},{label:'Règle de Taylor',rows:ym(taylorLine),dashed:true}],{unit:'%',periodType:'month',zeroLine:true,label:'Règle de Taylor de la BCE',sourceLinks:refs(['eaDfr','eaCoreHicp','eaUnemployment'])})+
    '<p class="small mc-note">i = r* + π + a × (π − 2 %) + b × écart de production, écart ≈ −2 × (chômage − chômage d’équilibre), π = IPCH sous-jacent.</p></section>'+
    sourcesPanel(ui,['eaDfr','eaMro','eaEstr','eaHicp','eaCoreHicp','eaServices','eaEnergy','eaUnemployment','eaGdp','eaWages','eaM3','eaLoansNfc','ea2y','ea10y','eaCiss','eaSpfLongTerm','eaEuribor3m'])+
    '</div>';
}
// ---------- Page Risque de change ----------
function fxData(){
  const eurUsd=S('eurUsd');
  const madEurDaily=S('madEur'),madUsdDaily=S('madUsd');
  const merge=(a,b)=>{const map=new Map(a.map(r=>[r[0],r[1]]));for(const [d,v] of b)map.set(d,v);return [...map].sort((x,y)=>x[0].localeCompare(y[0]));};
  const eurMad=merge(R('FX_IDC:EURMAD'),madEurDaily),usdMad=merge(R('FX_IDC:USDMAD'),madUsdDaily);
  return {eurUsd,eurMad,usdMad,bam:{eur:M.last(madEurDaily),usd:M.last(madUsdDaily)}};
}
function basketStats(eurMad,usdMad){
  // Variations hebdomadaires (vendredis du relevé FX_IDC) : EUR/USD implicite = EUR/MAD ÷ USD/MAD.
  const weekly=eurMad.filter(([d])=>new Date(d+'T12:00:00Z').getUTCDay()===5).map(([d,e])=>{const u=M.valueAt(usdMad,d);return u?[d,e,u,e/u]:null;}).filter(Boolean);
  const r=[];for(let i=1;i<weekly.length;i++)r.push([Math.log(weekly[i][3]/weekly[i-1][3]),Math.log(weekly[i][1]/weekly[i-1][1]),Math.log(weekly[i][2]/weekly[i-1][2])]);
  const recent=r.slice(-156);
  const eur=M.regression(recent.map(x=>x[0]),recent.map(x=>x[1])),usd=M.regression(recent.map(x=>x[0]),recent.map(x=>x[2]));
  return {eur,usd,weeks:recent.length,residEur:eur?eur.residSd*Math.sqrt(52)*100:null,residUsd:usd?usd.residSd*Math.sqrt(52)*100:null};
}
function spreadBeta(){
  // Sensibilité de l’EUR/USD (variation hebdomadaire en %) à l’écart de taux 2 ans États-Unis − zone euro (en points), sur 2 ans.
  // Des variations hebdomadaires évitent le décalage entre le fixing BCE (14 h 15 CET) et la clôture des Treasuries.
  const eu=M.since(S('eurUsd'),M.addDays(today(),-735)).filter(([d])=>new Date(d+'T12:00:00Z').getUTCDay()===5),x=[],y=[];
  for(let i=1;i<eu.length;i++){
    const [d0,v0]=eu[i-1],[d1,v1]=eu[i];
    const s0=spread2y(d0),s1=spread2y(d1);
    if(s0!==null&&s1!==null){x.push(s1-s0);y.push(Math.log(v1/v0)*100);}
  }
  const fit=M.regression(x,y);
  return fit?{...fit,reliable:fit.beta<0&&fit.r2>=.05}:null;
}
function basketMove(rows,days){
  const last=M.last(rows);if(!last)return null;
  const base=M.valueAt(rows,M.addDays(last[0],-days));
  return base===null?null:last[1]-base;
}
function spread2y(d){const u=M.valueAt(S('us2y'),d),e=M.valueAt(S('ea2y'),d);return u!==null&&e!==null?u-e:null;}

export function renderMacroFx(ui){
  const {e}=ui;
  const fx=fxData();
  const fed=fedModel(),ecb=ecbModel();
  const bamRate=M.BAM_DECISIONS.at(-1)[1];
  const lastEu=M.last(fx.eurUsd),lastEm=M.last(fx.eurMad),lastUm=M.last(fx.usdMad);
  const volEu=M.ewmaVol(fx.eurUsd),vol60=M.realizedVol(fx.eurUsd,60),vol250=M.realizedVol(fx.eurUsd,250);
  const basket=basketStats(fx.eurMad,fx.usdMad);
  const basketIdx=M.basketIndex(M.since(fx.eurMad,'2022-01-01'),M.since(fx.usdMad,'2022-01-01'));
  const move3=basketMove(basketIdx,91),move12=basketMove(basketIdx,365);
  const residEur=basket.residEur??1,residUsd=basket.residUsd??1;
  const volEm=volEu?M.madVol(volEu,M.basketBeta.eurMad,residEur):null,volUm=volEu?M.madVol(volEu,M.basketBeta.usdMad,residUsd):null;
  const policyGap=fed&&ecb?fed.mid-ecb.dfr[1]:null;
  const s2=M.last(S('us2y'))?spread2y(M.last(S('us2y'))[0]):null;
  const beta=spreadBeta();
  const betaUsed=Number.isFinite(prefs.fx.beta)?prefs.fx.beta:beta?.reliable?beta.beta:-2.5;
  const rUsd=days=>fed?expectedRate(fed.tree,fed.effr[1],days,{lag:1}):M.last(S('usSofr'))?.[1]??4;
  const rEurFix=days=>ecb?expectedRate(ecb.tree,ecb.dfr[1]+ecb.spread,days,{effectiveKey:'effective',lag:0,offset:ecb.spread}):M.last(S('eaEstr'))?.[1]??2.4;
  const horizons=[[30,'1 mois'],[91,'3 mois'],[182,'6 mois'],[365,'12 mois']];
  const pairs=[
    {name:'EUR/USD',spot:lastEu,vol:volEu,fwd:d=>M.forward(lastEu[1],rUsd(d),rEurFix(d),d),digits:4,unit:'USD'},
    {name:'EUR/MAD',spot:lastEm,vol:volEm,fwd:d=>M.forward(lastEm[1],bamRate,rEurFix(d),d),digits:4,unit:'MAD'},
    {name:'USD/MAD',spot:lastUm,vol:volUm,fwd:d=>M.forward(lastUm[1],bamRate,rUsd(d),d),digits:4,unit:'MAD'},
  ].filter(p=>p.spot&&p.vol);
  const coneRows=pairs.flatMap(p=>horizons.map(([d,label],i)=>{
    const f=p.fwd(d),c=M.cone(f,p.vol,d);
    return [i?'':'<strong>'+e(p.name)+'</strong><small>comptant '+fmt(ui,p.spot[1],p.digits)+'</small>',e(label),'<span class="num">'+fmt(ui,f,p.digits)+'</span><small>'+(f>=p.spot[1]?'+':'−')+ui.num(Math.abs((f/p.spot[1]-1)*100),2)+' %</small>',
      '<span class="num">'+fmt(ui,c.low68,p.digits)+' – '+fmt(ui,c.high68,p.digits)+'</span>','<span class="num">'+fmt(ui,c.low95,p.digits)+' – '+fmt(ui,c.high95,p.digits)+'</span>','<span class="num">±'+ui.num(c.sigma*100,1)+' %</span>'];
  }));
  const kpis='<div class="mc-kpis">'+
    kpi(ui,'EUR/USD',fmt(ui,lastEu?.[1],4),lastEu?'référence BCE du '+dayLabel(lastEu[0]):'',true)+
    kpi(ui,'EUR/MAD',fmt(ui,lastEm?.[1],4),lastEm?(fx.bam.eur?.[0]===lastEm[0]?'Bank Al-Maghrib':'cours interbancaire')+' du '+dayLabel(lastEm[0]):'')+
    kpi(ui,'USD/MAD',fmt(ui,lastUm?.[1],4),lastUm?(fx.bam.usd?.[0]===lastUm[0]?'Bank Al-Maghrib':'cours interbancaire')+' du '+dayLabel(lastUm[0]):'')+
    kpi(ui,'Taux directeur BAM',fmt(ui,bamRate,2,'%'),'depuis le '+dayLabel(M.BAM_DECISIONS.at(-1)[0]))+
    kpi(ui,'Écart Fed − BCE',bp(ui,policyGap),'milieu de fourchette − taux de dépôt')+
    kpi(ui,'Écart 2 ans US − zone euro',bp(ui,s2),'Treasury − AAA zone euro')+
    kpi(ui,'Volatilité EUR/USD',fmt(ui,volEu,1,'%'),'EWMA annualisée · 60 j '+fmt(ui,vol60,1,'%')+' · 1 an '+fmt(ui,vol250,1,'%'))+
    '</div>';
  const lecture=lastEu&&volEu?'<p>Le dirham est ancré à un panier composé à <strong>60 % d’euro et 40 % de dollar</strong>, avec une bande de ±5 %. Tant que le dirham reste au même endroit dans sa bande, une hausse de 1 % de l’EUR/USD fait monter l’EUR/MAD d’environ <strong>0,4 %</strong> et baisser l’USD/MAD d’environ <strong>0,6 %</strong>'+
    (basket.eur&&basket.usd?' (mesuré sur '+basket.weeks+' semaines : '+nf(basket.eur.beta,2)+' et '+nf(basket.usd.beta,2)+')':'')+'. Le risque du dirham vient donc d’abord de l’EUR/USD, donc de l’écart entre la Fed et la BCE.</p>'+
    '<p>Avec une volatilité de '+fmt(ui,volEu,1,'%')+' par an pour l’EUR/USD, l’écart-type à 3 mois est d’environ '+ui.num(M.cone(1,volEu,91).sigma*100,1)+' % sur l’EUR/USD, '+ui.num(M.cone(1,volUm,91).sigma*100,1)+' % sur l’USD/MAD et '+ui.num(M.cone(1,volEm,91).sigma*100,1)+' % sur l’EUR/MAD. '+
    'Les cours à terme intègrent les écarts de taux : le dollar rapporte plus que le dirham, donc l’USD/MAD à terme est inférieur au comptant.</p>'+
    (Number.isFinite(move3)&&Math.abs(move3)>=1.5?'<p>À surveiller : sur trois mois, le dirham s’est '+(move3>0?'déprécié':'apprécié')+' d’environ '+nf(Math.abs(move3),1)+' % face à son panier (12 mois : '+signedPct(move12,1)+'), au-delà de ce qu’explique l’EUR/USD. '+
    'Ce déplacement se fait à l’intérieur de la bande de ±5 % ; Bank Al-Maghrib ne publie pas le cours central, la marge restante jusqu’au bord de la bande n’est donc pas connue.</p>':''):'';
  // projection : comptant + cônes sur 12 mois, à partir de l’historique récent
  const projection=p=>{
    const steps=[0,30,61,91,122,152,182,213,243,274,304,335,365];
    const pts=steps.map(d=>{const f=d?p.fwd(d):p.spot[1],c=M.cone(f,p.vol,d||1);return [M.addDays(today(),d),f,d?c.low68:f,d?c.high68:f,d?c.low95:f,d?c.high95:f];});
    const hist=M.since(p.history,M.addDays(today(),-730));
    return [{label:p.name,rows:M.thin(hist,300),width:2.25},{label:'Terme théorique',rows:pts.map(r=>[r[0],r[1]]),dashed:true},
      {label:'68 % · bas',rows:pts.map(r=>[r[0],r[2]]),dashed:true,width:1.4},{label:'68 % · haut',rows:pts.map(r=>[r[0],r[3]]),dashed:true,width:1.4},
      {label:'95 % · bas',rows:pts.map(r=>[r[0],r[4]]),dashed:true,width:1.1},{label:'95 % · haut',rows:pts.map(r=>[r[0],r[5]]),dashed:true,width:1.1}];
  };
  const c=ui.colors;
  const colorize=(lines,base)=>lines.map((l,i)=>({...l,color:i===0?c[base]:i===1?c[base]:i<4?c[5]:c[6]}));
  const histories={'EUR/USD':fx.eurUsd,'EUR/MAD':fx.eurMad,'USD/MAD':fx.usdMad};
  const projectionCharts=pairs.map((p,i)=>chartPanel(ui,p.name+' · historique et cônes à 12 mois','Terme théorique (parité des taux) et bandes de probabilité 68 % et 95 % (lognormales, volatilité actuelle).',
    lineChart(ui,colorize(projection({...p,history:histories[p.name]}),i),{unit:p.unit,periodType:'day',quickRanges:false,label:p.name+' et projection',sourceLinks:p.name==='EUR/USD'?refs(['eurUsd']):[TV,...(fx.bam.eur?[['Bank Al-Maghrib','https://www.bkam.ma/Marches/Principaux-indicateurs/Marche-des-changes/Cours-de-change/Cours-de-reference']]:[])]}))).join('');
  // scénarios
  const H=Math.max(7,Math.min(730,+prefs.fx.horizon||90));
  const dSpread=(prefs.fx.fedShock-prefs.fx.ecbShock)/100;
  const euF=lastEu?M.forward(lastEu[1],rUsd(H),rEurFix(H),H):null;
  const euS=euF?euF*Math.exp(betaUsed*dSpread/100):null;
  const move=euS&&euF?Math.log(euS/euF):0;
  const emF=lastEm?M.forward(lastEm[1],bamRate,rEurFix(H),H):null,umF=lastUm?M.forward(lastUm[1],bamRate,rUsd(H),H):null;
  const scen=[['EUR/USD',lastEu?.[1],euF,euS,4],['EUR/MAD',lastEm?.[1],emF,emF?emF*Math.exp(M.basketBeta.eurMad*move):null,4],['USD/MAD',lastUm?.[1],umF,umF?umF*Math.exp(M.basketBeta.usdMad*move):null,4]]
    .map(([n,s,f,x,d])=>['<strong>'+n+'</strong>','<span class="num">'+fmt(ui,s,d)+'</span>','<span class="num">'+fmt(ui,f,d)+'</span>','<strong class="num">'+fmt(ui,x,d)+'</strong>',f&&x?signedPct((x/f-1)*100):'—']);
  // exposition d’un cargo
  const tons=Math.max(0,+prefs.fx.tons||0),price=Math.max(0,+prefs.fx.price||0),days=Math.max(1,Math.min(730,+prefs.fx.days||60));
  const usd=prefs.fx.currency!=='EUR';
  const pair=usd?pairs.find(p=>p.name==='USD/MAD'):pairs.find(p=>p.name==='EUR/MAD');
  let exposure='';
  if(pair){
    const amount=tons*price,f=pair.fwd(days),cn=M.cone(f,pair.vol,days);
    const madSpot=amount*pair.spot[1],madF=amount*f,var95=amount*(M.cone(f,pair.vol,days).high95-f)*(1.645/1.96);
    exposure='<div class="mc-kpis mc-kpis-4">'+kpi(ui,'Montant facturé',ui.num(amount,0)+' '+(usd?'USD':'EUR'),ui.num(tons,0)+' t × '+ui.num(price,0)+' '+(usd?'USD':'EUR')+'/t')+
      kpi(ui,'Coût au comptant',ui.num(madSpot/1e6,2)+' M MAD',e(pair.name)+' '+fmt(ui,pair.spot[1],4))+
      kpi(ui,'Coût à terme ('+days+' j)',ui.num(madF/1e6,2)+' M MAD','terme théorique '+fmt(ui,f,4)+' · écart '+(madF>=madSpot?'+':'−')+ui.num(Math.abs(madF-madSpot)/1e3,0)+' k MAD')+
      kpi(ui,'Surcoût possible (VaR 95 %)',ui.num(var95/1e3,0)+' k MAD','5 % de risque de payer plus que '+ui.num((madF+var95)/1e6,2)+' M MAD',true)+'</div>'+
      '<p class="small mc-note">Fourchette à 95 % du coût en dirhams : '+ui.num(amount*cn.low95/1e6,2)+' à '+ui.num(amount*cn.high95/1e6,2)+' M MAD. Terme théorique calculé avec le taux directeur de Bank Al-Maghrib ('+fmt(ui,bamRate,2,'%')+') et la trajectoire de taux attendue pour le '+(usd?'dollar':'euro')+' ; les cotations bancaires de couverture incluent une marge et les conditions de l’Office des changes.</p>';
  }
  const fedMid=monthlySteps(midRows(S('usTargetLow'),S('usTargetHigh')),'2019-01');
  const dfrM=monthlySteps(S('eaDfr'),'2019-01'),bamM=monthlySteps([['2019-01-01',2.25],...M.BAM_DECISIONS],'2019-01');
  const implied=M.combine(M.since(fx.eurMad,'2022-01-01'),fx.usdMad,(e1,u1)=>e1/u1);
  const ecbFriday=M.since(S('eurUsd'),'2022-01-01').filter(([d])=>new Date(d+'T12:00:00Z').getUTCDay()===5);
  return '<div class="mc-page">'+head(ui,'Macro & taux · Change','Risque de change : EUR/USD, EUR/MAD, USD/MAD','Mécanique du panier du dirham, cours à terme théoriques, cônes de risque, scénarios Fed / BCE et exposition d’un cargo d’huile en dirhams.')+
    kpis+(lecture?reading(ui,lecture):'')+
    ui.section('Cônes de risque','Cours à terme théoriques (parité des taux) et fourchettes de probabilité, par horizon.')+
    '<section class="panel">'+(coneRows.length?ui.table?.(['Paire','Horizon','Terme théorique','Fourchette 68 %','Fourchette 95 %','Écart-type'],coneRows):ui.empty('Cours de change en attente.'))+
    '<p class="small mc-note">Volatilité EUR/USD : moyenne mobile exponentielle (λ = 0,94) des variations quotidiennes de la référence BCE. Paires MAD : composante EUR/USD × élasticité du panier (0,4 et −0,6), plus le bruit propre au dirham mesuré sur '+basket.weeks+' semaines ('+fmt(ui,residEur,1,'%')+' et '+fmt(ui,residUsd,1,'%')+' par an). '+
    'Taux utilisés : trajectoires implicites des fed funds et de l’€STR, taux directeur de Bank Al-Maghrib pour le dirham. Les fourchettes supposent une distribution lognormale ; elles ne couvrent pas une révision de la bande ou du panier.</p></section>'+
    '<div class="mc-grid mc-grid-1">'+projectionCharts+'</div>'+
    ui.section('Mécanique du panier du dirham','Le dirham suit le panier : l’EUR/USD implicite des cours MAD reproduit la référence BCE ; l’indice mesure le déplacement du dirham dans sa bande.')+
    '<div class="mc-grid">'+
    chartPanel(ui,'Dirham face au panier 60/40','Variation cumulée depuis janvier 2022 (%). Positif = dirham plus faible que le panier.',lineChart(ui,[{label:'Position face au panier',rows:basketIdx}],
      {unit:'%',periodType:'day',zeroLine:true,label:'Dirham face au panier',sourceLinks:[TV]}))+
    chartPanel(ui,'EUR/USD implicite des cours MAD','EUR/MAD ÷ USD/MAD face à la référence BCE (vendredis).',lineChart(ui,[{label:'Implicite (MAD)',rows:implied},{label:'Référence BCE',rows:ecbFriday,dashed:true}],
      {unit:'USD',periodType:'day',label:'EUR/USD implicite',sourceLinks:[TV,ref('eurUsd')]}))+
    '</div>'+
    '<section class="panel mc-betas"><div class="mc-kpis mc-kpis-4">'+
    kpi(ui,'Élasticité EUR/MAD à l’EUR/USD',basket.eur?ui.num(basket.eur.beta,2):'—','théorique 0,40 · R² '+(basket.eur?ui.num(basket.eur.r2,2):'—'))+
    kpi(ui,'Élasticité USD/MAD à l’EUR/USD',basket.usd?ui.num(basket.usd.beta,2):'—','théorique −0,60 · R² '+(basket.usd?ui.num(basket.usd.r2,2):'—'))+
    kpi(ui,'Sensibilité EUR/USD à l’écart 2 ans',beta?signedPct(beta.beta):'—',beta?'par point d’écart US − zone euro · hebdomadaire sur 2 ans · R² '+nf(beta.r2,2)+(beta.reliable?'':' · peu fiable : −2,5 % retenu'):'')+
    kpi(ui,'Dirham face au panier',signedPct(basketMove(basketIdx,91),1),'sur 3 mois · sur 12 mois '+signedPct(basketMove(basketIdx,365),1)+' (positif = dirham plus faible) · bande ±'+M.MAD_BASKET.band+' %')+'</div></section>'+
    ui.section('Scénarios Fed / BCE','Effet d’une surprise de politique monétaire, au-delà de ce que le marché anticipe déjà.')+
    '<section class="panel"><form class="mc-form" data-macro-form="fx">'+
    field(ui,'fx.fedShock','Fed : écart à la trajectoire attendue',prefs.fx.fedShock,'pb',-200,200,25,'+25 = une hausse de plus que prévu')+
    field(ui,'fx.ecbShock','BCE : écart à la trajectoire attendue',prefs.fx.ecbShock,'pb',-200,200,25,'')+
    field(ui,'fx.horizon','Horizon',prefs.fx.horizon,'jours',7,730,1,'')+
    field(ui,'fx.beta','Sensibilité EUR/USD',Number.isFinite(prefs.fx.beta)?prefs.fx.beta:'','% par point',-10,5,.1,'Vide = '+(beta?.reliable?'estimation sur 2 ans ('+nf(beta.beta,2)+')':'−2,5 (estimation peu fiable)'))+
    '</form>'+ui.table?.(['Paire','Comptant','Terme (marché)','Scénario','Écart'],scen)+
    '<p class="small mc-note">Hypothèse : la surprise se transmet entièrement au taux à 2 ans ; l’EUR/USD réagit selon la sensibilité estimée par régression des variations quotidiennes sur l’écart de taux à 2 ans ; les paires MAD suivent les élasticités du panier.</p></section>'+
    ui.section('Exposition d’un cargo','Coût en dirhams d’un achat d’huile facturé en dollars ou en euros, et risque de change jusqu’au paiement.')+
    '<section class="panel"><form class="mc-form" data-macro-form="cargo">'+
    field(ui,'fx.tons','Quantité',prefs.fx.tons,'t',0,100000,500,'')+field(ui,'fx.price','Prix',prefs.fx.price,'/t',0,5000,5,'CFR Casablanca, par exemple')+
    field(ui,'fx.days','Délai jusqu’au paiement',prefs.fx.days,'jours',1,730,1,'')+
    '<label class="mc-field"><span>Devise de facturation</span><select data-macro-pref="fx.currency"><option value="USD"'+(usd?' selected':'')+'>Dollar (USD)</option><option value="EUR"'+(!usd?' selected':'')+'>Euro (EUR)</option></select></label>'+
    '</form>'+(exposure||ui.empty('Cours de change en attente.'))+'</section>'+
    ui.section('Taux directeurs comparés','Fed, BCE et Bank Al-Maghrib : l’écart de rendement explique les points de terme du dirham.')+
    '<section class="panel">'+lineChart(ui,[{label:'Fed (milieu de fourchette)',rows:ym(fedMid)},{label:'BCE (dépôt)',rows:ym(dfrM)},{label:'Bank Al-Maghrib',rows:ym(bamM)}],
      {unit:'%',periodType:'month',label:'Taux directeurs',sourceLinks:[...refs(['usTargetLow','eaDfr']),M.BAM_SOURCE]})+
    '<p class="small mc-note">Bank Al-Maghrib a maintenu son taux à 2,25 % le 22 septembre 2026 (sixième statu quo depuis la baisse de mars 2025). Le Conseil se réunit chaque trimestre ; consultez '+ui.link('https://www.bkam.ma','bkam.ma')+' pour la date de décembre. '+ui.link(M.BAM_SOURCE[1],'Communiqué du 22 septembre 2026')+'.</p></section>'+
    sourcesPanel(ui,['eurUsd','madEur','madUsd','us2y','ea2y','usSofr','eaEstr'])+
    '</div>';
}

// ---------- Interactions ----------
export function bindMacro(root,ui,render){
  rerender=render;
  const page=root.querySelector('.mc-page');
  if(!page)return;
  if(loadState==='loading'&&!pending)refreshMacro();
  page.querySelector('[data-macro-refresh]')?.addEventListener('click',()=>{loadState='loading';refreshMacro(true);render();});
  page.addEventListener('submit',event=>event.preventDefault());
  page.addEventListener('change',event=>{
    const key=event.target.dataset.macroPref;
    if(!key)return;
    const [group,field]=key.split('.');
    const value=event.target.tagName==='SELECT'?event.target.value:event.target.value===''?null:Number(event.target.value);
    if(value!==null&&typeof value==='number'&&!Number.isFinite(value))return;
    prefs[group][field]=value;
    savePrefs();
    render();
    root.querySelector('[data-macro-pref="'+key+'"]')?.focus({preventScroll:true});
  });
}
