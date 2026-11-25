#!/usr/bin/env node
// FlatTrack 2.0 — lee anuncios con un navegador sin interfaz (Playwright + Chromium)
// y guarda el resultado en un JSON intermedio. No toca data/: eso lo hace apply.js.
//
// Uso:
//   node scraper/extract.js --out results.json "https://url1" "https://url2"
//   node scraper/extract.js --out results.json --all          (todos los pisos de data/pisos.json)
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { geocodeOne } = require('./geocode');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(__dirname, 'extractor.js'), 'utf8');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const a = { out: 'results.json', all: false, urls: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') a.out = argv[++i];
    else if (argv[i] === '--all') a.all = true;
    else a.urls.push(...argv[i].split(/[\s,]+/));
  }
  if (!a.urls.length && process.env.FT_URLS) a.urls.push(...process.env.FT_URLS.split(/[\s,]+/));
  a.urls = [...new Set(a.urls.map((u) => u.trim()).filter((u) => /^(https?|file):\/\//.test(u)))];
  return a;
}

async function extractOne(ctx, url) {
  const page = await ctx.newPage();
  const host = (() => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return url; } })();
  try {
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForLoadState('load', { timeout: 15000 }).catch(() => {});
    await sleep(2500);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2)).catch(() => {});
    await sleep(1500);
    const status = resp ? resp.status() : 0;
    let r = await page.evaluate(SRC + '\n;ftExtract()');
    if (r && r.ok && !r.price) { await sleep(3000); r = await page.evaluate(SRC + '\n;ftExtract()'); }
    if (status >= 400 || !r || !r.ok) {
      const why = status === 403 || status === 429 || (r && !r.ok)
        ? `${host} ha bloqueado la lectura automática (HTTP ${status || '?'}, sistema antibots).`
        : `No se pudo leer el anuncio (HTTP ${status}).`;
      return { url, source: host, error: `${why} Rellena los datos a mano.`, title: r && r.ok ? r.title : '' };
    }
    r.url = url;
    return await geocodeOne(r);
  } catch (e) {
    return { url, source: host, error: `No se pudo abrir el anuncio: ${String(e.message || e).split('\n')[0]}. Rellena los datos a mano.`, title: '' };
  } finally {
    await page.close().catch(() => {});
  }
}

(async () => {
  const args = parseArgs(process.argv.slice(2));
  if (args.all) {
    const pisos = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/pisos.json'), 'utf8'));
    args.urls = pisos.filter((p) => p.estado !== 'descartado' && p.estado !== 'alquilado').map((p) => p.url);
  }
  if (!args.urls.length) { console.error('No hay URLs que leer.'); process.exit(1); }

  const browser = await chromium.launch({ args: ['--disable-blink-features=AutomationControlled'] });
  const ctx = await browser.newContext({
    userAgent: UA, locale: 'es-ES', timezoneId: 'Europe/Madrid', viewport: { width: 1366, height: 900 },
    extraHTTPHeaders: { 'Accept-Language': 'es-ES,es;q=0.9' },
  });
  await ctx.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); });

  const results = [];
  for (const [i, url] of args.urls.entries()) {
    const r = await extractOne(ctx, url);
    results.push(r);
    console.log(`${i + 1}/${args.urls.length} ${r.error ? '✖' : '✔'} ${url}${r.error ? ' — ' + r.error : ` — ${r.title} · ${r.price ?? '?'} € · ${r.zona}`}`);
    if (i < args.urls.length - 1) await sleep(1500 + Math.random() * 2000);
  }
  await browser.close();
  fs.writeFileSync(args.out, JSON.stringify(results, null, 2));
  const failed = results.filter((r) => r.error).length;
  console.log(`Leídos ${results.length - failed}/${results.length}.`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### FlatTrack\n\n| | Anuncio | Precio | Zona |\n|---|---|---|---|\n` +
      results.map((r) => `| ${r.error ? '✖' : '✔'} | [${(r.title || r.url).replace(/\|/g, '/')}](${r.url}) | ${r.price ?? ''} | ${r.error ? r.error.replace(/\|/g, '/') : r.zona || ''} |`).join('\n') + '\n');
  }
})().catch((e) => { console.error(e); process.exit(1); });
