// Quick stills for look development. node still.js out.png [dpr] -- reads a JSON list of {t, v, shot} or {t, cam} on stdin.
// Each still is the film page at flight time t with that camera; the outputs are tiled side by side.
const { chromium } = require('playwright');
const path = require('path');
const { shots, SLIP } = require('./shots');
const [out, dpr = '1.25'] = process.argv.slice(2);

(async () => {
  const list = JSON.parse(require('fs').readFileSync(0, 'utf8'));
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 432, height: 768 }, deviceScaleFactor: +dpr });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errs.push(m.text().slice(0, 300)));
  await page.goto('file://' + path.resolve(__dirname, '../../../film-dist/film/index.html'), { waitUntil: 'load' });
  await page.waitForFunction(() => window.film, null, { timeout: 60000 });
  await page.evaluate((s) => film.init(s), SLIP);
  const files = [];
  for (const [i, it] of list.entries()) {
    let f = it;
    if (it.shot) f = shots.find((s) => s.name === it.shot).at(it.v);
    const spec = { t: f.t, clock: 1 + (it.v ?? f.t), phone: 768, ui: !!f.ui, insp: null, rig: !!f.rig, cam: f.cam, u: 0, thumbs: null };
    if (it.js) await page.evaluate(it.js);
    for (let w = 0; w < (i ? 2 : 4); w++) { await page.evaluate((sp) => film.frame(sp), spec); await page.waitForTimeout(i ? 300 : 3000); }
    const p = `${out}.${i}.png`;
    await page.screenshot({ path: p });
    files.push(p);
  }
  console.log('errors', errs.slice(0, 5));
  await browser.close();
  require('child_process').execFileSync('python3', ['-c', `
import sys
from PIL import Image
fs=sys.argv[2:]; ims=[Image.open(f) for f in fs]; w,h=ims[0].size
s=Image.new('RGB',(w*len(ims),h))
for i,im in enumerate(ims): s.paste(im,(w*i,0))
s.save(sys.argv[1])`, out, ...files]);
})();
