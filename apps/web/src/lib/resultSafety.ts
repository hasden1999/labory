import {
  CUSTOM_SIMPLE_FORM_RESULT_TYPE,
  hasEffectiveCustomSimpleFormResult,
} from './customSimpleForms';

type Revision = { updatedAt?: string | Date | null; createdAt?: string | Date | null };
type ResultRow = {
  id: string;
  testId: string;
  test?: { code?: string; name?: string };
  resultValue?: string | null;
  technicianNotes?: string | null;
  isDirectOverride?: boolean;
};
type DraftEntry = {
  sampleTestId?: string;
  testId?: string;
  resultValue?: string | null;
  status?: string;
};

// Only the sample revision travels in If-Match. No clinical values in headers.
export function resultTag(sample: Revision): string {
  const date = sample?.updatedAt ?? sample?.createdAt;
  const stamp = date ? new Date(date).getTime() : NaN;
  return Number.isFinite(stamp) ? '"sample-' + stamp + '"' : '';
}

export function resultPrecondition(request: Request, existing: Revision) {
  const tag = request.headers.get('If-Match');
  // For older clients still detect races between the API lookup and the transaction.
  return { expectedResultTag: tag ?? resultTag(existing), conditionalWrite: tag !== null };
}

export function nextResultTimestamp(sample: { updatedAt: Date | null; createdAt: Date }) {
  return new Date(Math.max(Date.now(), (sample.updatedAt ?? sample.createdAt).getTime() + 1));
}

export const staleResultMessage =
  'تغيّرت نتائج العينة أو بياناتها على الخادم. لم تُحفظ التعديلات. راجع أحدث النتائج قبل إعادة المحاولة.';

// An empty CBC form still serializes a title, device and diagnostic preferences,
// and an empty/notes-only CUSTOM_SIMPLE_FORM JSON shell carries no clinical values.
export function emptyResult(value: unknown) {
  const text = String(value ?? '').trim();
  if (!text) return true;
  if (text.startsWith('{') && text.includes(CUSTOM_SIMPLE_FORM_RESULT_TYPE)) {
    return !hasEffectiveCustomSimpleFormResult(text);
  }
  if (!text.startsWith('[CBC -')) return false;
  return !text.split('\n').some(line =>
    /^(ERYTHROID|PLATELETS|LEUKOCYTES|DIFFERENTIAL(?:_3PART|_ABS)?):/i.test(line.trim()) &&
    /:\s*[<>≤≥]?\s*[+-]?[0-9٠-٩۰-۹.]/.test(line)
  );
}

export function resultWriteOptions(sample: Revision) {
  const ifMatch = resultTag(sample);
  if (!ifMatch) throw new Error(staleResultMessage);
  return { forceRevalidate: true, ifMatch };
}

export function resultChanged(before: ResultRow, after?: ResultRow): boolean {
  return before?.id !== after?.id ||
    String(before?.resultValue ?? '') !== String(after?.resultValue ?? '') ||
    String(before?.technicianNotes ?? '') !== String(after?.technicianNotes ?? '') ||
    Boolean(before?.isDirectOverride) !== Boolean(after?.isDirectOverride);
}

// Three-way merge. A conflicting local draft must never inherit a newer server revision.
export function reconcileResults(before: ResultRow[], after: ResultRow[], isDirty: (row: ResultRow) => boolean) {
  const incoming = new Map(after.map(row => [row.id, row]));
  const conflicts: string[] = [];
  const retained = new Set<string>();
  for (const row of before) {
    if (!isDirty(row)) continue;
    retained.add(row.id);
    if (resultChanged(row, incoming.get(row.id))) {
      conflicts.push(row.test?.code || row.test?.name || 'فحص');
    }
  }
  return { retained, conflicts };
}

export function clearingResults(rows: ResultRow[], entries: (DraftEntry | null)[]) {
  const clearing: { entry: DraftEntry; name: string }[] = [];
  for (const entry of entries) {
    if (entry?.resultValue === undefined || !emptyResult(entry.resultValue)) continue;
    const row = rows.find(st => entry.sampleTestId ? st.id === entry.sampleTestId : st.testId === entry.testId);
    if (row && String(row.resultValue ?? '').trim()) {
      clearing.push({ entry, name: row.test?.code || row.test?.name || 'فحص' });
    }
  }
  return clearing;
}

export function confirmResultClear(rows: ResultRow[], entries: (DraftEntry | null)[]) {
  const clearing = clearingResults(rows, entries);
  if (!clearing.length) return true;
  const names = clearing.map(item => item.name);
  if (!window.confirm('هل تؤكد مسح النتائج المحفوظة للفحوصات التالية؟\n' + names.join('، '))) return false;
  // PENDING is the existing explicit reset operation, never sent by background saves.
  for (const { entry } of clearing) entry.status = 'PENDING';
  return true;
}
