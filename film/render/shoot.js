// Renders the film's shots (--probe: records the game camera through the game shot instead). node shoot.js [--draft] [--test] [shot names...]
// Cinematic shots get three sub-frames per frame (blended later into motion blur); shots with `pre` render that
// many seconds first, unsaved, so the inspector and the smoke are settled when the shot begins.
const { chromium } = require('playwright');
const fs = require('fs');
const { shots, SLIP, FPS } = require('./shots');
const args = process.argv.slice(2);
const draft = args.includes('--draft'), test = args.includes('--test'), probe = args.includes('--probe');
const rig = [];
const only = args.filter((a) => !a.startsWith('--'));
const opt = (k) => { const a = args.find((x) => x.startsWith(`--${k}=`)); return a ? +a.split('=')[1] : null; };

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 432, height: 768 }, deviceScaleFactor: probe ? 0.5 : draft ? 1.25 : 2.5 });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errs.push(m.text().slice(0, 300)));
  await page.route('https://fonts.**', (r) => r.abort());
  await page.goto('file://' + require('path').resolve(__dirname, '../../../film-dist/film/index.html'), { waitUntil: 'load' });
  await page.waitForFunction(() => window.film, null, { timeout: 60000 });
  await page.evaluate((s) => film.init(s), SLIP);
  let warmed = false, lastKey = '';
  for (const s of shots) {
    if (only.length && !only.includes(s.name)) continue;
    const dir = `${__dirname}/${draft ? 'draft6' : 'frames6'}/${s.name}`;
    fs.mkdirSync(dir, { recursive: true });
    const n = Math.round((s.to - s.from) * FPS), pre = Math.round((s.pre ?? 0) * FPS);
    let ks = [...Array(n + pre).keys()].map((k) => k - pre);
    if (test) ks = ks.filter((k) => k >= 0 && k % 30 === 0);
    if (opt('from') != null || opt('to') != null) ks = ks.filter((k) => k >= (opt('from') ?? 0) - (opt('from') ? 30 : 1e9) && k < (opt('to') ?? 1e9));
    const t0 = Date.now();
    let pressed = false;
    for (const k of ks) {
      const blur = typeof s.blur === 'function' ? s.blur(s.from + k / FPS) : s.blur;
      const subs = blur && !draft && !test && !args.includes('--noblur') ? [-1, 0, 1] : [0];
      for (const sub of subs) {
        const v = s.from + k / FPS + sub / (3 * FPS);
        const f = s.at(v);
        const spec = { t: f.t, clock: 1 + v, phone: 768, ui: !!f.ui, insp: f.insp ?? null, rig: !!f.rig, cam: f.cam, u: 0, thumbs: f.thumbs ?? null };
        const key = `${spec.ui}|${spec.insp}`;
        if (key !== lastKey || !warmed) {
          for (let w = 0; w < 3; w++) { await page.evaluate((sp) => film.frame(sp), spec); await page.waitForTimeout(warmed ? 900 : 9000 / (w + 1)); }
          warmed = true; lastKey = key;
        }
        await page.evaluate((sp) => film.frame(sp), spec);
        if (spec.thumbs?.stick) {
          const p = await page.evaluate(() => film.stickAt());
          if (p) { await page.mouse.move(p.x, p.y); if (!pressed) { await page.mouse.down(); pressed = true; } }
        }
        if (spec.ui) { await page.waitForTimeout(spec.insp ? 300 : 120); await page.evaluate((sp) => film.frame(sp), spec); }
        await page.evaluate((dt) => film.tick(dt), test ? 0 : 1000 / FPS / subs.length);
        if (probe) { if (k >= 0) rig.push(await page.evaluate(() => film.cam())); continue; }
        if (k >= 0 && (opt('from') == null || k >= opt('from'))) await page.screenshot({ path: `${dir}/${String(k).padStart(4, '0')}${subs.length > 1 ? `_${sub + 1}` : ''}.png` });
      }
    }
    if (pressed) await page.mouse.up();
    console.log(s.name, ks.length, 'frames', ((Date.now() - t0) / 1000).toFixed(0), 's');
  }
  if (probe) fs.writeFileSync(`${__dirname}/rig.json`, JSON.stringify(rig));
  console.log('errors', errs.slice(0, 5));
  await browser.close();
})();
