/**
 * UI probe for the isolated Labryo build using the system Chrome via Puppeteer.
 *
 * Measures, per route: response status, DOMContentLoaded, load, time until
 * meaningful body text appears, time until the network goes idle, request count,
 * failures, transferred bytes, console errors and the slowest network calls.
 * Then opens N tabs in parallel to observe concurrent real browsers.
 *
 * The machine only has ~4 GB RAM, so keep --tabs small (2) and pass --routes in
 * batches; the browser is relaunched automatically if it crashes.
 *
 * Example:
 *   node tests/stress/ui_probe.mjs --port 8092 --routes /,/patients --tabs 2 --out ui.json
 */
import puppeteer from 'puppeteer';
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
function arg(name, fallback = undefined) {
  const idx = argv.indexOf(`--${name}`);
  if (idx === -1) return fallback;
  const value = argv[idx + 1];
  return value && !value.startsWith('--') ? value : true;
}
function numArg(name, fallback) {
  const v = arg(name);
  if (v === undefined || v === true) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

const PORT = numArg('port', 8092);
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = String(arg('out', path.join(process.cwd(), 'results-ui.json')));
const TABS = numArg('tabs', 2);
const CHROME = arg('chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');

const ROUTES = String(arg('routes', '/,/patients,/samples,/catalog,/financials,/dashboard'))
  .split(',')
  .map((r) => r.trim())
  .filter(Boolean);

const round = (n) => (n == null || !Number.isFinite(n) ? null : Number(Number(n).toFixed(1)));

async function launch() {
  return puppeteer.launch({
    headless: 'new',
    executablePath: CHROME,
    protocolTimeout: 180000,
    args: [
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--js-flags=--max-old-space-size=256',
    ],
  });
}

let browser = await launch();

async function ensureBrowser() {
  if (browser && browser.isConnected()) return browser;
  try {
    await browser?.close();
  } catch {}
  browser = await launch();
  return browser;
}

async function measurePage(route, { concurrencyTag = null } = {}) {
  const b = await ensureBrowser();
  const page = await b.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const consoleErrors = [];
  const pageErrors = [];
  const calls = new Map();
  let requests = 0;
  let failed = 0;
  let bytes = 0;

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 300));
  });
  page.on('pageerror', (err) => pageErrors.push(String(err).slice(0, 300)));
  page.on('request', (req) => {
    requests++;
    calls.set(req, { url: req.url(), method: req.method(), start: Date.now() });
  });
  page.on('requestfailed', (req) => {
    failed++;
    const c = calls.get(req);
    if (c) c.failed = true;
  });
  page.on('requestfinished', (req) => {
    const c = calls.get(req);
    if (c) c.end = Date.now();
  });
  page.on('response', (res) => {
    const len = Number(res.headers()['content-length'] || 0);
    if (Number.isFinite(len)) bytes += len;
  });

  const started = Date.now();
  let status = 0;
  let error = null;
  try {
    const response = await page.goto(`${BASE}${route}`, {
      waitUntil: 'domcontentloaded',
      timeout: 90000,
    });
    status = response ? response.status() : 0;

    const nav = await page.evaluate(() => {
      const t = performance.getEntriesByType('navigation')[0];
      return t
        ? {
            domContentLoadedMs: t.domContentLoadedEventEnd,
            loadMs: t.loadEventEnd,
            responseStartMs: t.responseStart,
          }
        : null;
    });

    let contentMs = null;
    try {
      await page.waitForFunction(
        () => (document.body?.innerText || '').trim().length > 150,
        { timeout: 90000, polling: 100 }
      );
      contentMs = Date.now() - started;
    } catch {
      contentMs = null;
    }

    let idleMs = null;
    try {
      await page.waitForNetworkIdle({ idleTime: 800, timeout: 45000 });
      idleMs = Date.now() - started;
    } catch {
      idleMs = null;
    }

    const bodyTextLength = await page.evaluate(
      () => (document.body?.innerText || '').trim().length
    );
    const url = page.url();
    const slowest = [...calls.values()]
      .filter((c) => c.end)
      .map((c) => ({
        url: c.url.replace(BASE, '').slice(0, 160),
        ms: c.end - c.start,
        failed: Boolean(c.failed),
      }))
      .sort((a, b2) => b2.ms - a.ms)
      .slice(0, 10);

    await page.close();
    return {
      route,
      concurrencyTag,
      status,
      url,
      ttfbMs: round(nav?.responseStartMs),
      domContentLoadedMs: round(nav?.domContentLoadedMs),
      loadMs: round(nav?.loadMs),
      contentMs: round(contentMs),
      networkIdleMs: round(idleMs),
      bodyTextLength,
      requests,
      failedRequests: failed,
      bytes,
      consoleErrors: consoleErrors.slice(0, 10),
      pageErrors: pageErrors.slice(0, 10),
      slowest,
      error,
      wallMs: round(Date.now() - started),
    };
  } catch (err) {
    error = String(err?.message || err).slice(0, 300);
    try {
      await page.close();
    } catch {}
    return {
      route,
      concurrencyTag,
      status,
      requests,
      failedRequests: failed,
      bytes,
      consoleErrors: consoleErrors.slice(0, 10),
      pageErrors: pageErrors.slice(0, 10),
      error,
      wallMs: round(Date.now() - started),
    };
  }
}

async function main() {
  const output = { base: BASE, sequential: [], concurrent: null };

  for (const route of ROUTES) {
    try {
      const p = await (await ensureBrowser()).newPage();
      await p.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
      await p.close();
    } catch {}
  }
  console.log('warmup done');

  for (const route of ROUTES) {
    for (let i = 0; i < 2; i++) {
      const row = await measurePage(route);
      output.sequential.push(row);
      console.log(
        `seq ${route} #${i + 1} status=${row.status} ttfb=${row.ttfbMs}ms content=${row.contentMs}ms idle=${row.networkIdleMs}ms req=${row.requests} fail=${row.failedRequests} err=${row.error || '-'}`
      );
      if (row.slowest?.length) {
        console.log('   slowest: ' + row.slowest.map((c) => `${c.ms}ms ${c.url}`).join(' | '));
      }
    }
  }

  const targets = ['/', '/patients'];
  const concurrent = [];
  for (let i = 0; i < TABS; i++) {
    concurrent.push(
      measurePage(targets[i % targets.length], { concurrencyTag: `tab-${i + 1}` })
    );
  }
  output.concurrent = await Promise.all(concurrent);
  for (const row of output.concurrent) {
    console.log(
      `concurrent ${row.route} [${row.concurrencyTag}] status=${row.status} content=${row.contentMs}ms idle=${row.networkIdleMs}ms err=${row.error || '-'}`
    );
  }

  await browser.close().catch(() => {});
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(output, null, 2), 'utf8');
  console.log('WROTE', OUT);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
