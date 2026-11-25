import { getSystemBrowserPath } from './browserDetector';

export const PDF_POOL_MAX_CONCURRENT = 2;
export const PDF_POOL_TIMEOUT_MS = 15000;
export const PDF_POOL_RECYCLE_AFTER = 100;
const PDF_POOL_QUEUE_TIMEOUT_MS = 60000;

export interface PdfEngineOptions {
  format?: 'A4' | 'A5';
  printBackground?: boolean;
  timeoutMs?: number;
  margin?: {
    top?: string;
    right?: string;
    bottom?: string;
    left?: string;
  };
}

export interface PdfPoolStats {
  maxConcurrent: number;
  defaultTimeoutMs: number;
  recycleAfterRenders: number;
  inFlightCount: number;
  queuedCount: number;
  renderCountSinceRecycle: number;
  totalCompletedRenders: number;
  recycleCount: number;
  peakConcurrent: number;
  hasBrowser: boolean;
  isRecycling: boolean;
}

export interface PdfPoolConfig {
  maxConcurrent?: number;
  defaultTimeoutMs?: number;
  recycleAfterRenders?: number;
  queueTimeoutMs?: number;
  browserFactory?: () => Promise<any>;
}

interface PdfWaiter {
  resolve: () => void;
  reject: (err: Error) => void;
  timer?: NodeJS.Timeout;
}

interface PdfPoolState {
  maxConcurrent: number;
  defaultTimeoutMs: number;
  recycleAfterRenders: number;
  queueTimeoutMs: number;
  browserFactory: (() => Promise<any>) | null;
  browser: any;
  launchPromise: Promise<any> | null;
  recyclePromise: Promise<void> | null;
  inFlightCount: number;
  pendingGrants: number;
  renderCountSinceRecycle: number;
  totalCompletedRenders: number;
  recycleCount: number;
  peakConcurrent: number;
  waitQueue: PdfWaiter[];
  idleResolvers: Array<() => void>;
}

const globalForPdfPool = globalThis as unknown as {
  __labryoReportsPdfPool?: PdfPoolState;
};

function getPdfPoolState(): PdfPoolState {
  if (!globalForPdfPool.__labryoReportsPdfPool) {
    globalForPdfPool.__labryoReportsPdfPool = {
      maxConcurrent: PDF_POOL_MAX_CONCURRENT,
      defaultTimeoutMs: PDF_POOL_TIMEOUT_MS,
      recycleAfterRenders: PDF_POOL_RECYCLE_AFTER,
      queueTimeoutMs: PDF_POOL_QUEUE_TIMEOUT_MS,
      browserFactory: null,
      browser: null,
      launchPromise: null,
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
  return globalForPdfPool.__labryoReportsPdfPool;
}

async function launchPdfBrowser(pool: PdfPoolState): Promise<any> {
  if (
    pool.browser &&
    (typeof pool.browser.isConnected !== 'function' || pool.browser.isConnected())
  ) {
    return pool.browser;
  }

  pool.browser = null;
  if (pool.launchPromise) {
    return pool.launchPromise;
  }

  pool.launchPromise = (async () => {
    try {
      let browser: any;
      if (pool.browserFactory) {
        browser = await pool.browserFactory();
      } else {
        const puppeteer = (await import('puppeteer')).default;
        const execPath = getSystemBrowserPath();
        const launchOptions: any = {
          headless: true,
          args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-gpu',
            '--disable-extensions',
            '--mute-audio',
            '--no-first-run',
          ],
        };
        if (execPath) {
          launchOptions.executablePath = execPath;
        }
        browser = await puppeteer.launch(launchOptions);
      }

      if (browser && typeof browser.on === 'function') {
        browser.on('disconnected', () => {
          if (pool.browser === browser) {
            pool.browser = null;
          }
          pool.launchPromise = null;
        });
      }

      pool.browser = browser;
      return browser;
    } finally {
      pool.launchPromise = null;
    }
  })();

  return pool.launchPromise;
}

function waitForPdfPoolIdle(pool: PdfPoolState, timeoutMs: number): Promise<void> {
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

function notifyPdfIdleIfEmpty(pool: PdfPoolState): void {
  if (pool.inFlightCount <= 0 && pool.idleResolvers.length > 0) {
    const resolvers = pool.idleResolvers.splice(0, pool.idleResolvers.length);
    for (const r of resolvers) {
      try {
        r();
      } catch {}
    }
  }
}

function pumpPdfQueue(pool: PdfPoolState): void {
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

async function recyclePdfBrowserLocked(pool: PdfPoolState): Promise<void> {
  if (pool.recyclePromise) {
    return pool.recyclePromise;
  }

  pool.recyclePromise = (async () => {
    await waitForPdfPoolIdle(pool, pool.defaultTimeoutMs);
    const oldBrowser = pool.browser;
    pool.browser = null;
    pool.launchPromise = null;
    if (oldBrowser && typeof oldBrowser.close === 'function') {
      try {
        await oldBrowser.close();
      } catch {}
    }
    pool.renderCountSinceRecycle = 0;
    pool.recycleCount += 1;
    await launchPdfBrowser(pool);
  })().finally(() => {
    pool.recyclePromise = null;
    pumpPdfQueue(pool);
  });

  return pool.recyclePromise;
}

function enqueuePdfWaiter(pool: PdfPoolState, queueTimeoutMs: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const entry: PdfWaiter = { resolve, reject };
    if (queueTimeoutMs > 0 && Number.isFinite(queueTimeoutMs)) {
      entry.timer = setTimeout(() => {
        const idx = pool.waitQueue.indexOf(entry);
        if (idx !== -1) pool.waitQueue.splice(idx, 1);
        reject(new Error(`PDF Puppeteer pool queue timed out after ${queueTimeoutMs}ms`));
      }, queueTimeoutMs);
      if (typeof entry.timer.unref === 'function') entry.timer.unref();
    }
    pool.waitQueue.push(entry);
  });
}

async function acquirePdfSlot(pool: PdfPoolState): Promise<() => void> {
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
      await recyclePdfBrowserLocked(pool);
      continue;
    }

    if (pool.inFlightCount + pool.pendingGrants < pool.maxConcurrent) {
      pool.inFlightCount += 1;
      pool.renderCountSinceRecycle += 1;
      if (pool.inFlightCount > pool.peakConcurrent) {
        pool.peakConcurrent = pool.inFlightCount;
      }
      break;
    }

    fromQueue = true;
    await enqueuePdfWaiter(pool, pool.queueTimeoutMs);
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    pool.inFlightCount = Math.max(0, pool.inFlightCount - 1);
    pool.totalCompletedRenders += 1;
    notifyPdfIdleIfEmpty(pool);
    pumpPdfQueue(pool);
  };
}

function withPdfTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return promise;
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`PDF render timed out after ${timeoutMs}ms`));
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

export function getPdfPoolStats(): PdfPoolStats {
  const pool = getPdfPoolState();
  return {
    maxConcurrent: pool.maxConcurrent,
    defaultTimeoutMs: pool.defaultTimeoutMs,
    recycleAfterRenders: pool.recycleAfterRenders,
    inFlightCount: pool.inFlightCount,
    queuedCount: pool.waitQueue.length,
    renderCountSinceRecycle: pool.renderCountSinceRecycle,
    totalCompletedRenders: pool.totalCompletedRenders,
    recycleCount: pool.recycleCount,
    peakConcurrent: pool.peakConcurrent,
    hasBrowser: Boolean(pool.browser),
    isRecycling: Boolean(pool.recyclePromise),
  };
}

export async function closePdfPool(): Promise<void> {
  const pool = getPdfPoolState();
  while (pool.waitQueue.length > 0) {
    const waiter = pool.waitQueue.shift();
    if (waiter) {
      if (waiter.timer) clearTimeout(waiter.timer);
      waiter.reject(new Error('PDF pool closed'));
    }
  }
  await waitForPdfPoolIdle(pool, 1000);
  const old = pool.browser;
  pool.browser = null;
  pool.launchPromise = null;
  if (old && typeof old.close === 'function') {
    try {
      await old.close();
    } catch {}
  }
}

export async function configurePdfPool(config: PdfPoolConfig = {}): Promise<void> {
  await closePdfPool();
  const pool = getPdfPoolState();
  pool.maxConcurrent = config.maxConcurrent ?? PDF_POOL_MAX_CONCURRENT;
  pool.defaultTimeoutMs = config.defaultTimeoutMs ?? PDF_POOL_TIMEOUT_MS;
  pool.recycleAfterRenders = config.recycleAfterRenders ?? PDF_POOL_RECYCLE_AFTER;
  pool.queueTimeoutMs = config.queueTimeoutMs ?? PDF_POOL_QUEUE_TIMEOUT_MS;
  pool.browserFactory = config.browserFactory ?? null;
  pool.renderCountSinceRecycle = 0;
  pool.totalCompletedRenders = 0;
  pool.recycleCount = 0;
  pool.peakConcurrent = 0;
}

/**
 * High-performance bounded PDF renderer using a shared Puppeteer browser pool
 * (maxConcurrent = 2, 15,000ms render timeout, automatic safe recycle every 100 renders).
 */
export async function renderHtmlToPdf(html: string, options: PdfEngineOptions = {}): Promise<Buffer> {
  const pool = getPdfPoolState();
  const timeoutMs = options.timeoutMs ?? pool.defaultTimeoutMs;
  const releaseSlot = await acquirePdfSlot(pool);

  let page: any = null;
  try {
    const browser = await launchPdfBrowser(pool);
    page = await browser.newPage();
    try {
      if (typeof page.setDefaultTimeout === 'function') {
        page.setDefaultTimeout(timeoutMs);
      }
      if (typeof page.setDefaultNavigationTimeout === 'function') {
        page.setDefaultNavigationTimeout(timeoutMs);
      }
    } catch {}

    const pdfBuffer = await withPdfTimeout(
      (async () => {
        await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
        const raw = await page.pdf({
          format: options.format || 'A4',
          printBackground: options.printBackground ?? true,
          margin: options.margin || { top: '10mm', right: '10mm', bottom: '10mm', left: '10mm' },
        });
        return Buffer.from(raw);
      })(),
      timeoutMs
    );

    return pdfBuffer;
  } finally {
    if (page && typeof page.close === 'function') {
      await page.close().catch(() => {});
    }
    releaseSlot();
  }
}
