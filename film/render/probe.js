const { chromium } = require('playwright');
const fs = require('fs');
const SLIP = JSON.parse(process.argv[2]);
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 432, height: 768 } });
  await page.route('https://fonts.**', (r) => r.abort());
  await page.goto('file://' + require('path').resolve(__dirname, '../../../film-dist/film/index.html'), { waitUntil: 'load' });
  await page.waitForFunction(() => window.film, null, { timeout: 60000 });
  await page.evaluate((s) => film.init(s), SLIP);
  const tl = await page.evaluate(() => film.probe(0.1, 100));
  fs.writeFileSync(process.argv[3] || 'timeline.json', JSON.stringify(tl));
  const last = tl[tl.length - 1];
  console.log('end', last.t.toFixed(2), last.outcome);
  for (const r of tl) if (r.t > 46 && r.t < 62 && Math.round(r.t * 10) % 5 === 0) console.log(`t${r.t.toFixed(1)} x${r.pos[0].toFixed(1)} y${r.pos[1].toFixed(0)} z${r.pos[2].toFixed(1)} vz${r.vel[2].toFixed(1)} stick(${r.sx.toFixed(2)},${r.sy.toFixed(2)}) cue(${r.cx.toFixed(2)},${r.cy.toFixed(2)}) arms${r.arms.map((a) => a.toFixed(1))}`);
  await browser.close();
})();
