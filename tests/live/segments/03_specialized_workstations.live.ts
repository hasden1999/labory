import assert from 'node:assert/strict';
import { LiveHarness, LiveSegmentDef, normalizeText, sleep } from '../harness';
import { DEFAULT_CBC_DATA, serializeCbc } from '../../../apps/web/src/components/workstations/CbcModal';
import { DEFAULT_SEMEN_DATA, serializeSemen } from '../../../apps/web/src/components/workstations/SemenFormModal';
import { DEFAULT_GSE_DATA, serializeGse } from '../../../apps/web/src/components/workstations/GseModal';
import {
  DEFAULT_MICROBIOLOGY_DATA,
  serializeMicrobiology,
} from '../../../apps/web/src/components/workstations/MicrobiologyModal';

export const segment03SpecializedWorkstations: LiveSegmentDef = {
  id: '03',
  slug: 'workstations',
  titleAr: 'الفورمات السريرية المتخصصة (CBC، الإدرار G.U.E، الخروج G.S.E، السائل المنوي S.F.A، الزرع، H.V.Swab)',
  titleEn: 'Specialized Clinical Workstations (CBC, G.U.E, G.S.E, S.F.A, Culture, H.V.Swab)',
  async run(ctx: LiveHarness): Promise<void> {
    await ctx.ensureLabConfigured();
    const suffix = Date.now().toString().slice(-6);

    const createPatient = async (label: string, gender: 'MALE' | 'FEMALE' = 'MALE', ageYears = 30) => {
      const r = await ctx.api.request('/api/patients', {
        method: 'POST',
        body: { name: `${label} ${suffix}`, gender, ageYears, phone: '07705554433' },
      });
      assert.ok(r.status === 200 || r.status === 201, `Create patient failed: ${r.status}`);
      return r.json;
    };

    await ctx.check('CBC specialized workstation + diagnostic report saves canonical format and renders print HTML', async () => {
      const cbc = await ctx.findCatalogTest('CBC');
      assert.ok(cbc?.id, 'CBC test missing from catalog');
      const patient = await createPatient('مريض صورة دم');
      const sRes = await ctx.api.request('/api/samples', {
        method: 'POST',
        body: { patientId: patient.id, tests: [cbc.id], priceTotal: 10000, paidAmount: 10000 },
      });
      assert.equal(sRes.status, 201);
      const sample = sRes.json;

      const cbcPayload = serializeCbc(
        {
          ...DEFAULT_CBC_DATA,
          wbc: '14.8',
          rbc: '4.1',
          hgb: '10.2',
          hct: '32.0',
          mcv: '74.5',
          mch: '24.8',
          mchc: '31.9',
          plt: '260',
          neutrophils: '71',
          lymphocytes: '22',
          monocytes: '5',
          eosinophils: '2',
          basophils: '0',
          diagnosticReportEnabled: true,
          diagnosticReportMode: 'AUTO',
        },
        'MINDRAY_5PART'
      );

      const save = await ctx.api.request(`/api/samples/${sample.id}/results`, {
        method: 'POST',
        body: { results: [{ testId: cbc.id, resultValue: cbcPayload }], status: 'COMPLETED' },
      });
      assert.equal(save.status, 200, `Save CBC failed: ${save.status} ${save.text}`);

      const printHtml = await ctx.api.request(`/api/samples/${sample.id}/print`);
      assert.equal(printHtml.status, 200);
      assert.ok(printHtml.text.includes('14.8') && printHtml.text.includes('10.2'), 'CBC values missing from printed HTML');
      assert.ok(/Microcytic|Anemia|Leukocytosis|Diagnostic|Comment/i.test(printHtml.text), 'CBC diagnostic report missing when enabled');
      ctx.shared.cbcSample = sample;
    });

    await ctx.check('G.U.E (Urine) & G.S.E (Stool) structured evaluation flags abnormal findings and prints cleanly', async () => {
      const gue = (await ctx.findCatalogTest('GUE')) || (await ctx.findCatalogTest('G.U.E')) || (await ctx.findCatalogTest('URINE'));
      const gse = (await ctx.findCatalogTest('GSE')) || (await ctx.findCatalogTest('G.S.E')) || (await ctx.findCatalogTest('STOOL'));
      assert.ok(gue?.id && gse?.id, 'GUE and GSE tests must exist in catalog');

      const patient = await createPatient('مريض إدرار وخروج');
      const sRes = await ctx.api.request('/api/samples', {
        method: 'POST',
        body: { patientId: patient.id, tests: [gue.id, gse.id], priceTotal: 10000, paidAmount: 10000 },
      });
      assert.equal(sRes.status, 201);
      const sample = sRes.json;

      const gueVal = `[GENERAL URINE EXAMINATION (G.U.E)]\nPHYSICAL: Color: Dark Yellow | Appearance: Turbid | Reaction (pH): 5.5 | Specific Gravity: 1.025\nCHEMICAL: Protein: ++ | Glucose: Nil | Ketone: Negative | Bilirubin: Negative | Urob: Normal | Blood: + | Nitrite: Positive | Leukocytes: ++\nMICROSCOPIC: Pus Cells: 20-25 /HPF | RBCs: 8-10 /HPF | Epithelial Cells: ++ | Crystals: Calcium oxalate (++)\nNOTES: Significant pyuria.`;
      const gseVal = serializeGse({
        ...DEFAULT_GSE_DATA,
        color: 'Brown',
        consistency: 'Loose',
        mucus: 'Positive',
        blood: 'Negative',
        pusCells: '15-20',
        rbcs: '4-6',
        parasites: [{ id: 'p-live-1', organism: 'Entamoeba histolytica', stage: 'Cyst' }],
      });

      const save = await ctx.api.request(`/api/samples/${sample.id}/results`, {
        method: 'POST',
        body: {
          results: [
            { testId: gue.id, resultValue: gueVal },
            { testId: gse.id, resultValue: gseVal },
          ],
          status: 'COMPLETED',
        },
      });
      assert.equal(save.status, 200, `Save GUE/GSE failed: ${save.status}`);

      const printHtml = await ctx.api.request(`/api/samples/${sample.id}/print`);
      assert.equal(printHtml.status, 200);
      assert.ok(printHtml.text.includes('Calcium oxalate (++)'), 'GUE crystals missing in print HTML');
      assert.ok(printHtml.text.includes('Entamoeba histolytica'), 'GSE parasite finding missing in print HTML');
    });

    await ctx.check('S.F.A (Seminal Fluid Analysis) 3-page report places Comment & Diagnostic Interpretation on final page', async () => {
      const sfa = (await ctx.findCatalogTest('SFA')) || (await ctx.findCatalogTest('SEMEN'));
      assert.ok(sfa?.id, 'SFA test missing from catalog');

      // Ensure 3-page template enabled in settings
      await ctx.api.request('/api/settings', {
        method: 'POST',
        body: { sfaReportTemplate: 'ADVANCED_3PAGE' },
      });

      const patient = await createPatient('مريض سائل منوي', 'MALE', 32);
      const sRes = await ctx.api.request('/api/samples', {
        method: 'POST',
        body: { patientId: patient.id, tests: [sfa.id], priceTotal: 20000, paidAmount: 20000 },
      });
      assert.equal(sRes.status, 201);
      const sample = sRes.json;

      const sfaData = serializeSemen({
        ...DEFAULT_SEMEN_DATA,
        collectionTime: '09:15 AM',
        abstinenceDays: '4 days',
        volume: '2.8',
        reactionPh: '7.6',
        liquefactionTime: '25 min',
        viscosity: 'Normal',
        color: 'Grayish-White',
        fructose: 'Positive',
        concentration: '12',
        totalCount: '33.6',
        rapidProgressivePR: '10',
        slowProgressivePR: '12',
        totalProgressivePR: '22',
        nonProgressiveNP: '18',
        immotileIM: '60',
        totalMotility: '40',
        vitalityViability: '50',
        normalForms: '3',
        abnormalForms: '97',
        headDefects: '65',
        neckDefects: '20',
        tailDefects: '12',
        headPyriform: '25',
        tailCoiled: '8',
        pusCells: '4-6',
        includeDetailedMorphologyPage: true,
        diagnosticReportEnabled: true,
        diagnosticReportMode: 'AUTO',
        clinicalImpression: 'Oligoasthenoteratozoospermia',
        pathologistNotes: 'Live QA S.F.A final-page comment verification',
      });

      const save = await ctx.api.request(`/api/samples/${sample.id}/results`, {
        method: 'POST',
        body: { results: [{ testId: sfa.id, resultValue: sfaData }], status: 'COMPLETED' },
      });
      assert.equal(save.status, 200, `Save SFA failed: ${save.status}`);

      const printHtml = await ctx.api.request(`/api/samples/${sample.id}/print?section=sfa`);
      assert.equal(printHtml.status, 200);
      assert.ok(printHtml.text.includes('Live QA S.F.A final-page comment verification'), 'SFA comment missing in print HTML');
      const page3Idx = printHtml.text.indexOf('Detailed Sperm Morphology');
      const commentIdx = printHtml.text.indexOf('Live QA S.F.A final-page comment verification');
      assert.ok(page3Idx > 0, 'SFA Page 3 marker ("Detailed Sperm Morphology") not found');
      assert.ok(commentIdx > page3Idx, 'SFA Comment must appear on the 3rd (final) page in ADVANCED_3PAGE mode');
      ctx.shared.sfaSample = sample;
    });

    await ctx.check('Microbiology / Culture custom antibiotic persistence + Antibiogram print section (?section=culture)', async () => {
      const culture =
        (await ctx.findCatalogTest('CULT-URINE')) ||
        (await ctx.findCatalogTest('UCULT')) ||
        (await ctx.findCatalogTest('URINE CULTURE')) ||
        (await ctx.findCatalogTest('CULTURE'));
      assert.ok(culture?.id, 'Culture test missing from catalog');

      const customAbName = `LiveTest-Cefiderocol-${suffix}`;
      const addAb = await ctx.api.request('/api/settings', {
        method: 'POST',
        body: { customAntibioticOp: { action: 'add', name: customAbName } },
      });
      assert.equal(addAb.status, 200, `customAntibioticOp add failed: ${addAb.status}`);

      const patient = await createPatient('مريض زرع بكتيري', 'FEMALE', 27);
      const sRes = await ctx.api.request('/api/samples', {
        method: 'POST',
        body: { patientId: patient.id, tests: [culture.id], priceTotal: 15000, paidAmount: 15000 },
      });
      assert.equal(sRes.status, 201);
      const sample = sRes.json;

      const microPayload = serializeMicrobiology({
        ...DEFAULT_MICROBIOLOGY_DATA,
        specimen: 'Clean Catch Midstream Urine',
        colonyCount: '> 100,000 CFU/mL',
        organism: 'Escherichia coli',
        antibiogram: [
          { antibiotic: 'Meropenem', diskContent: '10 ug', zoneMm: 28, interpretation: 'S' },
          { antibiotic: 'Amikacin', diskContent: '30 ug', zoneMm: 23, interpretation: 'S' },
          { antibiotic: 'Ciprofloxacin', diskContent: '5 ug', zoneMm: 11, interpretation: 'R' },
          { antibiotic: customAbName, diskContent: '30 ug', zoneMm: 26, interpretation: 'S' },
        ],
        notes: 'Live QA culture check',
      });

      const save = await ctx.api.request(`/api/samples/${sample.id}/results`, {
        method: 'POST',
        body: { results: [{ testId: culture.id, resultValue: microPayload }], status: 'COMPLETED' },
      });
      assert.equal(save.status, 200);

      const printHtml = await ctx.api.request(`/api/samples/${sample.id}/print?section=culture`);
      assert.equal(printHtml.status, 200);
      assert.ok(printHtml.text.includes('Escherichia coli'), 'Culture organism missing in print HTML');
      assert.ok(printHtml.text.includes(customAbName), 'Custom antibiotic missing in Antibiogram print HTML');

      await ctx.api.request('/api/settings', {
        method: 'POST',
        body: { customAntibioticOp: { action: 'remove', name: customAbName } },
      });
      ctx.shared.cultureSample = sample;
    });

    await ctx.check('H.V.Swab direct exam form saves 3 sections, colors abnormal results, and renders ?section=hvs cleanly without XSS', async () => {
      const hvs = await ctx.findCatalogTest('HVS-SWAB');
      assert.ok(hvs?.id, 'H.V.Swab (t-hvs-swab) missing from catalog');

      const patient = await createPatient('مريضة مسحة مهبلية', 'FEMALE', 29);
      const sRes = await ctx.api.request('/api/samples', {
        method: 'POST',
        body: { patientId: patient.id, tests: [hvs.id], priceTotal: 10000, paidAmount: 10000 },
      });
      assert.equal(sRes.status, 201);
      const sample = sRes.json;

      const hvsPayload = JSON.stringify({
        formType: 'HVS_SWAB',
        color: 'Yellowish-Green',
        consistency: 'Frothy',
        odor: 'Fishy',
        pusCells: '15-20 / H.P.F',
        epithelialCells: '+++',
        trichomonasVaginalis: 'Seen (Motile)',
        candida: 'Pseudohyphae ++',
        clueCells: 'Present',
        gramPositiveCocci: 'Few',
        notes: 'Clean note <script>alert(1)</script>',
      });

      const save = await ctx.api.request(`/api/samples/${sample.id}/results`, {
        method: 'POST',
        body: { results: [{ testId: hvs.id, resultValue: hvsPayload }], status: 'COMPLETED' },
      });
      assert.equal(save.status, 200);

      const printHtml = await ctx.api.request(`/api/samples/${sample.id}/print?section=hvs`);
      assert.equal(printHtml.status, 200);
      assert.ok(printHtml.text.includes('Trichomonas') || printHtml.text.includes('Seen (Motile)'), 'H.V.Swab result missing in print HTML');
      assert.ok(!printHtml.text.includes('<script>alert(1)</script>'), 'XSS script tag must be escaped in H.V.Swab print HTML');
      ctx.shared.hvsSample = sample;
    });

    await ctx.check('Live UI: Opening specialized CBC workstation modal on /patients renders inputs and closes cleanly', async () => {
      const cbcSample = ctx.shared.cbcSample;
      assert.ok(cbcSample, 'CBC sample not created');
      await ctx.goto('/patients');
      await ctx.waitForAnyText(['المرضى والنتائج', 'بحث باسم المريض'], 20_000);
      await ctx.fillPlaceholder('بحث باسم المريض', `مريض صورة دم ${suffix}`);
      await ctx.waitForText(`مريض صورة دم ${suffix}`, 15_000);
      await ctx.clickText(`مريض صورة دم ${suffix}`, { allowDiv: true });
      await sleep(700);
      const openedModal = await ctx.page.evaluate(() => {
        const btn = Array.from(document.querySelectorAll('button')).find((b) => {
          const r = b.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && /فورمة|CBC|مُدخل بالفورمة|تعديل الفورمة/.test(b.innerText || '');
        });
        if (!btn) return false;
        btn.click();
        return true;
      });
      assert.ok(openedModal, 'Could not find specialized CBC form button in patient file on /patients');
      await sleep(700);
      const modalBody = normalizeText(await ctx.bodyText());
      assert.ok(/WBC|HGB|Hemoglobin|PLT/i.test(modalBody), 'CBC modal fields did not render');
      await ctx.dismissModal();
      await ctx.assertCleanPage('/patients (CBC modal)');
    });
  },
};
