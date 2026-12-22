// One-step setup: signs in to Cloudflare, stores your two secrets, puts the app
// online and shows a code to scan with your phone. Safe to run again to update.
import { spawnSync } from 'node:child_process';
import { writeFileSync, rmSync, existsSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url)); process.chdir(root);
const bin = path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), tmp = path.join(root, '.secrets.tmp.json');
const base = process.env.FINNHUB_BASE || 'https://finnhub.io/api/v1';
const rl = createInterface({ input: process.stdin, output: process.stdout });
const lines = rl[Symbol.asyncIterator]();
const ask = async (q) => { process.stdout.write(q); const l = await lines.next(); if (l.done) throw new Error('Setup was closed before it finished.'); return l.value.trim(); };
const wrangler = (args, quiet) => { rl.pause(); const r = spawnSync(process.execPath, [bin, ...args], { stdio: ['inherit', quiet ? 'pipe' : 'inherit', quiet ? 'pipe' : 'inherit'], encoding: 'utf8' }); rl.resume(); return r; };

async function main() {
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('This needs Node 22 or newer. Get it from nodejs.org, then run setup again.');
  if (!existsSync(bin)) throw new Error('Run "npm install" in this folder first.');

  console.log('\n1 of 3  Cloudflare sign-in');
  if (!/logged in|account id/i.test(wrangler(['whoami'], true).stdout || '')) { console.log('Your browser will open. Approve the sign-in, then come back here.'); if (wrangler(['login']).status) throw new Error('The Cloudflare sign-in did not finish.'); }
  else console.log('Already signed in.');

  console.log('\n2 of 3  Your two secrets (updating? press Enter to keep what is already saved)');
  const secrets = {};
  for (;;) {
    const key = await ask('Finnhub key (free at finnhub.io): '); if (!key) break;
    const seen = await Promise.all(['ASST', 'MSTR', 'SATA', 'STRC'].map(async (s) => { try { const r = await fetch(`${base}/quote?symbol=${s}`, { headers: { 'X-Finnhub-Token': key } }); return [s, r.ok && (await r.json()).c > 0]; } catch { return [s, false]; } }));
    const ok = seen.filter((x) => x[1]).map((x) => x[0]);
    if (ok.includes('ASST') && ok.includes('MSTR')) { secrets.FINNHUB_KEY = key; console.log(`Prices found for ${ok.join(', ')}.${ok.length < 4 ? ' The missing preferred will show no price; signals still work.' : ''}`); break; }
    console.log('That key did not return ASST and MSTR prices. Check it and try again.');
  }
  for (;;) {
    const code = await ask('Passcode for the app (8 or more characters): '); if (!code) break;
    if (code.length >= 8) { secrets.APP_PASSCODE = code; break; }
    console.log('Too short.');
  }

  console.log('\n3 of 3  Putting the app online');
  const args = ['deploy'];
  if (Object.keys(secrets).length) { writeFileSync(tmp, JSON.stringify(secrets), { mode: 0o600 }); args.push('--secrets-file', tmp); }
  let r; try { r = wrangler(args, true); } finally { rmSync(tmp, { force: true }); }
  const text = `${r.stdout || ''}\n${r.stderr || ''}`;
  if (r.status) throw new Error('Cloudflare refused the upload:\n' + text.trim());
  const url = text.match(/https:\/\/[\w.-]+\.workers\.dev/)?.[0];
  if (!url) { console.log(text); console.log('The app is online. Its address is in the text above.'); return; }
  console.log(`\nThe app is online: ${url}\nScan this with your phone's camera:\n`);
  const qr = (await import('qrcode-terminal')).default; qr.generate(url, { small: true }, (c) => console.log(c));
  console.log('iPhone: open it in Safari, tap Share, then Add to Home Screen. Open Sell Tracker from the new icon.\nAndroid: open it in Chrome.\nThen unlock it, tap Edit holdings, and tap Turn on alerts. A test alert should arrive.');
}
main().then(() => rl.close(), (e) => { console.error('\n' + e.message); rl.close(); process.exitCode = 1; });
