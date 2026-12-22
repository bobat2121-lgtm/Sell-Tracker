// The rotation rules. The phone screen and the alert server both import this
// one file, so what the screen shows and what triggers a ping cannot differ.
//
// Bitcoin price / its 200-week average decides what a stock gain means:
//   below 1x     sell nothing; move `back`% of the preferreds into stock monthly
//   1x to 2x     hold
//   2x to 2.5x   sell `mid`% of the shares left at each `step`% gain
//   above 2.5x   sell `high`% of the shares left at each `step`% gain
// Steps compound from break-even (+30, +69, +120...). A step passed while
// selling is off is spent: it does not come back as a sale later.

export const EQUITY = ['ASST', 'MSTR'];
export const PREFS = ['SATA', 'STRC'];
export const SYMBOLS = ['ASST', 'SATA', 'MSTR', 'STRC'];
export const LINES = [1, 2, 2.5];
export const TESTED = { step: 30, mid: 10, high: 20, back: 25 };
export const LIMITS = { step: [5, 200], mid: [0, 50], high: [0, 50], back: [0, 100] };
export const MONTH = 30 * 864e5;
const EPS = 1e-7;

export function freshState() {
  const pos = {}, track = {};
  for (const s of SYMBOLS) pos[s] = { sh: 0, avg: 0 };
  for (const s of EQUITY) track[s] = { last: 0, pend: [], backAt: 0, hold: null };
  // tag: how many STRC shares were bought with ASST money, so they go back to ASST
  return { v: 2, pos, track, tag: 0, rules: { ...TESTED }, px: {}, btc: null, log: [], undo: null };
}

// Holdings typed into the first version carry over; its old rules do not.
export function migrate(st) {
  if (st?.v === 2) return st;
  const n = freshState();
  if (st?.pos) for (const s of SYMBOLS) if (st.pos[s]) n.pos[s] = { sh: +st.pos[s].sh || 0, avg: +st.pos[s].avg || 0 };
  if (st?.px) n.px = st.px;
  return n;
}

export const rung = (cost, n, r) => cost * (1 + r.step / 100) ** n;
export function rungsAt(cost, price, r) {
  if (!(cost > 0) || !(price > cost)) return 0;
  return Math.max(0, Math.floor(Math.log(price / cost) / Math.log(1 + r.step / 100) + EPS));
}

// Bitcoin's multiple, or null when the price or the average is missing or old.
// Null means no signals at all: the rules never guess the zone.
export function ratio(st, now = Date.now()) {
  const b = st.btc;
  if (!b || !(b.p > 0) || !(b.avg > 0) || now - b.at > 36e5 || now - b.avgAt > 4 * 864e5) return null;
  return b.p / b.avg;
}
export const zoneOf = (x) => (x == null ? null : LINES.filter((l) => x >= l).length);
const sizeIn = (zone, r) => (zone === 3 ? r.high : zone === 2 ? r.mid : 0) / 100;

// The preferreds that belong to a stock and go back into it.
export function pool(st, name) {
  const strc = st.pos.STRC.sh, tag = Math.min(st.tag || 0, strc);
  return (name === 'ASST' ? [['SATA', st.pos.SATA.sh], ['STRC', tag]] : [['STRC', strc - tag]])
    .filter(([, sh]) => sh > 1e-6).map(([s, sh]) => ({ s, sh, px: st.px[s]?.p || 0 }));
}

// Put steps that are waiting for a sale back to "not reached yet".
function unpend(t) { if (t.pend.length) { t.last = t.pend[0].lv / t.pend[0].g; t.pend = []; } }

function advance(st, name, now) {
  const t = st.track[name], e = st.pos[name], p = st.px[name]?.p || 0, z = zoneOf(ratio(st, now)), r = st.rules;
  if (t.hold || !p || !(e.sh > 0) || !(e.avg > 0) || z == null) return;
  // A waiting sale is dropped, and can fire again, if price slips 3% under its step.
  const i = t.pend.findIndex((x) => p < x.lv * 0.97);
  if (i >= 0) { t.last = t.pend[i].lv / t.pend[i].g; t.pend = t.pend.slice(0, i); }
  if (z === 0) t.pend = [];
  for (let n = rungsAt(e.avg, t.last, r) + 1, to = rungsAt(e.avg, p, r); n <= to; n++) {
    const lv = rung(e.avg, n, r), f = sizeIn(z, r);
    if (f > 0) t.pend.push({ lv, f, g: 1 + r.step / 100 });
    t.last = lv;
  }
}

export function evaluate(st, name, now = Date.now()) {
  const r = st.rules, e = st.pos[name], t = st.track[name], p = st.px[name]?.p || 0, x = ratio(st, now), z = zoneOf(x), cost = e.avg;
  const out = { name, price: p, cost, shares: e.sh, value: e.sh * p, hold: t.hold, ratio: x, zone: z, pool: pool(st, name), due: null };
  out.gain = cost > 0 && p > 0 ? p / cost - 1 : null;
  out.tracked = cost > 0 && e.sh > 0 && p > 0;
  if (cost > 0) {
    out.done = rungsAt(cost, Math.max(t.last, 0), r);
    out.next = rung(cost, out.done + 1, r);
    out.prev = rung(cost, Math.max(out.done - 1, 0), r);
    out.nextGain = out.next / cost - 1;
    out.nextSize = z == null ? null : sizeIn(z, r);
  }
  out.backNext = t.backAt ? t.backAt + MONTH : 0;
  if (t.hold || !p || z == null) return out;

  if (z === 0 && out.pool.length && r.back > 0 && now >= out.backNext) {
    // Finish the job once what is left is too small to be worth splitting.
    const left = out.pool.reduce((a, l) => a + l.sh * l.px, 0), f = left && left < 100 ? 1 : r.back / 100;
    const legs = out.pool.map((l) => ({ ...l, sh: l.sh * f })), usd = legs.reduce((a, l) => a + l.sh * l.px, 0);
    out.due = { type: 'back', f, legs, usd, eqShares: usd / p };
  } else if (t.pend.length && e.sh > 0) {
    const keep = t.pend.reduce((k, q) => k * (1 - q.f), 1), eqShares = e.sh * (1 - keep), usd = eqShares * p, pp = st.px.STRC?.p || 0, top = t.pend[t.pend.length - 1].lv;
    out.due = { type: 'out', n: t.pend.length, step: r.step, f: 1 - keep, trigger: top, triggerGain: top / cost - 1, eqShares, usd, legs: [{ s: 'STRC', sh: pp ? usd / pp : 0, px: pp }] };
  }
  return out;
}

export function applyPrices(st, quotes, btc, now = Date.now()) {
  if (btc) st.btc = { ...st.btc, ...btc };
  for (const s of SYMBOLS) {
    const n = quotes[s];
    if (!n || !(n.p > 0)) continue;
    const old = st.px[s]?.p, t = st.track[s];
    st.px[s] = n;
    // A sudden near-halving or doubling between checks is usually a stock split.
    // Pause that name until the person confirms, so a split can't fake a signal.
    if (t && old && !t.hold && (n.p / old > 1.8 || n.p / old < 0.55)) t.hold = { from: old, to: n.p };
  }
  for (const s of EQUITY) advance(st, s, now);
}

const num = (v, name, max = 1e9) => {
  const n = Number(v);
  if (v === '' || v == null || !Number.isFinite(n) || n < 0 || n > max) throw new Error(`${name} must be a number from 0 up`);
  return n;
};

export function setPositions(st, pos, now = Date.now()) {
  const next = {};
  for (const s of SYMBOLS) next[s] = pos[s] ? { sh: num(pos[s].sh, `${s} shares`), avg: num(pos[s].avg, `${s} average price`) } : st.pos[s];
  for (const s of EQUITY) {
    const t = st.track[s], was = st.pos[s];
    if (next[s].sh === was.sh && next[s].avg === was.avg) continue;
    unpend(t);
    if (t.hold || !(was.sh > 0) || !(next[s].sh > 0)) { t.hold = null; t.last = 0; }
  }
  st.pos = next; st.tag = Math.min(st.tag || 0, next.STRC.sh); st.undo = null;
  for (const s of EQUITY) advance(st, s, now);
}

export function setRules(st, r, now = Date.now()) {
  const next = { ...st.rules };
  for (const k of Object.keys(LIMITS)) if (r[k] != null) {
    const n = Number(r[k]);
    if (!Number.isFinite(n)) throw new Error(`${k} must be a number`);
    next[k] = Math.round(Math.min(LIMITS[k][1], Math.max(LIMITS[k][0], n)) * 10) / 10;
  }
  const changed = Object.keys(LIMITS).some((k) => next[k] !== st.rules[k]);
  st.rules = next;
  if (changed && st.track) for (const s of EQUITY) { unpend(st.track[s]); advance(st, s, now); }
}

const buy = (h, sh, px) => ({ sh: h.sh + sh, avg: h.sh + sh > 0 ? (h.sh * h.avg + sh * px) / (h.sh + sh) : 0 });
const sell = (h, sh) => { const left = h.sh - sh; return left > 1e-6 ? { sh: left, avg: h.avg } : { sh: 0, avg: 0 }; };
const snap = (st) => { st.undo = JSON.parse(JSON.stringify({ pos: st.pos, track: st.track, tag: st.tag })); };

function dueNow(st, name, type, now) {
  if (!EQUITY.includes(name)) throw new Error('Unknown ticker');
  const ev = evaluate(st, name, now);
  if (!ev.due) throw new Error(`Nothing is due on ${name} right now`);
  if (type && type !== ev.due.type) throw new Error('The signal changed. Check the screen and try again');
  return ev;
}

// Record a rotation the person actually made at their broker.
// f = { type, eq: { sh, px }, legs: [{ s, sh, px }] }
export function recordTrade(st, name, f, now = Date.now()) {
  const ev = dueNow(st, name, f?.type, now), t = st.track[name], type = ev.due.type, mine = Object.fromEntries(ev.pool.map((l) => [l.s, l.sh]));
  const eq = { sh: num(f.eq?.sh, `${name} shares`), px: num(f.eq?.px, `${name} price`) };
  const legs = (Array.isArray(f.legs) ? f.legs : []).slice(0, 2).map((l) => ({ s: l.s, sh: num(l.sh, `${l.s} shares`), px: num(l.px, `${l.s} price`) })).filter((l) => l.sh > 0);
  if (!eq.sh || !eq.px || !legs.length || legs.some((l) => !l.px)) throw new Error('Fill in every number');
  const okay = type === 'back' ? (s) => s in mine : (s) => s === 'STRC' || (s === 'SATA' && name === 'ASST');
  if (legs.some((l) => !okay(l.s)) || new Set(legs.map((l) => l.s)).size !== legs.length) throw new Error('That preferred does not belong to this trade');
  if ((type === 'out' && eq.sh > st.pos[name].sh + 1e-4) || (type === 'back' && legs.some((l) => l.sh > mine[l.s] + 1e-4))) throw new Error("That's more shares than you hold");
  snap(st);
  if (type === 'out') {
    st.pos[name] = sell(st.pos[name], eq.sh);
    for (const l of legs) { st.pos[l.s] = buy(st.pos[l.s], l.sh, l.px); if (l.s === 'STRC' && name === 'ASST') st.tag += l.sh; }
  } else {
    for (const l of legs) { st.pos[l.s] = sell(st.pos[l.s], l.sh); if (l.s === 'STRC' && name === 'ASST') st.tag = Math.max(0, st.tag - l.sh); }
    st.pos[name] = buy(st.pos[name], eq.sh, eq.px);
    // Steps at or under today's price are spent; the ones above are live again.
    t.last = ev.price; t.backAt = now;
  }
  t.pend = []; st.tag = Math.min(st.tag, st.pos.STRC.sh);
  st.log.unshift({ at: now, name, type, eq, legs });
  st.log.length = Math.min(st.log.length, 50);
}

export function skipSignal(st, name, now = Date.now()) {
  const ev = dueNow(st, name, null, now); snap(st);
  if (ev.due.type === 'back') st.track[name].backAt = now;
  st.track[name].pend = [];
  st.log.unshift({ at: now, name, type: 'skip' });
}

export function undoTrade(st) {
  if (!st.undo) throw new Error('Nothing to undo');
  Object.assign(st, { pos: st.undo.pos, track: st.undo.track, tag: st.undo.tag, undo: null }); st.log.shift();
}

export function releaseHold(st, name, now = Date.now()) {
  if (!st.track[name]) throw new Error('Unknown ticker');
  st.track[name].hold = null; advance(st, name, now);
}

// Which alerts to send, given what was sent before: one ping per signal, and
// one when bitcoin changes zone (3% of slack on the way down, so hovering at a
// line doesn't buzz the phone all day).
export function pendingAlerts(st, sent, now = Date.now()) {
  const alerts = [], x = ratio(st, now);
  if (x != null) {
    const z = zoneOf(x), was = sent.BTC?.zone;
    if (was == null) sent.BTC = { zone: z };
    else if (z > was || (z < was && x < LINES[was - 1] * 0.97)) alerts.push({ name: 'BTC', key: `zone:${z}`, zone: z, was, x, btc: st.btc, rules: st.rules });
  }
  for (const name of EQUITY) {
    const ev = evaluate(st, name, now), d = ev.due, s = sent[name], t = st.track[name];
    const key = ev.hold ? `hold:${ev.hold.to}` : d?.type === 'out' ? `out:${d.trigger.toFixed(4)}:${d.n}` : d ? `back:${t.backAt}` : null;
    if (key) { if (s?.key !== key) alerts.push({ name, key, ev }); }
    else if (s && x != null && !(s.key.startsWith('back:') && x < 1.03 && t.backAt === +s.key.slice(5))) delete sent[name];
  }
  return alerts;
}

export const usd = (n, d = 2) => (n || 0).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: d, maximumFractionDigits: d });
export const qty = (n) => (n || 0).toLocaleString('en-US', { maximumFractionDigits: n >= 100 ? 1 : 2 });
export const pct = (x, d = 0) => (x >= 0 ? '+' : '−') + Math.abs(x * 100).toFixed(d) + '%';
// Rounded, but never across a line: 1.998 must not read as 2.00.
export const mult = (x) => { const r = Math.round(x * 100) / 100; return (zoneOf(r) === zoneOf(x) && r >= 1.5 === x >= 1.5 ? r : Math.floor(x * 100) / 100).toFixed(2) + 'x'; };
const legText = (legs) => legs.map((l) => `${l.sh ? qty(l.sh) + ' ' : ''}${l.s}`).join(' and ');

export function alertText(a) {
  if (a.name === 'BTC') {
    const { mid, high, step, back } = a.rules, at = `Bitcoin is ${usd(a.btc.p, 0)}, ${mult(a.x)} its 200-week average.`, up = a.zone > a.was;
    return [
      { title: 'Bitcoin fell below its 200-week average', body: `${at} Sell nothing. If you hold preferreds, move ${back}% a month back into stock.` },
      { title: up ? 'Bitcoin is back above its 200-week average' : 'Selling is off', body: `${at} Hold everything. Selling starts at ${usd(a.btc.avg * 2, 0)}.` },
      { title: up ? 'Selling is on: bitcoin passed 2x' : 'Bitcoin is back under 2.5x', body: `${at} Each ${step}% stock gain now means sell ${mid}%.` },
      { title: 'Bitcoin passed 2.5x', body: `${at} Each ${step}% stock gain now means sell ${high}%.` },
    ][a.zone];
  }
  const { name, ev } = a, d = ev.due;
  if (ev.hold) return { title: `${name}: check for a stock split`, body: `Price jumped from ${usd(ev.hold.from)} to ${usd(ev.hold.to)}. ${name} signals are paused until you confirm.` };
  if (d.type === 'out') return { title: `Sell ${Math.round(d.f * 100)}% of ${name}`, body: `${name} passed ${usd(d.trigger)}, ${d.n > 1 ? `${d.n} steps of ${d.step}%` : `up another ${d.step}%`}. Bitcoin is ${mult(ev.ratio)} its 200-week average. Sell ${qty(d.eqShares)} shares (about ${usd(d.usd, 0)}) and buy ${legText(d.legs)}.` };
  return { title: `Buy back ${name}`, body: `Bitcoin is ${mult(ev.ratio)} its 200-week average. Sell ${legText(d.legs)}${d.usd ? ` (about ${usd(d.usd, 0)})` : ''} and buy ${d.usd ? qty(d.eqShares) + ' ' : ''}${name}.` };
}
