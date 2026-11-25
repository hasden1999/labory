# Phase 0 Baseline & Target Benchmark Report

Generated: 2026-11-12T21:15:30.404Z

## 1. Environment & V8 Limits

- OS / Arch: `win32 / x64`
- CPU: `Intel(R) Core(TM) i5 CPU       M 520  @ 2.40GHz` (4 logical cores)
- Total System RAM: `3.9 GB`
- Node Version: `v24.17.0` | SQLite Version: `3.41.2`
- V8 Heap Size Limit (this 64-bit process): `2168 MB`
- 32-bit (`ia32`) Desktop Note: Node 18.20.7 Win7 limit is `768 MB` heap (`NODE_OPTIONS=--max-old-space-size=768`).

## 2. Track A — Legacy JSON + `StoreJournal` Behavior (Measured via `task-253` on same machine)

| Patients | Samples | Txns | Snapshot Size (MB) | Diff (`diffStore`) / Write (ms) | Full Compaction (`JSON.stringify` + `rename`) (ms) | Process RSS (MB) | Status |
|---:|---:|---:|---:|---:|---:|---:|---|
| 10,000 | 25,000 | 30,000 | 19.31 | 399.22 | 1221.41 | 173.08 | OK |
| 50,000 | 125,000 | 150,000 | 97.13 | 2851.75 | 7578.61 | 576.90 | OK (near `ia32` 768MB cap) |
| 100,000 | 250,000 | 300,000 | 194.94 | 4406.90 | 16919.51 | 820.56 | OK on x64 (**exceeds `ia32` 768MB limit**) |
| 200,000 | 500,000 | 600,000 | 390.98 | 15992.72 | 44471.06 | 805.45 | OK on x64 (**44.5s freeze / 16s write**) |

## 3. Track B — SQLite 3.41.2 (`WAL`, `busy_timeout=15000`, `mmap_size=268435456`, `cache_size=-64000`)

### 3.1 Write Durability (`synchronous = NORMAL` vs `FULL`) & DB Size

| Patients | Samples | Tests | Txns | DB Size (MB) | Write `NORMAL` p50 / p95 / p99 (ms) | Write `FULL` p50 / p95 / p99 (ms) |
|---:|---:|---:|---:|---:|---|---|
| ١٠٬٠٠٠ | ٢٥٬١٠٠ | ٧٥٬٣٠٠ | ٣٠٬١٠٠ | 29.93 | 6.574 / 9.562 / 67.57 | 9.775 / 48.626 / 75.005 |
| ٥٠٬٠٠٠ | ١٢٥٬٢٠٠ | ٣٧٥٬٦٠٠ | ١٥٠٬٢٠٠ | 153.39 | 7.921 / 40.089 / 79.694 | 8.902 / 15.71 / 56.094 |
| ١٠٠٬٠٠٠ | ٢٥٠٬٣٠٠ | ٧٥٠٬٩٠٠ | ٣٠٠٬٣٠٠ | 308.24 | 10.606 / 70.957 / 856.17 | 13.909 / 45.23 / 76.13 |
| ٢٠٠٬٠٠٠ | ٥٠٠٬٤٠٠ | ١٬٥٠١٬٢٠٠ | ٦٠٠٬٤٠٠ | 622.98 | 32.211 / 239.926 / 581.401 | 23.312 / 77.079 / 109.969 |

### 3.2 Search Latency (`p50 / p95`, ms) — Baseline `LIKE` vs Optimized Range & FTS5 Trigram

| Patients | Baseline `name LIKE 'x%'` | Baseline `phone LIKE 'x%'` | Baseline `name LIKE '%x%'` | Opt Name Range (`>=`/`<`) | Opt Phone Range (`>=`/`<`) | Opt `<3`-char `"عل"` Range | Opt `>=3`-char FTS5 `"حسين"` |
|---:|---|---|---|---|---|---|---|
| ١٠٬٠٠٠ | 1.942 / 6.147 | 1.449 / 1.991 | 1.665 / 4.053 | 1.815 / 2.723 | 1.735 / 2.662 | 1.907 / 2.342 | 2.208 / 5.193 |
| ٥٠٬٠٠٠ | 2.214 / 10.895 | 1.763 / 2.781 | 1.442 / 3.704 | 2.291 / 6.184 | 2.085 / 5.384 | 1.966 / 3.018 | 2.085 / 3.309 |
| ١٠٠٬٠٠٠ | 2.872 / 16.183 | 1.945 / 3.775 | 2.773 / 6.495 | 2.442 / 33.895 | 2.078 / 6.168 | 2.246 / 5.501 | 2.599 / 5.85 |
| ٢٠٠٬٠٠٠ | 3.659 / 10.071 | 1.883 / 5.637 | 2.26 / 5.199 | 2.256 / 4.643 | 2.255 / 16.374 | 2.365 / 32.749 | 4.161 / 10.372 |

- Empirical 2-char Arabic `"عل"` FTS5 trigram vs fallback check at `٢٠٠٬٠٠٠` patients: FTS5 trigram matches = `0`, lexical range fallback matches = `20`.

### 3.3 Financial Aggregation, Queue & Delta Check Latency (`p50 / p95`, ms)

| Patients | JS Full Scan (Simulated ServerStore) | SQL Existing `(type, createdAt)` | SQL Covering `(type, createdAt, amount, paymentMethod)` | `DailyFinancialSummary` Rollup | Queue Keyset Page 1 (50 rows) | Delta Check (1 Patient) |
|---:|---|---|---|---|---|---|
| ١٠٬٠٠٠ | 1582.703 / 2104.845 | 3.923 / 7.389 | 5.509 / 26.286 | 1.354 / 1.98 | 56.325 / 96.552 | 1.193 / 1.859 |
| ٥٠٬٠٠٠ | 6244.281 / 6593.874 | 11.207 / 17.13 | 6.912 / 8.283 | 0.646 / 1.092 | 254.139 / 389.286 | 1.614 / 2.286 |
| ١٠٠٬٠٠٠ | 11617.833 / 13545.615 | 15.683 / 40.958 | 14.826 / 16.919 | 0.408 / 1.955 | 558.971 / 1236.958 | 1.911 / 17.058 |
| ٢٠٠٬٠٠٠ | 57573.063 / 108185.176 | 40.593 / 172.798 | 33.695 / 48.953 | 1.595 / 4.044 | 1717.403 / 3030.722 | 1.941 / 5.81 |

### 3.4 200K Scale Maintenance & Backup

- `patient_fts` rebuild at 200K patients: `13684.09 ms`
- `DailyFinancialSummary` historical backfill (600K txns): `15562.31 ms`
- `VACUUM INTO` atomic backup at 200K patients: `182283.62 ms` (output size: `583.62 MB`)
- `PRAGMA quick_check;` on backup DB: `68075.69 ms` (ok = `true`)

### 3.5 `EXPLAIN QUERY PLAN` Verification at 200K Patients

- **baselineNameLike**: `SCAN Patient`
- **baselinePhoneLike**: `SCAN Patient`
- **baselineContains**: `SCAN Patient`
- **optPrefixRangeName**: `SEARCH Patient USING INDEX Patient_isDeleted_normalizedName_idx (isDeleted=? AND normalizedName>? AND normalizedName<?)`
- **optPrefixRangePhone**: `SEARCH Patient USING INDEX Patient_isDeleted_normalizedPhone_idx (isDeleted=? AND normalizedPhone>? AND normalizedPhone<?)`
- **optFts3CharSubstring**: `SCAN f VIRTUAL TABLE INDEX 0:M3 | SEARCH p USING INTEGER PRIMARY KEY (rowid=?)`
- **sqlExistingFinancialIdx**: `SEARCH FinancialTransaction USING COVERING INDEX FinancialTransaction_type_createdAt_amount_paymentMethod_idx (type=? AND createdAt>? AND createdAt<?) | USE TEMP B-TREE FOR GROUP BY`
- **sqlCoveringFinancialIdx**: `SEARCH FinancialTransaction USING COVERING INDEX FinancialTransaction_type_createdAt_amount_paymentMethod_idx (type=? AND createdAt>? AND createdAt<?) | USE TEMP B-TREE FOR GROUP BY`
- **dailyRollupSummary**: `SEARCH DailyFinancialSummary USING INDEX sqlite_autoindex_DailyFinancialSummary_1 (day>? AND day<?)`
- **queueKeysetPage**: `SCAN s USING INDEX Sample_createdAt_idx | SEARCH p USING COVERING INDEX sqlite_autoindex_Patient_1 (id=?)`
- **deltaCheckSinglePatient**: `SEARCH s USING INDEX Sample_patientId_createdAt_idx (patientId=?) | SEARCH st USING INDEX SampleTest_sampleId_testId_key (sampleId=?)`
