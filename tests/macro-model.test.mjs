// Tests du modèle « Macro & taux » : node --test tests/macro-model.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../docs/terminal/macro-model.mjs';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);

test('dates IMM et contrats', () => {
  assert.equal(M.imm('2026-12'), '2026-12-16');
  assert.equal(M.imm('2027-03'), '2027-03-17');
  assert.equal(M.imm('2027-09'), '2027-09-15');
  assert.deepEqual(M.parseContract('CBOT:ZQF2027'), {root: 'ZQ', ym: '2027-01'});
  assert.deepEqual(M.parseContract('EUREX:FST3H2028'), {root: 'FST3', ym: '2028-03'});
  assert.equal(M.contractSymbol('FST3', '2027-06'), 'FST3M2027');
  assert.equal(M.daysInMonth('2028-02'), 29);
});

test('FedWatch : hausse de 25 pb entièrement anticipée au milieu du mois', () => {
  // EFFR 3,88 % ; réunion le 15 d’un mois de 30 jours, hausse de 25 pb, mois suivant sans réunion.
  const prices = {'2027-04': 100 - (3.88 * 15 + 4.13 * 15) / 30, '2027-05': 100 - 4.13};
  const tree = M.meetingTree(M.fedPath({prices, meetings: ['2027-04-15'], effr: 3.88}));
  close(tree[0].end, 4.13);
  close(tree[0].move[1], 1);
  assert.deepEqual(M.moveOdds(tree[0].move).hike.toFixed(6), '1.000000');
});

test('FedWatch : arbre de probabilités cumulées', () => {
  const tree = M.meetingTree([{date: 'a', change: .3125}, {date: 'b', change: -.125}]);
  close(tree[0].move[1], .75); close(tree[0].move[2], .25);
  // deuxième réunion : −0,5 pas → moitié statu quo, moitié −25 pb
  close(tree[1].dist.get(1), .75 * .5 + .25 * .5);
  close([...tree[1].dist.values()].reduce((a, b) => a + b, 0), 1);
});

test('FedWatch : prix du 4 décembre 2026 (contrôle de cohérence)', () => {
  const prices = {'2026-12': 95.93, '2027-01': 95.835, '2027-02': 95.69, '2027-03': 95.61, '2027-04': 95.51, '2027-05': 95.435};
  const tree = M.meetingTree(M.fedPath({prices, meetings: ['2026-12-09', '2027-01-27', '2027-03-17', '2027-04-28'], effr: 3.89}));
  close(tree[0].end, (4.07 * 31 - 3.89 * 9) / 22, 1e-9);
  close(tree[1].end, 100 - 95.69, 1e-9); // février sans réunion
  close(tree[3].end, 100 - 95.435, 1e-9); // mai sans réunion
  assert.ok(M.moveOdds(tree[0].move).hike > .99);
});

test('BCE : la trajectoire reproduit exactement les contrats €STR', () => {
  const futures = [['2026-12', 97.3075], ['2027-03', 97.135], ['2027-06', 97.0375], ['2027-09', 97.01], ['2027-12', 97.0275]]
    .map(([ym, price]) => ({symbol: M.contractSymbol('FST3', ym), ym, price}));
  const out = M.ecbPath({futures, meetings: M.ECB_MEETINGS, dfr: 2.5, spread: -.06, asOf: '2026-12-05'});
  assert.equal(out.fitted.length, 5);
  for (const w of out.fitted) close(w.model, w.rate, 1e-6);
  assert.ok(out.meetings[0].change > .2);
});

test('BCE : contrat entré dans sa période, ramené à sa partie à venir', () => {
  const estr = [['2026-09-16', 2.2], ['2026-10-15', 2.44], ['2026-11-20', 2.44]];
  const out = M.ecbPath({futures: [{symbol: 'FST3U2026', ym: '2026-09', price: 97.62}], meetings: M.ECB_MEETINGS, dfr: 2.5, spread: -.06, asOf: '2026-12-05', estr});
  assert.equal(out.fitted.length, 1);
  assert.equal(out.fitted[0].start, '2026-12-05');
  close(out.fitted[0].quoted, 2.38, 1e-9);
});

test('Règle de Taylor, cours à terme et cônes', () => {
  close(M.taylor({inflation: 3, unemployment: 4, nairu: 4.5, rstar: 1}), 1 + 3 + .5 + .5);
  close(M.forward(10, 2.25, 4, 360), 10 * 1.0225 / 1.04);
  const c = M.cone(1, 10, 365);
  close(c.sigma, .1);
  assert.ok(c.low95 < c.low68 && c.low68 < c.mid && c.mid < c.high68 && c.high68 < c.high95);
  close(M.madVol(6, -.6, 0), 3.6);
});

test('Séries : glissement, valeur à date, panier du dirham', () => {
  const rows = Array.from({length: 13}, (_, i) => [`2026-${String(i + 1).padStart(2, '0')}-01`.replace('2026-13', '2027-01'), 100 + i]);
  close(M.pctChange(rows, 12).at(-1)[1], 12);
  assert.equal(M.valueAt([['2026-01-01', 1], ['2026-03-01', 2]], '2026-02-15'), 1);
  assert.equal(M.valueAt([['2026-01-01', 1]], '2025-12-31'), null);
  // dirham à position constante : EUR/USD +10 % → EUR/MAD × 1,1^0,4, USD/MAD × 1,1^−0,6 → indice ≈ 0
  const idx = M.basketIndex([['d1', 11], ['d2', 11 * 1.1 ** .4]], [['d1', 10], ['d2', 10 * 1.1 ** -.6]]);
  close(idx.at(-1)[1], 0, 1e-9);
  const sum = M.pathAverage([{from: '2027-01-01', rate: 4}, {from: '2027-01-11', rate: 4.25}], '2027-01-01', '2027-01-21');
  close(sum, 4.125);
});
