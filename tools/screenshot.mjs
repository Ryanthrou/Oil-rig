import puppeteer from 'puppeteer-core';

const url = process.argv[2] || 'http://localhost:12000/';
const out = process.argv[3] || '/tmp/shot.png';
const wait = Number(process.argv[4] || 9000);
const w = Number(process.argv[5] || 1280);
const h = Number(process.argv[6] || 720);

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/chromium',
  headless: 'shell',
  args: [
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--window-size=' + w + ',' + h,
  ],
});
const page = await browser.newPage();
await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push('[pageerror] ' + e.message + '\n' + (e.stack||'')));
page.on('requestfailed', (r) => logs.push('[reqfail] ' + r.url() + ' ' + r.failure()?.errorText));
await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
await new Promise((r) => setTimeout(r, wait));
const script = process.argv[7];
if (script) {
  try {
    const r = await page.evaluate(script);
    if (r !== undefined) console.log('[eval]', JSON.stringify(r).slice(0, 400));
  } catch (e) {
    console.log('[evalerror]', e.message);
  }
  await new Promise((r) => setTimeout(r, 2500));
}
await page.screenshot({ path: out });
console.log(logs.slice(0, 60).join('\n'));
console.log('--- captured', out);
await browser.close();
