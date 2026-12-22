import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../public/engine.js';
const NOW = 1.8e12, AVG = 50000;
const q = (o) => Object.fromEntries(Object.entries(o).map(([k, p]) => [k, { p, pc: p, t: 1 }]));
const B = (x, now = NOW) => ({ p: AVG * x, avg: AVG, at: now, avgAt: now });
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);
const mk = (x = 2.1) => { const s = E.freshState(); E.applyPrices(s, q({ ASST: 10, SATA: 80, MSTR: 100, STRC: 100 }), B(x), NOW); E.setPositions(s, { ASST: { sh: 1000, avg: 10 }, MSTR: { sh: 50, avg: 150 }, SATA: { sh: 0, avg: 0 }, STRC: { sh: 0, avg: 0 } }, NOW); return s; };
const go = (s, p, x, now = NOW) => { E.applyPrices(s, q({ ASST: p }), x == null ? null : B(x, now), now); return E.evaluate(s, 'ASST', now); };
const doIt = (s, name = 'ASST', now = NOW) => { const v = E.evaluate(s, name, now), d = v.due; E.recordTrade(s, name, { type: d.type, eq: { sh: d.eqShares, px: v.price }, legs: d.legs }, now); };

test('zones: 1x, 2x and 2.5x are the lines', () => assert.deepEqual([0.67, 0.999, 1, 1.99, 2, 2.49, 2.5, 4].map(E.zoneOf), [0, 0, 1, 1, 2, 2, 3, 3]));
test('nothing sells under 2x, however far the stock runs', () => { for (const x of [0.67, 1, 1.5, 1.99]) { const s = mk(x); assert.equal(go(s, 13, x).due, null); assert.equal(go(s, 80, x).due, null); } });
test('10% from 2x, 20% from 2.5x, exactly at +30%', () => {
  let s = mk(2); assert.equal(go(s, 12.99, 2).due, null); let d = go(s, 13, 2).due; near(d.eqShares, 100); near(d.usd, 1300); near(d.legs[0].sh, 13); assert.equal(d.legs[0].s, 'STRC');
  s = mk(2.5); near(go(s, 13, 2.5).due.eqShares, 200);
});
test('steps compound: 13, 16.90, 21.97', () => { const s = mk(); for (const lv of [13, 16.9, 21.97]) { near(E.evaluate(s, 'ASST', NOW).next, lv, 1e-9); assert.equal(go(s, lv - 0.01, 2.1).due, null); assert.equal(go(s, lv, 2.1).due.n, 1); doIt(s); } near(s.pos.ASST.sh, 729); });
test('a step passed under 2x is spent, not saved up', () => { const s = mk(1.5); go(s, 17, 1.5); const v = go(s, 17, 2.2); assert.equal(v.due, null); near(v.next, 21.97); near(go(s, 21.97, 2.2).due.eqShares, 100); });
test('two steps at once, sized by the zone at each crossing', () => {
  let s = mk(2.1); let d = go(s, 17, 2.1).due; assert.equal(d.n, 2); near(d.eqShares, 190);
  s = mk(2.1); go(s, 13, 2.1); d = go(s, 17, 2.6).due; near(d.f, 1 - 0.9 * 0.8);
});
test('a waiting sale survives small dips and bitcoin wobbles, drops after 3%, and can fire again', () => { const s = mk(); go(s, 13, 2.1); assert.ok(go(s, 12.7, 1.95).due); assert.equal(go(s, 12.5, 2.1).due, null); assert.ok(go(s, 13, 2.1).due); });
test('below 1x: 25% of the preferreds a month, back to the stock they came from', () => {
  const s = mk(); go(s, 13, 2.1); doIt(s); near(s.tag, 13); near(s.pos.STRC.sh, 13);
  E.setPositions(s, { SATA: { sh: 40, avg: 90 }, STRC: { sh: 33, avg: 100 } }, NOW); // 20 of the STRC is MSTR's
  let v = go(s, 9, 0.9); assert.equal(v.due.type, 'back'); assert.deepEqual(v.due.legs.map((l) => [l.s, +l.sh.toFixed(4)]), [['SATA', 10], ['STRC', 3.25]]);
  near(E.evaluate(s, 'MSTR', NOW).due.legs[0].sh, 5); doIt(s); near(s.tag, 9.75); near(s.pos.STRC.sh, 29.75); near(s.pos.SATA.sh, 30); assert.ok(s.pos.ASST.sh > 900);
  assert.equal(E.evaluate(s, 'ASST', NOW).due, null); const later = NOW + E.MONTH; assert.equal(go(s, 9, 0.9, later).due.type, 'back'); assert.equal(go(s, 9, 1.01, later).due, null);
});
test('buying back re-arms the steps above, from the new break-even', () => { const s = mk(); go(s, 13, 2.1); doIt(s); go(s, 8, 0.9); doIt(s); const c = s.pos.ASST.avg; assert.ok(c < 10); near(E.evaluate(s, 'ASST', NOW).next, c * 1.3); });
test('missing or old bitcoin data means no signals, and no step is spent', () => {
  const s = mk(2.1); const late = NOW + 2 * 36e5; let v = go(s, 13, null, late); assert.equal(v.zone, null); assert.equal(v.due, null); near(v.next, 13); assert.ok(go(s, 13, 2.1, late).due);
  s.btc = { p: 1e5, avg: AVG, at: NOW, avgAt: NOW - 5 * 864e5 }; assert.equal(E.ratio(s, NOW), null);
});
test('dials move the trigger, the size and the ping together', () => { const s = mk(), sent = {}; go(s, 14, 2.1); assert.equal(E.pendingAlerts(s, sent, NOW).length, 1); E.setRules(s, { step: 50 }, NOW); assert.equal(E.evaluate(s, 'ASST', NOW).due, null); near(E.evaluate(s, 'ASST', NOW).next, 15); E.setRules(s, { step: 30, mid: 15 }, NOW); near(E.evaluate(s, 'ASST', NOW).due.eqShares, 150); });
test('one ping per signal; zone pings have slack going down', () => {
  const s = mk(1.9), sent = {}; const tick = (p, x) => { go(s, p, x); const a = E.pendingAlerts(s, sent, NOW); for (const y of a) sent[y.name] = y; return a.map((y) => y.key.split(':')[0] + (y.zone ?? '')); };
  assert.deepEqual([[10, 1.9], [10, 2], [10, 1.98], [10, 2.01], [13, 2.01], [12.9, 2.01], [13.1, 2.01], [13.1, 1.9], [13.1, 2.6]].map((a) => tick(...a)), [[], ['zone2'], [], [], ['out'], [], [], ['zone1'], ['zone3']]);
});
test('every alert has words', () => { const s = mk(); go(s, 13, 2.1); for (const a of E.pendingAlerts(s, { BTC: { zone: 1 } }, NOW)) { const t = E.alertText(a); assert.ok(t.title && t.body && !/NaN|undefined/.test(t.title + t.body), JSON.stringify(t)); }
  for (let z = 0; z < 4; z++) for (let w = 0; w < 4; w++) if (z !== w) assert.ok(!/NaN|undefined/.test(JSON.stringify(E.alertText({ name: 'BTC', zone: z, was: w, x: 2, btc: B(2), rules: E.TESTED })))); });
test('skip and undo', () => { const s = mk(); go(s, 13, 2.1); E.skipSignal(s, 'ASST', NOW); assert.equal(go(s, 13.1, 2.1).due, null); E.undoTrade(s); assert.ok(E.evaluate(s, 'ASST', NOW).due); doIt(s); E.undoTrade(s); near(s.pos.ASST.sh, 1000); assert.equal(s.tag, 0); });
test('a split-like jump pauses the name', () => { const s = mk(); const v = go(s, 200, 2.1); assert.ok(v.hold); assert.equal(v.due, null); E.setPositions(s, { ASST: { sh: 50, avg: 200 } }, NOW); assert.equal(E.evaluate(s, 'ASST', NOW).hold, null); });
test('bad trades and inputs are refused', () => { const s = mk(); go(s, 13, 2.1); const ok = { eq: { sh: 1, px: 13 }, legs: [{ s: 'STRC', sh: 1, px: 100 }] };
  for (const f of [{}, { ...ok, type: 'back' }, { ...ok, eq: { sh: 5000, px: 13 } }, { ...ok, legs: [{ s: 'MSTR', sh: 1, px: 1 }] }, { ...ok, legs: [{ s: 'STRC', sh: 'x', px: 1 }] }, { ...ok, legs: [] }]) assert.throws(() => E.recordTrade(s, 'ASST', f, NOW));
  assert.throws(() => E.recordTrade(s, 'MSTR', ok, NOW)); assert.throws(() => E.setPositions(s, { ASST: { sh: -1, avg: 2 } }, NOW)); near(s.pos.ASST.sh, 1000); });
test('holdings from the first version carry over', () => { const s = E.migrate({ pos: { ASST: { sh: 5, avg: 7 }, SATA: { sh: 1, avg: 80 } }, rules: { step: 30, size: 5, back: 20 } }); assert.equal(s.pos.ASST.sh, 5); assert.deepEqual(s.rules, E.TESTED); });
test('the multiple never rounds across a line', () => assert.deepEqual([0.668, 0.998, 1.998, 2, 2.499, 2.5].map(E.mult), ['0.67x', '0.99x', '1.99x', '2.00x', '2.49x', '2.50x']));
