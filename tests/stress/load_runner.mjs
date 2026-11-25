/**
 * Labryo HTTP stress runner.
 *
 * Examples:
 *   node tests/stress/load_runner.mjs --port 8091 --label small --scenario read-ramp --levels 1,2,4,8,16 --duration 8
 *   node tests/stress/load_runner.mjs --port 8092 --label large --scenario mixed --levels 2,4,8,16 --duration 20
 *   node tests/stress/load_runner.mjs --port 8092 --label large --scenario sse --sse-levels 10,50,100
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { performance } from 'node:perf_hooks';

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

const HOST = arg('host', '127.0.0.1');
const PORT = numArg('port', 8091);
const LABEL = String(arg('label', 'unknown'));
const SCENARIO = String(arg('scenario', 'read-ramp'));
const LEVELS = String(arg('levels', '1,2,4,8'))
  .split(',')
  .map((x) => Number(x.trim()))
  .filter((x) => Number.isFinite(x) && x > 0);
const DURATION_MS = numArg('duration', 8) * 1000;
const TIMEOUT_MS = numArg('timeout', 20) * 1000;
const SERVER_PID = numArg('server-pid', 0);
const MAX_RSS_MB = numArg('max-rss-mb', 3000);
const OUT_FILE = String(arg('out', path.join(process.cwd(), `results-${LABEL}-${SCENARIO}.json`)));
const BASE_PATH = `/`;

const agent = new http.Agent({ keepAlive: true, maxSockets: Math.max(...LEVELS, 8), maxFreeSockets: 16 });

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}
function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  return {
    count: sorted.length,
    minMs: Number((sorted[0] || 0).toFixed(2)),
    avgMs: Number((sorted.length ? sum / sorted.length : 0).toFixed(2)),
    p50Ms: percentile(sorted, 50),
    p90Ms: percentile(sorted, 90),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: Number((sorted[sorted.length - 1] || 0).toFixed(2)),
  };
}

function request(method, requestPath, body, extraHeaders = {}) {
  return new Promise((resolve) => {
    const payload = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const headers = {
      accept: 'application/json',
      connection: 'keep-alive',
      ...extraHeaders,
    };
    if (payload) {
      headers['content-type'] = headers['content-type'] || 'application/json';
      headers['content-length'] = String(payload.length);
    }
    const startedAt = performance.now();
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve({ ...result, latencyMs: Number((performance.now() - startedAt).toFixed(2)) });
    };
    const req = http.request(
      { host: HOST, port: PORT, path: requestPath, method, headers, agent },
      (res) => {
        let bytes = 0;
        const chunks = [];
        res.on('data', (chunk) => {
          bytes += chunk.length;
          if (chunks.length < 8) chunks.push(chunk);
        });
        res.on('end', () => {
          finish({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, bytes });
        });
        res.on('error', (err) => finish({ ok: false, status: 0, bytes, error: err.code || err.message }));
      }
    );
    req.setTimeout(TIMEOUT_MS, () => {
      req.destroy(new Error('timeout'));
    });
    req.on('error', (err) => finish({ ok: false, status: 0, bytes: 0, error: err.code || err.message }));
    if (payload) req.write(payload);
    req.end();
  });
}

let rssAborted = false;
async function sampleProcess() {
  if (!SERVER_PID) return null;
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `$p=Get-Process -Id ${SERVER_PID} -ErrorAction SilentlyContinue; if($p){[pscustomobject]@{rss=[int64]$p.WorkingSet64;cpu=[double]$p.CPU;handles=[int]$p.HandleCount;threads=[int]$p.Threads.Count}|ConvertTo-Json -Compress}`,
      ],
      { windowsHide: true, timeout: 5000 },
      (err, stdout) => {
        if (err || !stdout.trim()) return resolve(null);
        try {
          const j = JSON.parse(stdout.trim());
          resolve({
            rssMb: Number((j.rss / 1024 / 1024).toFixed(1)),
            cpuSec: Number(Number(j.cpu || 0).toFixed(2)),
            handles: Number(j.handles || 0),
            threads: Number(j.threads || 0),
          });
        } catch {
          resolve(null);
        }
      }
    );
  });
}

async function runLevel(level, durationMs, requestFactory) {
  const results = [];
  const startedAt = performance.now();
  let stop = false;
  const deadline = startedAt + durationMs;
  let rssPeak = 0;
  let lastSample = null;
  let sampling = true;
  const sampler = (async () => {
    while (sampling) {
      const s = await sampleProcess();
      if (s) {
        lastSample = s;
        rssPeak = Math.max(rssPeak, s.rssMb);
        if (s.rssMb > MAX_RSS_MB && !rssAborted) {
          rssAborted = true;
          console.error(`!! RSS ${s.rssMb}MB exceeded ${MAX_RSS_MB}MB; aborting current level`);
          stop = true;
        }
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
  })();

  async function worker(workerId) {
    let seq = 0;
    while (!stop && performance.now() < deadline) {
      const spec = requestFactory(workerId, seq++);
      const r = await request(spec.method, spec.path, spec.body, spec.headers);
      results.push(r);
    }
  }

  await Promise.all(Array.from({ length: level }, (_, i) => worker(i)));
  stop = true;
  sampling = false;
  await sampler;
  const elapsedMs = performance.now() - startedAt;
  const latencies = results.map((r) => r.latencyMs);
  const statusCounts = {};
  for (const r of results) statusCounts[r.status] = (statusCounts[r.status] || 0) + 1;
  const errors = results.filter((r) => !r.ok).length;
  return {
    level,
    elapsedSec: Number((elapsedMs / 1000).toFixed(2)),
    requests: results.length,
    rps: Number((results.length / (elapsedMs / 1000)).toFixed(2)),
    errors,
    errorPct: Number(((errors / Math.max(1, results.length)) * 100).toFixed(2)),
    statusCounts,
    latency: stats(latencies),
    bytesTotal: results.reduce((a, r) => a + (r.bytes || 0), 0),
    rssPeakMb: rssPeak,
    lastSample,
  };
}

async function setupBootstrap() {
  const catalog = await requestJson('GET', '/api/tests');
  const activeTests = (catalog.tests || []).filter((t) => t.active !== false && Number(t.price) > 0);
  if (!activeTests.length) throw new Error('No active priced tests in catalog');
  return { tests: activeTests, testId: activeTests[0].id, testName: activeTests[0].name };
}

async function requestJson(method, requestPath, body, headers) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const h = { accept: 'application/json', ...(headers || {}) };
    if (payload) {
      h['content-type'] = 'application/json';
      h['content-length'] = String(payload.length);
    }
    const req = http.request({ host: HOST, port: PORT, path: requestPath, method, headers: h, agent }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        try {
          resolve(JSON.parse(text));
        } catch (e) {
          reject(new Error(`Non-JSON ${res.statusCode}: ${text.slice(0, 200)}`));
        }
      });
    });
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const READ_ENDPOINTS = {
  patients_list: { path: '/api/patients?page=1&limit=50', weight: 22 },
  patients_search: { path: '/api/patients/search?q=%D9%85%D8%AD%D9%85%D8%AF&limit=25', weight: 16 },
  samples_list: { path: '/api/samples?page=1&limit=50&includeDeltaCheck=true', weight: 18 },
  samples_queue: { path: '/api/samples?dateFilter=TODAY&limit=100&page=1', weight: 14 },
  tests_catalog: { path: '/api/tests', weight: 10 },
  financial_summary: { path: '/api/financials/summary?timeframe=all', weight: 8 },
  // Excluded from the general mix by default: on the 100K dataset this query
  // does not complete within minutes and would stall every subsequent request.
  financial_ledger: { path: '/api/financials/ledger?page=1&limit=200&timeframe=all', weight: 0 },
  dashboard: { path: '/api/reports/dashboard', weight: 6 },
};

// --mix patients_list,samples_list restricts the random mix to the named endpoints.
const MIX = String(arg('mix', ''))
  .split(',')
  .map((x) => x.trim())
  .filter(Boolean);

function activeReadEndpoints() {
  const entries = Object.entries(READ_ENDPOINTS).filter(([key, v]) => v.weight > 0 && (!MIX.length || MIX.includes(key)));
  if (!entries.length) throw new Error(`No endpoints selected; mix=${MIX.join(',') || '(all)'}`);
  return entries;
}

function weightedReadPick(seed) {
  const entries = activeReadEndpoints();
  const total = entries.reduce((a, [, v]) => a + v.weight, 0);
  let n = seed % total;
  for (const [key, v] of entries) {
    if (n < v.weight) return key;
    n -= v.weight;
  }
  return entries[0][0];
}

function makeReadFactory(endpointKey) {
  const endpoint = READ_ENDPOINTS[endpointKey];
  if (!endpoint) throw new Error(`Unknown endpoint ${endpointKey}`);
  return () => ({ method: 'GET', path: endpoint.path });
}

let writeSeq = 0;
function sampleWriteFactory(testId) {
  return (workerId, seq) => {
    const n = ++writeSeq;
    const unique = `${Date.now()}-${workerId}-${seq}-${n}`;
    return {
      method: 'POST',
      path: '/api/samples',
      body: {
        patientName: `مريض حمل ${unique}`,
        patientPhone: `077${String(n).padStart(8, '0')}`.slice(0, 11),
        patientAge: 20 + (n % 60),
        patientGender: n % 2 === 0 ? 'ذكر' : 'أنثى',
        testIds: [testId],
        paidAmount: 5000,
        discount: 0,
        paymentMethod: 'نقداً',
        isUrgent: n % 17 === 0,
        notes: 'stress-load',
        createdById: 'stress_load',
      },
    };
  };
}

function patientWriteFactory() {
  return (workerId, seq) => {
    const n = ++writeSeq;
    const unique = `${Date.now()}-${workerId}-${seq}-${n}`;
    return {
      method: 'POST',
      path: '/api/patients',
      body: {
        name: `مريض حمل مباشر ${unique}`,
        phone: `078${String(n).padStart(8, '0')}`.slice(0, 11),
        age: 20 + (n % 60),
        gender: n % 2 === 0 ? 'ذكر' : 'أنثى',
        forceDuplicate: true,
        notes: 'stress-load',
      },
    };
  };
}

async function runSse() {
  const levels = String(arg('sse-levels', '10,50,100'))
    .split(',')
    .map((x) => Number(x.trim()))
    .filter((x) => Number.isFinite(x) && x > 0);
  const holdMs = numArg('sse-hold', 15) * 1000;
  const out = [];
  for (const level of levels) {
    const connections = [];
    const ttfb = [];
    const events = [];
    let delivered = 0;
    const startRss = await sampleProcess();
    const t0 = performance.now();
    for (let i = 0; i < level; i++) {
      connections.push(
        new Promise((resolve) => {
          const started = performance.now();
          const req = http.get(
            { host: HOST, port: PORT, path: `/api/network/events?client=stress-${level}-${i}`, agent: false, headers: { accept: 'text/event-stream' } },
            (res) => {
              ttfb.push(performance.now() - started);
              let buffer = '';
              res.on('data', (chunk) => {
                buffer += chunk.toString('utf8');
                let idx;
                while ((idx = buffer.indexOf('\n\n')) !== -1) {
                  const block = buffer.slice(0, idx);
                  buffer = buffer.slice(idx + 2);
                  if (block.includes('event: message')) {
                    delivered++;
                    events.push(performance.now() - t0);
                  }
                }
              });
              res.on('error', () => {});
              resolve({ req, res, started, closed: false });
            }
          );
          req.setTimeout(15000, () => {});
          req.on('error', () => resolve({ req, res: null, started, closed: true }));
        })
      );
    }
    const opened = await Promise.all(connections);
    const openMs = performance.now() - t0;
    await new Promise((r) => setTimeout(r, holdMs));

    // Trigger one broadcast while all clients are connected.
    const broadcastStart = performance.now();
    const uniq = `${Date.now()}-${level}`;
    const createStatus = await new Promise((resolve) => {
      const payload = Buffer.from(JSON.stringify({ name: `SSE Probe ${uniq}`, forceDuplicate: true }));
      const req = http.request(
        { host: HOST, port: PORT, path: '/api/patients', method: 'POST', agent, headers: { 'content-type': 'application/json', 'content-length': payload.length } },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode));
        }
      );
      req.on('error', () => resolve(0));
      req.write(payload);
      req.end();
    });
    const broadcastLatencyMs = performance.now() - broadcastStart;
    await new Promise((r) => setTimeout(r, 2000));
    const afterHold = await sampleProcess();
    for (const c of opened) {
      try { c.req.destroy(); } catch {}
      try { if (c.res) c.res.destroy(); } catch {}
    }
    await new Promise((r) => setTimeout(r, 2000));
    const afterClose = await sampleProcess();
    out.push({
      level,
      openMs: Number(openMs.toFixed(1)),
      ttfb: stats(ttfb),
      connected: opened.filter((c) => c.res).length,
      holdSec: holdMs / 1000,
      delivered,
      createStatus,
      broadcastLatencyMs: Number(broadcastLatencyMs.toFixed(1)),
      rssBeforeMb: startRss?.rssMb ?? null,
      rssAfterHoldMb: afterHold?.rssMb ?? null,
      rssAfterCloseMb: afterClose?.rssMb ?? null,
      handlesAfterHold: afterHold?.handles ?? null,
      handlesAfterClose: afterClose?.handles ?? null,
    });
    console.log(`SSE level=${level} connected=${opened.filter((c) => c.res).length} ttfb.p95=${stats(ttfb).p95Ms}ms delivered=${delivered} rss=${startRss?.rssMb}->${afterHold?.rssMb}MB`);
  }
  return out;
}

async function runPdfScenario(bootstrap, level, durationMs) {
  // User can pass --sample-id; otherwise create one dedicated sample.
  let sampleId = arg('sample-id');
  if (!sampleId || sampleId === true) {
    const created = await requestJson('POST', '/api/samples', {
      patientName: `PDF Probe ${Date.now()}`,
      patientPhone: '07700000000',
      patientAge: 35,
      patientGender: 'ذكر',
      testIds: [bootstrap.testId, bootstrap.tests[1].id, bootstrap.tests[2].id],
      paidAmount: 15000,
      paymentMethod: 'نقداً',
      createdById: 'stress_pdf',
    });
    sampleId = created.id;
  }
  const factory = () => ({ method: 'GET', path: `/api/samples/${sampleId}/pdf` });
  return runLevel(level, durationMs, factory);
}

async function main() {
  const meta = {
    label: LABEL,
    host: HOST,
    port: PORT,
    scenario: SCENARIO,
    startedAt: new Date().toISOString(),
    node: process.version,
    serverPid: SERVER_PID || null,
  };
  console.log('META', meta);

  let output = {};
  if (SCENARIO === 'sse') {
    output = { sse: await runSse() };
  } else if (SCENARIO === 'probe') {
    const paths = [
      '/api/patients?page=1&limit=50',
      '/api/patients/search?q=%D9%85%D8%AD%D9%85%D8%AF&limit=25',
      '/api/samples?page=1&limit=50&includeDeltaCheck=true',
      '/api/samples?page=1&limit=50&includeDeltaCheck=false',
      '/api/samples?dateFilter=TODAY&limit=100&page=1',
      '/api/tests',
      '/api/financials/summary?timeframe=all',
      '/api/financials/summary?timeframe=today',
      '/api/reports/dashboard',
    ];
    if (arg('include-ledger')) {
      paths.push('/api/financials/ledger?page=1&limit=200&timeframe=all');
      paths.push('/api/financials/ledger?page=1&limit=50&timeframe=today');
    }
    const iterations = numArg('iterations', 3);
    const probe = [];
    for (const p of paths) {
      for (let i = 0; i < iterations; i++) {
        const r = await request('GET', p, undefined, { accept: 'application/json' });
        probe.push({ path: p, iteration: i + 1, status: r.status, ms: r.latencyMs, bytes: r.bytes, error: r.error });
        console.log(`${r.status} ${r.latencyMs}ms ${r.bytes}B ${p} #${i + 1}`);
      }
    }
    output = { probe };
  } else if (SCENARIO === 'smoke') {
    const paths = [
      '/ready',
      '/health',
      '/api/patients?page=1&limit=50',
      '/api/patients/search?q=%D9%85%D8%AD%D9%85%D8%AF&limit=25',
      '/api/samples?page=1&limit=50&includeDeltaCheck=true',
      '/api/samples?dateFilter=TODAY&limit=100&page=1',
      '/api/tests',
      '/api/financials/summary?timeframe=all',
      '/api/financials/ledger?page=1&limit=200&timeframe=all',
      '/api/reports/dashboard',
      '/patients',
      '/financials',
      '/settings',
      '/devices',
    ];
    const smoke = [];
    for (const p of paths) {
      const r = await request('GET', p);
      smoke.push({ path: p, status: r.status, ms: r.latencyMs, bytes: r.bytes });
      console.log(`${r.status} ${r.latencyMs}ms ${r.bytes}B ${p}`);
    }
    output = { smoke };
  } else {
    const bootstrap = await setupBootstrap();
    console.log('Bootstrap catalog ready', { tests: bootstrap.tests.length, testId: bootstrap.testId });
    const levels = [];
    for (const level of LEVELS) {
      let factory;
      if (SCENARIO === 'read-ramp') {
        factory = (workerId, seq) => ({ method: 'GET', path: READ_ENDPOINTS[weightedReadPick((workerId * 7 + seq * 13) % 100)].path });
      } else if (SCENARIO === 'mixed') {
        factory = (workerId, seq) => {
          const n = (workerId * 31 + seq * 17) % 100;
          if (n < 5) return sampleWriteFactory(bootstrap.testId)(workerId, seq);
          return { method: 'GET', path: READ_ENDPOINTS[weightedReadPick(n)].path };
        };
      } else if (SCENARIO === 'write-sample') {
        factory = sampleWriteFactory(bootstrap.testId);
      } else if (SCENARIO === 'write-patient') {
        factory = patientWriteFactory();
      } else if (SCENARIO === 'pdf') {
        levels.push(await runPdfScenario(bootstrap, level, DURATION_MS));
        console.log(`PDF level=${level}`, levels[levels.length - 1].latency, `rss=${levels[levels.length - 1].rssPeakMb}MB`);
        continue;
      } else if (SCENARIO === 'pages') {
        const pages = ['/', '/patients', '/financials', '/settings', '/devices', '/catalog'];
        factory = (workerId, seq) => ({ method: 'GET', path: pages[seq % pages.length], headers: { accept: 'text/html' } });
      } else {
        if (!READ_ENDPOINTS[SCENARIO]) throw new Error(`Unknown scenario ${SCENARIO}`);
        factory = makeReadFactory(SCENARIO);
      }
      console.log(`--- level ${level} (${DURATION_MS / 1000}s) ---`);
      const result = await runLevel(level, DURATION_MS, factory);
      levels.push(result);
      console.log(
        `level=${level} rps=${result.rps} p50=${result.latency.p50Ms} p95=${result.latency.p95Ms} p99=${result.latency.p99Ms} max=${result.latency.maxMs} err=${result.errorPct}% rss=${result.rssPeakMb}MB`
      );
      if (rssAborted) break;
    }
    output = { bootstrap: { tests: bootstrap.tests.length, testId: bootstrap.testId }, levels };
  }

  const finalMeta = { ...meta, finishedAt: new Date().toISOString(), maxRssMb: MAX_RSS_MB, rssAborted };
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify({ meta: finalMeta, ...output }, null, 2), 'utf8');
  console.log('WROTE', OUT_FILE);
  agent.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
