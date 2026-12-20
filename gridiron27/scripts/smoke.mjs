/**
 * Browser smoke test: starts from the built game (npm run build && npm run preview in another shell),
 * launches a CPU-vs-CPU exhibition in headless Chromium, lets it run several plays and fails on any
 * page error or if the game never reaches a live play. Usage: node scripts/smoke.mjs [url]
 * Requires the `playwright` package and a Chromium build (npx playwright install chromium).
 */
import { createRequire } from 'node:module';
let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { try { ({ chromium } = await import('playwright')); } catch { chromium = null; } }
if (!chromium) { console.error('playwright is not installed: npm i -D playwright && npx playwright install chromium'); process.exit(2); }
const url = process.argv[2] ?? 'http://localhost:4173/';
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
p.on('pageerror', e => errors.push(e.message));
await p.goto(url, { waitUntil: 'load' });
await p.waitForFunction(() => window.__g27 && window.__g27.r, null, { timeout: 30000 });
await p.keyboard.press('Space'); await p.waitForTimeout(400);
await p.evaluate(() => { const a = window.__g27; a.cfg.side = 'cpu'; a.settings.quarterLength = 60; a.startGame(); });
const t0 = Date.now(); const states = new Set();
while (Date.now() - t0 < 90000) {
  const s = await p.evaluate(() => { const m = window.__g27.match; return m ? m.state : 'menu'; });
  states.add(s);
  if (s === 'intro') await p.keyboard.press('Space');
  if (states.has('live') && states.has('post') && states.size >= 4) break;
  await p.waitForTimeout(500);
}
await p.screenshot({ path: 'smoke.png' });
await b.close();
console.log('states seen:', [...states].join(', '));
if (errors.length) { console.error('page errors:\n' + errors.join('\n')); process.exit(1); }
if (!states.has('live')) { console.error('never reached a live play'); process.exit(1); }
console.log('smoke OK (screenshot: smoke.png)');
