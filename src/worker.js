import { DurableObject } from 'cloudflare:workers';
import * as E from '../public/engine.js';
import { makeVapid, sendPush, validSub, b64 } from './push.js';

const json = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers } });
const hash = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const same = (a, b) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; };

// The setup page shows these as examples. Left unchanged, they count as empty.
const real = (v) => (v && !/^(choose-a-passcode|paste-your-key)$/.test(v.trim()) ? v.trim() : '');

// Regular session, New York time. Holidays are caught by the age of the quote.
export function marketOpen(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((x) => [x.type, x.value]));
  const m = +p.hour * 60 + +p.minute;
  return !['Sat', 'Sun'].includes(p.weekday) && m >= 570 && m < 960;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    const desk = env.DESK.get(env.DESK.idFromName('desk'));
    if (req.method !== 'GET') {
      // Only this app's own pages may change anything.
      if (req.headers.get('Origin') !== url.origin) return json({ error: 'Refused' }, 403);
      if (Number(req.headers.get('Content-Length') || 0) > 10000) return json({ error: 'Too large' }, 413);
    }
    const token = /(?:^|;\s*)desk=([\w-]+)/.exec(req.headers.get('Cookie') || '')?.[1] || '';
    let body = {};
    if (req.method === 'POST') { try { body = await req.json(); } catch { return json({ error: 'Bad request' }, 400); } }
    const r = await desk.handle(req.method, url.pathname.slice(5), body || {}, token, req.headers.get('CF-Connecting-IP') || 'local', url.origin);
    const headers = r.cookie != null ? { 'Set-Cookie': `desk=${r.cookie}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${r.cookie ? 31536000 : 0}${url.protocol === 'https:' ? '; Secure' : ''}` } : {};
    return json(r.body, r.status || 200, headers);
  },
};

export class Desk extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const kv = (this.kv = ctx.storage.kv);
    this.st = E.migrate(kv.get('state'));
    this.meta = kv.get('meta') || { sent: {}, subs: [], tokens: [], fails: [], checked: 0, feed: { failing: 0, warned: 0 }, origin: '' };
    ctx.blockConcurrencyWhile(async () => {
      this.vapid = kv.get('vapid');
      if (!this.vapid) kv.put('vapid', (this.vapid = await makeVapid()));
    });
  }

  // The watcher runs on this object's own alarm clock, not a cron schedule, so
  // it doesn't use up the account's limited number of cron triggers.
  async wind() { if ((await this.ctx.storage.getAlarm()) == null) await this.ctx.storage.setAlarm(Date.now() + this.gap()); }
  gap() { return Number(this.env.DEV_TICK_MS) || (this.open() ? 15e3 : 3e5); }
  async alarm() {
    // Set the next alarm first: a failed check must never stop the watch.
    await this.ctx.storage.setAlarm(Date.now() + this.gap());
    try { await this.check(); } catch (e) { console.error('check failed', e.message); }
  }
  save() { this.kv.put('state', this.st); this.kv.put('meta', this.meta); }
  open() { return this.env.DEV_ALWAYS_OPEN === '1' || marketOpen(); }

  view() {
    const { st, meta } = this;
    return { ...st, undo: !!st.undo, log: st.log.slice(0, 5), checked: meta.checked, open: this.open(), devices: meta.subs.length, feedError: meta.feed.error || null, needKey: !this.key(), vapid: this.vapid.pub };
  }

  key() { return this.meta.key || real(this.env.FINNHUB_KEY); }

  async login(body, ip, origin) {
    const code = real(this.env.APP_PASSCODE);
    if (code.length < 8) return { status: 503, body: { error: 'This app has no passcode yet. In Cloudflare, open this Worker, then Settings, and set APP_PASSCODE to 8 or more characters.' } };
    const now = Date.now(), m = this.meta;
    m.fails = m.fails.filter((f) => f.at > now - 9e5);
    if (m.fails.filter((f) => f.ip === ip).length >= 5 || m.fails.length >= 50) return { status: 429, body: { error: 'Too many tries. Wait 15 minutes.' } };
    // Count the try before checking it, so parallel guesses can't slip past.
    const tryRec = { ip, at: now };
    m.fails.push(tryRec); this.save();
    if (!same(await hash(String(body.passcode || '')), await hash(code))) return { status: 401, body: { error: 'That passcode is not right' } };
    m.fails = m.fails.filter((f) => f !== tryRec);
    const token = b64(crypto.getRandomValues(new Uint8Array(32)));
    m.tokens = [...m.tokens, { h: b64(await hash(token)), at: now, c: b64(await hash('v1' + code)) }].slice(-10);
    m.origin = origin; this.save(); await this.wind();
    return { cookie: token, body: { ok: true } };
  }

  async authed(token) {
    const code = real(this.env.APP_PASSCODE);
    if (!token || code.length < 8) return false;
    const h = b64(await hash(token)), c = b64(await hash('v1' + code));
    // Changing the passcode signs every device out.
    return this.meta.tokens.some((t) => t.h === h && t.c === c);
  }

  async handle(method, path, body, token, ip, origin) {
    if (method === 'POST' && path === 'login') return this.login(body, ip, origin);
    if (!(await this.authed(token))) return { status: 401, body: { error: 'Locked' } };
    const { st, meta } = this;
    try {
      if (method === 'GET' && path === 'state') { await this.wind(); await this.refresh(this.open() ? 10e3 : 6e5); return { body: this.view() }; }
      if (method !== 'POST') return { status: 404, body: { error: 'Not found' } };
      switch (path) {
        case 'positions': E.setPositions(st, body); break;
        case 'rules': E.setRules(st, body); break;
        case 'trade': E.recordTrade(st, body.name, body); delete meta.sent[body.name]; break;
        case 'skip': E.skipSignal(st, body.name); delete meta.sent[body.name]; break;
        case 'undo': E.undoTrade(st); break;
        case 'release': E.releaseHold(st, body.name); break;
        case 'subscribe':
          if (!validSub(body, this.env.DEV_PUSH_HOST)) throw new Error('This browser gave an alert address the app does not recognise');
          meta.subs = [...meta.subs.filter((s) => s.endpoint !== body.endpoint), { endpoint: body.endpoint, keys: { p256dh: body.keys.p256dh, auth: body.keys.auth } }].slice(-5);
          break;
        case 'key': { // checked before it is kept, and never sent back to a screen
          const k = String(body.key || '').trim();
          if (!/^[\w-]{10,80}$/.test(k)) throw new Error('That does not look like a Finnhub key');
          for (const s of E.EQUITY) await this.quote(s, k);
          meta.key = k; this.tried = this.prefsAt = 0; this.save(); await this.refresh(0);
          return { body: this.view() };
        }
        case 'test': {
          const n = await this.push({ title: 'Alerts are working', body: 'You will get a ping like this when it is time to sell or buy back.' });
          if (!n) throw new Error('No phone received it. Turn alerts on again.');
          return { body: this.view() };
        }
        case 'logout': { const h = b64(await hash(token)); meta.tokens = meta.tokens.filter((t) => t.h !== h); this.save(); return { cookie: '', body: { ok: true } }; }
        default: return { status: 404, body: { error: 'Not found' } };
      }
      this.save();
      this.ctx.waitUntil(this.alert());
      return { body: this.view() };
    } catch (e) { return { status: 400, body: { error: e.message } }; }
  }

  async quote(symbol, key = this.key()) {
    if (!key) throw new Error('add your price key');
    const r = await fetch(`${this.env.FINNHUB_BASE || 'https://finnhub.io/api/v1'}/quote?symbol=${symbol}`, { headers: { 'X-Finnhub-Token': key }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'price key refused' : `price service error ${r.status}`);
    const q = await r.json();
    if (!(q.c > 0)) throw new Error(`no price for ${symbol}`);
    return { p: q.c, pc: q.pc || q.c, t: q.t || Math.floor(Date.now() / 1000) };
  }

  async json(url) {
    const r = await fetch(url, { headers: { 'User-Agent': 'sell-tracker-app' }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`bitcoin price service error ${r.status}`);
    return r.json();
  }
  // Kraken first, Coinbase if it fails. Both are public and need no key.
  async first(...tries) { let err; for (const t of tries) { try { const v = await t(); if (v > 0) return v; throw new Error('no bitcoin price'); } catch (e) { err = e; } } throw err; }

  bitcoin() {
    const k = this.env.KRAKEN_BASE || 'https://api.kraken.com/0/public', c = this.env.COINBASE_BASE || 'https://api.exchange.coinbase.com';
    return this.first(
      async () => Number(Object.values((await this.json(`${k}/Ticker?pair=XBTUSD`)).result)[0].c[0]),
      async () => Number((await this.json(`${c}/products/BTC-USD/ticker`)).price));
  }

  // The plain average of the last 200 weekly closes, this week's included.
  average() {
    const k = this.env.KRAKEN_BASE || 'https://api.kraken.com/0/public', c = this.env.COINBASE_BASE || 'https://api.exchange.coinbase.com', mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    return this.first(
      async () => {
        const res = (await this.json(`${k}/OHLC?pair=XBTUSD&interval=10080`)).result, rows = Object.values(res).find(Array.isArray).slice(-200);
        if (rows.length < 200 || rows.at(-1)[0] - rows[0][0] !== 199 * 604800 || Date.now() / 1000 - rows.at(-1)[0] > 9 * 86400) throw new Error('bitcoin history is incomplete');
        return mean(rows.map((x) => Number(x[4])));
      },
      async () => { // 1,400 daily closes, 280 at a time
        const day = 864e5, now = Date.now(), all = new Map();
        for (let i = 0; i < 5; i++) for (const x of await this.json(`${c}/products/BTC-USD/candles?granularity=86400&start=${new Date(now - (i + 1) * 280 * day).toISOString()}&end=${new Date(now - i * 280 * day).toISOString()}`)) all.set(x[0], x[4]);
        const days = [...all].sort((a, b) => b[0] - a[0]).slice(0, 1400);
        if (days.length < 1390) throw new Error('bitcoin history is incomplete');
        return mean(days.map((x) => x[1]));
      });
  }

  // Shared by the screen (every 10s while open) and the 15-second check.
  refresh(maxAge) {
    if (Date.now() - (this.tried || 0) < maxAge) return;
    this.tried = Date.now();
    return (this.busy ||= (async () => {
      // The two stocks and bitcoin every time; the preferreds once a minute, to
      // stay far under the free price limit of 60 calls a minute.
      const prefs = Date.now() - (this.prefsAt || 0) > 55e3, got = {}, errs = prefs ? {} : { ...this.prefErrs };
      if (prefs) this.prefsAt = Date.now();
      await Promise.all((prefs ? E.SYMBOLS : E.EQUITY).map(async (s) => { try { got[s] = await this.quote(s); } catch (e) { errs[s] = e.message; } }));
      if (prefs) this.prefErrs = Object.fromEntries(E.PREFS.filter((s) => errs[s]).map((s) => [s, errs[s]]));
      const now = Date.now(), old = this.st.btc, btc = {};
      try { btc.p = await this.bitcoin(); btc.at = now; } catch (e) { errs.Bitcoin = e.message; }
      if (!old?.avg || now - old.avgAt > 216e5) {
        try { const a = await this.average(); if (btc.p && (a < btc.p / 20 || a > btc.p * 5)) throw new Error('200-week average looks wrong'); btc.avg = a; btc.avgAt = now; } catch (e) { errs['200-week average'] = e.message; }
      }
      E.applyPrices(this.st, got, btc);
      const down = [...E.EQUITY, 'Bitcoin'].find((s) => errs[s]) || (E.ratio(this.st) == null && '200-week average'), any = down || Object.keys(errs)[0], f = this.meta.feed;
      f.error = any ? `${any}: ${errs[any] || 'missing'}` : null;
      f.failing = down ? f.failing || Date.now() : 0;
      if (Object.keys(got).length) this.meta.checked = Date.now();
      this.save();
    })().finally(() => { this.busy = null; }));
  }

  async check() {
    if (!this.open()) return;
    await this.refresh(5e3);
    await this.alert();
    // Silence should never mean "broken": say so if prices stop for 15 minutes.
    const f = this.meta.feed;
    if (f.failing && Date.now() - f.failing > 9e5 && Date.now() - f.warned > 72e6) {
      if (await this.push({ title: 'Price feed is down', body: `Alerts are paused. ${f.error || ''}`.trim() })) { f.warned = Date.now(); this.save(); }
    }
  }

  async alert() {
    if (!this.open()) return;
    // One at a time, so the same trigger can't ping twice.
    this.chain = (this.chain || Promise.resolve()).then(async () => {
      for (const a of E.pendingAlerts(this.st, this.meta.sent)) {
        const t = a.name === 'BTC' ? Infinity : this.st.px[a.name]?.t || 0;
        if (Date.now() / 1000 - t > 1200) continue; // old quote: holiday or halt
        if (await this.push(E.alertText(a))) this.meta.sent[a.name] = { key: a.key, zone: a.zone };
      }
      this.save();
    }).catch((e) => console.error('alert failed', e.message));
    return this.chain;
  }

  async push({ title, body }) {
    const m = this.meta, origin = m.origin || 'https://example.com';
    // This JSON shape is Declarative Web Push: iPhones can show it even if the
    // app's background script has been cleared.
    const msg = { web_push: 8030, notification: { title, body, navigate: origin + '/', silent: false } };
    let ok = 0; const gone = [];
    for (const s of [...m.subs]) {
      try {
        const code = await sendPush(s, this.vapid, origin, msg);
        if (code >= 200 && code < 300) ok++;
        else if (code === 404 || code === 410) gone.push(s.endpoint);
        else console.error('push status', code);
      } catch (e) { console.error('push error', e.message); }
    }
    if (gone.length) { m.subs = m.subs.filter((s) => !gone.includes(s.endpoint)); this.save(); }
    return ok;
  }
}
