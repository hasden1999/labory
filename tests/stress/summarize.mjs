/**
 * Merge stress-runner JSON files into a Markdown summary.
 * Usage: node tests/stress/summarize.mjs --dir <results dir> --out <report.md>
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
function arg(name, fallback) {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? fallback : argv[i + 1];
}
const dir = arg('dir', path.join(process.cwd(), 'results'));
const out = arg('out', path.join(dir, 'SUMMARY.md'));

const files = fs.existsSync(dir)
  ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()
  : [];

const rows = [];
const sseRows = [];
const smokeRows = [];
for (const file of files) {
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  } catch {
    continue;
  }
  const meta = doc.meta || {};
  if (doc.levels) {
    for (const l of doc.levels) {
      rows.push({ file, label: meta.label, scenario: meta.scenario, ...l });
    }
  }
  if (doc.sse) {
    for (const s of doc.sse) sseRows.push({ file, label: meta.label, ...s });
  }
  if (doc.smoke) {
    for (const s of doc.smoke) smokeRows.push({ file, label: meta.label, ...s });
  }
}

function mdTable(headers, data) {
  const lines = [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`];
  for (const row of data) lines.push(`| ${row.join(' | ')} |`);
  return lines.join('\n');
}

const lines = [];
lines.push(`# Labryo Stress Summary`);
lines.push('');
lines.push(`Generated: ${new Date().toISOString()}`);
lines.push('');

if (rows.length) {
  lines.push('## HTTP concurrency ramps');
  lines.push('');
  lines.push(
    mdTable(
      ['Label', 'Scenario', 'Level', 'Requests', 'RPS', 'p50 ms', 'p95 ms', 'p99 ms', 'max ms', 'Errors %', 'RSS MB'],
      rows.map((r) => [
        r.label,
        r.scenario,
        r.level,
        r.requests,
        r.rps,
        r.latency?.p50Ms,
        r.latency?.p95Ms,
        r.latency?.p99Ms,
        r.latency?.maxMs,
        r.errorPct,
        r.rssPeakMb,
      ])
    )
  );
  lines.push('');
}

if (sseRows.length) {
  lines.push('## SSE fan-out');
  lines.push('');
  lines.push(
    mdTable(
      ['Label', 'Level', 'Connected', 'Open ms', 'TTFB p95 ms', 'Delivered', 'Broadcast ms', 'RSS before', 'RSS hold', 'RSS close', 'Handles hold', 'Handles close'],
      sseRows.map((r) => [
        r.label,
        r.level,
        r.connected,
        r.openMs,
        r.ttfb?.p95Ms,
        r.delivered,
        r.broadcastLatencyMs,
        r.rssBeforeMb,
        r.rssAfterHoldMb,
        r.rssAfterCloseMb,
        r.handlesAfterHold,
        r.handlesAfterClose,
      ])
    )
  );
  lines.push('');
}

if (smokeRows.length) {
  lines.push('## Smoke latency');
  lines.push('');
  lines.push(
    mdTable(
      ['Label', 'Path', 'Status', 'ms', 'Bytes'],
      smokeRows.map((r) => [r.label, r.path, r.status, r.ms, r.bytes])
    )
  );
  lines.push('');
}

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, lines.join('\n'), 'utf8');
console.log(lines.join('\n'));
console.log('WROTE', out);
