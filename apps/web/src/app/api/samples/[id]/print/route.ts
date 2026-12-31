import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import {
  findDoctorSql,
  getPatientPriorResultsForPrintSql,
  getSampleCbcHistogramsSql,
  getSettingsSql,
  isSqlitePrimaryEnabled,
  listCatalogTestsSql,
  listSpecialtiesSql,
  listTestGroupsSql,
  lookupSampleByIdOrNumber,
  markSamplePrintedSql,
  recordAuditLogSql,
} from '../../../../../lib/repos';
import { getLocalIpAddress } from '../../../../../lib/networkDeviceManager';
import { lookupArchivedSampleSql } from '../../../../../lib/archiveEngine';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';
import { isInternalAuthorizedRequest } from '../../../../../lib/authSession';
import { withAuditActor } from '../../../../../lib/auditContext';

function clampMargin(val: any, min = 0, max = 100, defaultVal = 10): number {
  if (val === null || val === undefined) return defaultVal;
  const num = typeof val === 'number' ? val : parseFloat(String(val));
  if (isNaN(num) || !isFinite(num)) return defaultVal;
  return Math.min(max, Math.max(min, num));
}
import { toEnglishDigits, formatEnglishDate, formatEnglishDateTime, isBloodGroupTest, evaluateClinicalResult, parseReportDateOverride, toDateTimeLocalInputValue } from '../../../../../lib/formatters';
import { calculateLipidPanel, LIPID_REFERENCE_SOURCES, LIPID_CATALOG_IDS, normalizeLipidUnit, classifyResultRange, formatClinicalAge, computeHomaIrFromTestEntries, computeAllDerivedTests, isHomaIrTest, normalizeSectionToEnglish, parseSampleClinicalContext } from '@lab-manager/domain';
import { INITIAL_TESTS_CATALOG } from '@lab-manager/data';
import { resolveReferenceRange } from '../../../../../lib/orderHelpers';
import {
  hasEffectiveCustomSimpleFormResult,
  parseCustomSimpleFormResult,
  resolveCustomSimpleFormForTest,
} from '../../../../../lib/customSimpleForms';
import { resolveEffectiveA5AppearanceSettings } from '../../../../../lib/appearanceThemePack';
import { renderPrintBodyPages } from './PrintBody';
import { renderPrintHeader, renderPatientMetaBox, getA5CompactHeaderCss, generateBarcodePatternSvg, HEADER_STYLE_TO_TEMPLATE_MAP, TEMPLATE_TO_HEADER_STYLE_MAP, isModernCuratedTemplate, sanitizeReportLicense, sanitizeCssColor, renderReportWatermarkLayer, getReportWatermarkCss } from './PrintHeader';
import {
  buildUnifiedFontSystemCss,
  buildUnifiedTemplateThemeCss,
  buildHeaderBrandFontRuleCss,
} from './ReportShellCss';
import { renderUnifiedReportFooter } from './ReportFooterBuilder';
import { resolveLabSupervisors } from '../../../../../lib/supervisors';
import { buildReportQrPayload, generateRealQrSvg } from '../../../../../lib/barcodeQr';
import { computeSampleVerifyToken } from '../../../../../lib/verifyToken';

function escapeHtml(str: any): string {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function sanitizeCssUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\r\n"'()<>\\]/.test(trimmed)) return '';
  if (
    /^data:image\/(png|jpeg|jpg|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(trimmed) ||
    (/^\/[a-zA-Z0-9_./-]+\.(png|jpe?g|webp|gif)$/i.test(trimmed) && !trimmed.includes('..') && !trimmed.startsWith('//'))
  ) {
    return trimmed;
  }
  return '';
}

function getReportEnglishTestName(test: any): string {
  if (!test) return 'Unknown Test';
  const rawName = String(test.name || '').trim();
  const rawCode = String(test.code || test.testCode || '').trim();

  // If no Arabic characters, use name
  if (rawName && !/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(rawName)) {
    return rawName;
  }

  // If name has English in parentheses e.g. "باقة دهون الدم (Lipid Panel)"
  const parenMatch = rawName.match(/\(([A-Za-z0-9\s&,.'\/\-+]+)\)/);
  if (parenMatch && parenMatch[1].trim().length > 1) {
    return parenMatch[1].trim();
  }

  // Fallback to code if name contains Arabic
  if (rawCode) {
    return rawCode;
  }

  return rawName || 'Test';
}

function getReportEnglishCategory(cat: string): string {
  return normalizeSectionToEnglish(cat);
}

function getReportEnglishSampleType(sampleType: string): string {
  if (!sampleType) return 'Serum';
  const trimmed = String(sampleType).trim();

  const map: Record<string, string> = {
    'محسوب': 'Calculated',
    'دم كامل (EDTA)': 'Whole Blood (EDTA)',
    'دم كامل (Citrate)': 'Whole Blood (Citrate)',
    'بلازما (Sodium Citrate)': 'Plasma (Sodium Citrate)',
    'بلازما': 'Plasma',
    'مصل الدم (Serum)': 'Serum',
    'إدرار عشوائي': 'Random Urine',
    'عينة خروج': 'Stool Sample',
    'إدرار صباحي': 'Morning Urine',
    'سائل منوي (Semen)': 'Seminal Fluid',
    'دم شعيري (Capillary)': 'Capillary Blood',
    'دم كامل (أنابيب زجاجية)': 'Whole Blood (Glass Tubes)',
    'بلازما (EDTA مفصولة فوراً)': 'Plasma (EDTA Immediate)',
    'إدرار 24 ساعة': '24-Hour Urine',
    'بلازما (EDTA مبردة)': 'Chilled Plasma (EDTA)',
    'إدرار طازج': 'Fresh Urine',
    'دم كامل': 'Whole Blood',
    'مصل': 'Serum',
    'إدرار': 'Urine',
    'خروج': 'Stool',
    'مسحة': 'Swab',
  };

  if (map[trimmed]) return map[trimmed];
  for (const [k, v] of Object.entries(map)) {
    if (trimmed.includes(k)) return v;
  }
  if (!/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(trimmed)) {
    return trimmed;
  }
  return 'Specimen';
}

function translateQualitativeResult(val: string): string {
  if (!val) return val;
  const str = String(val).trim();

  const map: Record<string, string> = {
    'موجب': 'Positive',
    'إيجابي': 'Positive',
    'سلبي': 'Negative',
    'سالب': 'Negative',
    'طبيعي': 'Normal',
    'غير طبيعي': 'Abnormal',
    'أثر': 'Trace',
    'اثر': 'Trace',
    'نادر': 'Rare',
    'قليل': 'Few',
    'معتدل': 'Moderate',
    'متوسط': 'Moderate',
    'كثير': 'Many',
    'عديد': 'Many',
    'صافي': 'Clear',
    'رائق': 'Clear',
    'عكر': 'Turbid',
    'أصفر': 'Yellow',
    'اصفر': 'Yellow',
    'أصفر شاحب': 'Pale Yellow',
    'اصفر شاحب': 'Pale Yellow',
    'أحمر': 'Red',
    'احمر': 'Red',
    'بني': 'Brown',
    'أخضر': 'Green',
    'حامضي': 'Acidic',
    'قاعدي': 'Alkaline',
    'قلوي': 'Alkaline',
    'غير موجود': 'Nil',
    'لا يوجد': 'Nil',
    'معدوم': 'Nil',
    'ممتلئ': 'Full Field',
    'مليء': 'Full Field',
    'شديد العكورة': 'Very Turbid',
    'متماسك': 'Formed',
    'شبه متماسك': 'Semi-Formed',
    'مائي': 'Watery',
    'مخاطي': 'Mucoid',
    'دموي': 'Bloody',
    'راسب': 'Precipitate',
    'أكثر من': 'More than',
    'أقل من': 'Less than',
    'موجب ضعيف': 'Weakly Positive',
    'موجب قوي': 'Strongly Positive',
    'تفاعل إيجابي': 'Positive Reaction',
    'تفاعل سلبي': 'Negative Reaction',
    'ملاحظة': 'Note',
    'معتمد نهائي': 'Verified (Final)',
    'قيد الانتظار': 'Pending',
  };

  if (map[str]) return map[str];

  let res = str;
  for (const [ar, en] of Object.entries(map)) {
    res = res.replace(new RegExp(`\\b${ar}\\b`, 'g'), en);
  }
  return res;
}

function generateHistogramSvg(type: 'WBC' | 'RBC' | 'PLT', points?: number[], width = 200, height = 65): string {
  let pathD = '';
  let color = '#2563eb';
  let title = 'WBC Histogram';
  let unit = '50 - 450 fL';

  if (type === 'WBC') {
    color = '#16a34a';
    title = 'WBC Histogram';
    unit = '30 - 300 fL';
    pathD = 'M 0,60 Q 20,58 35,22 Q 50,60 70,48 Q 85,42 100,52 Q 120,55 140,12 Q 165,15 185,58 L 200,60';
  } else if (type === 'RBC') {
    color = '#dc2626';
    title = 'RBC Histogram';
    unit = '25 - 250 fL';
    pathD = 'M 0,60 Q 30,60 60,55 Q 85,38 100,8 Q 115,38 140,55 Q 170,60 200,60';
  } else {
    color = '#d97706';
    title = 'PLT Histogram';
    unit = '2 - 30 fL';
    pathD = 'M 0,60 Q 15,58 30,10 Q 50,26 75,48 Q 120,58 200,60';
  }

  if (points && points.length > 5) {
    const maxVal = Math.max(...points, 1);
    const step = width / (points.length - 1);
    const coords = points.map((p, idx) => {
      const x = (idx * step).toFixed(1);
      const y = (height - 5 - (p / maxVal) * (height - 12)).toFixed(1);
      return `${idx === 0 ? 'M' : 'L'} ${x},${y}`;
    });
    pathD = coords.join(' ');
  }

  return `
    <div style="border: 1px solid #cbd5e1; border-radius: 6px; padding: 4px 8px; background: #ffffff; text-align: center; flex: 1;">
      <div style="font-size: 9.5px; font-weight: 800; color: #0f172a; margin-bottom: 2px; display: flex; justify-content: space-between;" dir="ltr">
        <span>${title}</span>
        <span style="color: #1e293b; font-size: 9px; font-weight: 800;">${unit}</span>
      </div>
      <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" style="display: block; width: 100%; height: auto; max-height: ${height}px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 4px;">
        <line x1="0" y1="${height * 0.33}" x2="${width}" y2="${height * 0.33}" stroke="#e2e8f0" stroke-dasharray="2,2" />
        <line x1="0" y1="${height * 0.66}" x2="${width}" y2="${height * 0.66}" stroke="#e2e8f0" stroke-dasharray="2,2" />
        <path d="${pathD} L ${width},${height} L 0,${height} Z" fill="${color}" fill-opacity="0.15" />
        <path d="${pathD}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" />
      </svg>
    </div>
  `;
}

import { isCbcTest, isSfaTest, isGueTest, isGseTest, isAmhTest, isBhcgTest, isCultureTest, isGeneralTest } from '../../../../../lib/testClassifier';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const guard = await enforceApiRbac(request, {
    routePath: `/api/samples/${params.id}/print`,
    method: 'GET',
  });
  if (!guard.ok) return guard.response;

  const { searchParams: preCheckParams } = new URL(request.url);
  const archiveYearParam = preCheckParams.get('archiveYear')?.trim() || '';

  let archivedLookup: Awaited<ReturnType<typeof lookupArchivedSampleSql>> = null;
  let rawSample = archiveYearParam ? null : await lookupSampleByIdOrNumber(params.id);

  // Batch 5B (Smart Tiered Annual Archiving): Read-only archived print via ?archiveYear=YYYY or transparent fallback
  if (!rawSample && isSqlitePrimaryEnabled()) {
    try {
      archivedLookup = await lookupArchivedSampleSql(params.id, archiveYearParam || undefined);
      if (archivedLookup?.sample) {
        rawSample = archivedLookup.sample;
      }
    } catch (archErr) {
      console.warn('[PrintRoute] Archived sample lookup notice:', archErr);
    }
  }

  if (!rawSample) {
    return new Response('<h2>Sample Not Found</h2>', {
      status: 404,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }

  const memStoreBeforeAwait = (globalThis as any).__labStore;
  const memSettingsSnapshot =
    memStoreBeforeAwait?.settings && typeof memStoreBeforeAwait.settings === 'object'
      ? { ...memStoreBeforeAwait.settings }
      : null;

  const skipPriorByQuery =
    (preCheckParams.get('hidePrevious') === 'true' || preCheckParams.get('hidePrevious') === '1') &&
    preCheckParams.get('showPrevious') !== 'true' &&
    preCheckParams.get('showPrevious') !== '1';
  const currentSampleTestIds = Array.isArray(rawSample.tests)
    ? rawSample.tests.map((t: any) => String(t.testId || t.test?.id || '')).filter(Boolean)
    : [];
  const rawCurrentSampleTestCodes = Array.isArray(rawSample.tests)
    ? rawSample.tests.map((t: any) => String(t.test?.code || t.code || '')).filter(Boolean)
    : [];
  const hasCbcInCurrentSample =
    Array.isArray(rawSample.tests) && rawSample.tests.some((t: any) => isCbcTest(t));
  const hasGueInCurrentSample =
    Array.isArray(rawSample.tests) && rawSample.tests.some((t: any) => isGueTest(t));
  const hasGseInCurrentSample =
    Array.isArray(rawSample.tests) && rawSample.tests.some((t: any) => isGseTest(t));
  const hasSfaInCurrentSample =
    Array.isArray(rawSample.tests) && rawSample.tests.some((t: any) => isSfaTest(t));
  const currentSampleTestCodes = Array.from(
    new Set([
      ...rawCurrentSampleTestCodes,
      ...(hasCbcInCurrentSample ? ['CBC', 'FBC', 'CBC-DIFF', 'CBC-5'] : []),
      ...(hasGueInCurrentSample ? ['GUE', 'URINE-ROUTINE', 'URINE', 'CUE', 'URINE-RE'] : []),
      ...(hasGseInCurrentSample ? ['GSE', 'STOOL-ROUTINE', 'STOOL', 'CSE', 'STOOL-RE'] : []),
      ...(hasSfaInCurrentSample ? ['SFA', 'SEM-ANAL', 'SEMEN'] : []),
    ])
  );

  const [settingsSql, catalogTests, specialties, testGroups, priorResult] = await Promise.all([
    getSettingsSql(),
    listCatalogTestsSql(),
    listSpecialtiesSql(),
    listTestGroupsSql(),
    rawSample.patientId && !skipPriorByQuery
      ? getPatientPriorResultsForPrintSql({
          patientId: String(rawSample.patientId),
          currentSampleId: String(rawSample.id),
          testIds: currentSampleTestIds,
          testCodes: currentSampleTestCodes,
          currentSampleCreatedAt: rawSample.createdAt,
          limitVisits: 10,
        })
      : Promise.resolve({ samples: [] as any[] }),
  ]);

  // Honor authoritative SQLite settings first; only apply in-memory overrides from synthetic/test doubles
  // after SQLite hydration (or explicit out-of-range test margin injections) so cold-start defaults never overwrite lab.db.
  const memStore = (globalThis as any).__labStore;
  const isSyntheticMemSample = Boolean(
    memStore &&
      Array.isArray(memStore.samples) &&
      memStore.samples.some(
        (s: any) =>
          s &&
          (String(s.id) === String(rawSample.id) ||
            (rawSample.sampleNumber != null && String(s.sampleNumber) === String(rawSample.sampleNumber)))
      )
  );
  const marginTestOverrides =
    memSettingsSnapshot
      ? {
          ...(Number(memSettingsSnapshot.topMarginMm) < 0 || Number(memSettingsSnapshot.topMarginMm) > 100
            ? { topMarginMm: memSettingsSnapshot.topMarginMm }
            : {}),
          ...(Number(memSettingsSnapshot.bottomMarginMm) < 0 || Number(memSettingsSnapshot.bottomMarginMm) > 100
            ? { bottomMarginMm: memSettingsSnapshot.bottomMarginMm }
            : {}),
          ...(Number(memSettingsSnapshot.leftMarginMm) < 0 || Number(memSettingsSnapshot.leftMarginMm) > 50
            ? { leftMarginMm: memSettingsSnapshot.leftMarginMm }
            : {}),
          ...(Number(memSettingsSnapshot.rightMarginMm) < 0 || Number(memSettingsSnapshot.rightMarginMm) > 50
            ? { rightMarginMm: memSettingsSnapshot.rightMarginMm }
            : {}),
        }
      : {};
  const settings = !isSqlitePrimaryEnabled()
    ? (memSettingsSnapshot ? { ...settingsSql, ...memSettingsSnapshot } : settingsSql)
    : { ...settingsSql, ...marginTestOverrides };
  const memTests: any[] = Array.isArray(memStore?.tests) ? memStore.tests : [];

  const { searchParams } = new URL(request.url);
  const hidePreviousParam = searchParams.get('hidePrevious') === 'true' || searchParams.get('hidePrevious') === '1';
  const showPreviousParam = searchParams.get('showPrevious') === 'true' || searchParams.get('showPrevious') === '1';
  const forceHidePrevious = !showPreviousParam && (hidePreviousParam || (settings as any)?.showPreviousResults === false);

  const isActiveCatalogTest = (ct: any) => ct && ct.active !== false && ct.isActive !== false;
  const activeSqlCatalogTests = catalogTests.filter(isActiveCatalogTest);
  const activeMemTests = memTests.filter(isActiveCatalogTest);

  const findBestCatalogMatch = (
    allList: any[],
    activeList: any[],
    tid: string | undefined,
    tcode: string,
    tname: string
  ) => {
    const matchById = (ct: any) => Boolean(tid && ct && ct.id === tid);
    const matchByCode = (ct: any) => {
      if (!tcode || !ct) return false;
      const c = String(ct.code || '').toUpperCase().trim();
      return (
        c === tcode ||
        (tcode === 'HDLC' && c === 'HDL') ||
        (tcode === 'LDLC' && c === 'LDL')
      );
    };
    const matchByName = (ct: any) =>
      Boolean(tname && ct && String(ct.name || '').toLowerCase().trim() === tname);

    // STRICT priority order:
    // 1) Exact ID match (active or inactive — guarantees exact test reference)
    // 2) Active code match
    // 3) Active normalized name match
    // 4) Inactive code/name fallback ONLY if 1–3 didn't match
    return (
      allList.find(matchById) ||
      activeList.find(matchByCode) ||
      activeList.find(matchByName) ||
      allList.find(matchByCode) ||
      allList.find(matchByName) ||
      undefined
    );
  };

  // Enrich sample.tests with live catalog test definitions (especially referenceRanges) from catalogTests
  const sample = {
    ...rawSample,
    tests: (rawSample.tests || []).map((st: any) => {
      const baseSt = forceHidePrevious ? { ...st, includePrevious: false } : st;
      const tid = baseSt.testId || baseSt.test?.id;
      const tcode = String(baseSt.test?.code || baseSt.code || '').toUpperCase().trim();
      const tname = String(baseSt.test?.name || baseSt.name || '').toLowerCase().trim();
      const sqlCatalogMatch = findBestCatalogMatch(catalogTests, activeSqlCatalogTests, tid, tcode, tname);
      const memCatalogMatch = findBestCatalogMatch(memTests, activeMemTests, tid, tcode, tname);
      const catalogMatch =
        memCatalogMatch && (isSyntheticMemSample || memCatalogMatch.isUserEdited === true)
          ? memCatalogMatch
          : sqlCatalogMatch || memCatalogMatch;
      const initialMatch = INITIAL_TESTS_CATALOG.find(
        (ct: any) =>
          (tid && ct.id === tid) ||
          (tcode && String(ct.code || '').toUpperCase().trim() === tcode) ||
          (tcode === 'HDLC' && String(ct.code || '').toUpperCase().trim() === 'HDL') ||
          (tcode === 'LDLC' && String(ct.code || '').toUpperCase().trim() === 'LDL')
      );
      if (!catalogMatch && !initialMatch) return baseSt;

      const isExplicitlyUserEdited =
        Boolean(catalogMatch?.isUserEdited) ||
        (Array.isArray(catalogMatch?.referenceRanges) &&
          catalogMatch.referenceRanges.some((rr: any) => Boolean(rr?.isUserEdited))) ||
        Boolean(catalogMatch && (!initialMatch || catalogMatch.id !== initialMatch.id));

      const hasOwnCatalogRange = Boolean(
        catalogMatch &&
          ((Array.isArray(catalogMatch.referenceRanges) && catalogMatch.referenceRanges.length > 0) ||
            (typeof catalogMatch.refRangeText === 'string' && catalogMatch.refRangeText.trim() !== '') ||
            catalogMatch.refRangeLow != null ||
            catalogMatch.refRangeHigh != null)
      );

      // Block INITIAL_TESTS_CATALOG from overwriting any user-edited, newly added/recreated, or populated SQLite catalog test
      const isCustomEdited = isExplicitlyUserEdited || hasOwnCatalogRange;
      const fallbackRanges =
        !isCustomEdited && Array.isArray(initialMatch?.referenceRanges) && initialMatch.referenceRanges.length > 0
          ? initialMatch.referenceRanges
          : [];

      const resolvedReferenceRanges =
        Array.isArray(catalogMatch?.referenceRanges) && catalogMatch.referenceRanges.length > 0
          ? catalogMatch.referenceRanges
          : isCustomEdited
            ? []
            : fallbackRanges.length > 0
              ? fallbackRanges
              : baseSt.test?.referenceRanges || [];

      const resolvedRefRangeText = isCustomEdited
        ? (catalogMatch?.refRangeText ?? catalogMatch?.referenceRange ?? null)
        : (catalogMatch?.refRangeText ?? initialMatch?.refRangeText ?? baseSt.test?.refRangeText ?? null);

      const resolvedRefRangeLow = isCustomEdited
        ? (catalogMatch?.refRangeLow ?? null)
        : (catalogMatch?.refRangeLow ?? initialMatch?.refRangeLow ?? baseSt.test?.refRangeLow ?? null);

      const resolvedRefRangeHigh = isCustomEdited
        ? (catalogMatch?.refRangeHigh ?? null)
        : (catalogMatch?.refRangeHigh ?? initialMatch?.refRangeHigh ?? baseSt.test?.refRangeHigh ?? null);

      const resolvedCategoryUserEdited = Boolean(
        catalogMatch?.categoryUserEdited || baseSt.test?.categoryUserEdited
      );

      return {
        ...baseSt,
        ...(isCustomEdited
          ? {
              refRangeText: resolvedRefRangeText,
              refRangeLow: resolvedRefRangeLow,
              refRangeHigh: resolvedRefRangeHigh,
            }
          : {}),
        test: {
          ...(baseSt.test || {}),
          ...(catalogMatch || initialMatch || {}),
          referenceRanges: resolvedReferenceRanges,
          refRangeText: resolvedRefRangeText,
          refRangeLow: resolvedRefRangeLow,
          refRangeHigh: resolvedRefRangeHigh,
          unit: catalogMatch?.unit || initialMatch?.unit || baseSt.test?.unit || baseSt.unit || '',
          categoryUserEdited: resolvedCategoryUserEdited,
          isUserEdited: isExplicitlyUserEdited,
        },
      };
    }),
  };

  const allowForce = searchParams.get('force') === 'true';
  const sectionParam = (searchParams.get('section') || 'all').toLowerCase();
  const isSingleMode = searchParams.get('mode') === 'single' || searchParams.get('mode') === 'image';
  const isEmbedded = searchParams.get('embed') === '1' || searchParams.get('preview') === '1';
  const autoprint = searchParams.get('autoprint') === 'true' || searchParams.get('autoprint') === '1';
  const rawTestIdsParam = (searchParams.get('testIds') || '').trim();
  const requestedTestIds = rawTestIdsParam
    ? new Set(
        rawTestIdsParam
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      )
    : null;

  // Helper: verifies a test actually carries a non-empty entered/computed clinical value
  const hasEffectiveResultValue = (rawVal: any): boolean => {
    if (rawVal === null || rawVal === undefined) return false;
    const trimmed = String(rawVal).trim();
    if (!trimmed) return false;
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          if (parsed._formType === 'CUSTOM_SIMPLE_FORM') {
            return hasEffectiveCustomSimpleFormResult(trimmed);
          }
          const meaningfulEntries = Object.entries(parsed).filter(([k, v]) => {
            if (k === '_formType' || k === 'formType' || k === 'version') return false;
            if (v === null || v === undefined) return false;
            if (typeof v === 'string') return v.trim() !== '';
            if (Array.isArray(v)) return v.length > 0;
            if (typeof v === 'object') {
              return Object.values(v).some((sub) => sub !== null && sub !== undefined && String(sub).trim() !== '');
            }
            return true;
          });
          return meaningfulEntries.length > 0;
        }
      } catch {
        // Non-JSON text wrapped in braces is treated as a regular value
      }
    }
    return true;
  };

  // Pre-compute derived values (HOMA-IR & Lipid Panel) against ALL sample tests BEFORE selective/empty filtering
  // so selecting only HOMA-IR or LDL for printing still preserves its calculated value.
  const preFilteredTests = (() => {
    const all = sample.tests || [];
    const homaSummary = computeHomaIrFromTestEntries(all as any[]);
    const matchCode = (st: any, codes: readonly string[]) =>
      codes.includes(String(st.test?.code || st.code || '').toUpperCase().trim());
    const matchId = (st: any, id: string) => st.testId === id || st.test?.id === id;
    const findLipid = (id: string, codes: readonly string[]) =>
      all.find((st: any) => matchId(st, id) || matchCode(st, codes));
    const numOf = (st: any) => {
      if (!st || st.resultValue === undefined || st.resultValue === null) return NaN;
      const s = toEnglishDigits(String(st.resultValue)).trim();
      return /^-?\d+(\.\d+)?$/.test(s) ? parseFloat(s) : NaN;
    };
    const tcSt = findLipid(LIPID_CATALOG_IDS.TC, ['CHOL', 'TC', 'CHOL-TOTAL']);
    const hdlSt = findLipid(LIPID_CATALOG_IDS.HDL, ['HDL', 'HDL-C', 'HDLC']);
    const tgSt = findLipid(LIPID_CATALOG_IDS.TG, ['TG', 'TRIG']);
    const lipidUnit = normalizeLipidUnit(
      tgSt?.test?.unit || tcSt?.test?.unit || hdlSt?.test?.unit || 'mg/dL'
    );
    const lipidPanel = (() => {
      const tc = tcSt ? numOf(tcSt) : NaN;
      const hdl = hdlSt ? numOf(hdlSt) : NaN;
      const tg = tgSt ? numOf(tgSt) : NaN;
      if (isNaN(tc) && isNaN(hdl) && isNaN(tg)) return null;
      try {
        return calculateLipidPanel(
          isNaN(tc) ? undefined : tc,
          isNaN(hdl) ? undefined : hdl,
          isNaN(tg) ? undefined : tg,
          lipidUnit,
          undefined
        );
      } catch {
        return null;
      }
    })();

    const sampleClinicalCtxForPrint = parseSampleClinicalContext(
      (sample as any).clinicalContextJson ?? (sample as any).clinicalContext
    );
    const derivedPrintMap = computeAllDerivedTests(
      all.map((st: any, idx: number) => ({
        ...st,
        key: String(st.id || st.testId || idx),
        value: st.resultValue,
        unit: st.unit || st.test?.unit || '',
      })),
      sample.patient
        ? {
            age: sample.patient.ageYears ?? sample.patient.age,
            ageYears: sample.patient.ageYears ?? sample.patient.age,
            ageMonths: sample.patient.ageMonths,
            ageDays: sample.patient.ageDays,
            birthDate: sample.patient.birthDate,
            gender: sample.patient.gender,
            targetDate: sample.createdAt,
            clinicalContext: sampleClinicalCtxForPrint,
          }
        : undefined
    );

    return all.map((st: any, idx: number) => {
      if (hasEffectiveResultValue(st.resultValue)) return st;
      const tid = String(st.testId || st.test?.id || '');
      const tcode = String(st.test?.code || st.code || '').toUpperCase();
      const tname = String(st.test?.name || st.name || '').toLowerCase();
      if (isHomaIrTest(st) && homaSummary.value !== null) {
        return { ...st, resultValue: homaSummary.formattedValue };
      }
      if (lipidPanel) {
        const isLdl = tid === LIPID_CATALOG_IDS.LDL || tcode === 'LDL' || tcode === 'LDL-C' || tcode === 'LDLC';
        const isVldl = tid === LIPID_CATALOG_IDS.VLDL || tcode === 'VLDL' || tcode === 'VLDL-C';
        const isLdlHdl = tid === LIPID_CATALOG_IDS.LDL_HDL_RATIO || tcode === 'LDL/HDL' || tcode === 'LDL_HDL_RATIO' || tname.includes('ldl/hdl');
        const isTcHdl = tid === LIPID_CATALOG_IDS.TC_HDL_RATIO || tcode === 'TC/HDL' || tcode === 'TC_HDL_RATIO' || tcode === 'CHOLRATIO' || tname.includes('tc/hdl') || tname.includes('cholesterol/hdl');
        if (isLdl && lipidPanel.ldl.value !== null) return { ...st, resultValue: String(lipidPanel.ldl.value) };
        if (isVldl && lipidPanel.vldl.value !== null) return { ...st, resultValue: String(lipidPanel.vldl.value) };
        if (isLdlHdl && lipidPanel.ldlHdlRatio.value !== null) return { ...st, resultValue: String(lipidPanel.ldlHdlRatio.value) };
        if (isTcHdl && lipidPanel.tcHdlRatio.value !== null) return { ...st, resultValue: String(lipidPanel.tcHdlRatio.value) };
      }
      const derivedFallback = derivedPrintMap.get(String(st.id || st.testId || idx));
      if (derivedFallback && derivedFallback.formattedValue && !derivedFallback.isInvalidPlaceholder) {
        return { ...st, resultValue: derivedFallback.formattedValue };
      }
      return st;
    });
  })();

  // Apply explicit user test selection (checkboxes) if provided via ?testIds=...
  const selectedSampleTests = requestedTestIds
    ? preFilteredTests.filter((t: any) => {
        const candidates = [t.id, t.testId, t.test?.id].filter(Boolean).map(String);
        return candidates.some((c) => requestedTestIds.has(c));
      })
    : preFilteredTests;

  const isCustomSimpleItem = (t: any): boolean =>
    Boolean(parseCustomSimpleFormResult(t?.resultValue) || resolveCustomSimpleFormForTest(t, settings));

  // Filter tests by requested section for completeness checking
  let targetTestsToCheck = selectedSampleTests;
  if (sectionParam === 'cbc' || sectionParam === 'fbc') {
    targetTestsToCheck = targetTestsToCheck.filter(isCbcTest);
  } else if (sectionParam === 'gue' || sectionParam === 'urine') {
    targetTestsToCheck = targetTestsToCheck.filter(isGueTest);
  } else if (sectionParam === 'gse' || sectionParam === 'stool') {
    targetTestsToCheck = targetTestsToCheck.filter(isGseTest);
  } else if (sectionParam === 'sfa' || sectionParam === 'semen') {
    targetTestsToCheck = targetTestsToCheck.filter(isSfaTest);
  } else if (sectionParam === 'amh') {
    targetTestsToCheck = targetTestsToCheck.filter(isAmhTest);
  } else if (sectionParam === 'bhcg' || sectionParam === 'hcg') {
    targetTestsToCheck = targetTestsToCheck.filter(isBhcgTest);
  } else if (sectionParam === 'culture' || sectionParam === 'microbiology') {
    targetTestsToCheck = targetTestsToCheck.filter(isCultureTest);
  } else if (sectionParam === 'custom_simple') {
    targetTestsToCheck = targetTestsToCheck.filter(isCustomSimpleItem);
  } else if (sectionParam === 'general' || sectionParam === 'chemistry') {
    targetTestsToCheck = targetTestsToCheck.filter((t: any) => isGeneralTest(t) && !isCustomSimpleItem(t));
  }

  // Clinical Safety Rule: NEVER print tests that have no entered result
  const completedTests = targetTestsToCheck.filter((t: any) => hasEffectiveResultValue(t.resultValue));
  const incompleteTests = targetTestsToCheck.filter((t: any) => !hasEffectiveResultValue(t.resultValue));

  const blockNoCompleted = completedTests.length === 0;
  const blockIncompletePrompt = !blockNoCompleted && incompleteTests.length > 0 && !allowForce && !requestedTestIds;

  if (blockNoCompleted || blockIncompletePrompt) {
    const patientName = escapeHtml(sample.patient?.name || 'مريض غير محدد');
    const pendingItems = incompleteTests.length > 0 ? incompleteTests : targetTestsToCheck;
    const incompleteListHtml = pendingItems.map((t: any) => `
      <li style="padding: 10px 14px; background: #ffffff; border: 1px solid #fed7aa; border-radius: 8px; margin-bottom: 8px; display: flex; justify-content: space-between; align-items: center;">
        <span style="font-weight: 800; color: #9a3412; font-size: 13px;">${escapeHtml(t.test?.name || t.test?.code || 'تحليل معلق')}</span>
        <span style="background: #ffedd5; color: #c2410c; padding: 3px 10px; border-radius: 6px; font-size: 11px; font-weight: 700;">قيد الانتظار (لم يُنجز)</span>
      </li>
    `).join('');

    const warningHtml = `
      <!DOCTYPE html>
      <html dir="rtl" lang="ar">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>تنبيه سريري: لا يمكن طباعة التقرير الطبي</title>
        <style>
          @font-face {
            font-family: 'Cairo';
            font-style: normal;
            font-weight: 400;
            font-display: swap;
            src: local('Cairo Regular'), local('Cairo'), url('/fonts/Cairo-Regular.ttf') format('truetype');
          }
          @font-face {
            font-family: 'Cairo';
            font-style: normal;
            font-weight: 700;
            font-display: swap;
            src: local('Cairo Bold'), local('Cairo-Bold'), url('/fonts/Cairo-Bold.ttf') format('truetype');
          }
          body {
            font-family: 'Cairo', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            background: #fff7ed;
            color: #7c2d12;
            display: flex;
            align-items: center;
            justify-content: center;
            min-height: 100vh;
            margin: 0;
            padding: 24px;
            box-sizing: border-box;
          }
          .warning-card {
            background: #ffffff;
            border: 2px solid #ea580c;
            border-radius: 18px;
            padding: 36px 28px;
            max-width: 580px;
            width: 100%;
            box-shadow: 0 20px 25px -5px rgba(234, 88, 12, 0.15), 0 8px 10px -6px rgba(234, 88, 12, 0.1);
            text-align: center;
          }
          .icon-badge {
            width: 72px;
            height: 72px;
            background: #ffedd5;
            border: 2px solid #ea580c;
            border-radius: 50%;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            font-size: 38px;
            margin-bottom: 18px;
          }
          h1 {
            font-size: 20px;
            font-weight: 900;
            color: #9a3412;
            margin: 0 0 8px 0;
          }
          .sub-badge {
            background: #f1f5f9;
            color: #334155;
            padding: 6px 14px;
            border-radius: 8px;
            font-size: 12.5px;
            font-weight: 700;
            display: inline-block;
            margin-bottom: 18px;
          }
          p {
            font-size: 13.5px;
            color: #431407;
            line-height: 1.7;
            margin: 0 0 18px 0;
          }
          .tests-box {
            background: #fffaf5;
            border: 1px dashed #fdba74;
            border-radius: 12px;
            padding: 16px;
            margin-bottom: 22px;
            text-align: right;
          }
          .tests-box-title {
            font-size: 13px;
            font-weight: 800;
            color: #9a3412;
            margin-bottom: 10px;
            display: block;
          }
          ul {
            list-style: none;
            padding: 0;
            margin: 0;
            max-height: 200px;
            overflow-y: auto;
          }
          .btn-return {
            display: inline-block;
            background: #ea580c;
            color: #ffffff;
            padding: 12px 28px;
            border-radius: 10px;
            text-decoration: none;
            font-weight: 800;
            font-size: 13.5px;
            box-shadow: 0 4px 12px rgba(234, 88, 12, 0.3);
            transition: transform 0.15s, background 0.15s;
          }
          .btn-return:hover {
            background: #c2410c;
            transform: translateY(-1px);
          }
          @media print {
            body { display: none !important; }
          }
        </style>
      </head>
      <body>
        <div class="warning-card">
          <div class="icon-badge">⚠️</div>
          <h1>${blockNoCompleted ? 'لا يمكن طباعة التقرير بدون إدخال نتائج' : 'تنبيه: توجد فحوصات لم تكتمل نتيجتها'}</h1>
          <div class="sub-badge">
            عينة رقم #${sample.sampleNumber} • المريض: ${patientName}
          </div>
          <p>
            ${
              blockNoCompleted
                ? 'لا يمكن طباعة أي فحص بدون إدخال نتيجته. يرجى إدخال نتيجة لفحص واحد على الأقل من الفحوصات المحددة ثم إعادة المحاولة.'
                : 'توجد فحوصات مطلوبة ضمن هذه العينة <strong>لم يتم إدخال نتائجها بعد</strong>. يمكنك إكمالها أولاً أو طباعة الفحوصات المكتملة فقط (تُستبعد الفحوصات الفارغة تلقائياً).'
            }
          </p>
          ${
            pendingItems.length > 0
              ? `<div class="tests-box">
            <span class="tests-box-title">
              📋 الفحوصات التي لم تُدخل نتائجها (${pendingItems.length}):
            </span>
            <ul>
              ${incompleteListHtml}
            </ul>
          </div>`
              : ''
          }
          <div style="display: flex; gap: 10px; justify-content: center; flex-wrap: wrap; margin-top: 14px;">
            ${
              !blockNoCompleted
                ? `<a href="/api/samples/${sample.id}/print?force=true&autoprint=true" style="display: inline-block; background: #0284c7; color: #ffffff; padding: 12px 22px; border-radius: 10px; text-decoration: none; font-weight: 800; font-size: 13.5px; box-shadow: 0 4px 12px rgba(2, 132, 199, 0.3);">
              🖨️ طباعة الفحوصات المكتملة فقط (${completedTests.length})
            </a>`
                : ''
            }
            <a href="/patients?sampleId=${sample.id}" class="btn-return">
              العودة لإدخال النتائج 🔬
            </a>
          </div>
        </div>
      </body>
      </html>
    `;

    return new Response(warningHtml, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Report-Blocked': blockNoCompleted ? 'no_completed_results' : 'incomplete_tests',
        'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:",
      },
    });
  }

  // Strictly restrict rendered report to selected tests that actually have an entered/calculated result
  sample.tests = completedTests;

  // Attach real analyzer CBC histograms from SQLite or archived year DB (never fabricate normal curves when absent)
  try {
    const cbcHistograms = archivedLookup
      ? archivedLookup.histogram
      : await getSampleCbcHistogramsSql(rawSample.id);
    if (cbcHistograms) {
      (sample as any).cbcHistograms = cbcHistograms;
    }
  } catch {}

  const patient = sample.patient || { name: 'Patient', age: '-', gender: 'MALE' };
  let referringDocName = '';
  const pRefDocId = sample.patient?.referringDoctorId;
  if (pRefDocId) {
    referringDocName = sample.patient?.referringDoctor?.name || (await findDoctorSql(pRefDocId))?.name || '';
  }
  if (!referringDocName && (sample as any).referringDoctorName) {
    referringDocName = (sample as any).referringDoctorName;
  } else if (!referringDocName && (patient as any).referringDoctorName) {
    referringDocName = (patient as any).referringDoctorName;
  } else if (!referringDocName && (sample as any).referringDoctor?.name) {
    referringDocName = (sample as any).referringDoctor.name;
  } else if (!referringDocName && sample.doctor?.name && !sample.doctor.name.includes('بدون تحويل')) {
    referringDocName = sample.doctor.name;
  } else if (!referringDocName && sample.doctorId) {
    const d = await findDoctorSql(sample.doctorId);
    if (d && !d.name.includes('بدون تحويل')) referringDocName = d.name;
  }
  const companyName = (sample as any).companyName || (patient as any).companyName || '';
  const doctor = { name: referringDocName || 'Self / Direct' };
  // Batch 7B (AUD-31): Honor frozen patient demographic snapshots captured at first print / verification
  const frozenAgeSnapshot =
    typeof (sample as any).patientAgeSnapshot === 'string' && (sample as any).patientAgeSnapshot.trim()
      ? String((sample as any).patientAgeSnapshot).trim()
      : '';
  const frozenGenderSnapshot =
    typeof (sample as any).patientGenderSnapshot === 'string' && (sample as any).patientGenderSnapshot.trim()
      ? String((sample as any).patientGenderSnapshot).trim().toUpperCase()
      : '';
  const effectiveGender = frozenGenderSnapshot || patient.gender;
  const clinicalAge =
    frozenAgeSnapshot ||
    formatClinicalAge(
      {
        birthDate: patient.birthDate,
        age: patient.age,
        ageMonths: (patient as any).ageMonths,
        ageDays: (patient as any).ageDays,
      },
      sample.createdAt
    );
  const effectivePatientForReport = {
    ...patient,
    gender: effectiveGender,
  };
  const reportVersionNum = Number((sample as any).reportVersion || 1);
  const lastAmendmentReason =
    typeof (sample as any).lastAmendmentReason === 'string' ? (sample as any).lastAmendmentReason : '';
  const latestAmendmentCreatedAt =
    Array.isArray((sample as any).amendments) && (sample as any).amendments.length > 0
      ? String((sample as any).amendments[0]?.createdAt || '')
      : '';

  const templateParam = searchParams.get('template');
  const headerStyleParam = searchParams.get('headerStyle');
  const paperSizeParam = searchParams.get('paperSize')?.toUpperCase();
  const paperSize: 'A4' | 'A5' = (paperSizeParam === 'A5' || paperSizeParam === 'A4')
    ? paperSizeParam
    : (settings.paperSize === 'A5' ? 'A5' : 'A4');
  const isA5 = paperSize === 'A5';
  const activeHeaderStyle = headerStyleParam || settings.headerStyle;
  const cbcLayoutParam = searchParams.get('cbcLayout') || searchParams.get('cbcTemplate') || settings.cbcLayoutTemplate || 'CLASSIC_5PART';
  const rawTemplate = templateParam || (activeHeaderStyle ? HEADER_STYLE_TO_TEMPLATE_MAP[activeHeaderStyle] : null) || settings.reportTemplate || 'CLASSIC';
  const remappedStyle = TEMPLATE_TO_HEADER_STYLE_MAP[rawTemplate];
  const template = templateParam
    ? (remappedStyle && HEADER_STYLE_TO_TEMPLATE_MAP[remappedStyle] ? HEADER_STYLE_TO_TEMPLATE_MAP[remappedStyle] : rawTemplate)
    : (activeHeaderStyle && HEADER_STYLE_TO_TEMPLATE_MAP[activeHeaderStyle]) || (remappedStyle && HEADER_STYLE_TO_TEMPLATE_MAP[remappedStyle]) || rawTemplate;
  if (activeHeaderStyle) {
    settings.headerStyle = activeHeaderStyle;
  }

  const safeLetterheadUrl = sanitizeCssUrl(settings.customLetterheadUrl);
  const hasLetterheadBg = Boolean(settings.useLetterheadBackground && safeLetterheadUrl);
  const isPreprinted = Boolean(
    !hasLetterheadBg && (
      settings.headerMode === 'PREPRINTED' ||
      (!settings.headerMode && settings.letterheadMode === 'PREPRINTED') ||
      template === 'PREPRINTED_STATIONERY'
    )
  );
  const a5Eff = resolveEffectiveA5AppearanceSettings(settings, paperSize);
  const defaultTop = (isPreprinted || hasLetterheadBg) ? 35 : 15;
  const defaultBottom = (isPreprinted || hasLetterheadBg) ? 25 : 15;
  const rawTop = a5Eff.topMarginMm ?? settings.topMarginMm ?? defaultTop;
  const rawBottom = a5Eff.bottomMarginMm ?? settings.bottomMarginMm ?? defaultBottom;
  const rawLeft = a5Eff.leftMarginMm ?? settings.leftMarginMm ?? 12;
  const rawRight = a5Eff.rightMarginMm ?? settings.rightMarginMm ?? 12;

  const topMm = clampMargin(rawTop, 0, 100, defaultTop);
  const bottomMm = clampMargin(rawBottom, 0, 100, defaultBottom);
  const leftMm = clampMargin(rawLeft, 0, 50, 12);
  const rightMm = clampMargin(rawRight, 0, 50, 12);
  const primaryCol = sanitizeCssColor(settings.primaryColor, '#0284c7');
  const qrEnabled = settings.enableQrCode !== false;
  const qrPosition = settings.qrCodePosition || 'HEADER';
  const showBarcode = settings.showBarcode !== false;
  const barcodePosition = String(settings.barcodePosition || 'HEADER').toUpperCase();

  // Advanced Sheet & Element Visibility Settings
  const showLabName = settings.showLabName !== false;
  const labNameFontSize = a5Eff.labNameFontSize ?? settings.labNameFontSize ?? 20;
  const labNameColor = sanitizeCssColor(settings.labNameColor, primaryCol);
  const labNameAlignment = settings.labNameAlignment || 'RIGHT';
  const labNameStyle = settings.labNameStyle || 'DEFAULT';
  const showLabSubtitle = settings.showLabSubtitle !== false;
  const showContactInfo = settings.showContactInfo !== false;
  const showDoctorInfo = settings.showDoctorInfo !== false;
  const showPatientBox = settings.showPatientBox !== false;
  const showReportBorder = settings.showReportBorder !== false;
  const showFooter = settings.showFooter !== false;
  const showFooterSignature = settings.showFooterSignature !== false;

  // Watermark settings resolved via unified renderReportWatermarkLayer / getReportWatermarkCss helpers

  // Typography Settings (Unified 14 Offline Fonts + Independent Header Brand Font)
  const fontSize = settings.fontSize || 'MEDIUM';
  const { fontFacesCss, bodyFontCss: fontFamilyCss, headerFontCss } = buildUnifiedFontSystemCss(settings);

  let bodyFontSize = '12.5px';
  let tableFontSize = '12px';
  let tableCellPadding = '7px 10px';
  if (fontSize === 'SMALL') {
    bodyFontSize = '11px';
    tableFontSize = '10.5px';
    tableCellPadding = '5px 8px';
  } else if (fontSize === 'LARGE') {
    bodyFontSize = '14px';
    tableFontSize = '13.5px';
    tableCellPadding = '9px 12px';
  }

  // Two-Tab Form Design System Settings (strictly sanitized before CSS interpolation)
  const formBgColor = sanitizeCssColor(settings.formBgColor, '#ffffff');
  const headerBgColor = sanitizeCssColor(settings.headerBgColor, primaryCol);
  const headerTextColor = sanitizeCssColor(settings.headerTextColor, '#ffffff');
  const textColor = sanitizeCssColor(settings.textColor, '#0f172a');
  const borderColor = sanitizeCssColor(
    settings.borderColor,
    template === 'BLACK_WHITE' ? '#000000' : '#e2e8f0'
  );

  const testNameFontSize = settings.testNameFontSize || (fontSize === 'SMALL' ? 10.5 : fontSize === 'LARGE' ? 13.5 : 12);
  const resultValueFontSize = settings.resultValueFontSize || (fontSize === 'SMALL' ? 10.5 : fontSize === 'LARGE' ? 13.5 : 12);
  const unitFontSize = settings.unitFontSize || (fontSize === 'SMALL' ? 9.5 : fontSize === 'LARGE' ? 12 : 11);
  const refRangeFontSize = settings.refRangeFontSize || (fontSize === 'SMALL' ? 9.5 : fontSize === 'LARGE' ? 12 : 11);
  const specialFormFontSize = Number(searchParams.get('specialFormFontSize')) || Number(settings.specialFormFontSize) || Number(settings.print_special_form_font_size) || 13;

  const testNameFontWeight = settings.testNameFontWeight || 'bold';
  const resultValueFontWeight = settings.resultValueFontWeight || 'normal';

  const rawTableColumns = (settings.tableColumns && Array.isArray(settings.tableColumns) && settings.tableColumns.length > 0)
    ? settings.tableColumns
    : [
        { id: 'testName', label: 'INVESTIGATION', visible: true, align: 'left' },
        { id: 'result', label: 'RESULT', visible: true, align: 'left' },
        { id: 'unit', label: 'UNIT', visible: true, align: 'left' },
        { id: 'refRange', label: 'REFERENCE RANGE', visible: true, align: 'left' },
        { id: 'notes', label: 'NOTES', visible: false, align: 'left' },
      ];

  const visibleColumns = rawTableColumns
    .filter((c: any) => c.visible !== false)
    .map((c: any) => ({
      ...c,
      label: String(c.label || '')
        .replace(/\s*\([^)]*[\u0600-\u06FF][^)]*\)/g, '')
        .trim() || String(c.id || '').toUpperCase(),
    }));
  const groupByCategory = settings.groupByCategory !== false;
  const tableRowBorders = settings.tableRowBorders !== false;
  const tableZebraStriping = settings.tableZebraStriping === true || (settings as any).tableStyle === 'zebra';
  const tableRowSpacing =
    (settings as any).tableStyle === 'compact'
      ? 'COMPACT'
      : (settings.tableRowSpacing || 'COMFORTABLE');

  let customCellPadding = tableCellPadding;
  if (tableRowSpacing === 'COMPACT') {
    customCellPadding = '4px 8px';
  } else if (tableRowSpacing === 'RELAXED') {
    customCellPadding = '11px 14px';
  }

  const rawBase = settings.serverBaseUrl?.trim();
  const baseDomain = rawBase || `http://127.0.0.1:8080`;
  const cleanBase = baseDomain.replace(/\/+$/, '');
  const verifyToken = sample?.id ? computeSampleVerifyToken(String(sample.id), sample.createdAt) : '';
  const verifyUrl = buildReportQrPayload({
    mode: settings.qrCodeMode,
    sample,
    patient,
    tests: sample.tests,
    settings,
    baseUrl: cleanBase,
    verifyToken,
  });
  const qrSvg = generateRealQrSvg(verifyUrl, 64, (settings as any).printColorMode === 'BW_ARROWS' ? '#000000' : primaryCol);

  // Unified Watermark + Architectural Edge-Art Layer Helper (shared with preview and blank print)
  const renderWatermark = () =>
    renderReportWatermarkLayer(
      { ...settings, reportTemplate: template, headerStyle: activeHeaderStyle || settings.headerStyle },
      paperSize
    );

  // Shared Helper: Unified Footer (100% legacy-preserving + Atelier Pro bottom Contact & Owner cards)
  const renderFooter = (fText: string, lName: string) => {
    const sups = resolveLabSupervisors(settings);
    const escapedSups = sups.map((x) => ({
      name: escapeHtml(x.name),
      title: escapeHtml(x.title),
    }));
    return renderUnifiedReportFooter({
      settings,
      template,
      paperSize,
      isPreprinted,
      showFooter,
      showFooterSignature,
      showLabName,
      showContactInfo,
      showDoctorInfo,
      qrEnabled,
      qrPosition,
      showBarcode,
      barcodePosition,
      sampleNumber: String(sample.sampleNumber || `LAB-${new Date().getFullYear()}-001`),
      qrSvgHtml: qrSvg,
      primaryCol,
      borderColor,
      safeFooter: fText,
      safeLabName: lName,
      safeAddress: escapeHtml(settings.address),
      safePhone: escapeHtml(settings.phone),
      supervisors: escapedSups,
      safeDocName: escapedSups.length > 0 ? escapedSups[0].name : escapeHtml(settings.doctorName || ''),
      safeDocTitle: escapedSups.length > 0 ? escapedSups[0].title : escapeHtml(settings.doctorTitle || ''),
    });
  };

  // ---------------------------------------------------------------
  // Template CSS Styling Variations
  // ---------------------------------------------------------------
  let templateCss = '';
  let containerClass = isA5 ? 'report-card paper-a5' : 'report-card';

  if (template === 'INDIAN_DUAL_WING' || template === 'DR_LAL_CLINICAL') {
    templateCss = `
      .report-card { border: 1px solid #cbd5e1; border-top: 5px solid #005691; border-radius: 4px; }
      .header-border { border-bottom: 2.5px solid #0f172a !important; }
      .table-header { background: #005691 !important; color: #ffffff !important; font-weight: 700; }
    `;
  } else if (template === 'BAGHDAD_ROYAL_DUAL') {
    templateCss = `
      .report-card { border: 2px solid #1e3a8a; border-top: 6px solid #b45309; border-radius: 8px; box-shadow: 0 4px 15px rgba(30,58,138,0.08); }
      .header-border { border-bottom: 2px solid #b45309 !important; }
      .table-header { background: #1e3a8a !important; color: #ffffff !important; }
    `;
  } else if (template === 'ACADEMIC_HOSPITAL') {
    templateCss = `
      .report-card { border: 2px solid #0f172a; border-radius: 4px; box-shadow: none !important; }
      .header-border { border-bottom: 3px double #0f172a !important; }
      .table-header { background: #0f172a !important; color: #ffffff !important; }
    `;
  } else if (template === 'MAYO_EXECUTIVE') {
    templateCss = `
      .report-card { border: 1px solid #cbd5e1; border-top: 4px solid #0284c7; border-radius: 6px; }
      .header-border { border-bottom: 2px solid #1e3a8a !important; }
      .table-header { background: #0284c7 !important; color: #ffffff !important; }
    `;
  } else if (template === 'METROPOLIS_TEAL') {
    templateCss = `
      .report-card { border: 1px solid #14b8a6; border-radius: 12px; }
      .header-border { border-bottom: 3px solid #0f766e !important; }
      .table-header { background: linear-gradient(90deg, #0f766e, #14b8a6) !important; color: #ffffff !important; }
    `;
  } else if (template === 'REGAL_GOLD_FRAME') {
    templateCss = `
      .report-card { border: 2px solid #0f172a; border-top: 6px solid #d97706; border-radius: 6px; box-shadow: 0 4px 15px rgba(0,0,0,0.06); }
      .header-border { border-bottom: 2px solid #d97706 !important; }
      .table-header { background: #0f172a !important; color: #fbbf24 !important; }
    `;
  } else if (template === 'MINIMAL_PURE_LINE') {
    templateCss = `
      .report-card { border: 1.5px solid #000000; border-radius: 0px; box-shadow: none !important; }
      .header-border { border-bottom: 1.5px solid #000000 !important; }
      .table-header { background: #000000 !important; color: #ffffff !important; }
    `;
  } else if (template === 'COMPACT_MICRO_STRIP') {
    templateCss = `
      .report-card { border: 1px solid #94a3b8; font-size: 11px !important; }
      .header-border { border-bottom: 2px solid #475569 !important; }
      .table-header { background: #334155 !important; color: #ffffff !important; }
    `;
  } else if (template === 'CLASSIC' || template === 'ROYAL_CLASSIC') {
    templateCss = `
      .report-card { border: 2px solid #1e3a8a; border-radius: 8px; }
      .header-border { border-bottom: 3px solid #1e3a8a !important; }
      .table-header { background: #1e3a8a !important; }
    `;
  } else if (template === 'MODERN' || template === 'CLINICAL_FRAME') {
    templateCss = `
      .report-card { border: 1px solid #38bdf8; border-radius: 16px; background: linear-gradient(180deg, #f0f9ff 0%, #ffffff 15%); }
      .header-border { border-bottom: 3px solid #0284c7 !important; }
      .table-header { background: linear-gradient(90deg, #0284c7, #0ea5e9) !important; }
    `;
  } else if (template === 'EXECUTIVE' || template === 'EXECUTIVE_LUXURY') {
    templateCss = `
      .report-card { border: 1px solid #d97706; border-top: 5px solid #b45309; border-radius: 4px; box-shadow: 0 4px 15px rgba(180,83,9,0.06); }
      .header-border { border-bottom: 2px solid #b45309 !important; }
      .table-header { background: #78350f !important; }
    `;
  } else if (template === 'COMPACT' || template === 'COMPACT_GRID') {
    templateCss = `
      .report-card { border: 1px solid #94a3b8; font-size: 11px !important; }
      .header-border { border-bottom: 2px solid #475569 !important; padding-bottom: 8px !important; margin-bottom: 10px !important; }
      .table-header { background: #334155 !important; }
      table td, table th { padding: 6px 8px !important; }
    `;
  } else if (template === 'SPECIALIZED' || template === 'MULTI_SECTION') {
    templateCss = `
      .report-card { border: 1.5px solid #0d9488; border-radius: 12px; }
      .header-border { border-bottom: 3px solid #0d9488 !important; }
      .table-header { background: #0f766e !important; }
    `;
  } else if (template === 'BLACK_WHITE' || template === 'MONOCHROME_LASER') {
    templateCss = `
      .report-card { border: 2px solid #000000; border-radius: 0px; background: #ffffff !important; box-shadow: none !important; }
      .header-border { border-bottom: 2px solid #000000 !important; }
      .table-header { background: #000000 !important; color: #ffffff !important; }
      .modern-header-banner { background: #000000 !important; color: #ffffff !important; border-radius: 0px !important; }
      table th { background: #000000 !important; color: #ffffff !important; border: 1px solid #000000 !important; }
      table td { border-bottom: 1px solid #000000 !important; color: #000000 !important; }
    `;
  } else if (template === 'AZURE_WAVE') {
    templateCss = `
      .report-card { border: 1.5px solid #0284c7; border-radius: 12px; }
      .header-border { border-bottom: 2.5px solid #0284c7 !important; }
      .table-header { background: linear-gradient(90deg, #0f172a, #0284c7) !important; color: #ffffff !important; }
    `;
  } else if (template === 'EMERALD_WAVE') {
    templateCss = `
      .report-card { border: 1.5px solid #10b981; border-radius: 12px; }
      .header-border { border-bottom: 2.5px solid #10b981 !important; }
      .table-header { background: linear-gradient(90deg, #064e3b, #059669) !important; color: #ffffff !important; }
    `;
  } else if (template === 'INDIGO_WAVE') {
    templateCss = `
      .report-card { border: 1.5px solid #7c3aed; border-radius: 12px; }
      .header-border { border-bottom: 2.5px solid #7c3aed !important; }
      .table-header { background: linear-gradient(90deg, #1e1b4b, #7c3aed) !important; color: #ffffff !important; }
    `;
  } else if (template === 'CBC_DIAGNOSTIC') {
    templateCss = `
      .report-card { border: 1.5px solid #dc2626; border-radius: 10px; }
      .header-border { border-bottom: 2.5px solid #dc2626 !important; }
      .table-header { background: linear-gradient(90deg, #991b1b, #dc2626) !important; color: #ffffff !important; }
    `;
  } else if (template === 'MINIMAL_CLEAN') {
    templateCss = `
      .report-card { border: 1px solid #e2e8f0; border-radius: 6px; box-shadow: none; }
      .header-border { border-bottom: 1px solid #cbd5e1 !important; }
      .table-header { background: #f8fafc !important; color: #334155 !important; border-bottom: 2px solid #cbd5e1 !important; }
    `;
  } else if (template === 'GLASS_CAPSULE') {
    templateCss = `
      .report-card { border: 2px solid #0284c7; border-radius: 14px; box-shadow: 0 4px 20px rgba(2,132,199,0.08); background: #ffffff !important; }
      .header-border { border-bottom: 2px solid #0284c7 !important; }
      .table-header { background: linear-gradient(90deg, #0284c7, #06b6d4) !important; color: #ffffff !important; border-radius: 6px; }
    `;
  } else if (template === 'SMART_DIGITAL') {
    templateCss = `
      .report-card { border: 2px solid #0284c7; border-top: 6px solid #06b6d4; border-radius: 10px; }
      .header-border { border-bottom: 2px solid #06b6d4 !important; }
      .table-header { background: #0f172a !important; color: #06b6d4 !important; }
    `;
  } else if (template === 'MULTI_ACCREDITED') {
    templateCss = `
      .report-card { border: 2px solid #1e3a8a; border-top: 6px solid #0284c7; border-radius: 8px; }
      .header-border { border-bottom: 2px solid #0284c7 !important; }
      .table-header { background: #1e3a8a !important; color: #ffffff !important; }
    `;
  } else if (template === 'BAUHAUS_GRID') {
    templateCss = `
      .report-card { border: 2.5px solid #0f172a; border-radius: 0px; box-shadow: none !important; }
      .header-border { border-bottom: 2.5px solid #0f172a !important; }
      .table-header { background: #0f172a !important; color: #ffffff !important; }
    `;
  } else if (template === 'VERTICAL_SPINE') {
    templateCss = `
      .report-card { border: 1.5px solid #cbd5e1; border-left: 8px solid #0284c7 !important; border-radius: 4px; }
      .header-border { border-bottom: 2px solid #0284c7 !important; }
      .table-header { background: #0f172a !important; color: #ffffff !important; }
    `;
  } else if (template === 'NAVY_GOLD_PRESTIGE') {
    templateCss = `
      .report-card { border: 1.5px solid #0b132b; border-top: 4px solid #d97706; border-radius: 8px; }
      .header-border { border-bottom: 2px solid #d97706 !important; }
      .table-header { background: #0b132b !important; color: #fde68a !important; }
    `;
  } else if (template === 'COMPACT_COLORFUL_A5') {
    const secCol = sanitizeCssColor(settings.secondaryColor, '#06b6d4');
    templateCss = `
      .report-card { border: 1px solid ${primaryCol}50; border-radius: 8px; }
      .table-header { background: linear-gradient(90deg, ${primaryCol}, ${secCol}) !important; color: #ffffff !important; }
      table td, table th { padding: 5px 7px !important; }
    `;
  } else if (isModernCuratedTemplate(template)) {
    const secCol = sanitizeCssColor(settings.secondaryColor, '#06b6d4');
    templateCss = `
      .report-card { border: 1.5px solid ${primaryCol}40; border-radius: 12px; }
      .header-border { border-bottom: 2px solid ${primaryCol} !important; }
      .table-header { background: linear-gradient(90deg, ${primaryCol}, ${secCol}) !important; color: #ffffff !important; }
    `;
  }

  // Apply Unified Form Design System Overrides (byte-for-byte parity with Preview & Blank Print)
  templateCss += buildUnifiedTemplateThemeCss({
    settings,
    template,
    paperSize,
    topMm,
    rightMm,
    bottomMm,
    leftMm,
    primaryCol,
    formBgColor,
    headerBgColor,
    headerTextColor,
    textColor,
    borderColor,
    showReportBorder,
    hasLetterheadBg,
    safeLetterheadUrl,
    bodyFontSize,
    tableFontSize,
    tableCellPadding,
  });

  const safePatientName = escapeHtml(patient.name);
  const safeDoctorName = escapeHtml(doctor.name);
  const safeLabName = escapeHtml(settings.labName);
  const safeLabSubtitle = escapeHtml(settings.labSubtitle);
  const safeAddress = escapeHtml(settings.address);
  const safePhone = escapeHtml(settings.phone);
  const resolvedSupervisors = resolveLabSupervisors(settings);
  const safeSupervisors = resolvedSupervisors.map((s) => ({
    name: escapeHtml(s.name),
    title: escapeHtml(s.title),
  }));
  const safeDocTitle = resolvedSupervisors.length > 0 ? escapeHtml(resolvedSupervisors[0].title) : escapeHtml(settings.doctorTitle || '');
  const safeDocName = resolvedSupervisors.length > 0 ? escapeHtml(resolvedSupervisors[0].name) : escapeHtml(settings.doctorName || '');
  const safeLicense = sanitizeReportLicense(settings.labLicense || settings.doctorLicense);
  const safeFooter = escapeHtml(settings.reportFooter);

  // Ephemeral print-time date override (display only; sample.createdAt remains immutable for billing, QR verifyToken, Delta Check, and age/range calculations)
  const reportDateOverride = parseReportDateOverride(
    preCheckParams.get('reportDate'),
    sample.createdAt
  );
  const effectiveDisplayReportDate = reportDateOverride
    ? reportDateOverride.localDateTime
    : sample.createdAt;
  const originalSampleDateLocal = toDateTimeLocalInputValue(sample.createdAt);

  const renderedPages = renderPrintBodyPages({
    sample,
    store: {
      samples: priorResult.samples || [],
      specialties: specialties || [],
      testGroups: testGroups || [],
    },
    settings: { ...settings, topMarginMm: topMm, bottomMarginMm: bottomMm, leftMarginMm: leftMm, rightMarginMm: rightMm },
    paperSize,
    sectionParam,
    cbcLayout: cbcLayoutParam,
    template,
    primaryCol,
    textColor,
    borderColor,
    headerBgColor,
    headerTextColor,
    testNameFontSize,
    resultValueFontSize,
    unitFontSize,
    refRangeFontSize,
    reportTitleFontSize: Number(settings.reportTitleFontSize) || undefined,
    specialFormFontSize,
    testNameFontWeight,
    resultValueFontWeight,
    customCellPadding,
    tableRowBorders,
    tableZebraStriping,
    visibleColumns,
    groupByCategory,
    isSingleMode,
    containerClass,
    renderWatermark,
    renderFooter,
    safePatientName,
    safeDoctorName,
    safeLabName,
    safeFooter,
    clinicalAge,
    patient: effectivePatientForReport,
    doctor,
    headerParams: {
      settings: { ...settings, sampleNumber: sample.sampleNumber, topMarginMm: topMm, bottomMarginMm: bottomMm },
      safeLabName,
      safeLabSubtitle,
      safeAddress,
      safePhone,
      safeDocName,
      safeDocTitle,
      supervisors: safeSupervisors,
      safeLicense,
      isPreprinted,
      showLabName,
      labNameFontSize,
      labNameColor,
      labNameAlignment,
      labNameStyle,
      showLabSubtitle,
      showContactInfo,
      showDoctorInfo,
      qrEnabled,
      qrPosition,
      showBarcode,
      barcodePosition,
      sampleNumber: sample.sampleNumber,
      template,
      headerStyle: activeHeaderStyle,
      primaryCol,
      verifyUrl,
      paperSize,
    },
    patientBoxParams: {
      showPatientBox,
      safePatientName,
      safeDoctorName,
      companyName,
      clinicalAge,
      gender: effectiveGender,
      sampleNumber: sample.sampleNumber,
      primaryCol,
      createdAt: effectiveDisplayReportDate,
      settings: { ...settings, showBarcode, barcodePosition },
      paperSize,
      reportVersion: reportVersionNum,
      lastAmendmentReason,
      amendedAt: latestAmendmentCreatedAt || null,
    },
    displayReportDate: effectiveDisplayReportDate,
  });


  const effectiveTopMm = topMm;
  const effectiveBottomMm = bottomMm;
  const effectiveLeftMm = leftMm;
  const effectiveRightMm = rightMm;
  const cspNonce = crypto.randomBytes(16).toString('base64');

  const html = `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="UTF-8">
  <meta name="labryo-original-sample-date" content="${escapeHtml(originalSampleDateLocal)}">
  <title>Medical Report #${sample.sampleNumber} - ${safePatientName}</title>
  <style>
    /* Offline Bundled Local Fonts (14 families served from /fonts/*.woff2) */
    ${fontFacesCss}

    @page { 
      size: ${paperSize} portrait; 
      margin: 0; 
    }
    * { 
      box-sizing: border-box; 
      -webkit-print-color-adjust: exact !important; 
      print-color-adjust: exact !important; 
      color-adjust: exact !important; 
    }
    body {
      font-family: ${fontFamilyCss};
      font-size: ${bodyFontSize};
      direction: ltr;
      text-align: left;
      margin: 0;
      padding: 0;
      color: #0f172a;
      background: #f1f5f9;
      line-height: 1.4;
      -webkit-print-color-adjust: exact !important; 
      print-color-adjust: exact !important; 
      color-adjust: exact !important; 
    }
    table td, table th {
      font-size: ${tableFontSize};
      padding: ${tableCellPadding};
    }
    .report-card, .report-card * {
      font-family: ${fontFamilyCss} !important;
    }
    ${buildHeaderBrandFontRuleCss(headerFontCss)}
    .report-card {
      width: ${isA5 ? '148mm' : '210mm'};
      max-width: 100%;
      min-height: ${isA5 ? '208mm' : '296mm'};
      margin: 0 auto 24px auto;
      padding: ${effectiveTopMm}mm ${effectiveRightMm}mm ${effectiveBottomMm}mm ${effectiveLeftMm}mm !important;
      position: relative;
      background: ${formBgColor};
      ${hasLetterheadBg ? `
        background-image: url('${escapeHtml(safeLetterheadUrl)}') !important;
        background-size: 100% 100% !important;
        background-repeat: no-repeat !important;
        background-position: center top !important;
      ` : ''}
      box-shadow: ${showReportBorder && !hasLetterheadBg ? '0 4px 15px rgba(0,0,0,0.05)' : 'none'};
      border-radius: ${showReportBorder && !hasLetterheadBg ? '8px' : '0'};
      overflow: visible;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      box-sizing: border-box;
      ${!showReportBorder || hasLetterheadBg ? 'border: none !important;' : ''}
    }
    .report-main-content {
      flex: 1 0 auto;
      display: flex;
      flex-direction: column;
      position: relative;
      z-index: 1;
    }
    .report-footer-pinned {
      margin-top: auto;
      flex-shrink: 0;
      position: relative;
      z-index: 1;
    }
    .page-break {
      page-break-before: always;
      break-before: page;
    }
    ${getReportWatermarkCss(settings, paperSize)}
    table, .header-border {
      position: relative;
      z-index: 1;
    }
    .print-btn-bar {
      max-width: 820px;
      margin: 0 auto 16px auto;
      display: flex;
      justify-content: flex-end;
      gap: 10px;
      padding: 10px 0;
    }
    .btn-print {
      background: #0284c7;
      color: #fff;
      border: none;
      padding: 10px 20px;
      font-size: 14px;
      font-weight: 700;
      border-radius: 8px;
      cursor: pointer;
      box-shadow: 0 2px 8px rgba(2,132,199,0.3);
    }
    :root, .report-card {
      --print-header-bg: ${headerBgColor};
      --print-header-text: ${headerTextColor};
    }
    ${templateCss}
    ${getA5CompactHeaderCss()}
    .report-card.paper-a5 .cbc-a5-sheet > div {
      margin-bottom: 3px;
    }
    .report-card .report-main-content:has(.hvs-compact-sheet) .patient-meta-box {
      margin-bottom: ${isA5 ? '5px' : '8px'} !important;
    }
    .report-card .report-main-content:has(.hvs-compact-sheet) .patient-meta-box td:nth-child(odd) {
      font-size: ${isA5 ? '9.5px' : '11.5px'} !important;
      font-weight: 700 !important;
      color: #1e293b !important;
    }
    .report-card .report-main-content:has(.hvs-compact-sheet) .patient-meta-box td:nth-child(even) {
      font-size: ${isA5 ? '10.5px' : '13px'} !important;
      font-weight: 800 !important;
    }
    .report-card .report-main-content:has(.hvs-compact-sheet) .patient-meta-box strong {
      font-size: ${isA5 ? '10.5px' : '13px'} !important;
      font-weight: 800 !important;
    }
    .report-card .hvs-compact-sheet table {
      table-layout: fixed !important;
    }
    @media print {
      @page {
        size: ${paperSize} portrait;
        margin: 0;
      }
      * {
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
        color-adjust: exact !important;
      }
      body { 
        padding: 0; 
        margin: 0; 
        background: transparent !important; 
        -webkit-print-color-adjust: exact !important; 
        print-color-adjust: exact !important; 
        color-adjust: exact !important; 
      }
      .report-card { 
        ${!showReportBorder || hasLetterheadBg ? 'border: none !important; border-radius: 0 !important;' : (settings.printColorMode === 'BW_ARROWS' ? 'border: 1.5px solid #000000 !important; border-radius: 0 !important;' : '')}
        box-shadow: none !important; 
        padding: ${effectiveTopMm}mm ${effectiveRightMm}mm ${effectiveBottomMm}mm ${effectiveLeftMm}mm !important; 
        width: ${isA5 ? '148mm' : '210mm'} !important; 
        max-width: 100% !important; 
        min-height: ${isA5 ? '207mm' : '295mm'} !important;
        max-height: none !important;
        height: auto !important;
        margin: 0 !important; 
        background-color: ${settings.printColorMode === 'BW_ARROWS' ? '#ffffff' : formBgColor} !important;
        color: ${settings.printColorMode === 'BW_ARROWS' ? '#000000' : textColor} !important;
        display: flex !important;
        flex-direction: column !important;
        justify-content: space-between !important;
        box-sizing: border-box !important;
        overflow: visible !important;
        page-break-inside: avoid !important;
        break-inside: avoid !important;
        page-break-after: always;
        break-after: page;
        -webkit-print-color-adjust: exact !important; 
        print-color-adjust: exact !important; 
        color-adjust: exact !important; 
        ${hasLetterheadBg ? `
          background-image: url('${escapeHtml(safeLetterheadUrl)}') !important;
          background-size: 100% 100% !important;
          background-repeat: no-repeat !important;
          background-position: center top !important;
        ` : ''}
      }
      .report-card:last-of-type { page-break-after: auto !important; break-after: auto !important; } .report-main-content {
        flex: 1 0 auto !important;
      }
      .report-footer-pinned {
        margin-top: auto !important;
        flex-shrink: 0 !important;
        break-inside: avoid !important;
        page-break-inside: avoid !important;
      }
      .page-break { page-break-before: always !important; break-before: page !important; }
      .print-btn-bar { display: none !important; }
      .watermark-inner {
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
        color-adjust: exact !important;
      }
      .table-header {
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
        color-adjust: exact !important;
      }
      tr { page-break-inside: avoid; }
    }
    ${isEmbedded && !isSingleMode ? `
      @media screen { body { padding-top: 12px !important; } }
      .print-btn-bar { display: none !important; }
    ` : ''}
    ${isSingleMode ? `
      body { background: #ffffff !important; padding: 0 !important; }
      .report-card { border: none !important; box-shadow: none !important; margin: 0 auto !important; padding: 16px 20px !important; }
      .print-btn-bar { display: none !important; }
    ` : ''}
  </style>
</head>
<body>
  ${!isSingleMode && !isEmbedded ? `
    <div class="print-btn-bar">
      <button type="button" class="btn-print" id="btnPrintReport">Print Report (${paperSize})</button>
    </div>
  ` : ''}

  ${renderedPages.join('\n')}

  <script nonce="${cspNonce}">
    (function() {
      var btn = document.getElementById('btnPrintReport');
      if (btn) {
        btn.addEventListener('click', function(e) {
          e.preventDefault();
          window.print();
        });
      }
      ${autoprint && !isSingleMode ? `
      // Auto-trigger native print dialog once DOM is ready
      try {
        var hasTriggered = false;
        var triggerAutoPrint = function() {
          if (hasTriggered) return;
          hasTriggered = true;
          setTimeout(function() {
            window.print();
          }, 350);
        };

        if (document.fonts && document.fonts.ready) {
          document.fonts.ready.then(triggerAutoPrint).catch(triggerAutoPrint);
        }
        if (document.readyState === 'complete') {
          triggerAutoPrint();
        } else {
          window.addEventListener('load', triggerAutoPrint);
        }
        // Immediate fallback in case document.fonts stalls or load event already fired
        setTimeout(triggerAutoPrint, 900);
      } catch (err) {
        console.warn('Auto-print error:', err);
      }
      ` : ''}
    })();
  </script>
</body>
</html>`;

  // AUD-80 / AUD-31 / AUD-123: Audit actual report print events and stamp printedAt/printCount + freeze demographics
  // (skip preview embeds, internal PDF/image sub-renders, and direct prints that explicitly call POST /mark-printed).
  const reqSearchParams = new URL(request.url, 'http://127.0.0.1').searchParams;
  const isPreviewEmbed =
    reqSearchParams.get('preview') === '1' || reqSearchParams.get('embed') === '1';
  const skipMarkPrinted = reqSearchParams.get('skipMarkPrinted') === '1';
  if (!isPreviewEmbed && !isInternalAuthorizedRequest(request) && !skipMarkPrinted) {
    const printSection = reqSearchParams.get('section') || 'all';
    const printPaperSize = paperSize;
    const printHidePrevious =
      reqSearchParams.get('hidePrevious') === 'true' ||
      reqSearchParams.get('hidePrevious') === '1';
    if (isSqlitePrimaryEnabled() && !archivedLookup && !isSyntheticMemSample) {
      await withAuditActor(request, () =>
        markSamplePrintedSql(rawSample.id, {
          source: 'print_route',
          section: printSection,
          paperSize: printPaperSize,
          hidePrevious: printHidePrevious,
          ...(reportDateOverride ? { customReportDate: reportDateOverride.localDateTime } : {}),
        })
      );
    } else {
      await withAuditActor(request, () =>
        recordAuditLogSql({
          action: 'REPORT_PRINTED',
          entity: 'SAMPLE',
          entityId: rawSample.id,
          details: {
            summary: `طباعة التقرير الطبي للعينة #${rawSample.sampleNumber}`,
            sampleNumber: rawSample.sampleNumber,
            section: printSection,
            paperSize: printPaperSize,
            hidePrevious: printHidePrevious,
            ...(reportDateOverride ? { customReportDate: reportDateOverride.localDateTime } : {}),
          },
        })
      );
    }
  }

  return new Response(html, {
    status: 200,
    headers: { 
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'self'; script-src 'self' 'nonce-${cspNonce}'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; object-src 'none'; base-uri 'none';`
    },
  });
}
