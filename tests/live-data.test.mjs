import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkFundamentals,latestFundamentals,applyFundamentals} from '../docs/terminal/fundamentals-model.mjs';
import {buildTicks,bopoRows,applyLiveQuotes} from '../docs/terminal/live-quotes.mjs';
import {landedCost,landedDefaults,rankOffers,readLandedStore} from '../docs/terminal/landed-cost-model.mjs';
import {argSoyDuty} from '../docs/terminal/margin-focus.mjs';

const feed=JSON.parse(readFileSync(new URL('../docs/terminal/fundamentals-feed.json',import.meta.url)));

test('le flux intégré passe les contrôles et une valeur aberrante est rejetée',()=>{
  assert.deepEqual(checkFundamentals(feed,{today:'2026-12-25'}),[]);
  const bad=structuredClone(feed);bad.mpob[0].stocks=370;
  assert.match(checkFundamentals(bad).join('\n'),/stocks hors bornes/);
  assert.equal(latestFundamentals([bad,null]),null);
  assert.equal(latestFundamentals([feed,{...feed,updatedAt:'2027-01-01T00:00:00Z'}]).updatedAt,'2027-01-01T00:00:00Z');
});
test('les publications complètent les séries sans doublon',()=>{
  const t={mpobHistory:[['2026-10',1,2,3]],seaHistory:[],nopaHistory:new Map(),chinaSoybeanImports:[{year:'2026',volumes:Array(12).fill(null)}],
    biofuelNativeSeries:{soybean:{2026:Array(12).fill(null)},canola:{}},biofuelSeries:{soybean:[{year:'2026',volumes:Array(12).fill(null)}],canola:[]},seedPrices:{'wb-palm':{values:{'2026-10':1120}}}};
  applyFundamentals(feed,t);applyFundamentals(feed,t);
  assert.deepEqual(t.mpobHistory.map(r=>r[0]),['2026-10','2026-11']);
  assert.deepEqual(t.mpobHistory[1],['2026-11',3701182,1879567,1431132]);
  assert.equal(t.chinaSoybeanImports[0].volumes[10],6.1);
  assert.equal(t.biofuelNativeSeries.soybean[2026][8],1413);
  assert.equal(t.seedPrices['wb-palm'].values['2026-10'],1125);
  assert.ok(Math.abs(t.nopaHistory.get('2026-10').crush-6.37364)<1e-4);
});
test('le bandeau écarte les cotations périmées et calcule le BOPO aux dates communes',()=>{
  const rows={zl:[['2026-12-23',58.58],['2026-12-24',58.62]],fcpo:[['2026-11-11',4410]],arSoyOil:[['2026-12-21',1150],['2026-12-22',1143]],idPalmFob:[['2026-12-22',1138]]};
  rows.bopo=bopoRows(rows);
  const ticks=buildTicks(rows,'2026-12-25');
  assert.deepEqual(ticks.map(t=>t.id),['zl','arSoyOil','idPalmFob','bopo']);
  assert.equal(ticks.at(-1).value,5);
  const prices={bo:{name:'ancien',product:'sbo',origin:'us',values:{'2026-11-11':63.88}}};
  applyLiveQuotes(prices,rows,{zl:{source:'CBOT',url:'https://x',description:'d'}});
  assert.deepEqual(Object.values(prices.bo.values),[58.58,58.62]);
});
test('prix rendu : assurance sur la valeur CIF, change, droit et port',()=>{
  const c=landedCost({oil:'sbo',fob:1143,freight:100,rate:10},{...landedDefaults,insurance:.5,dutySbo:2.5,port:80});
  assert.ok(Math.abs(c.cif-1243/.995)<1e-9);
  assert.ok(Math.abs(c.landedMad-(c.cif*10*1.025+80))<1e-9);
  assert.equal(landedCost({oil:'sbo',fob:null,freight:100,rate:10},landedDefaults),null);
  const ranked=rankOffers([{oil:'sfo',id:'a',cost:{cif:1300}},{oil:'sfo',id:'b',cost:{cif:1200}},{oil:'sfo',id:'c',cost:null}]);
  assert.deepEqual(ranked.map(r=>[r.id,r.gap,r.best]),[['b',0,true],['a',100,false],['c',null,false]]);
  assert.deepEqual(readLandedStore('{"params":{"insurance":99},"fob":{"sfo-bgr":1150,"x":3},"rate":"10"}'),{params:landedDefaults,fob:{'sfo-bgr':1150},freight:{},rate:null});
});
test('droits argentins sur le soja : calendrier du décret 423/2026',()=>{
  assert.equal(argSoyDuty(24,'2026-12'),24);assert.equal(argSoyDuty(24,'2027-01'),23.75);
  assert.equal(argSoyDuty(24,'2027-12'),21);assert.equal(argSoyDuty(24,'2028-12'),15);
});
test('FOB argentins de secours : ajoutés aux dates manquantes, sans remplacer la source officielle',()=>{
  const prices={arSoyOil:[['2026-12-22',1143]],arSunOil:[['2026-12-23',1225]]};
  applyFundamentals({arFob:feed.arFob},{spreadPrices:prices});
  assert.deepEqual(prices.arSoyOil.map(r=>r.slice(0,2)),[['2026-12-22',1143],['2026-12-23',1148]]);
  assert.equal(prices.arSunOil[0][1],1225);
});
