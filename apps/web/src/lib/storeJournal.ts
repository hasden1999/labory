import fs from 'fs';

/**
 * Incremental persistence journal for the in-memory lab store.
 *
 * The legacy persistence engine rewrote the whole JSON document on every
 * mutation. At 50k samples that is a ~240MB serialization + write, which
 * blocks the Node event loop for 13-17 seconds. This journal records only the
 * entities that actually changed, so a normal save costs a few milliseconds.
 *
 * A full snapshot is still written periodically (compaction) to bound the
 * journal size, and it remains the canonical backup/export format.
 */

export type JournalEntry =
  | { v: 1; c: string; op: 'upsert'; id: string; d: any }
  | { v: 1; c: string; op: 'delete'; id: string }
  | { v: 1; c: string; op: 'replace'; d: any };

interface EntityStamp {
  ref: any;
  fp: string;
}

interface RootStamp {
  ref: any;
  json: string;
}

export interface PersistenceBaseline {
  /** Collections diffed per entity id (large arrays). */
  entities: Map<string, Map<string, EntityStamp>>;
  /** Collections diffed as a whole (small arrays and root objects). */
  roots: Map<string, RootStamp>;
}

/** Collections larger than this are diffed by id instead of full JSON. */
const FULL_COMPARE_MAX_ITEMS = 1200;

/** True when an array can be diffed per entity (every item has a stable id). */
function hasStableIds(value: any[]): boolean {
  if (!value.length) return true;
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (!item || typeof item !== 'object' || item.id === undefined || item.id === null || item.id === '') {
      return false;
    }
  }
  return true;
}

function safeStringify(value: any): string {
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
}

/** FNV-1a style rolling hash over a string (allocation-free). */
function hashString(hash: number, value: any): number {
  if (value === undefined || value === null) return hash;
  const text = String(value);
  let h = hash;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return h >>> 0;
}

/**
 * Lightweight fingerprint for a sample. Samples are mutated in place by the
 * results screen, payments and the device bridge, so object identity alone is
 * not enough. Every mutation path stamps `updatedAt`, which turns the diff into
 * an O(1) comparison instead of re-hashing every test on every flush.
 */
function sampleFingerprint(sample: any): string {
  if (sample && sample.updatedAt) {
    return 'u:' + String(sample.updatedAt);
  }
  return deepSampleFingerprint(sample);
}

/** Full content hash, used only for legacy samples without `updatedAt`. */
export function deepSampleFingerprint(sample: any): string {
  let hash = 2166136261;
  hash = hashString(hash, sample.updatedAt);
  hash = hashString(hash, sample.status);
  hash = hashString(hash, sample.isUrgent);
  hash = hashString(hash, sample.priceTotal);
  hash = hashString(hash, sample.discount);
  hash = hashString(hash, sample.discountPercent);
  hash = hashString(hash, sample.paidAmount);
  hash = hashString(hash, sample.remainingAmount);
  hash = hashString(hash, sample.paymentStatus);
  hash = hashString(hash, sample.paymentMethod);
  hash = hashString(hash, sample.doctorId);
  hash = hashString(hash, sample.patientId);
  hash = hashString(hash, sample.notes);
  hash = hashString(hash, sample.deliveredAt);

  const tests = Array.isArray(sample.tests) ? sample.tests : [];
  hash = hashString(hash, tests.length);
  for (let i = 0; i < tests.length; i++) {
    const test = tests[i] || {};
    hash = hashString(hash, test.id);
    hash = hashString(hash, test.testId);
    hash = hashString(hash, test.resultValue);
    hash = hashString(hash, test.value);
    hash = hashString(hash, test.status);
    hash = hashString(hash, test.isAbnormal);
    hash = hashString(hash, test.isCritical);
    hash = hashString(hash, test.interpretation);
    hash = hashString(hash, test.notes);
    hash = hashString(hash, test.unit);
    hash = hashString(hash, test.refRangeText);
  }
  return hash.toString(36) + ':' + tests.length;
}

/** Generic fingerprint: prefer updatedAt when the entity exposes it. */
function entityFingerprint(collection: string, item: any): string {
  if (collection === 'samples') return sampleFingerprint(item);
  if (item && item.updatedAt) return 'u:' + String(item.updatedAt);
  return '';
}

function usesEntityDiff(collection: string, value: any[]): boolean {
  if (!hasStableIds(value)) return false;
  if (collection === 'samples' || collection === 'patients') return true;
  return value.length > FULL_COMPARE_MAX_ITEMS;
}

/** Deep fingerprints for all samples, used as a shutdown safety net. */
export function computeDeepFingerprints(samples: any[]): Map<string, string> {
  const map = new Map<string, string>();
  if (!Array.isArray(samples)) return map;
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i];
    if (sample && sample.id !== undefined && sample.id !== null) {
      map.set(String(sample.id), deepSampleFingerprint(sample));
    }
  }
  return map;
}

export function createBaseline(store: any): PersistenceBaseline {
  const baseline: PersistenceBaseline = {
    entities: new Map<string, Map<string, EntityStamp>>(),
    roots: new Map<string, RootStamp>(),
  };
  if (!store || typeof store !== 'object') return baseline;

  Object.keys(store).forEach((collection) => {
    const value = store[collection];
    if (Array.isArray(value) && usesEntityDiff(collection, value)) {
      const map = new Map<string, EntityStamp>();
      for (let i = 0; i < value.length; i++) {
        const item = value[i];
        if (item && item.id !== undefined && item.id !== null) {
          // Legacy samples predate the journal and have no `updatedAt`. Stamp
          // them once so future diffs are O(1) instead of re-hashing every test.
          if (collection === 'samples' && !item.updatedAt) {
            item.updatedAt = item.createdAt || '';
          }
          map.set(String(item.id), { ref: item, fp: entityFingerprint(collection, item) });
        }
      }
      baseline.entities.set(collection, map);
      return;
    }
    if (value !== undefined) {
      baseline.roots.set(collection, { ref: value, json: safeStringify(value) });
    }
  });

  return baseline;
}

export interface DiffResult {
  entries: JournalEntry[];
  baseline: PersistenceBaseline;
}

/**
 * Compares the live store with the last persisted baseline. Returns the
 * journal entries required to reproduce the change and the new baseline.
 *
 * This never mutates the store.
 */
export function diffStore(store: any, previous: PersistenceBaseline): DiffResult {
  const next: PersistenceBaseline = {
    entities: new Map<string, Map<string, EntityStamp>>(),
    roots: new Map<string, RootStamp>(),
  };
  const entries: JournalEntry[] = [];
  if (!store || typeof store !== 'object') {
    return { entries, baseline: next };
  }

  Object.keys(store).forEach((collection) => {
    const value = store[collection];

    if (Array.isArray(value) && usesEntityDiff(collection, value)) {
      const previousMap = previous.entities.get(collection);
      const nextMap = new Map<string, EntityStamp>();
      const seen = new Set<string>();

      for (let i = 0; i < value.length; i++) {
        const item = value[i];
        if (!item || item.id === undefined || item.id === null) continue;
        const id = String(item.id);
        const fp = entityFingerprint(collection, item);
        const old = previousMap ? previousMap.get(id) : undefined;
        nextMap.set(id, { ref: item, fp });

        const changed = !old || old.ref !== item || old.fp !== fp;
        if (changed) {
          entries.push({ v: 1, c: collection, op: 'upsert', id, d: item });
        }
        seen.add(id);
      }

      if (previousMap) {
        previousMap.forEach((_stamp, id) => {
          if (!seen.has(id)) {
            entries.push({ v: 1, c: collection, op: 'delete', id });
          }
        });
      }

      next.entities.set(collection, nextMap);
      return;
    }

    if (value !== undefined) {
      const json = safeStringify(value);
      const old = previous.roots.get(collection);
      next.roots.set(collection, { ref: value, json });
      if (!old || old.json !== json) {
        entries.push({ v: 1, c: collection, op: 'replace', d: value });
      }
    }
  });

  return { entries, baseline: next };
}

/** Replays journal entries on top of a snapshot (idempotent). */
export function applyJournalEntries(store: any, entries: JournalEntry[]): number {
  if (!store || !Array.isArray(entries) || entries.length === 0) return 0;

  const indexCache = new Map<string, Map<string, number>>();

  const getIndex = (collection: string, list: any[]): Map<string, number> => {
    let index = indexCache.get(collection);
    if (!index) {
      index = new Map<string, number>();
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (item && item.id !== undefined && item.id !== null) {
          index.set(String(item.id), i);
        }
      }
      indexCache.set(collection, index);
    }
    return index;
  };

  let applied = 0;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry || !entry.c) continue;

    if (entry.op === 'replace') {
      store[entry.c] = entry.d;
      indexCache.delete(entry.c);
      applied++;
      continue;
    }

    const current = store[entry.c];

    if (entry.op === 'delete') {
      if (Array.isArray(current)) {
        const index = getIndex(entry.c, current);
        const position = index.get(entry.id);
        if (position !== undefined) {
          current.splice(position, 1);
          indexCache.delete(entry.c); // splices invalidate stored positions
          applied++;
        }
      }
      continue;
    }

    // upsert
    if (Array.isArray(current)) {
      const index = getIndex(entry.c, current);
      const position = index.get(entry.id);
      if (position !== undefined) {
        current[position] = entry.d;
      } else {
        current.push(entry.d);
        index.set(entry.id, current.length - 1);
      }
    } else {
      store[entry.c] = entry.d;
    }
    applied++;
  }

  return applied;
}

/**
 * Append-only NDJSON journal. Each line is an independent entry so a torn
 * trailing write only loses the last mutation, never the whole journal.
 */
export class StoreJournal {
  private fd: number | null = null;

  constructor(private readonly filePath: string) {}

  append(entries: JournalEntry[]): number {
    if (!entries || entries.length === 0) return 0;
    if (this.fd === null) {
      this.fd = fs.openSync(this.filePath, 'a');
    }
    let payload = '';
    for (let i = 0; i < entries.length; i++) {
      payload += JSON.stringify(entries[i]) + '\n';
    }
    const buffer = Buffer.from(payload, 'utf8');
    fs.writeSync(this.fd, buffer, 0, buffer.length);
    try {
      fs.fsyncSync(this.fd);
    } catch {
      // fsync is best-effort on some Windows filesystems; the write already
      // reached the OS cache, which is the same guarantee as the old engine.
    }
    return buffer.length;
  }

  readAll(): JournalEntry[] {
    if (!fs.existsSync(this.filePath)) return [];
    let content = '';
    try {
      content = fs.readFileSync(this.filePath, 'utf-8');
    } catch {
      return [];
    }
    const entries: JournalEntry[] = [];
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      try {
        const parsed = JSON.parse(line);
        if (parsed && parsed.v === 1 && typeof parsed.c === 'string' && (parsed.op === 'upsert' || parsed.op === 'delete' || parsed.op === 'replace')) {
          entries.push(parsed as JournalEntry);
        }
      } catch {
        // Torn write from a power loss: ignore the incomplete line.
        console.warn('[StoreJournal] Ignoring malformed journal entry at line', i + 1);
      }
    }
    return entries;
  }

  size(): number {
    try {
      return fs.statSync(this.filePath).size;
    } catch {
      return 0;
    }
  }

  truncate(): void {
    this.close();
    try {
      fs.writeFileSync(this.filePath, '', 'utf-8');
    } catch (err: any) {
      console.warn('[StoreJournal] Failed to truncate journal:', err?.message);
    }
  }

  close(): void {
    if (this.fd !== null) {
      try {
        fs.closeSync(this.fd);
      } catch {}
      this.fd = null;
    }
  }
}
