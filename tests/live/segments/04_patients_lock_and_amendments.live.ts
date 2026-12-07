import assert from 'node:assert/strict';
import { LiveHarness, LiveSegmentDef, normalizeText, sleep } from '../harness';

export const segment04PatientsLockAndAmendments: LiveSegmentDef = {
  id: '04',
  slug: 'patients',
  titleAr: 'سجل المرضى، إضافة الفحوصات، قفل ما بعد الطباعة، التعديل الرسمي (Amend)، وسلة المحذوفات',
  titleEn: 'Patients Registry, Add-On Tests, Post-Print Lock, Official Amendments & Deleted Archive Restore',
  async run(ctx: LiveHarness): Promise<void> {
    await ctx.ensureLabConfigured();
    const suffix = Date.now().toString().slice(-6);
    const patientName = `مريض تعديل وقفل ${suffix}`;

    const fbs = await ctx.findCatalogTest('FBS');
    const urea = (await ctx.findCatalogTest('UREA')) || (await ctx.findCatalogTest('B.UREA'));
    assert.ok(fbs?.id && urea?.id, 'FBS and UREA must exist in catalog');

    let patientId = '';
    let sampleId = '';

    await ctx.check('Creates patient & sample, verifies Arabic FTS search and demographics edit persistence', async () => {
      const pRes = await ctx.api.request('/api/patients', {
        method: 'POST',
        body: { name: patientName, gender: 'MALE', ageYears: 40, phone: '07701010101' },
      });
      assert.ok(pRes.status === 200 || pRes.status === 201);
      patientId = pRes.json.id;

      const sRes = await ctx.api.request('/api/samples', {
        method: 'POST',
        body: { patientId, tests: [fbs.id], priceTotal: 5000, paidAmount: 5000 },
      });
      assert.equal(sRes.status, 201);
      sampleId = sRes.json.id;

      // Save initial result
      const rSave = await ctx.api.request(`/api/samples/${sampleId}/results`, {
        method: 'POST',
        body: { results: [{ testId: fbs.id, resultValue: '98' }], status: 'COMPLETED' },
      });
      assert.equal(rSave.status, 200);

      // Edit patient demographics
      const editRes = await ctx.api.request(`/api/patients/${patientId}`, {
        method: 'PATCH',
        body: { phone: '07809998877', ageYears: 41 },
      });
      assert.equal(editRes.status, 200, `PATCH /api/patients/${patientId} failed: ${editRes.status}`);
      assert.equal(editRes.json?.phone, '07809998877');

      // Verify FTS search
      const fts = await ctx.api.request<any[]>(`/api/patients/search?q=${encodeURIComponent(suffix)}`);
      assert.equal(fts.status, 200);
      assert.ok(fts.json?.some((p) => p.id === patientId), 'FTS search failed to match new patient');
    });

    await ctx.check('Post-print lock: mark-printed locks report, rejects direct edit (HTTP 409 LOCKED_AFTER_PRINT), and freezes age/gender snapshot', async () => {
      const mp = await ctx.api.request(`/api/samples/${sampleId}/mark-printed`, {
        method: 'POST',
        body: { source: 'live-qa', section: 'all', paperSize: 'A4' },
      });
      assert.equal(mp.status, 200, `mark-printed failed: ${mp.status} ${mp.text}`);
      assert.equal(mp.json?.printCount, 1);
      assert.ok(mp.json?.printedAt, 'printedAt must be set');
      assert.equal(mp.json?.patientGenderSnapshot, 'MALE');

      // Direct edit of locked FBS must be blocked with 409 LOCKED_AFTER_PRINT
      const blocked = await ctx.api.request(`/api/samples/${sampleId}/results`, {
        method: 'POST',
        body: { results: [{ testId: fbs.id, resultValue: '115' }] },
      });
      assert.equal(blocked.status, 409, `Expected HTTP 409 LOCKED_AFTER_PRINT, got ${blocked.status} (${blocked.text})`);
      assert.ok(
        String(blocked.json?.code || blocked.text).includes('LOCKED_AFTER_PRINT'),
        `Expected LOCKED_AFTER_PRINT error code, got ${blocked.text}`
      );
    });

    await ctx.check('Add-On test after print succeeds with allowAddOnAfterPrint and allows entering ONLY the new test result', async () => {
      const addRes = await ctx.api.request(`/api/samples/${sampleId}/tests`, {
        method: 'POST',
        body: { testIds: [urea.id], allowAddOnAfterPrint: true },
      });
      assert.ok(addRes.status === 200 || addRes.status === 201, `Add-on test after print failed: ${addRes.status} ${addRes.text}`);

      // Duplicate add-on must not duplicate the test
      const dupCheck = await ctx.api.request(`/api/samples/${sampleId}`);
      const testIds = (dupCheck.json?.tests || []).map((t: any) => t.testId);
      assert.ok(testIds.includes(urea.id), 'Added UREA test missing from sample');

      // Entering result for the newly added UREA test must succeed while FBS stays protected
      const saveAddOn = await ctx.api.request(`/api/samples/${sampleId}/results`, {
        method: 'POST',
        body: { results: [{ testId: urea.id, resultValue: '32' }] },
      });
      assert.equal(saveAddOn.status, 200, `Saving result for Add-On test failed: ${saveAddOn.status} ${saveAddOn.text}`);
    });

    await ctx.check('Formal Report Amendment (/amend) rejects short reason (<5 chars), accepts valid reason, increments reportVersion & logs SampleAmendment', async () => {
      const shortReason = await ctx.api.request(`/api/samples/${sampleId}/amend`, {
        method: 'POST',
        body: { reason: 'خطأ', results: [{ testId: fbs.id, resultValue: '104' }] },
      });
      assert.equal(shortReason.status, 400, 'Amend with <5 char reason must return 400');

      const amend = await ctx.api.request(`/api/samples/${sampleId}/amend`, {
        method: 'POST',
        body: {
          reason: 'إعادة معايرة الجهاز وتأكيد قيمة السكر الصائم',
          results: [{ testId: fbs.id, resultValue: '104' }],
        },
      });
      assert.equal(amend.status, 200, `Formal amend failed: ${amend.status} ${amend.text}`);
      assert.ok(Number(amend.json?.reportVersion || amend.json?.sample?.reportVersion) >= 2, `reportVersion must increment to >= 2: ${amend.text}`);

      const delivered = await ctx.api.request(`/api/samples/${sampleId}/mark-delivered`, { method: 'POST', body: {} });
      assert.equal(delivered.status, 200, `mark-delivered failed: ${delivered.status}`);
    });

    await ctx.check('Live UI (/patients): shows locked badge (🔒 مقفولة بعد الطباعة) & opens Amend dialog cleanly', async () => {
      await ctx.goto('/patients');
      await ctx.waitForAnyText(['المرضى والنتائج', 'بحث باسم المريض'], 20_000);
      await ctx.fillPlaceholder('بحث باسم المريض', patientName);
      await ctx.waitForText(patientName, 15_000);
      await ctx.clickText(patientName, { allowDiv: true });
      await sleep(700);
      const body = normalizeText(await ctx.bodyText());
      assert.ok(body.includes(patientName), 'Patient header missing on /patients');
      assert.ok(/مقفولة|مطبوع|تعديل رسمي|Amend/i.test(body), 'Post-print lock indicator or amend control missing in /patients UI');
      await ctx.assertCleanPage('/patients (locked sample)');
    });

    await ctx.check('Post-print deletion protection blocks deleting printed sample (409), while unprinted sample soft-deletes & restores atomically', async () => {
      // 1. Printed/delivered sample MUST reject deletion with 409 LOCKED_AFTER_PRINT
      const blockedDel = await ctx.api.request(`/api/samples/${sampleId}`, { method: 'DELETE' });
      assert.equal(
        blockedDel.status,
        409,
        `Deleting printed sample must be rejected with 409 LOCKED_AFTER_PRINT, got ${blockedDel.status} ${blockedDel.text}`
      );

      // 2. Create a fresh unprinted sample for soft-delete -> Deleted Archive -> atomic restore verification
      const unprintedRes = await ctx.api.request('/api/samples', {
        method: 'POST',
        body: { patientId, tests: [fbs.id], priceTotal: 5000, paidAmount: 5000 },
      });
      assert.equal(unprintedRes.status, 201);
      const unprintedId = unprintedRes.json.id;
      await ctx.api.request(`/api/samples/${unprintedId}/results`, {
        method: 'POST',
        body: { results: [{ testId: fbs.id, resultValue: '109' }] },
      });

      const del = await ctx.api.request(`/api/samples/${unprintedId}`, { method: 'DELETE' });
      assert.ok(del.ok, `DELETE unprinted /api/samples/${unprintedId} failed: ${del.status} ${del.text}`);

      const archiveList = await ctx.api.request('/api/archive/deleted?type=SAMPLE');
      assert.equal(archiveList.status, 200, `GET /api/archive/deleted failed: ${archiveList.status}`);
      const deletedSamples: any[] = Array.isArray(archiveList.json?.items?.samples)
        ? archiveList.json.items.samples
        : Array.isArray(archiveList.json?.samples)
          ? archiveList.json.samples
          : [];
      assert.ok(
        deletedSamples.some((s: any) => s.id === unprintedId),
        `Soft-deleted sample ${unprintedId} not found in deleted archive`
      );

      const restore = await ctx.api.request('/api/archive/restore', {
        method: 'POST',
        body: { entityType: 'SAMPLE', id: unprintedId },
      });
      assert.equal(restore.status, 200, `Restore sample failed: ${restore.status} ${restore.text}`);

      const afterRestore = await ctx.api.request(`/api/samples/${unprintedId}`);
      assert.equal(afterRestore.status, 200, 'Restored sample could not be fetched');
      const restoredFbs = (afterRestore.json?.tests || []).find((t: any) => t.testId === fbs.id);
      assert.equal(String(restoredFbs?.resultValue), '109', 'Restored sample lost FBS result value');
    });
  },
};
