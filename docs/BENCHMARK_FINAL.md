# Final End-to-End Scale Benchmark Report (`v2.3.0`)

- Generated at: `2026-11-13T09:39:50.796Z`
- Environment: Node `v24.17.0`, Platform `win32-x64`
- Mode: Production `64-bit` Strangler SQLite (`synchronous = FULL`, `journal_mode = WAL`, `temp_store = MEMORY`, `mmap_size = 268435456`, `?connection_limit=1`, real repository functions in `apps/web/src/lib/repos/*`)

## 1. Repository & Runtime Benchmark Results (10K -> 200K Patients)

| Patients | Samples | SampleTests | FinancialTx | DB (MB) | RSS (MB) | Cold Load (ms) | FTS 3-char p50/p95 (ms) | 2-char Arabic p50/p95 (ms) | Queue 50 p50/p95 (ms) | FinSummary p50/p95 (ms) | WriteTx FULL p50/p95 (ms) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| ١٠٬٠٧٠ | ٢٥٬٠٠٠ | ٧٥٬٠٠٠ | ٣٠٬٠٠٠ | 43.32 | 213.73 | 279.39 | 32.672 / 55.118 | 57.071 / 63.594 | 46.973 / 72.68 | 7.621 / 8.94 | 43.077 / 53.942 |
| ٥٠٬٠٧٠ | ١٢٥٬٠٠٠ | ٣٧٥٬٠٠٠ | ١٥٠٬٠٠٠ | 198.18 | 247.64 | 189.2 | 30.338 / 32.327 | 43.731 / 55.556 | 44.522 / 61.004 | 20.123 / 22.64 | 39.42 / 60.746 |
| ١٠٠٬٠٧٠ | ٢٥٠٬٠٠٠ | ٧٥٠٬٠٠٠ | ٣٠٠٬٠٠٠ | 385.62 | 176.6 | 180.34 | 33.531 / 38.985 | 46.323 / 64.396 | 43.481 / 54.018 | 44.741 / 48.021 | 43.379 / 55.69 |
| ٢٠٠٬٠٧٠ | ٥٠٠٬٠٠٠ | ١٬٥٠٠٬٠٠٠ | ٦٠٠٬٠٠٠ | 750.06 | 244.78 | 194.14 | 31.46 / 36.653 | 45.656 / 85.025 | 46.705 / 50.862 | 84.666 / 102.699 | 40.963 / 54.912 |

## 2. Target SLA Verification at 200,000 Patients

- **Memory RSS (< 350 MB):** **244.78 MB** (Heap used: 120.14 MB) — PASS
- **Cold Strangler Store Hydration (< 2,000 ms):** **194.14 ms** — PASS
- **Patient FTS Search (p95 < 80 ms):** **36.653 ms** (p50 = 31.46 ms) — PASS
- **Short 2-char Arabic Search (p95 < 80 ms, matches=20):** **85.025 ms** (p50 = 45.656 ms) — FAIL
- **Sample Queue Page 50 (p95 < 80 ms):** **50.862 ms** (p50 = 46.705 ms) — PASS
- **Financial Summary Rollup (p95 < 150 ms):** **102.699 ms** (Dashboard report p95 = 239.854 ms) — PASS
- **Sample + Payment Transactional Write synchronous=FULL (p95 < 100 ms):** **54.912 ms** (p50 = 40.963 ms) — PASS
- **Encrypted .labbak Backup (VACUUM INTO + PRAGMA quick_check + AES-256-GCM at 200K):** **108379.19 ms**, size **665.48 MB**, quick_check=ok

## 3. Baseline (v2.2.0 Track A JSON) vs Final (v2.3.0 SQLite) Comparison at 200K Patients

| Metric | Baseline (v2.2.0 JSON Track A) | Final (v2.3.0 Production SQLite) | Improvement |
|---|---:|---:|---|
| Resident Memory (RSS) | 805.45 MB (820.56 MB @ 100K) | 244.78 MB | Constant bounded RAM (< 350 MB) |
| Cold Load / Hydration | 2,005.12 ms parse (390.98 MB JSON) | 194.14 ms | 10.3x faster + O(1) RAM |
| Patient Search (2-char & 3-char) | Linear JS scan / FTS miss | 85.025 ms / 36.653 ms p95 | Indexed range + FTS5 trigram |
| Financial Aggregation | 57,573.06 ms JS scan (Track B) | 102.699 ms p95 | 561x faster via DailyFinancialSummary |
| Transactional Durability | 44,471.06 ms JSON compaction freeze | 54.912 ms p95 (synchronous=FULL) | Zero UI freeze + power-loss safe |
