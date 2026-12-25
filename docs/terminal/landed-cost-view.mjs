// Page « Prix rendu Casablanca » : compare les origines par huile, avec les FOB, le fret et le change du site.
// Les prix et paramètres saisis restent dans ce navigateur.
import {OILS,OFFERS,PARAMS,OLD_QUOTE_DAYS,landedDefaults,landedCost,rankOffers,readLandedStore,validPrice,priceLimits,ageDays} from './landed-cost-model.mjs?v=20261225b';
import {loadFreight,landedFreight} from './freight-view.mjs?v=20261225';

const STORE='olea-rendu-v1';
let store=readLandedStore((()=>{try{return localStorage.getItem(STORE);}catch{return null;}})());
let freightReady=false,loading=false;
const persist=()=>{try{localStorage.setItem(STORE,JSON.stringify(store));}catch{}};
const parse=text=>{const t=String(text).trim().replace(/\s/g,'').replace(',','.');return t===''?null:Number(t);};
const field=value=>value==null?'':String(value).replace('.',',');

function offerRows(ui){
  const {rowsById,quotes,today}=ui.landed();
  const live=rowsById.usdMad?.at(-1);
  const rate=store.rate??live?.[1]??null;
  const rows=OFFERS.map(offer=>{
    const last=offer.leg?rowsById[offer.leg]?.at(-1):null;
    const quote=!offer.leg?quotes.filter(q=>q.route===offer.route&&q.product===offer.oil).sort((a,b)=>b.date.localeCompare(a.date))[0]:null;
    const reference=last?{value:last[1],date:last[0],...ui.legSource(offer.leg)}:
      quote?{value:(quote.low+quote.high)/2,date:quote.date,source:quote.source,url:quote.url,basis:quote.basis}:null;
    const freight=landedFreight(offer.route,today);
    const fob=store.fob[offer.id]??reference?.value??null;
    const freightValue=store.freight[offer.id]??freight?.mid??null;
    return {...offer,reference,freight,fob,freightValue,fobTyped:store.fob[offer.id]!==undefined,freightTyped:store.freight[offer.id]!==undefined,
      old:store.fob[offer.id]===undefined&&!!reference&&ageDays(reference.date,today)>OLD_QUOTE_DAYS,
      cost:landedCost({oil:offer.oil,fob,freight:freightValue,rate},store.params)};
  });
  return {rows:rankOffers(rows),rate,live,today};
}
function cards(ui,{rows}){
  const {e,num}=ui;
  return '<div class="grid3 landed-cards">'+Object.entries(OILS).map(([oil,name])=>{
    const list=rows.filter(r=>r.oil===oil&&r.cost),best=list[0],second=list[1];
    return '<section class="panel metric"><span class="eyebrow">'+e(name)+'</span>'+(best?
      '<b class="num">'+num(best.cost.cif,0)+' <small>USD/t CIF</small></b><p class="landed-origin">'+e(best.origin)+(best.cost.landedMad?' · <span class="num">'+num(best.cost.landedMad,0)+'</span> MAD/t rendu':'')+'</p>'+
      '<span class="muted">'+(second?e('Devant '+second.origin+' de '+num(second.cost.cif-best.cost.cif,0)+' USD/t'):'Une seule origine chiffrée')+(best.old?' · cotation FOB ancienne':best.reference?.basis&&!best.fobTyped?' · prix indicatif, base à vérifier':'')+'</span>':
      '<b>—</b><span class="muted">Saisissez un prix FOB dans le tableau</span>')+'</section>';
  }).join('')+'</div>';
}
function offerTable(ui,{rows}){
  const {e,num,link,formatDate}=ui;
  const input=(kind,row,value,auto)=>'<input class="landed-input num" type="text" inputmode="decimal" data-landed="'+kind+'" data-id="'+row.id+'" value="'+e(value===undefined?'':field(value))+'" placeholder="'+e(auto==null?'à saisir':num(auto,0))+'" aria-label="'+
    e((kind==='fob'?'Prix FOB':'Fret')+' · '+OILS[row.oil]+' '+row.origin+' (USD/t)')+'">';
  const body=rows.map((row,i)=>{
    const c=row.cost,first=i===0||rows[i-1].oil!==row.oil;
    const source=row.fobTyped?'Votre prix':row.reference?link(row.reference.url,row.reference.source)+' · '+e(formatDate(row.reference.date))+(row.reference.basis?'<br>'+e(row.reference.basis):''):'Aucune cotation publique suivie';
    const freight=row.freightTyped?'Votre fret':row.freight?e(row.freight.label+' · '+num(row.freight.low,0)+'–'+num(row.freight.high,0))+(row.freight.calibrated?'<br>calé sur votre cotation courtier':''):'Estimation indisponible';
    return (first?'<tr class="landed-group"><th colspan="7" scope="colgroup">'+e(OILS[row.oil])+'</th></tr>':'')+
      '<tr'+(row.best?' class="landed-best"':'')+'><td><strong>'+e(row.origin)+'</strong>'+(row.best?' <span class="badge positive"><span class="dot"></span>La moins chère</span>':'')+(row.old?' <span class="badge mixed"><span class="dot"></span>Cotation ancienne</span>':'')+(row.reference?.basis&&!row.fobTyped&&!row.old?' <span class="badge mixed"><span class="dot"></span>Prix indicatif</span>':'')+'</td>'+
      '<td>'+input('fob',row,store.fob[row.id],row.reference?.value)+'<small>'+source+'</small></td>'+
      '<td>'+input('freight',row,store.freight[row.id],row.freight?.mid)+'<small>'+freight+'</small></td>'+
      '<td class="num">'+(c?num(c.insurance,1):'—')+'</td><td class="num"><b>'+(c?num(c.cif,0):'—')+'</b></td>'+
      '<td class="num">'+(c?.landedMad?num(c.landedMad,0):'—')+'</td>'+
      '<td class="num">'+(row.gap===null?'—':row.gap===0?'référence':'+'+num(row.gap,0))+'</td></tr>';
  }).join('');
  return '<section class="panel"><div class="scroll"><table class="table landed-table"><thead><tr>'+['Origine','FOB (USD/t)','Fret Casablanca (USD/t)','Assurance','CIF (USD/t)','Rendu (MAD/t)','Écart (USD/t)'].map(h=>'<th scope="col">'+e(h)+'</th>').join('')+
    '</tr></thead><tbody>'+body+'</tbody></table></div><p class="small landed-note">Laissez une case vide pour garder la valeur du site, affichée en grisé. Vos prix restent dans ce navigateur.</p></section>';
}
function settings(ui,{rate,live}){
  const {e,num,formatDate}=ui;
  const fields=PARAMS.map(([key,label,unit])=>'<label class="field">'+e(label)+'<input type="text" inputmode="decimal" data-landed="param" data-id="'+key+'" value="'+e(field(store.params[key]))+'"><small>'+e(unit)+'</small></label>').join('');
  return '<section class="panel"><div class="landed-settings"><label class="field">Cours USD/MAD<input type="text" inputmode="decimal" data-landed="rate" value="'+e(field(store.rate))+'" placeholder="'+e(live?num(live[1],4):'à saisir')+'"><small>'+
    e(store.rate?'Votre cours, par exemple celui de la couverture':live?'Marché du '+formatDate(live[0]):'Flux indisponible')+'</small></label>'+fields+'</div>'+
    '<p class="small landed-note">Les droits et les frais de port sont à zéro par défaut : saisissez vos taux pour obtenir un coût complet. La TVA n’est pas incluse.</p></section>';
}
function history(ui){
  const {rowsById,today}=ui.landed(),start=new Date(Date.parse(today+'T12:00:00Z')-183*86_400_000).toISOString().slice(0,10);
  const lines=OFFERS.filter(o=>o.leg&&o.id!=='palm-mys').map((offer,i)=>({label:OILS[offer.oil]+' · '+offer.origin,color:ui.colors[i],
    points:(rowsById[offer.leg]??[]).filter(([d])=>d>=start&&d<=today).flatMap(([date,fob])=>{
      const freight=landedFreight(offer.route,date);
      const cost=freight&&landedCost({oil:offer.oil,fob,freight:freight.mid,rate:null},store.params);
      return cost?[{date,value:Math.round(cost.cif*10)/10}]:[];
    })})).filter(line=>line.points.length);
  return '<section class="panel">'+ui.chart(lines,{unit:'USD/t',periodType:'day',height:240,maxGapDays:12,label:'Prix CIF Casablanca estimés en USD/t',tooltips:p=>ui.num(p.value,0)+' USD/t CIF',quickRanges:true})+
    '<p class="small">FOB du jour plus fret estimé avec les relevés connus à cette date. L’historique commence avec les relevés de fret du site et ignore les prix que vous avez saisis.</p></section>';
}
export function renderLandedCost(ui){
  const view=offerRows(ui);
  return '<div data-landed-page>'+ui.head('Terminal · Aide à l’achat','Prix rendu Casablanca','Comparez chaque huile et chaque origine sur la même base : FOB, fret, assurance et change, jusqu’au prix rendu en dirhams.')+
    (freightReady?'':'<p class="notice">Chargement des estimations de fret…</p>')+
    cards(ui,view)+
    ui.section('Comparaison des origines','Prix à la tonne, de la moins chère à la plus chère pour chaque huile',
      '<div class="toolbar"><button type="button" class="button ghost" data-landed-action="reset">Effacer mes saisies</button><button type="button" class="button" data-landed-action="csv">'+ui.icon('download')+' CSV</button></div>')+offerTable(ui,view)+
    ui.section('Change, droits et frais','Paramètres du calcul')+settings(ui,view)+
    ui.section('Évolution du prix CIF','Origines dont le FOB est coté chaque jour · 6 derniers mois au plus')+history(ui)+
    ui.section('Méthode','Ce que le calcul contient')+'<section class="panel"><p class="analysis-text">CIF = (FOB + fret) ÷ (1 − taux d’assurance). Prix rendu = CIF × USD/MAD, plus le droit d’importation et les frais de port. '+
    'Le fret reprend l’estimation centrale de la page <a href="#fret">Fret</a> pour les tailles de lots habituelles ; il suit votre dernière cotation courtier si vous en avez saisi une. Les trois huiles n’ont ni le même usage ni le même rendement au raffinage : comparez-les après vos propres coûts de transformation.</p></section></div>';
}
function exportCsv(ui){
  const {rows,rate}=offerRows(ui),cell=(v,d=1)=>Number.isFinite(v)?String(Number(v.toFixed(d))).replace('.',','):'';
  ui.csv('olea_prix_rendu_casablanca.csv',[['Huile','Origine','FOB USD/t','Date FOB','Source FOB','Fret USD/t','Assurance USD/t','CIF USD/t','USD/MAD','Droit MAD/t','Port MAD/t','Rendu MAD/t'],
    ...rows.map(r=>[OILS[r.oil],r.origin,cell(r.fob),r.fobTyped?'':r.reference?.date??'',r.fobTyped?'Saisie':r.reference?.source??'',cell(r.freightValue),cell(r.cost?.insurance,2),cell(r.cost?.cif),cell(rate,4),cell(r.cost?.duty),cell(r.cost?.port),cell(r.cost?.landedMad,0)])]);
}
export function bindLandedCost(root,ui,render){
  const page=root.querySelector('[data-landed-page]');
  if(!page)return;
  if(!freightReady&&!loading){
    loading=true;
    loadFreight().finally(()=>{freightReady=true;loading=false;if(document.querySelector('[data-landed-page]'))render();});
  }
  page.addEventListener('change',event=>{
    const el=event.target,kind=el.dataset.landed;
    if(!kind)return;
    event.stopPropagation();
    const value=parse(el.value),id=el.dataset.id;
    if(kind==='param'){
      const [,label,,min,max]=PARAMS.find(([key])=>key===id);
      const next=value??landedDefaults[id];
      if(!Number.isFinite(next)||next<min||next>max){render();ui.toast(label+' · saisissez une valeur de '+min+' à '+max+'.');return;}
      store.params[id]=next;
    }else{
      const [min,max]=priceLimits(kind);
      if(value!==null&&!validPrice(kind,value)){render();ui.toast('Saisissez une valeur de '+min+' à '+max+'.');return;}
      if(kind==='rate')store.rate=value;
      else if(value===null)delete store[kind][id];
      else store[kind][id]=value;
    }
    persist();
    // Le champ suivant garde le focus après le nouveau calcul.
    const next=event.target.ownerDocument.activeElement?.dataset;
    const selector=next?.landed?'[data-landed="'+next.landed+'"]'+(next.id?'[data-id="'+next.id+'"]':''):null;
    setTimeout(()=>{const active=document.activeElement?.dataset;const target=active?.landed?'[data-landed="'+active.landed+'"]'+(active.id?'[data-id="'+active.id+'"]':''):selector;render();if(target)document.querySelector(target)?.focus({preventScroll:true});},0);
  });
  page.addEventListener('click',event=>{
    const action=event.target.closest('[data-landed-action]')?.dataset.landedAction;
    if(action==='csv')exportCsv(ui);
    if(action==='reset'){store=readLandedStore(null);persist();render();ui.toast('Saisies effacées : la page reprend les valeurs du site.');}
  });
}
