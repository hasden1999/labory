import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createRequire } from 'node:module';

const load = createRequire(import.meta.url);
const dom = new JSDOM('<main></main>', { url: 'http://localhost/' });
const { window } = dom;
const { document } = window;
let requests = 0;
const pending = new Map<string, (value: Response) => void>();
Object.assign(globalThis, {
  window, document, HTMLElement: window.HTMLElement, HTMLInputElement: window.HTMLInputElement,
  localStorage: window.localStorage, sessionStorage: window.sessionStorage,
  CustomEvent: window.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true,
  fetch: async (url: string) => {
    if (url.includes('/patients/search?')) {
      const q = new URL(url, window.location.href).searchParams.get('q')!;
      return new Promise<Response>(resolve => pending.set(q, resolve));
    }
    assert.match(String(url), /samples\?dateFilter=today/);
    requests++;
    return Response.json({ samples: [{ id: 'one', sampleNumber: 1, tests: [], patient: { name: 'Test' } }] });
  },
});
window.matchMedia = () => ({ matches: false } as MediaQueryList);

const { createElement: h, act, useState } = load('react');
const { createRoot } = load('react-dom/client');
const { AppRouterContext } = load('next/dist/shared/lib/app-router-context.shared-runtime');
const { ToastProvider } = load('../../apps/web/src/components/Toast');
const { invalidateApiCache } = load('../../apps/web/src/lib/api');
const Catalog = load('../../apps/web/src/widgets/unified-workspace/ui/CatalogCartPanel').default;
const Header = load('../../apps/web/src/widgets/unified-workspace/ui/ReceptionHeader').default;
const PatientCard = load('../../apps/web/src/widgets/unified-workspace/ui/PatientCardPanel').default;

async function checkPatientCard(root: ReturnType<typeof createRoot>) {
  let doctorReads = 0;
  const doctors = Array.from({ length: 300 }, (_, i) => ({
    get id() { doctorReads++; return String(i); },
    name: 'Doctor ' + i,
  }));
  const fields = { name: '', phone: '', notes: '', ageYears: '', ageMonths: '', ageDays: '' };
  function Card() {
    const [patient, setPatient] = useState(fields);
    const updatePatientField = (key: string, value: string) => setPatient({ ...patient, [key]: value });
    return h(PatientCard, { workspace: { patient, updatePatientField, doctors, selectedTests: [], results: {} } });
  }
  await act(async () => root.render(h(ToastProvider, null, h(Card))));
  const input = document.querySelector<HTMLInputElement>('input[name="patientName"]')!;
  await act(async () => { input.focus(); });
  const type = (el: HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
  const search = async (value: string) => {
    await type(input, value);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 260)); });
    assert.ok(pending.has(value));
  };
  const reply = (value: string) => act(async () => {
    pending.get(value)!(Response.json([{ id: value, name: value + ' Match' }]));
  });
  doctorReads = 0;
  await search('Jo');
  await search('John');
  await reply('John');
  assert.ok(document.body.textContent?.includes('John Match'));
  await reply('Jo');
  console.log('Doctor ID reads while typing:', doctorReads);
  assert.ok(document.body.textContent?.includes('John Match'), 'Older response replaced newer suggestions');
  assert.equal(doctorReads, 0);
  await search('Jane');
  assert.ok(!document.body.textContent?.includes('John Match'));
  await type(input, '');
  await reply('Jane');
  assert.ok(!document.body.textContent?.includes('Jane Match'));
  await search('Jack');
  await act(async () => { input.blur(); });
  await reply('Jack');
  assert.ok(!document.body.textContent?.includes('Jack Match'));
  await act(async () => { input.focus(); });
  assert.ok(document.body.textContent?.includes('Jack Match'));
  const trigger = Array.from(document.querySelectorAll('span')).find(s => s.textContent?.includes('ابحث أو اختر طبيب'));
  assert.ok(trigger);
  await act(async () => { trigger.click(); });
  const filter = document.querySelector<HTMLInputElement>('input[placeholder^="ابحث باسم الطبيب"]')!;
  await type(filter, 'Doctor 254');
  assert.ok(document.body.textContent?.includes('Doctor 254'));
  assert.ok(!document.body.textContent?.includes('Doctor 253'));
  await act(async () => { document.body.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true })); });
  assert.ok(!document.body.contains(filter));
}

async function run() {
  const root = createRoot(document.querySelector('main'));
  const router = { prefetch() {} };
  let rows = 0;
  const catalog = Array.from({ length: 1484 }, (_, i) => ({
    id: String(i + 1), code: 'T' + i, name: 'Test ' + i, price: 100,
  }));
  const workspace = {
    catalogTests: catalog, filteredCatalog: catalog, selectedTests: [], selectedCategory: 'ALL',
    searchQuery: '', isFavoriteTest: () => { rows++; return false; },
  };
  const render = (changes: object = {}) => act(async () => {
    const props = { workspace: { ...workspace, ...changes } };
    root.render(h(AppRouterContext.Provider, { value: router },
      h(ToastProvider, null, h(Header, props), h(Catalog, props))));
  });
  try {
    await render();
    assert.equal(document.querySelectorAll('input[type=checkbox]').length, 60);
    rows = 0;
    const start = performance.now();
    for (let i = 0; i < 10; i++) {
      await render({ patient: { name: 'P' + i }, results: { '1': { value: String(i) } } });
    }
    const repeatedRows = rows;
    console.log('10 edits:', repeatedRows, 'row evaluations in', Math.round(performance.now() - start), 'ms');
    const field = document.querySelector<HTMLInputElement>('header input')!;
    const before = requests;
    invalidateApiCache();
    await act(async () => { field.focus(); field.click(); });
    const openRequests = requests - before;
    console.log('Today list requests per opening:', openRequests);
    assert.equal(openRequests, 1);
    invalidateApiCache();
    await act(async () => { field.click(); });
    console.log('Extra requests clicking an open field after cache expiry:', requests - before - 1);
    assert.equal(repeatedRows, 0);
    assert.equal(requests, before + 1);
    invalidateApiCache();
    await act(async () => { document.querySelector<HTMLButtonElement>('header button[title^="تحديث"]')!.click(); });
    assert.equal(requests, before + 2);
    await act(async () => { document.body.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true })); });
    assert.ok(!document.querySelector('header button[title^="تحديث"]'));
    invalidateApiCache();
    await act(async () => { window.dispatchEvent(new window.Event('labryo-sample-saved')); });
    assert.equal(requests, before + 3);
    invalidateApiCache();
    await act(async () => { window.dispatchEvent(new window.Event('labryo:sync-reconnect')); });
    assert.equal(requests, before + 4);
    await render({ activeSampleId: 'one', filteredCatalog: [catalog[0]], selectedTests: [catalog[0]] });
    assert.match(field.value, /Test/);
    assert.equal(document.querySelectorAll('input[type=checkbox]').length, 1);
    assert.equal(document.querySelector<HTMLInputElement>('input[type=checkbox]')!.checked, true);

    // The panel editor builds its lookup only while visible. Check selection, price and reopening.
    const openEditor = () => act(async () => {
      document.querySelector<HTMLButtonElement>('button[title^="إضافة باقة"]')!.click();
    });
    await openEditor();
    const option = Array.from(document.querySelectorAll('form span')).find(s => s.textContent === 'T1');
    assert.ok(option);
    await act(async () => { option.click(); });
    const price = () => Array.from(document.querySelectorAll<HTMLInputElement>('form input')).some(i => i.value === '100');
    assert.ok(price());
    const cancel = Array.from(document.querySelectorAll('form button')).find(b => b.textContent?.trim() === 'إلغاء');
    assert.ok(cancel);
    await act(async () => { cancel.click(); });
    assert.ok(!document.querySelector('form'));
    await openEditor();
    assert.equal(price(), false);
    await checkPatientCard(root);
  } finally {
    await act(async () => root.unmount());
    window.close();
  }
}
run().catch(err => { console.error(err); process.exitCode = 1; });
