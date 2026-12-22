// Five ways to draw the meters. The app uses Tide for bitcoin and
// Strands for the rest; the bitcoin meter can switch between all five. Every band either closes on itself,
// thins to a point, or fades out, so nothing stops short at the ends.
const OR = '247,147,26', CR = '242,237,227', GY = '128,121,108';
const TAU = Math.PI * 2, SIN = Math.sin, COS = Math.cos;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const step = (a, b, x) => { const u = clamp((x - a) / (b - a)); return u * u * (3 - 2 * u); };
const pinch = (f, p = 0.6) => Math.max(0, SIN(Math.PI * clamp(f))) ** p;   // 0 at both ends, 1 between
const rgba = (c, a) => `rgba(${c},${clamp(a)})`;
const ARC0 = Math.PI * 0.9, ARC = Math.PI * 1.2;       // the open gauge
const RING0 = Math.PI / 2;                             // closed gauges start and finish at the bottom

function line(g, col, lw) { g.strokeStyle = col; g.lineWidth = lw; g.lineCap = g.lineJoin = 'round'; g.stroke(); }
function dot(g, x, y, t, hot = 0, r = 4.2, c = OR) {
  g.beginPath(); g.arc(x, y, r + 2.8 + 2.3 * SIN(t * 1.5) + hot * 4, 0, TAU); g.fillStyle = rgba(c, 0.24); g.fill();
  g.beginPath(); g.arc(x, y, r, 0, TAU); g.fillStyle = '#fff'; g.fill();
}
function tick(g, cx, cy, q, r1, r2, col, lw) { g.beginPath(); g.moveTo(cx + COS(q) * r1, cy + SIN(q) * r1); g.lineTo(cx + COS(q) * r2, cy + SIN(q) * r2); line(g, col, lw); }
// Warm up to `at`, then melt into grey. No hard edge between the two.
function sweep(gr, at, hi, lo, span = 1, c = OR) {
  const a = at * span, soft = 0.05 * span;
  gr.addColorStop(0, rgba(c, at > 0.01 ? hi * 0.55 : lo)); gr.addColorStop(clamp(a - soft * 0.4), rgba(c, hi));
  gr.addColorStop(clamp(a + soft), rgba(GY, at > 0.985 ? hi : lo)); gr.addColorStop(clamp(span), rgba(at > 0.985 ? c : GY, at > 0.985 ? hi : lo));
  return gr;
}
const open = (w, h) => { const R = Math.min(w * 0.44, (h - 11) / 1.32); return { R, cx: w / 2, cy: R + 5 }; };
const round = (w, h) => ({ R: Math.min(w, h) / 2 - 4, cx: w / 2, cy: h / 2 });
// Grains with fixed random places, made once.
const grains = Array.from({ length: 420 }, (_, i) => { const r = (n) => { const x = SIN(i * 127.1 + n * 311.7) * 43758.5453; return x - Math.floor(x); }; return { f: r(1), o: (r(2) + r(3) + r(4)) / 1.5 - 1, s: 0.5 + r(5), z: 0.8 + r(6) * 1.1, p: r(7) * TAU }; });

function split2(w, s, draw) { if (s > 3) draw(0, Math.min(w, s - (s < w - 3 ? 3 : 0)), OR); if (w - s > 3) draw(s + (s > 3 ? 3 : 0), w, CR); }

/* ---- Strands: the first design, with every strand gathered to a point ---- */
const strands = {
  name: 'Strands',
  gauge(g, w, h, t, { at, be, hot, near }) {
    const { R, cx, cy } = open(w, h), mid = R - 9.5, col = sweep(g.createConicGradient(ARC0, cx, cy), at, 0.72 + 0.2 * near, 0.4, ARC / TAU);
    for (let s = 0; s < 7; s++) {
      g.beginPath();
      for (let j = 0; j <= 72; j++) { const f = j / 72, e = pinch(f), q = ARC0 + ARC * f, r = mid + e * ((s - 3) * 1.95 + (2 - near) * SIN(f * 11 - t * (0.7 + near) + s * 0.9) + 0.9 * SIN(f * 23 + t * 0.5 + s * 2.1)); g.lineTo(cx + COS(q) * r, cy + SIN(q) * r); }
      line(g, col, 1.1);
    }
    tick(g, cx, cy, ARC0 + ARC, mid - 7, mid + 7, rgba(OR, 1), 2.5);
    if (be >= 0) tick(g, cx, cy, ARC0 + ARC * be, mid - 10, mid + 9, rgba(CR, 0.9), 1.5);
    const q = ARC0 + ARC * at; dot(g, cx + COS(q) * mid, cy + SIN(q) * mid, t, hot);
  },
  zone(g, w, m, t, at, c = OR) {
    const col = sweep(g.createLinearGradient(0, 0, w, 0), at / w, 0.8, 0.48, 1, c);
    for (let i = 0; i < 7; i++) { g.beginPath(); for (let x = 0; x <= w; x += 5) { const e = pinch(x / w, 0.45); g.lineTo(x, m + e * ((i - 3) * 1.9 + 2 * SIN(x * 0.024 - t * 0.8 + i * 0.6) + 0.9 * SIN(x * 0.061 + t * 0.5 + i * 1.7))); } g.lineTo(w, m); line(g, col, 1.1); }
  },
  knob(g, c, v, t) {
    const N = 41;
    for (let i = 0; i < N; i++) { const f = i / (N - 1), q = Math.PI * (0.75 + 1.5 * f), e = 0.35 + 0.65 * pinch(f, 0.5), len = e * (7 + 1.6 * SIN(i * 0.42 - t * 1.1) + 0.8 * SIN(i * 0.9 + t * 0.7)) + (Math.abs(f - v) < 0.013 ? 5 : 0); tick(g, c, c, q, c - 2 - len, c - 2, f <= v + 0.001 ? rgba(OR, 0.75 + 0.2 * SIN(i * 0.42 - t * 1.1)) : rgba(GY, 0.5), 1.6); }
  },
  split(g, w, h, t, s) { split2(w, s, (a, b, c) => { for (let i = 0; i < 6; i++) { g.beginPath(); for (let x = a; x < b; x += 5) { const e = pinch((x - a) / (b - a), 0.45); g.lineTo(x, h / 2 + e * ((i - 2.5) * 2 + 2 * SIN(x * 0.026 - t * 0.75 + i * 0.55) + SIN(x * 0.06 + t * 0.5 + i))); } g.lineTo(b, h / 2); line(g, rgba(c, 0.6 + 0.22 * SIN(t * 0.6 + i)), 1.1); } }); },
};

/* ---- Orbit: closed loops. The ring fills, and closing it is the sell mark ---- */
function loops(g, cx, cy, R, n, gap, amp, t, col, lw) {
  for (let s = 0; s < n; s++) {
    g.beginPath();
    for (let j = 0; j <= 90; j++) { const q = RING0 + (j / 90) * TAU, r = R - s * gap + amp * SIN(3 * q + t * 0.55 + s * 0.8) + amp * 0.55 * SIN(5 * q - t * 0.75 + s * 1.9); g.lineTo(cx + COS(q) * r, cy + SIN(q) * r); }
    g.closePath(); line(g, col, lw);
  }
}
const orbit = {
  name: 'Orbit', full: true,
  gauge(g, w, h, t, { at, be, hot, near }) {
    const { R, cx, cy } = round(w, h), mid = R - 5;
    loops(g, cx, cy, R - 1.2, 6, 1.5, 1.6 - near * 0.6, t, sweep(g.createConicGradient(RING0, cx, cy), at, 0.78, 0.42), 1.1);
    tick(g, cx, cy, RING0, mid - 7, mid + 8, rgba(OR, 1), 2.5);
    if (be >= 0) tick(g, cx, cy, RING0 + TAU * be, mid - 8, mid + 8, rgba(CR, 0.9), 1.5);
    const q = RING0 + TAU * at; dot(g, cx + COS(q) * mid, cy + SIN(q) * mid, t, hot);
  },
  zone(g, w, m, t, at, c = OR) {
    const col = sweep(g.createLinearGradient(0, 0, w, 0), at / w, 0.8, 0.48, 1, c);
    for (let i = 0; i < 4; i++) {
      const y = (x, d) => m + d * pinch(x / w, 0.4) * (7.5 - i * 1.7 + 1.5 * SIN(x * 0.03 - t * 0.7 * d + i * 1.1)) * (0.75 + 0.25 * SIN(x * 0.014 + t * 0.4 + i));
      g.beginPath(); for (let x = 0; x <= w; x += 5) g.lineTo(x, y(x, -1)); g.lineTo(w, m); for (let x = w - (w % 5); x >= 0; x -= 5) g.lineTo(x, y(x, 1)); g.closePath(); line(g, col, 1.1);
    }
  },
  knob(g, c, v, t) { loops(g, c, c, c - 3.2, 4, 1.8, 1.05, t, sweep(g.createConicGradient(RING0, c, c), v, 0.9, 0.42), 1.1); const q = RING0 + TAU * v; g.beginPath(); g.arc(c + COS(q) * (c - 6), c + SIN(q) * (c - 6), 3, 0, TAU); g.fillStyle = '#fff'; g.fill(); },
  split(g, w, h, t, s) { split2(w, s, (a, b, c) => { for (let i = 0; i < 3; i++) { const y = (x, d) => h / 2 + d * pinch((x - a) / (b - a), 0.4) * (6 - i * 1.7 + 1.1 * SIN(x * 0.035 - t * 0.7 * d + i)); g.beginPath(); for (let x = a; x < b; x += 5) g.lineTo(x, y(x, -1)); g.lineTo(b, h / 2); for (let x = b; x >= a; x -= 5) g.lineTo(x, y(x, 1)); g.closePath(); line(g, rgba(c, 0.62 + 0.18 * SIN(t * 0.6 + i)), 1.1); } }); },
};

/* ---- Tide: each meter is a vessel. The level is the reading ---- */
function vessel(g, cx, cy, R, v, t, n, amp) {
  g.save(); g.beginPath(); g.arc(cx, cy, R, 0, TAU); g.clip();
  const top = cy + R - 2 * R * v, y = (x, i) => top + i * (R * 0.14) + amp * SIN(x * 0.055 + t * 0.9 - i * 0.7) + amp * 0.6 * SIN(x * 0.11 - t * 0.6 + i * 1.3);
  for (let i = 0; i < n; i++) {
    g.beginPath(); for (let x = cx - R - 3; x <= cx + R + 3; x += 4) g.lineTo(x, y(x, i));
    line(g, rgba(OR, (i ? 0.5 : 0.95) * (1 - i / n)), i ? 1 : 1.6);
    if (i < 2) { g.lineTo(cx + R + 4, cy + R + 2); g.lineTo(cx - R - 4, cy + R + 2); g.closePath(); g.fillStyle = rgba(OR, 0.1); g.fill(); }
  }
  g.restore(); g.beginPath(); g.arc(cx, cy, R, 0, TAU); line(g, rgba(GY, 0.6), 1);
  return top;
}
const tide = {
  name: 'Tide', full: true,
  gauge(g, w, h, t, { at, be, hot }) {
    const { R, cx, cy } = round(w, h), lvl = 0.03 + at * 0.94; vessel(g, cx, cy, R, lvl, t, 9, 1.9 + hot);
    const rim = (v) => { const y = 1 - 2 * v; return Math.asin(clamp(y, -1, 1)); };
    tick(g, cx, cy, -Math.PI / 2, R - 6, R + 3, rgba(OR, 1), 2.5);
    if (be >= 0) for (const s of [0, 1]) { const q = rim(0.03 + be * 0.94); tick(g, cx, cy, s ? Math.PI - q : q, R - 6, R + 2, rgba(CR, 0.9), 1.5); }
    const q = rim(lvl); dot(g, cx + COS(q) * R, cy + SIN(q) * R, t, hot, 3.6);
  },
  zone(g, w, m, t, at, c = OR) {
    // A swell up to where bitcoin is, a low grey sea ahead of it.
    const base = m + 11, y = (x, i) => {
      const k = 1 - step(at - 10, at + 34, x), e = step(0, 20, x) * (1 - step(w - 20, w, x)), a = i / 5;
      return base - e * (k * (i * 2.9 + a * (2.5 * SIN(x * 0.052 - t * 1.25 + i * 0.35) + 1.1 * SIN(x * 0.021 + t * 0.6))) + (1 - k) * (i * 1.35 + a * (1.8 * SIN(x * 0.045 - t * 0.95 + i * 0.4) + 0.8 * SIN(x * 0.09 + t * 0.5))));
    };
    const fade = (hi, lo) => { const gr = g.createLinearGradient(0, 0, w, 0), p = clamp(at / w, 0.04, 0.9); gr.addColorStop(0, rgba(c, hi * 0.35)); gr.addColorStop(p * 0.6, rgba(c, hi)); gr.addColorStop(p, rgba(c, hi)); gr.addColorStop(p + 0.09, rgba(GY, lo)); gr.addColorStop(1, rgba(GY, lo * 0.5)); return gr; };
    for (let i = 0; i <= 5; i++) {
      g.beginPath(); for (let x = 0; x < w; x += 3) g.lineTo(x, y(x, i)); g.lineTo(w, base);
      line(g, fade(0.3 + i * 0.13, 0.25 + i * 0.09), i === 5 ? 1.7 : 1);
      if (i === 5) { g.closePath(); g.fillStyle = fade(0.2, 0.08); g.fill(); }
    }
    return y(at, 5); // the marker rides the wave
  },
  knob(g, c, v, t) { vessel(g, c, c, c - 3, 0.04 + v * 0.92, t, 6, 1.1); },
  split(g, w, h, t, s) { for (let i = 0; i < 5; i++) split2(w, s, (a, b, c) => { g.beginPath(); for (let x = a; x < b; x += 4) { const e = pinch((x - a) / (b - a), 0.35); g.lineTo(x, h - 2 - e * (i * 2.7 + (i ? 1.3 : 0) * SIN(x * 0.045 - t * 0.9 + i * 0.7))); } g.lineTo(b, h - 2); line(g, rgba(c, 0.25 + i * 0.16), i === 4 ? 1.5 : 1); }); },
};

/* ---- Dust: fine grains drifting around the dial, thinning to nothing ---- */
function dust(g, n, t, at, lo, put, fade = 0.08, c = OR) {
  for (let i = 0; i < n; i++) {
    const d = grains[i], f = (d.f + t * 0.006 * d.s) % 1, e = step(0, fade, f) * (1 - step(1 - fade, 1, f)), lit = 1 - step(at - 0.012, at + 0.025, f), a = e * (0.62 + 0.38 * SIN(t * 0.9 * d.s + d.p));
    const [x, y] = put(f, d.o * (0.8 + 0.2 * SIN(t * 0.5 + d.p))), z = d.z * (1 + 0.35 * lit);
    g.fillStyle = lit > 0.5 ? rgba(i % 9 ? c : CR, a * 0.95) : rgba(GY, a * lo); g.beginPath(); g.arc(x, y, z * 0.68, 0, TAU); g.fill();
  }
}
const grain = {
  name: 'Dust',
  gauge(g, w, h, t, { at, be, hot, near }) {
    const { R, cx, cy } = open(w, h), mid = R - 9, A0 = ARC0 - 0.12, A = ARC + 0.24, f0 = 0.12 / A, k = ARC / A, spread = 9.5 - near * 3;
    dust(g, 330, t, f0 + at * k, 0.75, (f, o) => { const q = A0 + A * f, r = mid + o * spread; return [cx + COS(q) * r, cy + SIN(q) * r]; }, 0.09);
    tick(g, cx, cy, ARC0 + ARC, mid - 8, mid + 8, rgba(OR, 1), 2.5);
    if (be >= 0) tick(g, cx, cy, ARC0 + ARC * be, mid - 10, mid + 9, rgba(CR, 0.9), 1.5);
    const q = ARC0 + ARC * at; dot(g, cx + COS(q) * mid, cy + SIN(q) * mid, t, hot);
  },
  zone(g, w, m, t, at, c = OR) { dust(g, 420, t, at / w, 0.8, (f, o) => [f * w, m + o * 8.5], 0.05, c); },
  knob(g, c, v, t) { dust(g, 150, t, 0.03 + v * 0.94, 0.75, (f, o) => { const q = Math.PI * (0.72 + 1.56 * f), r = c - 7 + o * 4.6; return [c + COS(q) * r, c + SIN(q) * r]; }, 0.05); const q = Math.PI * (0.75 + 1.5 * v); g.beginPath(); g.arc(c + COS(q) * (c - 7), c + SIN(q) * (c - 7), 3, 0, TAU); g.fillStyle = '#fff'; g.fill(); },
  split(g, w, h, t, s) { split2(w, s, (a, b, c) => { const n = Math.round((300 * (b - a)) / w); for (let i = 0; i < n; i++) { const d = grains[i], f = (d.f + t * 0.006 * d.s) % 1, e = pinch(f, 0.4); g.fillStyle = rgba(c, e * (0.6 + 0.35 * SIN(t * 0.9 * d.s + d.p))); g.beginPath(); g.arc(a + f * (b - a), h / 2 + d.o * 7, d.z * 0.75, 0, TAU); g.fill(); } }); },
};

/* ---- Corona: hairline rays in a full circle, rippling outward ---- */
function rays(g, cx, cy, r0, n, len, at, t, lw, near = 0) {
  for (let i = 0; i < n; i++) {
    const f = i / n, q = RING0 + f * TAU, lit = 1 - step(at - 0.006, at + 0.03, f), d = Math.abs(f - at), bump = Math.exp(-((d / 0.045) ** 2));
    const L = len * (0.5 + 0.2 * SIN(4 * q - t * 0.9) + 0.13 * SIN(7 * q + t * 0.65) + 0.1 * SIN(2 * q + t * 0.35) + 0.2 * lit + 0.3 * bump * (1 + near));
    tick(g, cx, cy, q, r0, r0 + Math.max(1.5, L), lit > 0.5 ? rgba(OR, 0.62 + 0.3 * SIN(4 * q - t * 0.9) + 0.3 * bump) : rgba(GY, 0.62), lw);
  }
}
const corona = {
  name: 'Corona', full: true,
  gauge(g, w, h, t, { at, be, hot, near }) {
    const { R, cx, cy } = round(w, h), r0 = R - 14; rays(g, cx, cy, r0, 132, 12.5, at, t, 1.15, near * 0.3);
    tick(g, cx, cy, RING0, r0 - 4, R, rgba(OR, 1), 2.5);
    if (be >= 0) tick(g, cx, cy, RING0 + TAU * be, r0 - 5, R - 1, rgba(CR, 0.95), 1.8);
    const q = RING0 + TAU * at; dot(g, cx + COS(q) * (r0 + 4), cy + SIN(q) * (r0 + 4), t, hot, 3.4);
  },
  zone(g, w, m, t, at, c = OR) { const n = Math.floor(w / 3); for (let i = 0; i <= n; i++) { const f = i / n, x = 1 + f * (w - 2), lit = 1 - step(at - 2, at + 8, x), e = pinch(f, 0.4), bump = Math.exp(-(((x - at) / 14) ** 2)), L = 1 + e * (4.2 + 2.2 * SIN(x * 0.05 - t * 1.1) + 1.4 * SIN(x * 0.11 + t * 0.7) + 1.6 * lit + 2 * bump); g.beginPath(); g.moveTo(x, m - L); g.lineTo(x, m + L); line(g, lit > 0.5 ? rgba(c, 0.7 + 0.22 * SIN(x * 0.05 - t * 1.1)) : rgba(GY, 0.6), 1.15); } },
  knob(g, c, v, t) { rays(g, c, c, c - 10, 72, 7.5, v, t, 1.15); },
  split(g, w, h, t, s) { split2(w, s, (a, b, c) => { const n = Math.max(2, Math.floor((b - a) / 3)); for (let i = 0; i <= n; i++) { const x = a + 1 + (i / n) * (b - a - 2), L = 0.8 + pinch(i / n, 0.4) * (3.8 + 1.9 * SIN(x * 0.05 - t) + 1.1 * SIN(x * 0.12 + t * 0.6)); g.beginPath(); g.moveTo(x, h / 2 - L); g.lineTo(x, h / 2 + L); line(g, rgba(c, 0.6 + 0.25 * SIN(x * 0.05 - t)), 1.15); } }); },
};

export const LOOKS = { tide, strands, orbit, dust: grain, corona };
export { dot };
