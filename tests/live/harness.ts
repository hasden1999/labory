import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import puppeteer, { Browser, ElementHandle, HTTPResponse, Page } from 'puppeteer';

export interface LiveCheckResult {
  segmentId: string;
  segmentTitle: string;
  name: string;
  ok: boolean;
  skipped: boolean;
  durationMs: number;
  details?: string;
  screenshot?: string;
}

export interface LiveSegmentDef {
  id: string;
  slug: string;
  titleAr: string;
  titleEn: string;
  run: (ctx: LiveHarness) => Promise<void>;
}

export interface ApiResponse<T = any> {
  status: number;
  ok: boolean;
  headers: Headers;
  text: string;
  json: T | null;
  buffer: Buffer;
}

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
];

export function findChromeExecutable(): string {
  const fromEnv = (process.env.LIVE_CHROME_PATH || process.env.E2E_CHROME_PATH || '').trim();
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  const found = CHROME_CANDIDATES.find((candidate) => fs.existsSync(candidate));
  if (found) return found;
  try {
    const bundled = puppeteer.executablePath();
    if (bundled && fs.existsSync(bundled)) return bundled;
  } catch {}
  throw new Error('Could not locate Chrome/Edge executable for live Puppeteer tests');
}

export async function getFreePort(host = '127.0.0.1'): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, host, () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

export function normalizeText(value: string): string {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class CookieJarClient {
  private cookies = new Map<string, string>();
  constructor(private readonly baseUrl: string) {}

  clear(): void {
    this.cookies.clear();
  }

  getCookieHeader(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  private captureSetCookies(headers: Headers): void {
    const rawList: string[] =
      typeof (headers as any).getSetCookie === 'function'
        ? (headers as any).getSetCookie()
        : headers.get('set-cookie')
          ? [headers.get('set-cookie') as string]
          : [];
    for (const raw of rawList) {
      const firstPart = String(raw || '').split(';')[0]?.trim();
      if (!firstPart) continue;
      const eq = firstPart.indexOf('=');
      if (eq <= 0) continue;
      const name = firstPart.slice(0, eq).trim();
      const val = firstPart.slice(eq + 1).trim();
      if (!val || /Max-Age=0/i.test(raw) || /Expires=Thu, 01 Jan 1970/i.test(raw)) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, val);
      }
    }
  }

  async request<T = any>(
    urlPath: string,
    init: {
      method?: string;
      body?: any;
      headers?: Record<string, string>;
      redirect?: RequestRedirect;
      timeoutMs?: number;
    } = {}
  ): Promise<ApiResponse<T>> {
    const targetUrl = /^https?:\/\//i.test(urlPath)
      ? urlPath
      : `${this.baseUrl}${urlPath.startsWith('/') ? urlPath : '/' + urlPath}`;
    const headers: Record<string, string> = { ...(init.headers || {}) };
    const cookieHeader = this.getCookieHeader();
    if (cookieHeader && !headers.cookie && !headers.Cookie) {
      headers.Cookie = cookieHeader;
    }

    let bodyPayload: any = init.body;
    if (
      bodyPayload !== undefined &&
      bodyPayload !== null &&
      typeof bodyPayload === 'object' &&
      !(bodyPayload instanceof Buffer) &&
      !(bodyPayload instanceof Uint8Array) &&
      !(bodyPayload instanceof FormData)
    ) {
      if (!headers['Content-Type'] && !headers['content-type']) {
        headers['Content-Type'] = 'application/json';
      }
      bodyPayload = JSON.stringify(bodyPayload);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 60_000);
    try {
      const res = await fetch(targetUrl, {
        method: init.method || 'GET',
        headers,
        body: bodyPayload,
        redirect: init.redirect ?? 'follow',
        signal: controller.signal,
      });
      this.captureSetCookies(res.headers);
      const ab = await res.arrayBuffer();
      const buffer = Buffer.from(ab);
      const text = buffer.toString('utf8');
      let json: T | null = null;
      try {
        json = JSON.parse(text);
      } catch {}
      return {
        status: res.status,
        ok: res.ok,
        headers: res.headers,
        text,
        json,
        buffer,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

export class LiveHarness {
  readonly baseUrl: string;
  readonly rootDir: string;
  readonly dataDir: string;
  readonly dbPath: string;
  readonly artifactsDir: string;
  readonly headless: boolean;
  readonly api: CookieJarClient;
  readonly expectedVersion: string;
  readonly expectedSchemaVersion: string;

  browser!: Browser;
  page!: Page;

  checks: LiveCheckResult[] = [];
  notes: string[] = [];
  shared: Record<string, any> = {};

  currentSegmentId = '00';
  currentSegmentTitle = 'General';

  pageErrors: string[] = [];
  consoleErrors: string[] = [];
  failedRequests: Array<{ url: string; status: number }> = [];

  constructor(opts: {
    baseUrl: string;
    rootDir: string;
    dataDir: string;
    dbPath: string;
    artifactsDir: string;
    headless?: boolean;
    expectedVersion: string;
    expectedSchemaVersion: string;
  }) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.rootDir = opts.rootDir;
    this.dataDir = opts.dataDir;
    this.dbPath = opts.dbPath;
    this.artifactsDir = opts.artifactsDir;
    this.headless = opts.headless ?? true;
    this.expectedVersion = opts.expectedVersion;
    this.expectedSchemaVersion = opts.expectedSchemaVersion;
    this.api = new CookieJarClient(this.baseUrl);
    fs.mkdirSync(this.artifactsDir, { recursive: true });
  }

  newApiClient(): CookieJarClient {
    return new CookieJarClient(this.baseUrl);
  }

  async initBrowser(): Promise<void> {
    const profileDir = path.join(this.dataDir, `chrome-profile-${Date.now()}-${process.pid}`);
    fs.mkdirSync(profileDir, { recursive: true });
    this.browser = await puppeteer.launch({
      headless: this.headless,
      executablePath: findChromeExecutable(),
      userDataDir: profileDir,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--lang=ar',
      ],
      defaultViewport: { width: 1440, height: 900 },
    });
    this.page = await this.browser.newPage();
    await this.page.evaluateOnNewDocument(
      'globalThis.__name = globalThis.__name || function(target) { return target; };' +
        'try { if (!localStorage.getItem("labryo_guided_tour_v1_done")) localStorage.setItem("labryo_guided_tour_v1_done", "true"); } catch (e) {}'
    );
    this.attachPageListeners(this.page);
    this.page.setDefaultTimeout(30_000);
    this.page.setDefaultNavigationTimeout(60_000);
  }

  private attachPageListeners(page: Page): void {
    page.on('pageerror', (err) => {
      const msg = String(err?.message || err);
      if (!this.pageErrors.includes(msg)) this.pageErrors.push(msg);
    });
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      const txt = msg.text();
      if (!this.consoleErrors.includes(txt)) this.consoleErrors.push(txt);
    });
    page.on('response', (res) => {
      const status = res.status();
      if (status < 400) return;
      const url = res.url();
      if (!url.startsWith(this.baseUrl) && !url.includes('/api/')) return;
      this.failedRequests.push({ url, status });
    });
    page.on('dialog', async (dialog) => {
      await dialog.accept().catch(() => undefined);
    });
  }

  resetPageDiagnostics(): void {
    this.pageErrors = [];
    this.consoleErrors = [];
    this.failedRequests = [];
  }

  url(route: string): string {
    if (/^https?:\/\//i.test(route)) return route;
    return `${this.baseUrl}${route.startsWith('/') ? route : '/' + route}`;
  }

  async goto(route: string, opts: { waitForHydration?: boolean; timeout?: number } = {}): Promise<HTTPResponse | null> {
    this.resetPageDiagnostics();
    const res = await this.page.goto(this.url(route), {
      waitUntil: 'domcontentloaded',
      timeout: opts.timeout ?? 60_000,
    });
    if (opts.waitForHydration !== false) {
      await this.page
        .waitForFunction(() => document.documentElement.hasAttribute('data-theme'), {
          timeout: 20_000,
          polling: 100,
        })
        .catch(() => undefined);
    }
    return res;
  }

  async bodyText(): Promise<string> {
    return this.page.evaluate(() => document.body?.innerText || '');
  }

  async waitForText(text: string, timeout = 30_000): Promise<void> {
    const needle = normalizeText(text);
    await this.page.waitForFunction(
      (n) => (document.body?.innerText || '').replace(/\s+/g, ' ').includes(n),
      { timeout, polling: 200 },
      needle
    );
  }

  async waitForAnyText(patterns: string[], timeout = 30_000): Promise<string> {
    const needles = patterns.map(normalizeText);
    await this.page.waitForFunction(
      (list: string[]) => {
        const txt = (document.body?.innerText || '').replace(/\s+/g, ' ');
        return list.some((n) => txt.includes(n));
      },
      { timeout, polling: 200 },
      needles
    );
    const body = normalizeText(await this.bodyText());
    return needles.find((n) => body.includes(n)) || needles[0];
  }

  async dismissToasts(): Promise<void> {
    await this.page
      .evaluate(() => {
        document.querySelectorAll('.toast-close').forEach((btn) => (btn as HTMLElement).click());
      })
      .catch(() => undefined);
  }

  async clickText(
    text: string,
    opts: { exact?: boolean; timeout?: number; allowDiv?: boolean } = {}
  ): Promise<void> {
    const timeout = opts.timeout ?? 20_000;
    const exact = opts.exact ?? false;
    const allowDiv = opts.allowDiv ?? true;
    const needle = normalizeText(text);

    await this.page.waitForFunction(
      (n, isExact, includeDivs) => {
        const visible = (el: Element) => {
          const r = el.getBoundingClientRect();
          const st = getComputedStyle(el);
          return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
        };
        const norm = (v: string) => v.replace(/\s+/g, ' ').trim();
        const nodes: Element[] = [
          ...Array.from(document.querySelectorAll('button,a,[role="button"],[role="tab"],label')),
        ];
        if (includeDivs) {
          nodes.push(
            ...Array.from(document.querySelectorAll('div,li,tr')).filter(
              (el) => typeof (el as any).onclick === 'function' || getComputedStyle(el).cursor === 'pointer'
            )
          );
        }
        return nodes.some((el) => {
          if (!visible(el)) return false;
          const lbl = norm(
            (el as HTMLElement).innerText ||
              el.getAttribute('aria-label') ||
              el.getAttribute('title') ||
              ''
          );
          return isExact ? lbl === n : lbl.includes(n);
        });
      },
      { timeout, polling: 200 },
      needle,
      exact,
      allowDiv
    );

    const handle = await this.page.evaluateHandle(
      (n, isExact, includeDivs) => {
        const visible = (el: Element) => {
          const r = el.getBoundingClientRect();
          const st = getComputedStyle(el);
          return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
        };
        const norm = (v: string) => v.replace(/\s+/g, ' ').trim();
        const nodes: Element[] = [
          ...Array.from(document.querySelectorAll('button,a,[role="button"],[role="tab"],label')),
        ];
        if (includeDivs) {
          nodes.push(
            ...Array.from(document.querySelectorAll('div,li,tr')).filter(
              (el) => typeof (el as any).onclick === 'function' || getComputedStyle(el).cursor === 'pointer'
            )
          );
        }
        const matches = nodes
          .filter((el) => {
            if (!visible(el)) return false;
            const lbl = norm(
              (el as HTMLElement).innerText ||
                el.getAttribute('aria-label') ||
                el.getAttribute('title') ||
                ''
            );
            return isExact ? lbl === n : lbl.includes(n);
          })
          .sort((a, b) => norm((a as HTMLElement).innerText).length - norm((b as HTMLElement).innerText).length);
        return matches[0] || null;
      },
      needle,
      exact,
      allowDiv
    );

    const el = handle.asElement() as ElementHandle<Element> | null;
    if (!el) {
      await handle.dispose();
      throw new Error(`Clickable element not found: ${text}`);
    }
    await this.dismissToasts();
    const pos = await el.evaluate((node) => {
      node.scrollIntoView({ block: 'center', inline: 'nearest' });
      const r = node.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
    });
    if (pos.w > 0 && pos.h > 0) {
      await this.page.mouse.click(pos.x, pos.y, { delay: 10 });
    } else {
      await el.evaluate((node) => (node as HTMLElement).click());
    }
    await handle.dispose();
    await sleep(250);
  }

  async clickSelectorSafe(selector: string, opts: { clickCount?: number } = {}): Promise<void> {
    await this.page.waitForSelector(selector, { visible: true, timeout: 20_000 });
    const pos = await this.page.evaluate((sel) => {
      const el = document.querySelector(sel) as HTMLElement | null;
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, selector);
    if (!pos) throw new Error(`Selector not found for safe click: ${selector}`);
    await this.page.mouse.click(pos.x, pos.y, { clickCount: opts.clickCount ?? 1, delay: 10 });
  }

  async setInputValue(selector: string, value: string): Promise<void> {
    await this.page.waitForSelector(selector, { visible: true, timeout: 20_000 });
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const ok = await this.page.evaluate(
        (sel, nextVal) => {
          const el = document.querySelector(sel) as HTMLInputElement | HTMLTextAreaElement | null;
          if (!el) return false;
          el.focus();
          const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const desc = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          if (desc) desc.call(el, nextVal);
          else el.value = nextVal;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        },
        selector,
        value
      );
      if (!ok) throw new Error(`Input not found: ${selector}`);
      await sleep(180);
      const current = await this.page.evaluate(
        (sel) => (document.querySelector(sel) as HTMLInputElement | null)?.value ?? '',
        selector
      );
      if (current === value) return;
    }
    throw new Error(`Input value did not stick for ${selector}`);
  }

  async fillPlaceholder(placeholderPart: string, value: string): Promise<void> {
    await this.page.waitForFunction(
      (needle) =>
        Array.from(document.querySelectorAll('input,textarea')).some((el) =>
          (el.getAttribute('placeholder') || '').includes(needle)
        ),
      { timeout: 20_000, polling: 150 },
      placeholderPart
    );
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const ok = await this.page.evaluate(
        (needle, nextVal) => {
          const el = Array.from(document.querySelectorAll('input,textarea')).find((c) => {
            const rect = c.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && (c.getAttribute('placeholder') || '').includes(needle);
          }) as HTMLInputElement | HTMLTextAreaElement | undefined;
          if (!el) return false;
          el.focus();
          const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const desc = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          if (desc) desc.call(el, nextVal);
          else el.value = nextVal;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        },
        placeholderPart,
        value
      );
      if (!ok) throw new Error(`Visible input not found for placeholder: ${placeholderPart}`);
      await sleep(180);
      const current = await this.page.evaluate(
        (needle) => {
          const el = Array.from(document.querySelectorAll('input,textarea')).find((c) => {
            const rect = c.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && (c.getAttribute('placeholder') || '').includes(needle);
          }) as HTMLInputElement | HTMLTextAreaElement | undefined;
          return el?.value ?? '';
        },
        placeholderPart
      );
      if (current === value) return;
    }
    throw new Error(`Value did not stick for placeholder: ${placeholderPart}`);
  }

  async dismissModal(): Promise<void> {
    await this.page.keyboard.press('Escape').catch(() => undefined);
    await sleep(200);
    await this.page
      .evaluate(() => {
        const labels = ['إغلاق', 'إلغاء', 'رجوع', '×'];
        const btns = Array.from(document.querySelectorAll('button')).filter((b) => {
          const r = b.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        });
        const target = btns.find((b) => {
          const t = (b.innerText || b.getAttribute('aria-label') || '').trim();
          return labels.some((lbl) => t === lbl || t.startsWith(lbl + ' '));
        });
        if (target) target.click();
      })
      .catch(() => undefined);
    await sleep(250);
  }

  async assertCleanPage(routeLabel: string, opts: { allowClient4xx?: boolean } = {}): Promise<void> {
    const body = await this.bodyText();
    assert.ok(
      !/Unhandled Runtime Error|Application error: a client-side exception/i.test(body),
      `Next.js runtime error detected on ${routeLabel}`
    );
    const fatalErrors = this.pageErrors.filter(
      (msg) => !/hydrat|ResizeObserver loop/i.test(msg)
    );
    assert.equal(
      fatalErrors.length,
      0,
      `Uncaught pageerror on ${routeLabel}: ${fatalErrors.join(' | ')}`
    );
    const server5xx = this.failedRequests.filter((r) => r.status >= 500);
    assert.equal(
      server5xx.length,
      0,
      `HTTP 5xx API errors on ${routeLabel}: ${server5xx.map((r) => `${r.status} ${r.url}`).join(' | ')}`
    );
    if (!opts.allowClient4xx) {
      const bad4xx = this.failedRequests.filter(
        (r) =>
          r.status >= 400 &&
          r.status < 500 &&
          !r.url.endsWith('/favicon.ico') &&
          !r.url.includes('/api/verify/') &&
          !r.url.includes('/api/auth/')
      );
      if (bad4xx.length > 0) {
        this.addNote(`${routeLabel}: HTTP 4xx -> ${bad4xx.map((r) => `${r.status} ${r.url.replace(this.baseUrl, '')}`).join(', ')}`);
      }
    }
  }

  async screenshot(name: string): Promise<string> {
    const safe = name.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 90);
    const outPath = path.join(this.artifactsDir, `${safe}.png`);
    await this.page.screenshot({ path: outPath, fullPage: false });
    return outPath;
  }

  addNote(note: string): void {
    const clean = note.trim();
    if (clean && !this.notes.includes(clean)) this.notes.push(clean);
  }

  async ensureLabConfigured(): Promise<void> {
    if (this.shared.__labConfigured) return;
    const res = await this.api.request('/api/settings', {
      method: 'POST',
      body: {
        labName: 'مختبر لابريو للاختبار الحي',
        labSubtitle: 'التحليلات المرضية والسريرية المتقدمة',
        doctorName: 'د. حيدر الموسوي',
        doctorTitle: 'اختصاصي التحليلات المرضية',
        phone: '07701234567',
        address: 'بغداد - الكرادة',
        currency: 'د.ع',
        isConfigured: true,
        lockReportsAfterPrint: true,
        authMode: 'SINGLE_USER',
      },
    });
    assert.ok(res.ok, `Failed to configure lab settings for live suite: HTTP ${res.status} ${res.text.slice(0, 300)}`);
    this.shared.__labConfigured = true;
  }

  async findCatalogTest(codeOrSearch: string): Promise<any> {
    if (!Array.isArray(this.shared.__catalogTests)) {
      const res = await this.api.request<any>('/api/tests');
      assert.equal(res.status, 200, `GET /api/tests failed: ${res.status}`);
      const list = Array.isArray(res.json) ? res.json : Array.isArray(res.json?.tests) ? res.json.tests : null;
      assert.ok(Array.isArray(list), `GET /api/tests must return an array or { tests: [] }, got keys: ${res.json ? Object.keys(res.json).join(',') : 'null'}`);
      this.shared.__catalogTests = list;
    }
    const tests: any[] = this.shared.__catalogTests;
    const upper = codeOrSearch.trim().toUpperCase();
    return (
      tests.find((t) => String(t.code || '').toUpperCase() === upper) ||
      tests.find((t) => String(t.id || '').toUpperCase() === upper) ||
      tests.find((t) => String(t.name || '').toUpperCase() === upper) ||
      tests.find((t) => String(t.name || '').toUpperCase().includes(upper))
    );
  }

  async check(name: string, fn: () => Promise<void>, opts: { screenshotOnFail?: boolean } = {}): Promise<boolean> {
    const t0 = Date.now();
    try {
      await fn();
      const durationMs = Date.now() - t0;
      this.checks.push({
        segmentId: this.currentSegmentId,
        segmentTitle: this.currentSegmentTitle,
        name,
        ok: true,
        skipped: false,
        durationMs,
      });
      console.log(`   ✅ [${durationMs}ms] ${name}`);
      return true;
    } catch (err: any) {
      const durationMs = Date.now() - t0;
      let shot: string | undefined;
      if (opts.screenshotOnFail !== false && this.page && !this.page.isClosed()) {
        shot = await this.screenshot(`FAIL-${this.currentSegmentId}-${name}`).catch(() => undefined);
      }
      const details = String(err?.stack || err?.message || err).slice(0, 4000);
      this.checks.push({
        segmentId: this.currentSegmentId,
        segmentTitle: this.currentSegmentTitle,
        name,
        ok: false,
        skipped: false,
        durationMs,
        details,
        screenshot: shot,
      });
      console.error(`   ❌ [${durationMs}ms] ${name}`);
      console.error(`      ↳ ${String(err?.message || err).slice(0, 400)}`);
      return false;
    }
  }

  skip(name: string, reason: string): void {
    this.checks.push({
      segmentId: this.currentSegmentId,
      segmentTitle: this.currentSegmentTitle,
      name,
      ok: true,
      skipped: true,
      durationMs: 0,
      details: reason,
    });
    console.log(`   ⏭️  [SKIP] ${name} (${reason})`);
  }

  summary() {
    const total = this.checks.length;
    const passed = this.checks.filter((c) => c.ok && !c.skipped).length;
    const failed = this.checks.filter((c) => !c.ok).length;
    const skipped = this.checks.filter((c) => c.skipped).length;
    const bySegment = new Map<string, { title: string; total: number; passed: number; failed: number; durationMs: number }>();
    for (const c of this.checks) {
      const entry = bySegment.get(c.segmentId) || {
        title: c.segmentTitle,
        total: 0,
        passed: 0,
        failed: 0,
        durationMs: 0,
      };
      entry.total += 1;
      if (c.ok && !c.skipped) entry.passed += 1;
      if (!c.ok) entry.failed += 1;
      entry.durationMs += c.durationMs;
      bySegment.set(c.segmentId, entry);
    }
    return {
      total,
      passed,
      failed,
      skipped,
      bySegment: Array.from(bySegment.entries()).map(([id, s]) => ({ id, ...s })),
      checks: this.checks,
      notes: this.notes,
    };
  }

  writeReport(): { jsonPath: string; markdownPath: string; summary: ReturnType<LiveHarness['summary']> } {
    const summary = this.summary();
    const jsonPath = path.join(this.artifactsDir, 'live-report.json');
    const markdownPath = path.join(this.artifactsDir, 'live-report.md');
    fs.writeFileSync(jsonPath, JSON.stringify(summary, null, 2), 'utf8');

    const lines: string[] = [
      '<div dir="rtl" style="text-align: right; direction: rtl;">',
      '',
      `# تقرير الاختبار الحي الشامل والمقسّم — Labryo LIMS v${this.expectedVersion}`,
      '',
      `- **العنوان الحي (` + '`Base URL`' + `):** \`${this.baseUrl}\``,
      `- **التاريخ (` + '`UTC`' + `):** \`${new Date().toISOString()}\``,
      `- **النتيجة الكلية:** \`${summary.passed}/${summary.total}\` ناجح | \`${summary.failed}\` فاشل | \`${summary.skipped}\` متخطى`,
      '',
      '## ملخص الوحدات المقسّمة',
      '',
      '| الوحدة | القسم | النجاح | الفشل | المدة | الحالة |',
      '| --- | --- | --- | --- | --- | --- |',
    ];

    for (const seg of summary.bySegment) {
      lines.push(
        `| \`${seg.id}\` | ${seg.title} | ${seg.passed}/${seg.total} | ${seg.failed} | ${(seg.durationMs / 1000).toFixed(2)}s | ${seg.failed === 0 ? '✅ PASS' : '❌ FAIL'} |`
      );
    }

    lines.push('', '## تفاصيل كافة الفحوصات', '', '| الوحدة | الاختبار | النتيجة | المدة |', '| --- | --- | --- | --- |');
    for (const c of this.checks) {
      const badge = c.skipped ? '⏭️ SKIP' : c.ok ? '✅ PASS' : '❌ FAIL';
      lines.push(`| \`${c.segmentId}\` | ${c.name.replace(/\|/g, '/')} | ${badge} | ${c.durationMs}ms |`);
    }

    if (this.notes.length > 0) {
      lines.push('', '## ملاحظات وتشخيصات', '');
      for (const n of this.notes) lines.push(`- ${n}`);
    }

    if (summary.failed > 0) {
      lines.push('', '## تفاصيل الإخفاقات', '');
      for (const f of this.checks.filter((c) => !c.ok)) {
        lines.push(`### [${f.segmentId}] ${f.name}`, '```', String(f.details || ''), '```');
        if (f.screenshot) lines.push(`لقطة الشاشة: \`${f.screenshot}\``);
      }
    }

    lines.push('', '</div>');
    fs.writeFileSync(markdownPath, lines.join('\n'), 'utf8');
    return { jsonPath, markdownPath, summary };
  }

  async closeBrowser(): Promise<void> {
    await this.browser?.close().catch(() => undefined);
  }
}
