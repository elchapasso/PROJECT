// Calculs de la rubrique « Macro & taux » : probabilités des décisions de la Fed (méthode CME FedWatch) et de la BCE,
// règles de Taylor, transformations des séries, volatilité, cônes de risque et mécanique du panier du dirham.
// Module sans dépendance, testé par tests/macro-model.test.mjs.

// ---------- Calendriers officiels ----------
// FOMC : calendrier révisé du 12 novembre 2026 (federalreserve.gov). La réunion des 26-27 octobre 2027 est consacrée
// à la stratégie, sans décision de taux : elle n’entre pas dans le calcul. Date = second jour, annonce à 14 h ET.
export const FOMC_MEETINGS = ['2026-12-09','2027-01-27','2027-03-17','2027-04-28','2027-06-09','2027-07-28','2027-09-15','2027-11-17','2028-01-26'];
export const FOMC_SOURCE = ['Fed · calendrier du FOMC','https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm'];
// BCE : réunions de politique monétaire (jour de la conférence de presse) et entrée en vigueur des taux
// (début de la période de constitution des réserves, calendrier opérationnel 2027 publié le 30 juin 2026).
export const ECB_MEETINGS = [
  ['2026-12-17','2026-12-23'],['2027-02-04','2027-02-10'],['2027-03-18','2027-03-24'],['2027-04-29','2027-05-06'],
  ['2027-06-10','2027-06-16'],['2027-07-22','2027-07-28'],['2027-09-09','2027-09-15'],['2027-10-28','2027-11-03'],['2027-12-16','2027-12-22'],
].map(([date,effective])=>({date,effective}));
export const ECB_SOURCE = ['BCE · calendrier du Conseil des gouverneurs','https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html'];
// Bank Al-Maghrib : décisions du Conseil (taux directeur, %). Réunions trimestrielles (mars, juin, septembre, décembre).
export const BAM_DECISIONS = [
  ['2020-03-17',2.00],['2020-06-16',1.50],['2022-09-27',2.00],['2022-12-20',2.50],['2023-03-21',3.00],
  ['2024-06-25',2.75],['2024-12-17',2.50],['2025-03-18',2.25],
];
export const BAM_SOURCE = ['Bank Al-Maghrib · communiqué du Conseil du 22 septembre 2026','https://www.bkam.ma/content/download/851045/9186656/CdP_ConseilBAM_T3_2026_fr.pdf'];
// Panier du dirham : 60 % euro, 40 % dollar, bande de fluctuation de ±5 % autour du cours central (depuis mars 2020).
export const MAD_BASKET = {eur:.6, usd:.4, band:5};

const DAY = 86_400_000;
const ms = d => Date.parse(d+'T00:00:00Z');
export const addDays = (d,n) => new Date(ms(d)+n*DAY).toISOString().slice(0,10);
export const daysBetween = (a,b) => Math.round((ms(b)-ms(a))/DAY);
export const addMonths = (ym,n) => new Date(Date.UTC(+ym.slice(0,4),+ym.slice(5,7)-1+n,1)).toISOString().slice(0,7);
export const daysInMonth = ym => new Date(Date.UTC(+ym.slice(0,4),+ym.slice(5,7),0)).getUTCDate();
// Troisième mercredi du mois (dates IMM des contrats €STR 3 mois).
export function imm(ym){
  const first=new Date(Date.UTC(+ym.slice(0,4),+ym.slice(5,7)-1,1)).getUTCDay();
  return ym+'-'+String(1+((3-first+7)%7)+14).padStart(2,'0');
}
const MONTH_CODES = {F:1,G:2,H:3,J:4,K:5,M:6,N:7,Q:8,U:9,V:10,X:11,Z:12};
const CODE_OF = Object.fromEntries(Object.entries(MONTH_CODES).map(([k,v])=>[v,k]));
// « CBOT:ZQF2027 » → {root:'ZQ', ym:'2027-01'}
export function parseContract(symbol){
  const m=/^(?:[A-Z_]+:)?([A-Z]+?\d?)([FGHJKMNQUVXZ])(\d{4})$/.exec(symbol);
  return m?{root:m[1],ym:m[3]+'-'+String(MONTH_CODES[m[2]]).padStart(2,'0')}:null;
}
export const contractSymbol = (prefix,ym) => prefix+CODE_OF[+ym.slice(5,7)]+ym.slice(0,4);

// ---------- Séries ----------
export const last = rows => rows?.length?rows[rows.length-1]:null;
export function valueAt(rows,date){
  let lo=0,hi=(rows?.length??0)-1,found=null;
  while(lo<=hi){const mid=(lo+hi)>>1;if(rows[mid][0]<=date){found=rows[mid];lo=mid+1;}else hi=mid-1;}
  return found?found[1]:null;
}
// Variation sur `lag` périodes en % (glissement annuel d’un indice mensuel : lag 12).
export function pctChange(rows,lag=12,annualize=1){
  const out=[];
  for(let i=lag;i<rows.length;i++){
    const [d,v]=rows[i],base=rows[i-lag][1];
    if(base>0&&Number.isFinite(v))out.push([d,(annualize===1?v/base-1:(v/base)**annualize-1)*100]);
  }
  return out;
}
export const diff = (rows,lag=1) => rows.slice(lag).map((r,i)=>[r[0],r[1]-rows[i][1]]);
// Combine deux séries datées point à point (dates communes ; la seconde est prise à la date ou avant).
export function combine(a,b,fn){
  const out=[];
  for(const [d,v] of a??[]){const w=valueAt(b,d);if(w!==null&&Number.isFinite(v)){const x=fn(v,w);if(Number.isFinite(x))out.push([d,x]);}}
  return out;
}
// Allège une série longue pour l’affichage : garde une observation sur k et la dernière.
export function thin(rows,max=420){
  if(!rows||rows.length<=max)return rows??[];
  const k=Math.ceil(rows.length/max);
  return rows.filter((_,i)=>i%k===0||i===rows.length-1);
}
export const since = (rows,date) => (rows??[]).filter(r=>r[0]>=date);
// Prolonge un taux administré stocké en « changements de niveau » jusqu’à une date.
export function stepsToDaily(rows,end){
  if(!rows?.length)return [];
  const out=[...rows];
  if(end&&out[out.length-1][0]<end)out.push([end,out[out.length-1][1]]);
  return out;
}

// ---------- Fed : méthode CME FedWatch ----------
// prices : {'2026-12': 95.93, …} cours des contrats Fed Funds 30 jours (ZQ) par mois de livraison.
// meetings : dates de décision à venir ; effr : dernier taux effectif publié (point de départ).
// Le nouveau taux s’applique le lendemain de la décision. Pour chaque réunion, le taux de fin de mois est lu sur le mois
// suivant s’il est sans réunion ; sinon il est déduit du mois de la réunion. Le taux de début est celui du mois précédent
// s’il est sans réunion, sinon la fin de la réunion précédente.
export function fedPath({prices,meetings,effr}){
  const avg=ym=>Number.isFinite(prices?.[ym])?100-prices[ym]:null;
  const months=new Set(meetings.map(d=>d.slice(0,7)));
  const out=[];
  let previous=effr;
  for(const date of meetings){
    const ym=date.slice(0,7),n=daysInMonth(ym),before=+date.slice(8,10),after=n-before;
    const prior=addMonths(ym,-1),next=addMonths(ym,1);
    let start=previous;
    if(out.length&&!months.has(prior)&&avg(prior)!==null)start=avg(prior);
    let end=null;
    if(!months.has(next)&&avg(next)!==null)end=avg(next);
    else if(avg(ym)!==null&&after>0)end=(avg(ym)*n-start*before)/after;
    if(end===null||!Number.isFinite(start))break;
    out.push({date,start,end,change:end-start});
    previous=end;
  }
  return out;
}
// Arbre binaire : à chaque réunion, la variation attendue Δ (en pas de 25 pb) se répartit entre les deux pas entiers
// qui l’encadrent ; les probabilités se cumulent d’une réunion à l’autre. dist : nombre de pas depuis le niveau actuel → probabilité.
export function meetingTree(path,step=.25){
  let dist=new Map([[0,1]]);
  return path.map(m=>{
    const x=m.change/step,n=Math.floor(x+1e-9),f=Math.min(1,Math.max(0,x-n));
    const next=new Map();
    for(const [k,p] of dist){
      if(1-f>1e-9)next.set(k+n,(next.get(k+n)??0)+p*(1-f));
      if(f>1e-9)next.set(k+n+1,(next.get(k+n+1)??0)+p*f);
    }
    dist=new Map([...next].filter(([,p])=>p>5e-5).sort((a,b)=>a[0]-b[0]));
    const total=[...dist.values()].reduce((s,p)=>s+p,0);
    for(const [k,p] of dist)dist.set(k,p/total);
    const move={};
    if(1-f>1e-9)move[n]=1-f;
    if(f>1e-9)move[n+1]=f;
    return {...m,steps:x,move,dist:new Map(dist)};
  });
}
// Probabilité de hausse, de statu quo et de baisse à une réunion (variation de cette réunion seule).
export function moveOdds(move){
  let hike=0,hold=0,cut=0;
  for(const [k,p] of Object.entries(move)){if(+k>0)hike+=p;else if(+k<0)cut+=p;else hold+=p;}
  return {hike,hold,cut};
}
// Taux moyen attendu entre deux dates d’après une trajectoire en escalier [{from, rate}] (from croissants).
export function pathAverage(steps,start,end){
  if(!steps.length||end<=start)return steps[0]?.rate??null;
  let total=0;
  for(let i=0;i<steps.length;i++){
    const a=steps[i].from>start?steps[i].from:start,b=steps[i+1]&&steps[i+1].from<end?steps[i+1].from:end;
    if(b>a)total+=steps[i].rate*daysBetween(a,b);
  }
  return total/daysBetween(start,end);
}

// ---------- BCE : trajectoire implicite des contrats €STR 3 mois ----------
// futures : [{symbol, ym, price}] ; chaque contrat couvre la période allant de sa date IMM à la date IMM trois mois plus tard
// et se règle sur l’€STR composé de la période (assimilé ici à sa moyenne). meetings : [{date, effective}] à venir.
// Le taux de dépôt est constant entre deux entrées en vigueur ; €STR = taux de dépôt + spread (mesuré sur les fixings).
// Les contrats étant trimestriels, la répartition par réunion est la plus régulière compatible avec tous les prix
// (norme minimale des variations) : c’est une estimation, la moyenne de chaque trimestre est, elle, observée.
// Un contrat déjà entré dans sa période (start < asOf) est ramené à sa partie à venir grâce aux fixings €STR publiés (estr).
export function ecbPath({futures,meetings,dfr,spread,asOf,estr=[]}){
  const known=meetings.filter(m=>m.effective>asOf);
  const lastEffective=known.at(-1)?.effective??asOf;
  const windows=futures.map(f=>{
    const start=imm(f.ym),end=imm(addMonths(f.ym,3)),rate=100-f.price;
    if(start>=asOf)return {...f,start,end,rate,quoted:rate};
    const fixings=estr.filter(([d])=>d>=start&&d<asOf).map(([,v])=>v);
    const ahead=daysBetween(asOf,end),past=daysBetween(start,asOf);
    if(!fixings.length||ahead<10)return null;
    const realized=fixings.reduce((a,b)=>a+b,0)/fixings.length;
    return {...f,start:asOf,end,rate:(rate*(past+ahead)-realized*past)/ahead,quoted:rate,realized};
  }).filter(f=>f&&f.end>asOf&&f.start<=lastEffective&&Number.isFinite(f.rate));
  const K=known.length;
  if(!K||!windows.length)return {meetings:[],windows,fitted:[]};
  // part de chaque régime (0 = avant la première réunion, k = après la réunion k) dans chaque fenêtre
  const overlap=(a,b,c,d)=>Math.max(0,daysBetween(a>c?a:c,b<d?b:d));
  const shares=windows.map(w=>{
    const from=w.start>asOf?w.start:asOf,total=daysBetween(from,w.end);
    return Array.from({length:K+1},(_,k)=>overlap(k?known[k-1].effective:'0000-01-01',k<K?known[k].effective:'9999-12-31',from,w.end)/total);
  });
  // x_k = dfr + Σ_{j≤k} Δ_j ; moyenne de la fenêtre i = spread + dfr + Σ_k s_ik Σ_{j≤k} Δ_j
  const M=shares.map(s=>Array.from({length:K},(_,j)=>s.slice(j+1).reduce((a,b)=>a+b,0)));
  const r=windows.map(w=>w.rate-spread-dfr);
  const G=M.map(a=>M.map(b=>a.reduce((s,v,i)=>s+v*b[i],0)+1e-9));
  const y=solve(G,r);
  const delta=Array.from({length:K},(_,j)=>M.reduce((s,row,i)=>s+row[j]*y[i],0));
  let level=dfr;
  const path=known.map((m,k)=>{const start=level;level+=delta[k];return {...m,start,end:level,change:delta[k]};});
  const fitted=windows.map((w,i)=>({...w,model:spread+dfr+M[i].reduce((sum,v,j)=>sum+v*delta[j],0)}));
  return {meetings:path,windows,fitted};
}
// Élimination de Gauss avec pivot partiel.
export function solve(A,b){
  const n=b.length,m=A.map((row,i)=>[...row,b[i]]);
  for(let c=0;c<n;c++){
    let p=c;for(let r=c+1;r<n;r++)if(Math.abs(m[r][c])>Math.abs(m[p][c]))p=r;
    [m[c],m[p]]=[m[p],m[c]];
    for(let r=0;r<n;r++){if(r===c||!m[c][c])continue;const f=m[r][c]/m[c][c];for(let k=c;k<=n;k++)m[r][k]-=f*m[c][k];}
  }
  return m.map((row,i)=>row[n]/row[i]);
}

// ---------- Règles de Taylor ----------
// i = r* + π + a(π − π*) + b·écart de production ; écart ≈ −okun × (u − u*) (loi d’Okun).
export function taylor({inflation,unemployment,nairu,rstar,target=2,a=.5,b=.5,okun=2}){
  const gap=Number.isFinite(unemployment)&&Number.isFinite(nairu)?-okun*(unemployment-nairu):0;
  return rstar+inflation+a*(inflation-target)+b*gap;
}
export function taylorSeries({inflation,unemployment,nairu,rstar,target=2,a=.5,b=.5,okun=2,nairuDefault}){
  return (inflation??[]).map(([d,pi])=>{
    const u=valueAt(unemployment,d),ustar=nairu?valueAt(nairu,d):nairuDefault;
    return u===null?null:[d,taylor({inflation:pi,unemployment:u,nairu:ustar??nairuDefault,rstar,target,a,b,okun})];
  }).filter(Boolean);
}

// ---------- Risque de change ----------
export function logReturns(rows){
  const out=[];
  for(let i=1;i<rows.length;i++)if(rows[i][1]>0&&rows[i-1][1]>0)out.push([rows[i][0],Math.log(rows[i][1]/rows[i-1][1])]);
  return out;
}
// Volatilité EWMA (RiskMetrics, λ = 0,94) annualisée, en %.
export function ewmaVol(rows,lambda=.94,perYear=255){
  const r=logReturns(rows);
  if(r.length<30)return null;
  let v=r.slice(0,20).reduce((s,[,x])=>s+x*x,0)/20;
  for(const [,x] of r.slice(20))v=lambda*v+(1-lambda)*x*x;
  return Math.sqrt(v*perYear)*100;
}
export function realizedVol(rows,window,perYear=255){
  const r=logReturns(rows).slice(-window);
  if(r.length<Math.min(10,window))return null;
  const mean=r.reduce((s,[,x])=>s+x,0)/r.length;
  return Math.sqrt(r.reduce((s,[,x])=>s+(x-mean)**2,0)/(r.length-1)*perYear)*100;
}
export function regression(x,y){
  const n=Math.min(x.length,y.length);
  if(n<8)return null;
  const mx=x.reduce((s,v)=>s+v,0)/n,my=y.reduce((s,v)=>s+v,0)/n;
  let sxy=0,sxx=0,syy=0;
  for(let i=0;i<n;i++){sxy+=(x[i]-mx)*(y[i]-my);sxx+=(x[i]-mx)**2;syy+=(y[i]-my)**2;}
  const beta=sxy/sxx,alpha=my-beta*mx,resid=Math.max(0,syy-beta*sxy);
  return {beta,alpha,r2:syy?1-resid/syy:0,residSd:Math.sqrt(resid/(n-2)),n};
}
// Cours à terme théorique par parité des taux : prix de la devise de base en devise de cotation.
// quote = devise de cotation (taux r_quote), base = devise de base (r_base), base de calcul exact/360.
export const forward = (spot,rQuote,rBase,days) => spot*(1+rQuote/100*days/360)/(1+rBase/100*days/360);
// Quantiles lognormaux centrés sur le cours à terme (z = ±1 : 68 % ; ±1,96 : 95 %).
export function cone(center,volPct,days){
  const s=volPct/100*Math.sqrt(days/365);
  const at=z=>center*Math.exp(-.5*s*s+z*s);
  return {low95:at(-1.96),low68:at(-1),mid:at(0),high68:at(1),high95:at(1.96),sigma:s};
}
// Élasticités du dirham à EUR/USD quand le dirham reste à la même position dans sa bande :
// MAD/EUR varie de (1 − part euro) × la variation d’EUR/USD, MAD/USD de −(part euro) × cette variation.
export const basketBeta = {eurMad:1-MAD_BASKET.eur,usdMad:-MAD_BASKET.eur};
// Position relative du dirham face au panier (% ; positif = dirham plus faible que le panier) depuis la première date.
export function basketIndex(eurMad,usdMad){
  if(!eurMad?.length||!usdMad?.length)return [];
  const e0=eurMad[0][1],u0=usdMad.find(r=>r[0]>=eurMad[0][0])?.[1]??usdMad[0][1];
  return combine(eurMad,usdMad,(e,u)=>(MAD_BASKET.eur*Math.log(e/e0)+MAD_BASKET.usd*Math.log(u/u0))*100);
}
// Écart-type annualisé d’une paire MAD : composante EUR/USD × élasticité, plus le bruit propre au dirham (indépendant).
export const madVol = (eurUsdVol,beta,residVol) => Math.sqrt((beta*eurUsdVol)**2+residVol**2);

// ---------- Lecture rapide ----------
export const pct = p => Math.round(p*1000)/10;
export function rangeLabel(lower,step=.25){
  const f=v=>v.toFixed(2).replace('.',',');
  return f(lower)+' – '+f(lower+step)+' %';
}
