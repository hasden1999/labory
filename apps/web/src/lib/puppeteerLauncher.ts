import fs from 'fs';
import path from 'path';

declare const __non_webpack_require__: any;

export const DEFAULT_MAX_CONCURRENT = 2;
export const DEFAULT_RENDER_TIMEOUT_MS = 15000;
export const DEFAULT_RECYCLE_AFTER_RENDERS = 100;
const DEFAULT_QUEUE_WAIT_TIMEOUT_MS = 60000;

interface WaiterEntry {
  resolve: () => void;
  reject: (err: Error) => void;
  timer?: NodeJS.Timeout;
}

export interface PuppeteerPoolStats {
  maxConcurrent: number;
  defaultTimeoutMs: number;
  recycleAfterRenders: number;
  inFlightCount: number;
  activeCount: number;
  queuedCount: number;
  renderCountSinceRecycle: number;
  totalCompletedRenders: number;
  recycleCount: number;
  peakConcurrent: number;
  hasBrowser: boolean;
  isRecycling: boolean;
}

export interface PuppeteerPoolOptions {
  maxConcurrent?: number;
  defaultTimeoutMs?: number;
  recycleAfterRenders?: number;
  queueTimeoutMs?: number;
  browserFactory?: () => Promise<any>;
}

interface PuppeteerPoolState {
  maxConcurrent: number;
  defaultTimeoutMs: number;
  recycleAfterRenders: number;
  queueTimeoutMs: number;
  browserFactory: (() => Promise<any>) | null;
  sharedBrowserInstance: any;
  launchMutexPromise: Promise<any> | null;
  recyclePromise: Promise<void> | null;
  inFlightCount: number;
  pendingGrants: number;
  renderCountSinceRecycle: number;
  totalCompletedRenders: number;
  recycleCount: number;
  peakConcurrent: number;
  waitQueue: WaiterEntry[];
  idleResolvers: Array<() => void>;
}

const globalForPool = globalThis as unknown as {
  __labryoWebPuppeteerPool?: PuppeteerPoolState;
};

function getPoolState(): PuppeteerPoolState {
  if (!globalForPool.__labryoWebPuppeteerPool) {
    globalForPool.__labryoWebPuppeteerPool = {
      maxConcurrent: DEFAULT_MAX_CONCURRENT,
      defaultTimeoutMs: DEFAULT_RENDER_TIMEOUT_MS,
      recycleAfterRenders: DEFAULT_RECYCLE_AFTER_RENDERS,
      queueTimeoutMs: DEFAULT_QUEUE_WAIT_TIMEOUT_MS,
      browserFactory: null,
      sharedBrowserInstance: null,
      launchMutexPromise: null,
      recyclePromise: null,
      inFlightCount: 0,
      pendingGrants: 0,
      renderCountSinceRecycle: 0,
      totalCompletedRenders: 0,
      recycleCount: 0,
      peakConcurrent: 0,
      waitQueue: [],
      idleResolvers: [],
    };
  }
  return globalForPool.__labryoWebPuppeteerPool;
}

export function getSystemBrowserPath(): string | undefined {
  const localAppData = process.env.LOCALAPPDATA || '';
  const progFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const progFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

  const candidatePaths: string[] = [
    localAppData ? path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    localAppData ? path.join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : '',
    path.join(progFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(progFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(progFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(progFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'D:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'D:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'D:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'D:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];

  for (const p of candidatePaths) {
    if (p && fs.existsSync(p)) {
      return p;
    }
  }
  return undefined;
}

async function launchRawBrowser(pool: PuppeteerPoolState): Promise<any> {
  if (
    pool.sharedBrowserInstance &&
    (typeof pool.sharedBrowserInstance.isConnected !== 'function' ||
      pool.sharedBrowserInstance.isConnected())
  ) {
    return pool.sharedBrowserInstance;
  }

  if (pool.sharedBrowserInstance) {
    pool.sharedBrowserInstance = null;
  }

  if (pool.launchMutexPromise) {
    return pool.launchMutexPromise;
  }

  pool.launchMutexPromise = (async () => {
    try {
      let browser: any;
      if (pool.browserFactory) {
        browser = await pool.browserFactory();
      } else {
        let puppeteer: any;
        try {
          const req =
            typeof __non_webpack_require__ !== 'undefined' ? __non_webpack_require__ : eval('require');
          const mod = req('puppeteer');
          puppeteer = mod.default || mod;
        } catch {
          throw new Error(
            'محرك Puppeteer غير متوفر في هذه البيئة السحابية. ميزة توليد الصور الطبية تعمل على تطبيق سطح المكتب المحلي.'
          );
        }

        const execPath = getSystemBrowserPath();
        const launchOptions: any = {
          headless: true,
          args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-gpu',
            '--disable-extensions',
            '--disable-component-update',
            '--disable-background-networking',
            '--disable-background-timer-throttling',
            '--disable-backgrounding-occluded-windows',
            '--disable-breakpad',
            '--disable-sync',
            '--hide-scrollbars',
            '--mute-audio',
            '--no-first-run',
            '--no-default-browser-check',
            '--font-render-hinting=none',
          ],
        };

        if (execPath) {
          launchOptions.executablePath = execPath;
        } else {
          launchOptions.channel = 'chrome';
        }

        browser = await puppeteer.launch(launchOptions);
      }

      if (browser && typeof browser.on === 'function') {
        browser.on('disconnected', () => {
          console.warn('[PuppeteerLauncher] Shared browser disconnected. Resetting pool singleton state.');
          if (pool.sharedBrowserInstance === browser) {
            pool.sharedBrowserInstance = null;
          }
          pool.launchMutexPromise = null;
        });
      }

      pool.sharedBrowserInstance = browser;
      return browser;
    } finally {
      pool.launchMutexPromise = null;
    }
  })();

  return pool.launchMutexPromise;
}

function waitForPoolIdle(pool: PuppeteerPoolState, timeoutMs = 15000): Promise<void> {
  if (pool.inFlightCount <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const idx = pool.idleResolvers.indexOf(done);
      if (idx !== -1) pool.idleResolvers.splice(idx, 1);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    pool.idleResolvers.push(done);
  });
}

function notifyIdleIfEmpty(pool: PuppeteerPoolState): void {
  if (pool.inFlightCount <= 0 && pool.idleResolvers.length > 0) {
    const resolvers = pool.idleResolvers.splice(0, pool.idleResolvers.length);
    for (const r of resolvers) {
      try {
        r();
      } catch {}
    }
  }
}

function pumpWaitQueue(pool: PuppeteerPoolState): void {
  while (
    pool.waitQueue.length > 0 &&
    pool.inFlightCount + pool.pendingGrants < pool.maxConcurrent &&
    !pool.recyclePromise &&
    pool.renderCountSinceRecycle < pool.recycleAfterRenders
  ) {
    const next = pool.waitQueue.shift();
    if (!next) break;
    if (next.timer) clearTimeout(next.timer);
    pool.pendingGrants += 1;
    next.resolve();
  }

  // If queue still has waiters and render threshold reached, wake one waiter to drive recycle cleanly
  if (
    pool.waitQueue.length > 0 &&
    !pool.recyclePromise &&
    pool.pendingGrants === 0 &&
    pool.renderCountSinceRecycle >= pool.recycleAfterRenders
  ) {
    const next = pool.waitQueue.shift();
    if (next) {
      if (next.timer) clearTimeout(next.timer);
      pool.pendingGrants += 1;
      next.resolve();
    }
  }
}

async function recycleBrowserLocked(pool: PuppeteerPoolState): Promise<void> {
  if (pool.recyclePromise) {
    return pool.recyclePromise;
  }

  pool.recyclePromise = (async () => {
    await waitForPoolIdle(pool, pool.defaultTimeoutMs);
    const oldBrowser = pool.sharedBrowserInstance;
    pool.sharedBrowserInstance = null;
    pool.launchMutexPromise = null;
    if (oldBrowser && typeof oldBrowser.close === 'function') {
      try {
        await oldBrowser.close();
      } catch {}
    }
    pool.renderCountSinceRecycle = 0;
    pool.recycleCount += 1;
    await launchRawBrowser(pool);
  })().finally(() => {
    pool.recyclePromise = null;
    pumpWaitQueue(pool);
  });

  return pool.recyclePromise;
}

function waitForTurnInQueue(pool: PuppeteerPoolState, queueTimeoutMs: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const entry: WaiterEntry = { resolve, reject };
    if (queueTimeoutMs > 0 && Number.isFinite(queueTimeoutMs)) {
      entry.timer = setTimeout(() => {
        const idx = pool.waitQueue.indexOf(entry);
        if (idx !== -1) pool.waitQueue.splice(idx, 1);
        reject(new Error(`Puppeteer pool queue wait timed out after ${queueTimeoutMs}ms`));
      }, queueTimeoutMs);
      if (typeof entry.timer.unref === 'function') entry.timer.unref();
    }
    pool.waitQueue.push(entry);
  });
}

async function acquirePoolSlot(pool: PuppeteerPoolState, queueTimeoutMs?: number): Promise<() => void> {
  const effectiveQueueTimeout = queueTimeoutMs ?? pool.queueTimeoutMs;
  let fromQueue = false;

  while (true) {
    if (fromQueue) {
      pool.pendingGrants = Math.max(0, pool.pendingGrants - 1);
      fromQueue = false;
    }

    if (pool.recyclePromise) {
      await pool.recyclePromise;
      continue;
    }

    if (pool.renderCountSinceRecycle >= pool.recycleAfterRenders) {
      await recycleBrowserLocked(pool);
      continue;
    }

    if (
      (pool.waitQueue.length === 0 || fromQueue === false) &&
      pool.inFlightCount < pool.maxConcurrent &&
      pool.inFlightCount + pool.pendingGrants < pool.maxConcurrent
    ) {
      pool.inFlightCount += 1;
      pool.renderCountSinceRecycle += 1;
      if (pool.inFlightCount > pool.peakConcurrent) {
        pool.peakConcurrent = pool.inFlightCount;
      }
      break;
    }

    fromQueue = true;
    await waitForTurnInQueue(pool, effectiveQueueTimeout);
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    pool.inFlightCount = Math.max(0, pool.inFlightCount - 1);
    pool.totalCompletedRenders += 1;
    notifyIdleIfEmpty(pool);
    pumpWaitQueue(pool);
  };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return promise;
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`${label} timed out after ${timeoutMs}ms`));
      }
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    promise
      .then((val) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(val);
        }
      })
      .catch((err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      });
  });
}

async function openPooledPage(
  pool: PuppeteerPoolState,
  timeoutMs: number
): Promise<{ page: any; release: () => Promise<void> }> {
  const releaseSlot = await acquirePoolSlot(pool);
  try {
    const rawBrowser = await launchRawBrowser(pool);
    const page = await rawBrowser.newPage();
    try {
      if (typeof page.setDefaultTimeout === 'function') {
        page.setDefaultTimeout(timeoutMs);
      }
      if (typeof page.setDefaultNavigationTimeout === 'function') {
        page.setDefaultNavigationTimeout(timeoutMs);
      }
    } catch {}

    let closed = false;
    const releaseOnce = () => {
      if (closed) return;
      closed = true;
      releaseSlot();
    };

    if (typeof page.once === 'function') {
      page.once('close', releaseOnce);
    }

    const closePageAndRelease = async () => {
      try {
        if (typeof page.close === 'function') {
          await page.close().catch(() => {});
        }
      } finally {
        releaseOnce();
      }
    };

    const guardedPage = new Proxy(page, {
      get(target, prop) {
        if (prop === 'close') {
          return async (...closeArgs: any[]) => {
            try {
              return typeof target.close === 'function' ? await target.close(...closeArgs) : undefined;
            } finally {
              releaseOnce();
            }
          };
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

    return { page: guardedPage, release: closePageAndRelease };
  } catch (err) {
    releaseSlot();
    throw err;
  }
}

/**
 * Executes a page callback strictly inside the bounded Puppeteer semaphore
 * (maxConcurrent = 2, 15,000ms render timeout, automatic recycle every 100 renders).
 */
export async function withPooledPage<T>(
  fn: (page: any) => Promise<T>,
  timeoutMs?: number
): Promise<T> {
  const pool = getPoolState();
  const effectiveTimeout = timeoutMs ?? pool.defaultTimeoutMs;
  const { page, release } = await openPooledPage(pool, effectiveTimeout);
  try {
    return await withTimeout(fn(page), effectiveTimeout, 'Puppeteer page render');
  } finally {
    await release();
  }
}

/**
 * Returns a managed Puppeteer Browser handle whose `.newPage()` automatically acquires
 * a concurrency slot (maxConcurrent = 2), enforces the 15s default timeout, and triggers
 * safe recycling after every 100 renders once in-flight pages finish.
 */
export async function getSharedBrowser(): Promise<any> {
  const pool = getPoolState();
  const rawBrowser = await launchRawBrowser(pool);

  return new Proxy(rawBrowser, {
    get(target, prop) {
      if (prop === 'newPage') {
        return async () => {
          const { page } = await openPooledPage(pool, pool.defaultTimeoutMs);
          return page;
        };
      }
      const currentTarget = pool.sharedBrowserInstance || target;
      const value = Reflect.get(currentTarget, prop, currentTarget);
      return typeof value === 'function' ? value.bind(currentTarget) : value;
    },
  });
}

/**
 * Backward compatibility alias for getSharedBrowser
 */
export async function launchBrowser(): Promise<any> {
  return getSharedBrowser();
}

export async function recycleSharedBrowser(): Promise<void> {
  const pool = getPoolState();
  await recycleBrowserLocked(pool);
}

export function getPuppeteerPoolStats(): PuppeteerPoolStats {
  const pool = getPoolState();
  return {
    maxConcurrent: pool.maxConcurrent,
    defaultTimeoutMs: pool.defaultTimeoutMs,
    recycleAfterRenders: pool.recycleAfterRenders,
    inFlightCount: pool.inFlightCount,
    activeCount: pool.inFlightCount,
    queuedCount: pool.waitQueue.length,
    renderCountSinceRecycle: pool.renderCountSinceRecycle,
    totalCompletedRenders: pool.totalCompletedRenders,
    recycleCount: pool.recycleCount,
    peakConcurrent: pool.peakConcurrent,
    hasBrowser: Boolean(pool.sharedBrowserInstance),
    isRecycling: Boolean(pool.recyclePromise),
  };
}

export async function configurePuppeteerPool(options: PuppeteerPoolOptions = {}): Promise<void> {
  await closeSharedBrowser();
  const pool = getPoolState();
  pool.maxConcurrent = options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT;
  pool.defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_RENDER_TIMEOUT_MS;
  pool.recycleAfterRenders = options.recycleAfterRenders ?? DEFAULT_RECYCLE_AFTER_RENDERS;
  pool.queueTimeoutMs = options.queueTimeoutMs ?? DEFAULT_QUEUE_WAIT_TIMEOUT_MS;
  pool.browserFactory = options.browserFactory ?? null;
  pool.renderCountSinceRecycle = 0;
  pool.totalCompletedRenders = 0;
  pool.recycleCount = 0;
  pool.peakConcurrent = 0;
}

/**
 * Closes the shared browser singleton instance (waiting briefly for active pages on normal cleanup).
 */
export async function closeSharedBrowser(): Promise<void> {
  const pool = getPoolState();
  while (pool.waitQueue.length > 0) {
    const waiter = pool.waitQueue.shift();
    if (waiter) {
      if (waiter.timer) clearTimeout(waiter.timer);
      waiter.reject(new Error('Puppeteer pool closed'));
    }
  }
  await waitForPoolIdle(pool, 1000);
  const browser = pool.sharedBrowserInstance;
  pool.sharedBrowserInstance = null;
  pool.launchMutexPromise = null;
  if (browser && typeof browser.close === 'function') {
    try {
      await browser.close();
    } catch {
      // ignore
    }
  }
}

export interface RenderReportImageOptions {
  width?: number;
  height?: number;
  deviceScaleFactor?: number;
  quality?: number;
  type?: 'jpeg' | 'png';
  baseUrl?: string;
  timeout?: number;
}

/**
 * Renders an HTML string to a screenshot Buffer inside the bounded Puppeteer pool.
 * Guaranteed to clean up individual tabs and release concurrency slots in a finally block.
 */
export async function renderReportImage(
  htmlContent: string,
  options: RenderReportImageOptions = {}
): Promise<Buffer> {
  const pool = getPoolState();
  const timeout = options.timeout ?? pool.defaultTimeoutMs;

  return withPooledPage(async (page) => {
    const width = options.width || 840;
    const height = options.height || 1100;
    const deviceScaleFactor = options.deviceScaleFactor || 2;
    const type = options.type || 'jpeg';
    const quality = options.quality ?? 92;

    await page.setViewport({
      width,
      height,
      deviceScaleFactor,
    });

    let html = htmlContent;
    if (options.baseUrl && !html.includes('<base ')) {
      html = html.replace('<head>', `<head>\n  <base href="${options.baseUrl}/">`);
    }

    await page.setContent(html, {
      waitUntil: 'domcontentloaded',
      timeout,
    });

    await page.evaluateHandle('document.fonts.ready').catch(() => {});

    const screenshotBuffer = await page.screenshot({
      type,
      ...(type === 'jpeg' ? { quality } : {}),
      fullPage: true,
    });

    return Buffer.from(screenshotBuffer);
  }, timeout);
}
