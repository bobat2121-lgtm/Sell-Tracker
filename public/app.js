import * as E from './engine.js';
import { LOOKS, dot } from './looks.js';
const { usd, qty, pct } = E;
const $ = (s, r = document) => r.querySelector(s);
const PREVIEW = document.documentElement.hasAttribute('data-preview');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let st = null, ev = {}, info = {}, busyRules = 0;

/* ---------- where the data comes from ---------- */
async function api(path, body) {
  const r = await fetch('/api/' + path, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({ error: 'No answer from the server' }));
  if (r.status === 401 && path !== 'login') { lock(); throw new Error('Locked'); }
  if (!r.ok) throw new Error(d.error || 'Something went wrong');
  return d;
}

const server = {
  get: () => api('state'), positions: (b) => api('positions', b), rules: (b) => api('rules', b),
  trade: (b) => api('trade', b), undo: () => api('undo', {}), release: (name) => api('release', { name }), skip: (name) => api('skip', { name }),
};

// The preview has no server: it runs the same rules on saved example data.
const KEY = 'rotation-preview-2', OLD = 'rotation-preview-1';
const local = (() => {
  if (!PREVIEW) return null;
  let s; const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  s = read(KEY);
  if (!s) {
    const old = read(OLD), mine = old && !old.example; // holdings typed into the first preview
    s = E.migrate(mine ? old : null); s.example = !mine;
    const px = { ASST: [9.38, 9.40], SATA: [77.13, 76.47], MSTR: [58.45, 59.15], STRC: [95.12, 94.36] };
    for (const k in px) s.px[k] = { p: px[k][0], pc: px[k][1], t: 0 };
    s.btc = { p: 45978, avg: 68819 };
    if (!mine) E.setPositions(s, { ASST: { sh: 1000, avg: 7.8 }, MSTR: { sh: 60, avg: 72 } });
  }
  const fresh = () => { s.btc.at = s.btc.avgAt = Date.now(); };
  fresh(); E.applyPrices(s, {}); const sent = {}; E.pendingAlerts(s, sent);
  const done = () => {
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {}
    for (const a of E.pendingAlerts(s, sent)) { sent[a.name] = { key: a.key, zone: a.zone }; ping(E.alertText(a)); }
    return { ...structuredClone(s), undo: !!s.undo, preview: true };
  };
  const go = (f) => async (b) => { fresh(); f(b); return done(); };
  return {
    get: go(() => {}), rules: go((b) => E.setRules(s, b)), trade: go((b) => E.recordTrade(s, b.name, b)), undo: go(() => E.undoTrade(s)), release: go((n) => E.releaseHold(s, n)), skip: go((n) => E.skipSignal(s, n)),
    positions: go((b) => { E.setPositions(s, b); s.example = false; }),
    price: go(([k, p]) => { if (k === 'BTC') E.applyPrices(s, {}, { p }); else { s.px[k].p = p; E.applyPrices(s, { [k]: s.px[k] }); } }),
  };
})();
const data = local || server;

function take(d) {
  const rules = busyRules && st ? st.rules : d.rules;
  st = { pos: d.pos, track: d.track, tag: d.tag, btc: d.btc, rules, px: d.px }; info = d;
  paint();
}
async function load() {
  try { take(await data.get()); $('#lock').hidden = true; $('#app').hidden = false; if (note.net) say(''); }
  catch (e) { if (e.message !== 'Locked') { say('Offline. Showing the last prices.', true); note.net = true; } }
}
const note = {};
function say(t, bad) { const n = $('#note'); n.textContent = t; n.classList.toggle('bad', !!bad); note.net = false; }
function lock() { $('#app').hidden = true; $('#lock').hidden = false; st = null; const a = IOS && !installed(); $('#first').hidden = !a; $('#unlock').hidden = a; }

/* ---------- words and numbers ---------- */
const tween = {};
function roll(key, el, to, fmt) {
  const t = (tween[key] ||= { v: to }); t.to = to; t.el = el; t.fmt = fmt;
  if (calm.matches) t.v = to;
  el.textContent = fmt(t.v);
}

$('#gauges').innerHTML = E.EQUITY.map((n, i) => `<section class="card g" id="g-${n}" style="--d:-${i * 5 + 3}s"><div class="dial"><canvas role="img"></canvas><div class="mid"><b>${n}</b><strong></strong></div></div><p class="be"></p><dl></dl><p class="how"></p></section>`).join('');
const KNOBS = [['step', 'Gain per step', '+', 5], ['mid', 'Sell from 2x to 2.5x', '', 1], ['high', 'Sell above 2.5x', '', 1], ['back', 'Buy back a month', '', 5]];
$('#knobs').innerHTML = KNOBS.map(([k, l, sign]) => `<div class="knob"><canvas id="k-${k}" tabindex="0" role="slider" aria-label="${l}, percent" aria-valuemin="${E.LIMITS[k][0]}" aria-valuemax="${E.LIMITS[k][1]}"></canvas><div class="v">${sign}<input id="i-${k}" inputmode="decimal" autocomplete="off" aria-label="${l}, percent">%</div><label for="i-${k}">${l}</label></div>`).join('');

function paint() {
  if (!st) return;
  for (const n of E.EQUITY) ev[n] = E.evaluate(st, n);
  const list = E.EQUITY.map((n) => ev[n]);

  $('#ticker').innerHTML = E.SYMBOLS.map((s) => { const q = st.px[s]; if (!q) return `<div><b>${s}</b>—</div>`; const c = q.p / q.pc - 1; return `<div><b>${s}</b>${usd(q.p)}<i class="${c >= 0 ? 'up' : 'down'}">${pct(c, 1)}</i></div>`; }).join('');
  $('#status').textContent = info.preview ? 'Preview · example prices' : info.feedError ? 'Price feed problem' : `${info.open ? 'Live' : 'Market closed'}${info.checked ? ' · ' + new Date(info.checked).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''}`;

  const due = list.filter((e) => e.due), held = list.filter((e) => e.hold), any = E.SYMBOLS.some((s) => st.pos[s].sh > 0), R = st.rules;
  const x = E.ratio(st), z = E.zoneOf(x), avg = st.btc?.avg || 0;
  const near = list.filter((e) => e.tracked && !e.hold).map((e) => ({ e, away: e.next / e.price - 1 })).sort((a, b) => a.away - b.away)[0];
  const share = (d) => Math.round(d.f * 100) + '%';
  $('#verdict').innerHTML = !any ? 'Enter your <em>shares</em> to start.'
    : due.length > 1 ? (due[0].due.type === 'out' ? 'Time to sell some of <em>both</em> stocks.' : 'Time to buy back <em>both</em> stocks.')
    : due.length ? (due[0].due.type === 'out' ? `Time to sell <em>${share(due[0].due)}</em> of your <em>${due[0].name}</em>.` : `Time to buy back <em>${due[0].name}</em>.`)
    : z == null ? 'Waiting for <em>bitcoin</em> prices.'
    : z < 2 ? `Hold everything until bitcoin hits <em>${usd(avg * 2, 0)}</em>.`
    : near ? `Selling is on. <em>${near.e.name}</em> is next at <em>${usd(near.e.next)}</em>.` : 'Waiting for <em>prices</em>.';

  roll('mult', $('#mult'), x || 0, (v) => (x == null ? '—' : E.mult(v)));
  $('#btcp').textContent = st.btc?.p ? `BTC ${usd(st.btc.p, 0)}` : 'No BTC price'; $('#btca').textContent = `200-week average${avg ? ' ' + usd(avg, 0) : ''}`;
  $('#zones').innerHTML = [R.back ? 'Buy back' : 'Hold', 'Hold', `Sell ${R.mid}%`, `Sell ${R.high}%`].map((l, i) => `<li${i === z ? ' class="on" aria-current="true"' : ''}>${l}</li>`).join('');
  $('#zone').setAttribute('aria-label', x == null ? 'Bitcoin zone unknown' : `Bitcoin is ${E.mult(x)} its 200-week average. Selling starts at 2x, ${usd(avg * 2, 0)}, and doubles at 2.5x, ${usd(avg * 2.5, 0)}.`);
  aim.zone = x == null ? 0 : zoneAt(x);

  const legs = (d) => d.legs.map((l) => `<b>${l.sh ? qty(l.sh) + ' ' : ''}${l.s}</b>`).join(' and '), acts = (n) => `<div class="row"><button class="btn solid" data-trade="${n}">I made this trade</button><button class="link" data-skip="${n}">Skip</button></div>`;
  $('#due').innerHTML = held.map((e) => `<section class="card act"><p><b>${e.name}</b> jumped from ${usd(e.hold.from)} to ${usd(e.hold.to)}.</p><p class="small">If it split, edit your shares and average price. Signals for ${e.name} are paused until then.</p><button class="btn" data-release="${e.name}">The move is real</button></section>`).join('')
    + due.map((e) => { const d = e.due; return d.type === 'out'
      ? `<section class="card act"><p>Sell <b>${qty(d.eqShares)} ${e.name}</b> (${usd(d.usd, 0)}) and buy ${legs(d)}.</p><p class="small">${e.name} passed ${usd(d.trigger)}, ${pct(d.triggerGain)} over break-even${d.n > 1 ? `. That is ${d.n} steps at once` : ''}. Close to a year of holding? Waiting for long-term can cut the tax.</p>${acts(e.name)}</section>`
      : `<section class="card act"><p>Sell ${legs(d)}${d.usd ? ` (${usd(d.usd, 0)})` : ''} and buy <b>${d.usd ? qty(d.eqShares) + ' ' : ''}${e.name}</b>.</p><p class="small">Bitcoin is under its 200-week average. This is ${share(d)} of the preferreds held for ${e.name}. The next one is due in 30 days.</p>${acts(e.name)}</section>`; }).join('');

  const val = (s) => st.pos[s].sh * (st.px[s]?.p || 0), cost = E.SYMBOLS.reduce((a, s) => a + st.pos[s].sh * st.pos[s].avg, 0);
  const eq = E.EQUITY.reduce((a, s) => a + val(s), 0), pf = E.PREFS.reduce((a, s) => a + val(s), 0), tot = eq + pf;
  roll('total', $('#total'), tot, (v) => usd(v, v < 1e6 ? 2 : 0));
  $('#pl').textContent = cost > 0 && tot > 0 ? `${tot >= cost ? '+' : '−'}${usd(Math.abs(tot - cost), 0)} (${pct(tot / cost - 1, 1)})` : ''; $('#pl').className = tot >= cost ? 'up' : 'down';
  $('#eqv').textContent = `Equity ${usd(eq, 0)}`; $('#pfv').textContent = `Preferred ${usd(pf, 0)}`;
  aim.split = tot ? eq / tot : 1;

  for (const e of list) {
    const g = $('#g-' + e.name), big = $('strong', g);
    g.classList.toggle('on', !!e.due);
    if (e.gain == null) { delete tween[e.name]; big.textContent = '—'; } else roll(e.name, big, e.gain, (v) => pct(v, 1));
    $('.be', g).innerHTML = e.cost > 0 ? `<i>Break-even</i><i>Cost</i> ${usd(e.cost)}` : 'No shares';
    $('dl', g).innerHTML = e.cost > 0 && e.shares ? `<dt>Step ${e.done + 1}, +${st.rules.step}%</dt><dd class="o">${usd(e.next)}</dd>` : '';
    $('.how', g).textContent = !e.shares ? 'Tap Edit holdings' : e.nextSize ? `Then sell ${qty(e.shares * e.nextSize)} sh` : z == null ? 'Waiting for bitcoin' : 'No sale under 2x';
    // Gauge scale: from the last step (or 30% under break-even) up to the next one.
    const hi = e.next || 1, lo = Math.min((e.done ? e.prev : (e.cost || 1) * 0.7), (e.price || 1) * 0.92), f = (v) => Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
    aim[e.name] = { at: e.price && e.cost ? (e.due ? 1 : f(e.price)) : 0, be: e.cost > lo && e.cost < hi ? f(e.cost) : -1, hot: !!e.due };
    $('canvas', g).setAttribute('aria-label', e.cost ? `${e.name} at ${usd(e.price)}. Break-even ${usd(e.cost)}. Next step at ${usd(e.next)}.` : `${e.name}, no shares entered`);
  }
  heat = due.length ? 1 : z >= 2 ? 0.6 : (x || 0) / 4;

  for (const [k] of KNOBS) { const i = $('#i-' + k); if (document.activeElement !== i) { i.value = st.rules[k]; i.style.width = String(i.value).length + 0.15 + 'ch'; } aim['k-' + k] = (st.rules[k] - E.LIMITS[k][0]) / (E.LIMITS[k][1] - E.LIMITS[k][0]); const c = $('#k-' + k); c.setAttribute('aria-valuenow', st.rules[k]); }
  $('#reset').hidden = Object.keys(E.TESTED).every((k) => st.rules[k] === E.TESTED[k]);
  $('#undo').hidden = !info.undo; $('#addKey').hidden = PREVIEW || !(info.needKey || /key/.test(info.feedError || ''));
  $('#alerts').textContent = PREVIEW ? 'Show a sample alert' : subbed ? 'Send a test alert' : 'Turn on alerts'; $('#alerts').classList.toggle('solid', !PREVIEW && !subbed);
  $('#lockNow').hidden = PREVIEW;
  if (info.feedError && !PREVIEW) say(`Prices: ${info.feedError}`, true);
  if (PREVIEW) tryPanel();
  if (calm.matches) draw(0);
}

/* ---------- dials ---------- */
let saveT;
function setRule(k, v, now) {
  if (!st || !Number.isFinite(v)) return;
  const s = { rules: st.rules }; E.setRules(s, { [k]: v }); st.rules = s.rules;
  busyRules = 1; clearTimeout(saveT); saveT = setTimeout(saveRules, now ? 0 : 700); paint();
}
async function saveRules() {
  const sentRules = JSON.stringify(st.rules);
  try { const d = await data.rules(st.rules); if (JSON.stringify(st.rules) === sentRules) busyRules = 0; take(d); }
  catch (e) { busyRules = 0; say(e.message + '. The dial was not saved.', true); load(); }
}
for (const [k, , , inc] of KNOBS) {
  const c = $('#k-' + k), i = $('#i-' + k); let from = null;
  c.onpointerdown = (e) => { c.setPointerCapture(e.pointerId); from = { x: e.clientX, y: e.clientY, v: st.rules[k] }; };
  c.onpointermove = (e) => { if (!from) return; clearTimeout(saveT); const d = (e.clientX - from.x + from.y - e.clientY) / 7, v = Math.round((from.v + d * inc) / inc) * inc; if (v !== st.rules[k]) { setRule(k, v); navigator.vibrate?.(4); } };
  c.onpointerup = c.onpointercancel = () => { if (from && st.rules[k] !== from.v) { clearTimeout(saveT); saveRules(); } from = null; };
  c.onkeydown = (e) => { const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); setRule(k, st.rules[k] + d * inc); } };
  i.onfocus = () => { i.style.width = '3.6ch'; i.select(); };
  i.onchange = () => { const v = parseFloat(i.value); i.blur(); Number.isFinite(v) ? setRule(k, v, true) : paint(); i.value = st.rules[k]; };
  i.onkeydown = (e) => { if (e.key === 'Enter') i.blur(); };
}
$('#reset').onclick = () => { st.rules = { ...E.TESTED }; busyRules = 1; clearTimeout(saveT); paint(); saveRules(); };

/* ---------- sheets ---------- */
const val = (i) => { const v = i.value.replace(/[$,\s]/g, ''); return v === '' ? 0 : Number(v); };
const field = (id, v, label) => `<input id="${id}" inputmode="decimal" autocomplete="off" placeholder="0" enterkeyhint="next" aria-label="${label}" value="${v || ''}">`;
const tidy = (n, d) => (n ? String(+n.toFixed(d)) : '');
const NAMES = { ASST: 'Strive', SATA: 'Strive pref', MSTR: 'Strategy', STRC: 'Strategy pref' };
$('#edit').onclick = () => {
  const p = info.example ? null : st.pos;
  $('#rows').innerHTML = E.SYMBOLS.map((s) => `<label><b>${s}<small>${NAMES[s]}</small></b>${field('sh-' + s, tidy(p?.[s].sh, 4), s + ' shares')}${field('av-' + s, tidy(p?.[s].avg, 4), s + ' average price')}</label>`).join('');
  openSheet('#holdings');
};
sheet('#holdings', async () => {
  const pos = {};
  for (const s of E.SYMBOLS) {
    const sh = val($('#sh-' + s)), avg = val($('#av-' + s));
    if (!(sh >= 0) || !(avg >= 0)) throw new Error(`${s}: use numbers only`);
    if (sh > 0 && !avg) throw new Error(`${s} needs an average price`);
    pos[s] = { sh, avg: sh ? avg : 0 };
  }
  take(await data.positions(pos));
});
let trading = null;
$('#due').onclick = async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  for (const k of ['release', 'skip']) if (b.dataset[k]) { try { take(await data[k](b.dataset[k])); } catch (x) { say(x.message, true); } return; }
  const v = ev[b.dataset.trade], d = v.due, out = d.type === 'out'; trading = { name: v.name, type: d.type, n: d.legs.length };
  const row = (id, name, word, sh, px) => `<div><b>${name}<small>${word}</small></b>${field(id + '-sh', tidy(sh, 4), word + ' shares')}${field(id + '-px', tidy(px, 4), word + ' price')}</div>`;
  const eq = row('t-eq', v.name, out ? 'Sold' : 'Bought', d.eqShares, v.price);
  // ASST money can go into either preferred; STRC is the tested choice.
  const pick = (l) => (out && v.name === 'ASST' ? '<select id="t-0-s" aria-label="Preferred bought"><option>STRC</option><option>SATA</option></select>' : l.s);
  const pf = d.legs.map((l, i) => row('t-' + i, pick(l), out ? 'Bought' : 'Sold', l.sh, l.px)).join('');
  trading.syms = d.legs.map((l) => l.s);
  $('#trade h2').textContent = out ? `Sell ${v.name}` : `Buy back ${v.name}`;
  $('#legs').innerHTML = `<div class="grid4"><span></span><span>Shares</span><span>Price</span></div>` + (out ? eq + pf : pf + eq);
  const sel = $('#t-0-s'); if (sel) sel.onchange = () => { const px = st.px[sel.value]?.p || 0; $('#t-0-px').value = tidy(px, 4); $('#t-0-sh').value = px ? tidy(d.usd / px, 4) : ''; };
  openSheet('#trade');
};
sheet('#trade', async () => take(await data.trade({ name: trading.name, type: trading.type, eq: { sh: val($('#t-eq-sh')), px: val($('#t-eq-px')) }, legs: trading.syms.map((s, i) => ({ s: $(`#t-${i}-s`)?.value || s, sh: val($(`#t-${i}-sh`)), px: val($(`#t-${i}-px`)) })) })));
function openSheet(id) { $(id + ' .err').textContent = ''; $(id).showModal(); }
function sheet(id, save) {
  const d = $(id), f = $('form', d);
  $('.cancel', d).onclick = () => { guided = false; d.close(); };
  d.onclick = (e) => { if (e.target === d) d.close(); };
  f.addEventListener('focusin', (e) => e.target.select?.());
  f.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { const a = [...f.querySelectorAll('input')], n = a[a.indexOf(e.target) + 1]; if (n) { e.preventDefault(); n.focus(); } } });
  f.onsubmit = async (e) => { e.preventDefault(); const b = $('.solid', f); b.disabled = true; try { await save(); d.close(); if (guided) setTimeout(guide, 350); } catch (x) { $('.err', f).textContent = x.message; } b.disabled = false; };
}
$('#undo').onclick = async () => { try { take(await data.undo()); } catch (e) { say(e.message, true); } };

/* ---------- alerts ---------- */
let subbed = false;
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const installed = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const canPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

async function subscribe() {
  const reg = await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(info.vapid) }));
  await api('subscribe', sub.toJSON()); subbed = true;
}
// Phones quietly change a phone's alert address now and then. If alerts were
// already allowed here, hand the server the current one each time the app opens.
async function renew() { if (PREVIEW || !canPush() || Notification.permission !== 'granted') return; try { await subscribe(); paint(); } catch {} }

$('#alerts').onclick = async (e) => {
  if (PREVIEW) return ping(E.alertText({ name: 'ASST', ev: { price: 10.14, gain: 0.3, ratio: 2.04, due: { type: 'out', n: 1, step: 30, trigger: 10.14, f: 0.1, usd: 1014, eqShares: 100, legs: [{ s: 'STRC', sh: 10.66 }] } } }));
  if (subbed) return test(e.target);
  const how = $('#how'), on = $('#enable'); on.hidden = false;
  if (IOS && !installed()) { how.innerHTML = '<ol><li>Tap the <b>Share</b> button in Safari.</li><li>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li><li>Open Sell Tracker from its new icon and unlock it.</li><li>Tap <b>Turn on alerts</b> there.</li></ol>'; on.hidden = true; }
  else if (!canPush()) { how.innerHTML = '<p>This browser can’t receive alerts. Open this page in Chrome on Android, or Safari on iPhone.</p>'; on.hidden = true; }
  else if (Notification.permission === 'denied') { how.innerHTML = '<p>Alerts are blocked for this app. Open your phone’s <b>Settings</b>, find Sell Tracker (or your browser) under <b>Notifications</b>, and allow them. Then come back here.</p>'; on.hidden = true; }
  else how.innerHTML = '<p>You’ll get a ping when it’s time to sell or buy back, and when bitcoin moves into a new zone. Your phone will ask you to allow notifications.</p>';
  openSheet('#phone');
};
sheet('#phone', async () => {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications weren’t allowed, so alerts are still off.');
  await subscribe(); setTimeout(() => test($('#alerts')), 300);
});
async function test(b) { b.disabled = true; try { take(await api('test', {})); say('Test alert sent. It should reach this phone in a few seconds.'); } catch (x) { subbed = false; paint(); say(x.message, true); } b.disabled = false; }
let pingT;
function ping({ title, body }) { const p = $('#ping'); p.hidden = true; $('b', p).textContent = title; $('span', p).textContent = body; void p.offsetWidth; p.hidden = false; clearTimeout(pingT); pingT = setTimeout(() => (p.hidden = true), 6000); p.onclick = () => (p.hidden = true); }

/* ---------- lock and first run ---------- */
$('#anyway').onclick = () => { $('#first').hidden = true; $('#unlock').hidden = false; $('#code').focus(); };
// After the first unlock, ask only for what is still missing, one sheet at a time.
let guided = false;
function guide(on = true) {
  guided = on; if (!on || PREVIEW || !st || document.querySelector('dialog[open]')) return;
  if (info.needKey) return openSheet('#price');
  if (!E.SYMBOLS.some((s) => st.pos[s].sh > 0)) return $('#edit').click();
  if (!subbed && canPush() && Notification.permission !== 'denied') return $('#alerts').click();
  guided = false;
}
sheet('#price', async () => { take(await api('key', { key: $('#fkey').value })); $('#fkey').value = ''; });
$('#addKey').onclick = () => openSheet('#price');
$('#lock').onsubmit = async (e) => { e.preventDefault(); try { await api('login', { passcode: $('#code').value }); $('#code').value = ''; $('#lockMsg').textContent = ''; await load(); await renew(); guide(); } catch (x) { $('#lockMsg').textContent = x.message; } };
$('#lockNow').onclick = async () => { try { await api('logout', {}); lock(); } catch {} };

/* ---------- preview only: drag a price and watch the rules react ---------- */
function tryPanel() {
  const t = $('#try');
  if (t.hidden) {
    t.hidden = false;
    t.innerHTML = `<p>Try it: move bitcoin past 2x, then raise a stock by 30%. The live app uses market prices.</p>` + ['BTC', ...E.EQUITY].map((n) => `<label for="p-${n}">${n}<input type="range" id="p-${n}"><output></output></label>`).join('');
    for (const n of ['BTC', ...E.EQUITY]) $('#p-' + n).oninput = async (e) => take(await local.price([n, +e.target.value]));
  }
  for (const n of ['BTC', ...E.EQUITY]) {
    const i = $('#p-' + n), p = n === 'BTC' ? st.btc.p : st.px[n].p, c = n === 'BTC' ? st.btc.avg : st.pos[n].avg || p, set = (k, v) => { if (i[k] !== v) i[k] = v; };
    set('min', String(+(c * 0.4).toFixed(2))); set('max', String(+Math.max(c * 3.2, p).toFixed(2))); i.step = n === 'BTC' ? 100 : 0.01; if (document.activeElement !== i) i.value = p; $('output', i.parentNode).textContent = usd(p, n === 'BTC' ? 0 : 2);
  }
}

/* ---------- design: strands everywhere, a wave for bitcoin, which can change ---------- */
let look;
function setLook(id, keep) {
  if (!LOOKS[id]) id = Object.keys(LOOKS)[0];
  look = LOOKS[id];
  if (keep) try { localStorage.setItem('btc-look-2', id); } catch {}
  for (const b of document.querySelectorAll('#looks button')) b.setAttribute('aria-pressed', b.dataset.look === id);
  if (calm.matches) draw(0);
}
const pick = (e) => { const b = e.target.closest('button'); if (b) setLook(b.dataset.look, true); };
$('#looks').innerHTML = Object.entries(LOOKS).map(([k, l]) => `<button data-look="${k}">${l.name}</button>`).join(''); $('#looks').onclick = pick;
$('#design').onclick = () => { const l = $('#looks'); l.hidden = !l.hidden; $('#design').setAttribute('aria-expanded', !l.hidden); if (!l.hidden) l.scrollIntoView({ block: 'nearest' }); };

/* ---------- motion: fine strands that drift, tighten and warm near a trigger ---------- */
const aim = { split: 1 }, cur = {}, boxes = new Map();
let heat = 0, warm = 0, last = 0;
const OR = '247,147,26', CR = '242,237,227', SIN = Math.sin;
function fit(c) {
  let b = boxes.get(c);
  if (!b) { b = { g: c.getContext('2d') }; boxes.set(c, b); new ResizeObserver(() => { b.w = c.clientWidth; b.h = c.clientHeight; const d = Math.min(2, devicePixelRatio || 1); c.width = b.w * d; c.height = b.h * d; b.g.setTransform(d, 0, 0, d, 0, 0); if (calm.matches) draw(0); }).observe(c); }
  if (!b.w) return null;
  b.g.clearRect(0, 0, b.w, b.h); return b;
}
const ease = (k, to, r = 0.09) => (cur[k] = cur[k] == null || calm.matches ? to : cur[k] + (to - cur[k]) * r);

function background(t) {
  const b = fit($('#flow')); if (!b) return; const { g, w, h } = b, N = 24, seg = 22;
  for (let i = 0; i < N; i++) {
    const u = i / (N - 1), base = h * (0.02 + u * 1.02), a = 0.05 + 0.05 * SIN(i * 1.7 + t * 0.16) + warm * 0.05;
    g.beginPath();
    for (let j = 0; j <= seg; j++) {
      const x = j / seg, y = base + h * 0.055 * SIN(x * 3.1 + t * 0.11 + u * 5) + h * 0.032 * SIN(x * 6.3 - t * 0.17 + u * 9) + h * 0.012 * SIN(x * 13 + t * 0.29 + i);
      j ? g.lineTo(x * w, y) : g.moveTo(x * w, y);
    }
    g.strokeStyle = `rgba(${i % 4 === 1 ? CR : OR},${Math.max(0.02, a * (i % 4 === 1 ? 0.6 : 1.25))})`; g.lineWidth = 1; g.stroke();
  }
}

function gauge(n, t) {
  const a = aim[n], b = a && fit($(`#g-${n} canvas`)); if (!b) return;
  const at = ease(n + 'at', a.at), be = a.be < 0 ? -1 : ease(n + 'be', a.be), hot = ease(n + 'hot', a.hot ? 1 : 0);
  LOOKS.strands.gauge(b.g, b.w, b.h, t, { at, be, hot, near: Math.max(hot, at ** 3) });
}

// Each zone keeps a fixed width, so its label underneath always fits.
const ZW = [0, 0.22, 0.58, 0.76, 1], ZX = [0.4, 1, 2, 2.5, 3.5];
function zoneAt(x) { const c = Math.min(3.5, Math.max(0.4, x)), i = ZX.findIndex((v, j) => j < 4 && c <= ZX[j + 1]); return ZW[i] + ((c - ZX[i]) / (ZX[i + 1] - ZX[i])) * (ZW[i + 1] - ZW[i]); }
// The meter's color: each band runs from a lighter to a richer shade of one hue.
const HUES = [[0.4, 1, [205, 189, 255], [165, 134, 248]], [1, 1.5, [146, 200, 255], [66, 146, 252]], [1.5, 2, [148, 231, 178], [46, 192, 106]], [2, 2.5, [255, 233, 145], [250, 200, 24]], [2.5, 3.5, [255, 150, 141], [240, 58, 50]]];
function hue(x) { const [a, b, lo, hi] = HUES.findLast((h) => x >= h[0]) || HUES[0], k = Math.min(1, Math.max(0, (x - a) / (b - a))); return lo.map((v, i) => Math.round(v + (hi[i] - v) * k)).join(); }
let shown;
function zones(t) {
  const b = fit($('#zone')); if (!b) return; const { g, w, h } = b, at = ease('zone', aim.zone || 0) * w, m = h / 2 + 4, now = hue(tween.mult?.v || 0); // same value as the number on screen
  if (now !== shown) $('.btc').style.setProperty('--now', `rgb(${(shown = now)})`);
  const y = look.zone(g, w, m, t, at, now) ?? m;
  g.font = '500 11.5px Plex, system-ui, sans-serif'; g.textAlign = 'center';
  [[0.22, '1x'], [0.58, '2x'], [0.76, '2.5x']].forEach(([f, l], i) => { const X = f * w; g.beginPath(); g.moveTo(X, m - 10); g.lineTo(X, m + 11); g.strokeStyle = `rgba(${CR},.9)`; g.lineWidth = 2; g.lineCap = 'round'; g.stroke(); g.fillStyle = `rgba(${CR},.9)`; g.fillText(l, X, 9); });
  dot(g, Math.min(w - 6, Math.max(6, at)), y, t, 0, 4.4, now);
}

function knob(k, t) { const id = 'k-' + k, b = aim[id] != null && fit($('#' + id)); if (b) LOOKS.strands.knob(b.g, b.w / 2, ease(id, aim[id], 0.25), t); }
function split(t) { const b = fit($('#split')); if (b) LOOKS.strands.split(b.g, b.w, b.h, t, ease('split', aim.split) * b.w); }

function draw(ms) {
  const t = ms / 1000; warm += (heat - warm) * 0.03;
  background(t);
  if (!st || $('#app').hidden) return;
  for (const n of E.EQUITY) gauge(n, t);
  for (const [k] of KNOBS) knob(k, t);
  split(t); zones(t);
  for (const k in tween) { const x = tween[k]; if (x.v === x.to) continue; x.v += (x.to - x.v) * 0.16; if (Math.abs(x.v - x.to) < Math.abs(x.to) * 1e-4 + 1e-4) x.v = x.to; x.el.textContent = x.fmt(x.v); }
}
function loop(ms) { if (calm.matches || document.hidden) return; if (ms - last > 30) { last = ms; draw(ms); } requestAnimationFrame(loop); }
const wake = () => { if (!document.hidden && !calm.matches) requestAnimationFrame(loop); };
document.addEventListener('visibilitychange', () => { wake(); if (!document.hidden) load(); });
calm.addEventListener?.('change', () => (calm.matches ? draw(0) : wake()));

{ let id; try { id = localStorage.getItem('btc-look-2'); } catch {} setLook(id); }
load().then(() => st && renew()); wake();
if (!PREVIEW) setInterval(() => { if (!document.hidden && $('#lock').hidden) load(); }, 10000);
