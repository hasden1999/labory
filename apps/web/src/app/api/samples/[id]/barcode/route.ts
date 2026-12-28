import crypto from 'node:crypto';
import {
  resolveBarcodeLabelDimensions,
  type BarcodeFormatMode,
} from '@lab-manager/domain';
import {
  ensureSampleTubesSql,
  getPatientDetailSql,
  getSettingsSql,
  markTubesPrintedSql,
  type SampleTubeDto,
} from '../../../../../lib/repos';
import { generateRealCode128Svg, generateRealQrSvg } from '../../../../../lib/barcodeQr';
import {
  applyBarcodeQueryOverrides,
  formatBarcodeTimestamp,
  formatBarcodeTubeTag,
  formatScaledBarcodePt,
  readBarcodeAdvancedConfig,
  resolveBarcodePhysicalGeometry,
} from '../../../../../lib/barcodeConfig';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';

export const dynamic = 'force-dynamic';

function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function formatCompactAgeSex(patient: any, showAgeSex: boolean): string {
  if (!showAgeSex || !patient) return '';
  const gender = patient.gender === 'FEMALE' || patient.gender === 'أنثى' ? 'F' : 'M';
  let ageStr = '';
  if (patient.age !== null && patient.age !== undefined && Number(patient.age) > 0) {
    ageStr = `${Math.trunc(Number(patient.age))}y`;
  } else if (patient.ageMonths !== null && patient.ageMonths !== undefined && Number(patient.ageMonths) > 0) {
    ageStr = `${Math.trunc(Number(patient.ageMonths))}m`;
  } else if (patient.ageDays !== null && patient.ageDays !== undefined && Number(patient.ageDays) > 0) {
    ageStr = `${Math.trunc(Number(patient.ageDays))}d`;
  }
  return ageStr ? `${ageStr}/${gender}` : gender;
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/samples/[id]/barcode', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  const url = new URL(request.url);
  const autoprint = url.searchParams.get('autoprint') === 'true' || url.searchParams.get('auto') === '1';
  const trackPrint = url.searchParams.get('trackPrint') === '1' || url.searchParams.get('trackPrint') === 'true';
  const singleTubeId = url.searchParams.get('tubeId')?.trim() || '';
  const tubeIdsParam = url.searchParams.get('tubeIds')?.trim() || '';
  const includeRejected = url.searchParams.get('includeRejected') === '1';
  const extraOnly = url.searchParams.get('extraOnly') === '1' || url.searchParams.get('extraOnly') === 'true';
  const includeExtraParam = url.searchParams.get('includeExtra');

  const ensured = await ensureSampleTubesSql(params.id, { syncNewTests: true });
  if (!ensured) {
    return new Response('<h2>Sample Not Found (العينة غير موجودة)</h2>', {
      status: 404,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy':
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:",
      },
    });
  }

  const { sample } = ensured;
  const [settings, patientDetail] = await Promise.all([
    getSettingsSql(),
    sample.patient || !sample.patientId ? Promise.resolve(null) : getPatientDetailSql(sample.patientId),
  ]);

  const patient = sample.patient || patientDetail || {
    id: sample.patientId || '',
    name: 'مريض غير محدد',
    age: null,
    gender: 'MALE',
    phone: '',
  };

  // Resolve requested tube subset
  const filterIdSet = new Set<string>();
  if (singleTubeId) filterIdSet.add(singleTubeId);
  if (tubeIdsParam) {
    for (const part of tubeIdsParam.split(',')) {
      const id = part.trim();
      if (id) filterIdSet.add(id);
    }
  }

  let selectedTubes: SampleTubeDto[] = ensured.tubes;
  if (filterIdSet.size > 0) {
    selectedTubes = ensured.tubes.filter((t) => filterIdSet.has(t.id));
  } else if (!includeRejected) {
    const activeOnly = ensured.tubes.filter((t) => t.status !== 'REJECTED');
    if (activeOnly.length > 0) {
      selectedTubes = activeOnly;
    }
  }

  if (selectedTubes.length === 0) {
    selectedTubes = ensured.tubes;
  }

  if (trackPrint && !extraOnly && selectedTubes.length > 0) {
    try {
      await markTubesPrintedSql(selectedTubes.map((t) => t.id));
    } catch (err) {
      console.warn('[Barcode] Failed to increment printCount:', err);
    }
  }

  // Label dimensions, calibration & advanced printer options
  const dims = resolveBarcodeLabelDimensions(settings);
  const adv = applyBarcodeQueryOverrides(readBarcodeAdvancedConfig(settings), url.searchParams);

  const widthMm = url.searchParams.has('widthMm')
    ? clampNumber(url.searchParams.get('widthMm'), 20, 110, dims.widthMm)
    : dims.widthMm;
  const heightMm = url.searchParams.has('heightMm')
    ? clampNumber(url.searchParams.get('heightMm'), 15, 110, dims.heightMm)
    : dims.heightMm;
  const offsetXMm = url.searchParams.has('offsetXMm')
    ? clampNumber(url.searchParams.get('offsetXMm'), -10, 10, Number(settings.barcodeOffsetXMm || 0))
    : clampNumber(settings.barcodeOffsetXMm ?? 0, -10, 10, 0);
  const offsetYMm = url.searchParams.has('offsetYMm')
    ? clampNumber(url.searchParams.get('offsetYMm'), -10, 10, Number(settings.barcodeOffsetYMm || 0))
    : clampNumber(settings.barcodeOffsetYMm ?? 0, -10, 10, 0);
  const scalePct = Math.round(
    url.searchParams.has('scale')
      ? clampNumber(url.searchParams.get('scale'), 65, 115, Number(settings.barcodePrintScale ?? 100))
      : clampNumber(settings.barcodePrintScale ?? 100, 65, 115, 100)
  );
  const scaleRatio = Math.round(scalePct) / 100;
  const copies = Math.trunc(
    clampNumber(
      url.searchParams.get('copies') ?? settings.barcodeCopiesPerTube ?? 1,
      1,
      5,
      1
    )
  );

  const geom = resolveBarcodePhysicalGeometry(widthMm, heightMm, adv.barcodeRotationDeg);
  const pageW = geom.pageWidthMm;
  const pageH = geom.pageHeightMm;
  const contentW = geom.contentWidthMm;
  const contentH = geom.contentHeightMm;

  const showLabName = settings.barcodeShowLabName !== false;
  const showAgeSex = settings.barcodeShowAgeSex !== false;
  const showTime = adv.barcodeTimeFormat !== 'NONE';
  const showTestCodes = settings.barcodeShowTestCodes !== false;
  const showTubeColor = settings.barcodeShowTubeColor !== false;
  const showQrAlongside = settings.barcodeSymbology === 'CODE128_WITH_QR';
  const barcodeFormat = (settings.barcodeFormat || 'SHORT_DASH') as BarcodeFormatMode;

  const isAnalyzerFirst = adv.barcodeLayoutStyle === 'ANALYZER_FIRST';
  const isLargePatient = adv.barcodeLayoutStyle === 'LARGE_PATIENT';
  const highContrast = adv.barcodeHighContrast;
  const fontScale = adv.barcodeFontScale;
  const showHumanText = adv.barcodeShowHumanText;
  const quietZoneModules = adv.barcodeQuietZoneMode === 'WIDE' ? 16 : 10;

  // Extra Custom Patient / Master Info Label configuration
  const isSingleTubeFilter = filterIdSet.size > 0;
  const shouldIncludeExtraLabel = extraOnly
    ? true
    : includeExtraParam !== null
      ? includeExtraParam === '1' || includeExtraParam === 'true'
      : !isSingleTubeFilter &&
        Boolean(settings.barcodeExtraLabelEnabled) &&
        settings.barcodeExtraLabelAutoWithTubes !== false;
  const extraCopies = Math.trunc(
    clampNumber(
      extraOnly && url.searchParams.has('copies')
        ? url.searchParams.get('copies')
        : settings.barcodeExtraLabelCopies ?? 1,
      1,
      3,
      1
    )
  );
  const extraTitle = String(settings.barcodeExtraLabelTitle ?? 'بطاقة تعريف المريض').trim() || settings.labName || 'بطاقة المريض';
  const extraCustomNote = String(settings.barcodeExtraLabelCustomNote ?? '').trim();
  const extraShowAgeSex = settings.barcodeExtraLabelShowAgeSex !== false;
  const extraShowPhone = settings.barcodeExtraLabelShowPhone !== false;
  const extraShowDoctor = settings.barcodeExtraLabelShowDoctor !== false;
  const extraShowAllTests = settings.barcodeExtraLabelShowAllTests !== false;
  const extraShowPayment = Boolean(settings.barcodeExtraLabelShowPayment);
  const extraShowBarcode = settings.barcodeExtraLabelShowBarcode !== false;
  const extraShowTime = settings.barcodeExtraLabelShowTime !== false;

  const isTinyHeight = contentH <= 21;
  const isCompactLabel = isTinyHeight || contentW <= 40;
  const isLargeLabel = contentH >= 34 && contentW >= 55;
  const isMediumLabel = !isLargeLabel && contentH >= 28;

  const safeLabName = escapeHtml(settings.labName || 'Labryo LIMS');
  const safeSampleNumber = escapeHtml(sample.sampleNumber);
  const safePatientName = escapeHtml(patient.name || 'مريض غير محدد');
  const safeAgeSex = escapeHtml(formatCompactAgeSex(patient, showAgeSex));
  const activeTubesOrdered = ensured.tubes.filter((t) => t.status !== 'REJECTED');
  const activeIndexById = new Map<string, number>();
  activeTubesOrdered.forEach((t, idx) => activeIndexById.set(t.id, idx + 1));
  const totalActiveTubes = activeTubesOrdered.length || ensured.tubes.length;

  const createdDate = new Date(sample.createdAt);
  const dateStr = escapeHtml(
    `${String(createdDate.getDate()).padStart(2, '0')}/${String(createdDate.getMonth() + 1).padStart(2, '0')}/${String(createdDate.getFullYear()).slice(-2)}`
  );
  const timeStr = escapeHtml(
    `${String(createdDate.getHours()).padStart(2, '0')}:${String(createdDate.getMinutes()).padStart(2, '0')}`
  );
  const formattedTubeTimestamp = formatBarcodeTimestamp(dateStr, timeStr, adv.barcodeTimeFormat);
  const formattedExtraTimestamp =
    adv.barcodeTimeFormat === 'NONE'
      ? `${dateStr} ${timeStr}`
      : formatBarcodeTimestamp(dateStr, timeStr, adv.barcodeTimeFormat);

  const baseBarcodeHeightPx = isLargeLabel ? 36 : isTinyHeight ? 18 : isMediumLabel ? 28 : 22;
  const baseBarcodeHeightMm = isLargeLabel ? 10.5 : isTinyHeight ? 4.5 : isMediumLabel ? 7.2 : isCompactLabel ? 5.5 : 5.8;
  const barHeightMult =
    (adv.barcodeBarHeightMode === 'TALL' ? 1.25 : adv.barcodeBarHeightMode === 'COMPACT' ? 0.8 : 1) *
    (isAnalyzerFirst ? 1.12 : 1);
  const maxSafeBarMm = Math.max(4.2, Math.round(contentH * 0.44 * 10) / 10);
  const barcodeHeightPx = Math.round(baseBarcodeHeightPx * barHeightMult);
  const barcodeHeightMm = Math.min(
    maxSafeBarMm,
    Math.round(baseBarcodeHeightMm * barHeightMult * 10) / 10
  );

  const basePadTop = isTinyHeight ? 0.6 : isLargeLabel ? 1.3 : isMediumLabel ? 1.0 : 0.85;
  const basePadBottom = isTinyHeight ? 1.8 : isLargeLabel ? 2.8 : isMediumLabel ? 2.4 : 2.3;
  const basePadSide = isTinyHeight ? 1.2 : isLargeLabel ? 1.9 : isMediumLabel ? 1.5 : 1.4;

  const maxVerticalCushion = Math.max(1.5, Math.round(contentH * 0.14 * 100) / 100);
  const maxHorizontalCushion = Math.round((basePadSide + 2.5) * 100) / 100;

  const clampedPadY = Math.max(-maxVerticalCushion, Math.min(maxVerticalCushion, offsetYMm));
  const residualY = Math.round((offsetYMm - clampedPadY) * 100) / 100;
  const effPadTop = Math.max(0.2, Math.round((basePadTop + clampedPadY) * 100) / 100);
  const effPadBottom = Math.max(0.3, Math.round((basePadBottom - clampedPadY) * 100) / 100);

  const clampedPadX = Math.max(-maxHorizontalCushion, Math.min(maxHorizontalCushion, offsetXMm));
  const residualX = Math.round((offsetXMm - clampedPadX) * 100) / 100;
  const effPadLeft = Math.max(0.3, Math.round((basePadSide + clampedPadX) * 100) / 100);
  const effPadRight = Math.max(0.3, Math.round((basePadSide - clampedPadX) * 100) / 100);

  const innerPadding = `${effPadTop}mm ${effPadRight}mm ${effPadBottom}mm ${effPadLeft}mm`;

  const wrapLabelContentForRotation = (innerHtml: string): string => {
    if (adv.barcodeRotationDeg === 0) return innerHtml;
    return `<div class="label-rotator">${innerHtml}</div>`;
  };

  // Build expanded list (respecting copies per tube)
  const renderItems: Array<{ tube: SampleTubeDto; copyIndex: number; renderIdx: number }> = [];
  let rIdx = 1;
  if (!extraOnly) {
    for (const tube of selectedTubes) {
      for (let c = 1; c <= copies; c++) {
        renderItems.push({ tube, copyIndex: c, renderIdx: rIdx++ });
      }
    }
  }

  const allSampleTestCodes: string[] = [];
  const seenCodeSet = new Set<string>();
  for (const tb of ensured.tubes) {
    if (tb.status === 'REJECTED') continue;
    for (const t of tb.tests || []) {
      const code = String(t.code || t.name || '').trim();
      if (!code || seenCodeSet.has(code.toUpperCase())) continue;
      seenCodeSet.add(code.toUpperCase());
      allSampleTestCodes.push(code);
    }
  }
  if (allSampleTestCodes.length === 0 && Array.isArray(sample.tests)) {
    for (const st of sample.tests) {
      const code = String(st?.test?.code || st?.test?.name || '').trim();
      if (!code || seenCodeSet.has(code.toUpperCase())) continue;
      seenCodeSet.add(code.toUpperCase());
      allSampleTestCodes.push(code);
    }
  }

  const extraAgeSexText = escapeHtml(formatCompactAgeSex(patient, extraShowAgeSex));
  const extraPhoneText = extraShowPhone && patient?.phone ? escapeHtml(String(patient.phone).trim()) : '';
  const extraDoctorRaw = String(sample.referringDoctorName || patient?.referringDoctorName || '').trim();
  const extraDoctorText = extraShowDoctor && extraDoctorRaw ? escapeHtml(extraDoctorRaw) : '';
  const extraAllTestsText = extraShowAllTests ? escapeHtml(allSampleTestCodes.join(', ')) : '';
  const remainingAmt = Math.max(0, Number(sample.remainingAmount ?? 0));
  const currencyLabel = escapeHtml(String(settings.currency || 'د.ع').trim() || 'د.ع');
  const extraPaymentText = extraShowPayment
    ? remainingAmt > 0
      ? `متبقي: ${remainingAmt.toLocaleString('en-US')} ${currencyLabel}`
      : 'خالص ✓'
    : '';
  const extraMasterCode = `S${sample.sampleNumber}`;
  const extraBarcodeHeightPx = isLargeLabel ? 26 : isTinyHeight ? 14 : isMediumLabel ? 20 : 16;
  const extraBarcodeSvg = extraShowBarcode
    ? generateRealCode128Svg(extraMasterCode, extraBarcodeHeightPx, {
        moduleWidth: isCompactLabel ? 1.05 : 1.25,
        quietZoneModules: adv.barcodeQuietZoneMode === 'WIDE' ? 14 : 8,
        maxWidth: showQrAlongside ? `${Math.max(20, contentW - 16)}mm` : '100%',
      })
    : '';
  const extraQrSvg =
    extraShowBarcode && showQrAlongside
      ? generateRealQrSvg(
          `${extraMasterCode}|#${sample.sampleNumber}|${patient.name || ''}`,
          isLargeLabel ? 36 : 24,
          '#000000'
        )
      : '';

  const extraLabelPages: string[] = [];
  if (shouldIncludeExtraLabel) {
    for (let c = 1; c <= extraCopies; c++) {
      const thisIdx = rIdx++;
      const copyTag = extraCopies > 1 ? ` (C${c})` : '';
      const infoChips: string[] = [];
      if (extraPhoneText) infoChips.push(`<span class="extra-chip" dir="ltr">${extraPhoneText}</span>`);
      if (extraDoctorText) infoChips.push(`<span class="extra-chip">د. ${extraDoctorText}</span>`);
      if (extraPaymentText) infoChips.push(`<span class="extra-chip extra-chip-bold">${escapeHtml(extraPaymentText)}</span>`);

      const extraInner = `
        <div class="label-inner" dir="rtl">
          <div class="header-row">
            <div class="lab-title">${escapeHtml(extraTitle)}</div>
            <div class="sample-meta-group">
              ${sample.isUrgent ? '<span class="stat-badge">STAT</span>' : ''}
              <span class="sample-num">#${safeSampleNumber}</span>
              <span class="tube-seq">INFO</span>
            </div>
          </div>

          <div class="patient-row">
            <div class="patient-name ${extraShowBarcode ? '' : 'extra-patient-name-lg'}">${safePatientName}</div>
            ${extraAgeSexText ? `<div class="patient-meta">${extraAgeSexText}</div>` : ''}
          </div>

          ${
            infoChips.length > 0
              ? `<div class="extra-meta-row">${infoChips.join('<span class="extra-sep">·</span>')}</div>`
              : ''
          }

          ${
            extraCustomNote
              ? `<div class="extra-custom-note">${escapeHtml(extraCustomNote)}</div>`
              : ''
          }

          ${
            extraShowBarcode
              ? `<div class="barcode-row extra-barcode-row">
            <div class="barcode-main">
              <div class="barcode-svg-wrap extra-barcode-svg">${extraBarcodeSvg}</div>
              ${showHumanText ? `<div class="barcode-text">${escapeHtml(extraMasterCode)}</div>` : ''}
            </div>
            ${showQrAlongside ? `<div class="qr-side">${extraQrSvg}</div>` : ''}
          </div>`
              : ''
          }

          <div class="footer-row">
            ${extraAllTestsText ? `<div class="tests-summary" title="${extraAllTestsText}">${extraAllTestsText}</div>` : '<div class="tests-summary"></div>'}
            ${extraShowTime && formattedExtraTimestamp ? `<div class="timestamp">${formattedExtraTimestamp}</div>` : ''}
          </div>
        </div>`;

      extraLabelPages.push(`
    <div class="label-wrapper" id="tube-wrapper-${thisIdx}" data-tube-index="${thisIdx}" data-tube-id="__EXTRA_PATIENT_LABEL__">
      <div class="screen-tube-header no-print">
        <div class="tube-title-badge" style="background: #0f766e;">
          <span>ملصق تعريفي إضافي: ${escapeHtml(extraTitle)}</span>
          <small>(#${safeSampleNumber}${escapeHtml(copyTag)})</small>
        </div>
        <button type="button" class="btn-single-print" data-action="print-single" data-tube-index="${thisIdx}">
          طباعة هذا الملصق فقط
        </button>
      </div>

      <div class="label-page extra-label-page" id="label-page-${thisIdx}" dir="rtl">
        ${wrapLabelContentForRotation(extraInner)}
      </div>
    </div>`);
    }
  }
  const totalRenderedLabels = renderItems.length + extraLabelPages.length;

  const labelPagesHtml = renderItems
    .map(({ tube, copyIndex, renderIdx }) => {
      const codeValue = tube.printBarcode || tube.barcode;
      const barcodeSvg = generateRealCode128Svg(codeValue, barcodeHeightPx, {
        moduleWidth: isCompactLabel ? 1.15 : 1.35,
        quietZoneModules,
        maxWidth: showQrAlongside ? `${Math.max(22, contentW - 16)}mm` : '100%',
      });
      const qrSvg = showQrAlongside
        ? generateRealQrSvg(
            `${codeValue}|#${sample.sampleNumber}|${patient.name || ''}|${tube.tubeCode}`,
            isLargeLabel ? 44 : 28,
            '#000000'
          )
        : '';

      const rawTestCodes = tube.tests.map((t) => String(t.code || '').trim()).filter(Boolean);
      const maxSummaryCodes = isLargeLabel ? 10 : isCompactLabel ? 5 : 7;
      const testCodesFullText = rawTestCodes.join(', ') || 'Routine';
      const testCodesDisplayText =
        rawTestCodes.length > maxSummaryCodes
          ? `${rawTestCodes.slice(0, maxSummaryCodes).join(', ')} +${rawTestCodes.length - maxSummaryCodes}`
          : testCodesFullText;
      const safeTestCodesTitle = escapeHtml(testCodesFullText);
      const safeTestCodesDisplay = escapeHtml(testCodesDisplayText);
      const safeTubeTag = escapeHtml(
        formatBarcodeTubeTag(tube.shortTagAr, tube.shortTagEn, tube.tubeLabel, adv.barcodeTubeTagLang)
      );
      const safeScreenTubeTag = escapeHtml(tube.shortTagAr || tube.tubeLabel);
      const safeDeptName = escapeHtml(tube.departmentName);
      const safeCodeValue = escapeHtml(codeValue);
      const displayIndex = activeIndexById.get(tube.id) || tube.tubeSequence;
      const tubeOrderBadge = `[${displayIndex}/${totalActiveTubes}]`;
      const copyBadge = copies > 1 ? ` (C${copyIndex})` : '';

      const patientRowHtml = `
          <div class="patient-row">
            <div class="patient-name">${safePatientName}</div>
            ${safeAgeSex ? `<div class="patient-meta">${safeAgeSex}</div>` : ''}
          </div>`;

      const tubeColorRowHtml = showTubeColor
        ? `
          <div class="tube-color-row">
            <span class="tube-color-tag"${adv.barcodeTubeTagLang === 'EN' ? ' dir="ltr"' : ''}>${safeTubeTag}</span>
            <span class="dept-badge" dir="ltr">${safeDeptName}</span>
          </div>`
        : '';

      const barcodeRowHtml = `
          <div class="barcode-row">
            <div class="barcode-main">
              <div class="barcode-svg-wrap">${barcodeSvg}</div>
              ${showHumanText ? `<div class="barcode-text">${safeCodeValue}</div>` : ''}
            </div>
            ${showQrAlongside ? `<div class="qr-side">${qrSvg}</div>` : ''}
          </div>`;

      const tubeInner = `
        <div class="label-inner" dir="rtl">
          <div class="header-row">
            ${showLabName ? `<div class="lab-title">${safeLabName}</div>` : '<div class="lab-title"></div>'}
            <div class="sample-meta-group">
              ${sample.isUrgent ? '<span class="stat-badge">STAT</span>' : ''}
              ${tube.isRecollection ? '<span class="recollect-badge">RECOLL</span>' : ''}
              <span class="sample-num">#${safeSampleNumber}</span>
              <span class="tube-seq">${escapeHtml(tubeOrderBadge)}</span>
            </div>
          </div>

          ${isAnalyzerFirst ? `${barcodeRowHtml}${patientRowHtml}${tubeColorRowHtml}` : `${patientRowHtml}${tubeColorRowHtml}${barcodeRowHtml}`}

          <div class="footer-row">
            ${showTestCodes ? `<div class="tests-summary" title="${safeTestCodesTitle}">${safeTestCodesDisplay}</div>` : '<div class="tests-summary"></div>'}
            ${showTime && formattedTubeTimestamp ? `<div class="timestamp">${formattedTubeTimestamp}</div>` : ''}
          </div>
        </div>`;

      return `
    <div class="label-wrapper" id="tube-wrapper-${renderIdx}" data-tube-index="${renderIdx}" data-tube-id="${escapeHtml(tube.id)}">
      <div class="screen-tube-header no-print">
        <div class="tube-title-badge" style="background: ${escapeHtml(tube.colorHex)};">
          <span>#${tube.tubeSequence}: ${safeDeptName}</span>
          <small>(${safeScreenTubeTag} · ${safeCodeValue})${escapeHtml(copyBadge)}</small>
        </div>
        <button type="button" class="btn-single-print" data-action="print-single" data-tube-index="${renderIdx}">
          طباعة هذا الملصق فقط
        </button>
      </div>

      <div class="label-page" id="label-page-${renderIdx}" dir="rtl">
        ${wrapLabelContentForRotation(tubeInner)}
      </div>
    </div>`;
    })
    .join('\n') + (extraLabelPages.length > 0 ? '\n' + extraLabelPages.join('\n') : '');

  const filterTabsHtml =
    (extraOnly
      ? ''
      : selectedTubes
          .map((tube, idx) => {
            const safeLabel = escapeHtml(`#${tube.tubeSequence}: ${tube.shortTagAr} (${tube.barcode})`);
            return `
    <button type="button" class="filter-tab" id="tab-btn-${idx + 1}" data-action="show-tube-id" data-tube-id="${escapeHtml(tube.id)}">
      <span class="tab-dot" style="background: ${escapeHtml(tube.colorHex)};"></span>
      <span>${safeLabel}</span>
      <small>(${tube.tests.length})</small>
    </button>`;
          })
          .join('\n')) +
    (shouldIncludeExtraLabel
      ? `\n    <button type="button" class="filter-tab${extraOnly ? ' active' : ''}" id="tab-btn-extra" data-action="show-tube-id" data-tube-id="__EXTRA_PATIENT_LABEL__">
      <span class="tab-dot" style="background: #14b8a6;"></span>
      <span>ملصق إضافي: ${escapeHtml(extraTitle)}</span>
      <small>(${extraCopies})</small>
    </button>`
      : '');

  const cspNonce = crypto.randomBytes(16).toString('base64');
  const safePageHeightInner = Math.max(14, Math.round((pageH - 0.5) * 10) / 10);
  const safeRotContentW = geom.isQuarterTurn
    ? Math.max(14, Math.round((contentW - 0.5) * 10) / 10)
    : contentW;
  const safeRotContentH = Math.max(14, Math.round((contentH - 0.5) * 10) / 10);
  const previewScale = pageW <= 42 ? 1.55 : pageW >= 58 ? 1.25 : 1.45;

  const pageCssRule =
    adv.barcodeDriverMode === 'USE_DRIVER_DEFAULTS'
      ? '@page { margin: 0; }'
      : `@page { size: ${pageW}mm ${pageH}mm; margin: 0; }`;

  const borderStroke = highContrast ? '0.7px' : '0.45px';
  const contrastCss = highContrast
    ? '-webkit-font-smoothing: none; text-rendering: geometricPrecision;'
    : '';

  const rotatorCss =
    adv.barcodeRotationDeg === 0
      ? ''
      : adv.barcodeRotationDeg === 180
        ? `
    .label-rotator {
      width: 100%;
      height: 100%;
      transform: rotate(180deg);
      transform-origin: center center;
    }`
        : `
    .label-rotator {
      position: absolute;
      top: 50%;
      left: 50%;
      width: ${safeRotContentW}mm;
      height: ${safeRotContentH}mm;
      transform: translate(-50%, -50%) rotate(${adv.barcodeRotationDeg}deg);
      transform-origin: center center;
    }`;

  // Scaled typography helpers (preserves exact pt when fontScale === 100)
  const pt = (base: number) => formatScaledBarcodePt(Math.round(base * 10) / 10, fontScale);
  const patientNameBasePt =
    (isTinyHeight ? 5 : isCompactLabel ? 5.4 : isLargeLabel ? 8 : isMediumLabel ? 6.6 : 6) *
    (isLargePatient ? 1.22 : isAnalyzerFirst ? 0.92 : 1);
  const sampleNumBasePt =
    (isTinyHeight ? 5.5 : isCompactLabel ? 5.9 : isLargeLabel ? 8.4 : isMediumLabel ? 6.9 : 6.3) *
    (isLargePatient ? 1.12 : 1);

  const driverModeLabelAr =
    adv.barcodeDriverMode === 'FORCE_LANDSCAPE'
      ? 'أفقي Landscape'
      : adv.barcodeDriverMode === 'USE_DRIVER_DEFAULTS'
        ? 'افتراضي التعريف'
        : 'تلقائي';

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <title>ملصقات باركود الأنابيب #${safeSampleNumber} (${widthMm}×${heightMm}mm) - ${safePatientName}</title>
  <style>
    ${pageCssRule}
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }

    body {
      font-family: "Segoe UI", Tahoma, Arial, sans-serif;
      background: #090d16;
      color: #f1f5f9;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 68px 16px 32px 16px;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }

    .top-toolbar {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      height: 54px;
      background: rgba(15, 23, 42, 0.96);
      backdrop-filter: blur(10px);
      border-bottom: 1px solid rgba(255, 255, 255, 0.12);
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 0 18px;
      z-index: 9999;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
      gap: 12px;
    }
    .toolbar-left {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .sample-title-tag {
      font-size: 13px;
      font-weight: 800;
      color: #ffffff;
      display: flex;
      align-items: center;
      gap: 6px;
      white-space: nowrap;
    }
    .tubes-count-badge {
      background: rgba(20, 184, 166, 0.18);
      color: #2dd4bf;
      border: 1px solid rgba(20, 184, 166, 0.4);
      padding: 2px 8px;
      border-radius: 6px;
      font-size: 11px;
      font-weight: 700;
    }
    .tabs-group {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      max-width: 100%;
      padding-bottom: 2px;
    }
    .filter-tab {
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(255, 255, 255, 0.1);
      color: #94a3b8;
      padding: 4px 10px;
      border-radius: 6px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 6px;
      white-space: nowrap;
    }
    .filter-tab:hover, .filter-tab.active {
      background: rgba(20, 184, 166, 0.18);
      border-color: #14b8a6;
      color: #ffffff;
    }
    .tab-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      display: inline-block;
      flex-shrink: 0;
    }
    .btn-print-all {
      background: #14b8a6;
      color: #090d16;
      border: none;
      padding: 7px 16px;
      border-radius: 7px;
      font-weight: 800;
      font-size: 12px;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 6px;
      white-space: nowrap;
    }
    .btn-print-all:hover {
      filter: brightness(1.08);
    }

    .printer-meta-bar {
      width: 100%;
      max-width: 620px;
      background: rgba(15, 23, 42, 0.85);
      border: 1px solid rgba(20, 184, 166, 0.25);
      border-radius: 10px;
      padding: 10px 14px;
      margin-bottom: 24px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      font-size: 11px;
      color: #cbd5e1;
    }
    .printer-meta-bar strong { color: #2dd4bf; }

    .preview-stage {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 32px;
      width: 100%;
      max-width: 640px;
    }
    .label-wrapper {
      display: flex;
      flex-direction: column;
      align-items: center;
      width: 100%;
    }
    .screen-tube-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      width: 100%;
      max-width: ${Math.max(360, Math.round(pageW * 3.78 * previewScale + 40))}px;
      margin-bottom: 10px;
      gap: 8px;
      flex-wrap: wrap;
    }
    .tube-title-badge {
      color: #ffffff;
      font-size: 11px;
      font-weight: 800;
      padding: 4px 10px;
      border-radius: 6px;
      display: inline-flex;
      align-items: baseline;
      gap: 6px;
      max-width: 100%;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .tube-title-badge small {
      font-size: 10px;
      opacity: 0.92;
    }
    .btn-single-print {
      background: rgba(255, 255, 255, 0.12);
      border: 1px solid rgba(255, 255, 255, 0.22);
      color: #f1f5f9;
      font-size: 11px;
      font-weight: 700;
      padding: 4px 10px;
      border-radius: 6px;
      cursor: pointer;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .btn-single-print:hover {
      background: #14b8a6;
      color: #090d16;
      border-color: #14b8a6;
    }

    /* Physical Thermal Label */
    .label-page {
      width: ${pageW}mm;
      height: ${safePageHeightInner}mm;
      max-width: ${pageW}mm;
      max-height: ${safePageHeightInner}mm;
      background: #ffffff;
      color: #000000;
      font-family: Tahoma, Arial, "Segoe UI", sans-serif;
      overflow: hidden;
      position: relative;
      transform: scale(${previewScale});
      transform-origin: top center;
      margin-bottom: ${Math.round(pageH * (previewScale - 1) + 12)}px;
      border-radius: 2.5px;
      box-shadow: 0 10px 25px -4px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 255, 255, 0.16);
      page-break-inside: avoid;
      ${contrastCss}
    }
    ${rotatorCss}
    .label-inner {
      width: 100%;
      height: 100%;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: ${innerPadding};
      overflow: hidden;
      transform: translate(${residualX}mm, ${residualY}mm) scale(${scaleRatio});
      transform-origin: top center;
    }

    .header-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: ${borderStroke} solid #000000;
      padding-bottom: 0.15mm;
      line-height: 1;
      gap: 0.8mm;
      min-height: 0;
      overflow: hidden;
    }
    .lab-title {
      font-size: ${pt(isTinyHeight ? 4.4 : isCompactLabel ? 4.7 : isLargeLabel ? 6.8 : isMediumLabel ? 5.5 : 5)};
      font-weight: 900;
      line-height: 1.05;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: ${Math.round(contentW * 0.5)}mm;
    }
    .sample-meta-group {
      display: flex;
      align-items: center;
      gap: 0.6mm;
      direction: ltr;
      flex-shrink: 0;
      line-height: 1;
    }
    .sample-num {
      font-size: ${pt(sampleNumBasePt)};
      font-weight: 900;
      font-family: monospace;
      line-height: 1;
      color: #000000;
    }
    .tube-seq {
      font-size: ${pt(isTinyHeight ? 4.2 : isCompactLabel ? 4.4 : isLargeLabel ? 6.2 : isMediumLabel ? 5.1 : 4.8)};
      font-weight: 900;
      line-height: 1;
      background: #000000;
      color: #ffffff;
      padding: 0.12mm 0.6mm;
      border-radius: 0.4mm;
    }
    .stat-badge, .recollect-badge {
      display: inline-block;
      background: #000000;
      color: #ffffff;
      font-size: ${pt(isTinyHeight ? 4 : isCompactLabel ? 4.2 : 4.7)};
      font-weight: 900;
      line-height: 1;
      padding: 0.1mm 0.6mm;
      border-radius: 0.4mm;
    }
    .recollect-badge {
      border: 0.4px solid #000000;
      background: #ffffff;
      color: #000000;
    }

    .patient-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      line-height: 1.05;
      gap: 0.8mm;
      min-height: 0;
      overflow: hidden;
    }
    .patient-name {
      font-size: ${pt(patientNameBasePt)};
      font-weight: 900;
      line-height: 1.05;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      color: #000000;
      min-width: 0;
    }
    .patient-meta {
      font-size: ${pt(isTinyHeight ? 4.3 : isCompactLabel ? 4.5 : isLargeLabel ? 6.4 : isMediumLabel ? 5.3 : 4.9)};
      font-weight: ${highContrast ? '900' : '800'};
      line-height: 1;
      direction: ltr;
      font-family: monospace;
      color: #000000;
      white-space: nowrap;
      flex-shrink: 0;
    }

    .tube-color-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      line-height: 1;
      gap: 0.8mm;
      min-height: 0;
      overflow: hidden;
    }
    .tube-color-tag {
      font-size: ${pt(isTinyHeight ? 4.2 : isCompactLabel ? 4.5 : isLargeLabel ? 6.3 : isMediumLabel ? 5.2 : 4.8)};
      font-weight: 900;
      line-height: 1;
      background: #000000;
      color: #ffffff;
      padding: 0.12mm 0.75mm;
      border-radius: 0.4mm;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .dept-badge {
      font-size: ${pt(isTinyHeight ? 4.2 : isCompactLabel ? 4.5 : isLargeLabel ? 6.2 : isMediumLabel ? 5.2 : 4.8)};
      font-weight: 900;
      line-height: 1;
      color: #000000;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: ${Math.round(contentW * 0.54)}mm;
    }

    .barcode-row {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 1mm;
      width: 100%;
      min-height: 0;
      overflow: hidden;
      ${isAnalyzerFirst ? 'padding: 0.2mm 0;' : ''}
    }
    .barcode-main {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
    }
    .barcode-svg-wrap {
      width: 100%;
      height: ${barcodeHeightMm}mm;
      display: flex;
      justify-content: center;
      align-items: center;
    }
    .barcode-svg-wrap svg {
      width: 100% !important;
      height: ${barcodeHeightMm}mm !important;
      max-height: ${barcodeHeightMm}mm !important;
      shape-rendering: crispEdges !important;
      display: block;
    }
    .barcode-text {
      font-size: ${pt(isTinyHeight ? 4.1 : isCompactLabel ? 4.4 : isLargeLabel ? 6.4 : isMediumLabel ? 5.2 : 4.8)};
      font-weight: 900;
      letter-spacing: 0.7px;
      font-family: monospace;
      line-height: 1;
      direction: ltr;
      color: #000000;
      margin-top: 0.1mm;
      white-space: nowrap;
    }
    .qr-side {
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .footer-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-top: ${borderStroke} solid #000000;
      padding-top: 0.12mm;
      line-height: 1.05;
      gap: 0.8mm;
      min-height: 0;
      overflow: hidden;
    }
    .tests-summary {
      font-weight: 900;
      direction: ltr;
      text-align: left;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: ${Math.round(contentW * 0.62)}mm;
      font-size: ${pt(isTinyHeight ? 4.1 : isCompactLabel ? 4.3 : isLargeLabel ? 6.2 : isMediumLabel ? 4.9 : 4.6)};
      color: #000000;
    }
    .timestamp {
      direction: ltr;
      font-size: ${pt(isTinyHeight ? 3.9 : isCompactLabel ? 4.1 : isLargeLabel ? 5.6 : isMediumLabel ? 4.5 : 4.2)};
      color: #000000;
      font-weight: ${highContrast ? '900' : '800'};
      white-space: nowrap;
      flex-shrink: 0;
    }
    .extra-patient-name-lg {
      font-size: ${pt(isTinyHeight ? 6 : isCompactLabel ? 6.4 : isLargeLabel ? 9.5 : isMediumLabel ? 7.8 : 7.2)} !important;
    }
    .extra-meta-row {
      display: flex;
      align-items: center;
      flex-wrap: nowrap;
      gap: 0.7mm;
      overflow: hidden;
      line-height: 1.05;
      font-size: ${pt(isTinyHeight ? 4 : isCompactLabel ? 4.2 : isLargeLabel ? 6 : isMediumLabel ? 4.9 : 4.5)};
      font-weight: ${highContrast ? '900' : '800'};
      color: #000000;
    }
    .extra-chip {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: ${Math.round(contentW * 0.45)}mm;
    }
    .extra-chip-bold {
      background: #000000;
      color: #ffffff;
      padding: 0.08mm 0.55mm;
      border-radius: 0.4mm;
      font-weight: 900;
      flex-shrink: 0;
    }
    .extra-sep {
      opacity: 0.65;
      flex-shrink: 0;
    }
    .extra-custom-note {
      font-size: ${pt(isTinyHeight ? 3.9 : isCompactLabel ? 4.1 : isLargeLabel ? 5.8 : isMediumLabel ? 4.7 : 4.4)};
      font-weight: ${highContrast ? '900' : '800'};
      color: #000000;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      line-height: 1.08;
      border-right: 0.5mm solid #000000;
      padding-right: 0.8mm;
    }
    .extra-barcode-svg {
      height: ${Math.max(3.6, Math.round((barcodeHeightMm * 0.74) * 10) / 10)}mm !important;
    }
    .extra-barcode-svg svg {
      height: ${Math.max(3.6, Math.round((barcodeHeightMm * 0.74) * 10) / 10)}mm !important;
      max-height: ${Math.max(3.6, Math.round((barcodeHeightMm * 0.74) * 10) / 10)}mm !important;
    }

    @media print {
      ${pageCssRule}
      html, body {
        background: #ffffff !important;
        color: #000000 !important;
        margin: 0 !important;
        padding: 0 !important;
        width: ${pageW}mm !important;
        height: auto !important;
        min-height: 0 !important;
        direction: ltr !important;
        display: block !important;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      .no-print, .top-toolbar, .screen-tube-header, .printer-meta-bar {
        display: none !important;
      }
      .preview-stage {
        display: block !important;
        direction: ltr !important;
        max-width: ${pageW}mm !important;
        margin: 0 !important;
        padding: 0 !important;
      }
      .label-wrapper {
        display: block !important;
        direction: ltr !important;
        margin: 0 !important;
        padding: 0 !important;
        break-after: page !important;
        page-break-after: always !important;
        page-break-inside: avoid !important;
        break-inside: avoid !important;
      }
      .label-wrapper:last-of-type {
        break-after: auto !important;
        page-break-after: auto !important;
      }
      .label-page {
        width: ${pageW}mm !important;
        height: ${safePageHeightInner}mm !important;
        max-width: ${pageW}mm !important;
        max-height: ${safePageHeightInner}mm !important;
        direction: rtl !important;
        transform: none !important;
        margin: 0 !important;
        border-radius: 0 !important;
        box-shadow: none !important;
        border: none !important;
        overflow: hidden !important;
        page-break-inside: avoid !important;
        break-inside: avoid !important;
      }
      body.print-single-mode .label-wrapper:not(.print-active) {
        display: none !important;
      }
      body.print-single-mode .label-wrapper.print-active {
        break-after: auto !important;
        page-break-after: auto !important;
      }
    }
  </style>
</head>
<body>
  <div class="top-toolbar no-print">
    <div class="toolbar-left">
      <div class="sample-title-tag">
        <span>${extraOnly ? `الملصق التعريفي الإضافي #${safeSampleNumber}` : `ملصقات أنابيب العينة #${safeSampleNumber}`}</span>
        <span class="tubes-count-badge">${totalRenderedLabels} ملصق (${widthMm}×${heightMm}mm${adv.barcodeRotationDeg ? ` · ${adv.barcodeRotationDeg}°` : ''})</span>
      </div>
      <div class="tabs-group">
        ${
          extraOnly
            ? ''
            : `<button type="button" class="filter-tab active" id="tab-all" data-action="show-all">
          <span>كافة الملصقات (${totalRenderedLabels})</span>
        </button>`
        }
        ${filterTabsHtml}
      </div>
    </div>
    <button type="button" class="btn-print-all" data-action="print-all">
      <span>طباعة كافة الملصقات (${totalRenderedLabels})</span>
    </button>
  </div>

  <div class="printer-meta-bar no-print">
    <span>المقاس النشط: <strong>${widthMm}mm × ${heightMm}mm</strong> | التدوير: <strong>${adv.barcodeRotationDeg}°</strong> | التعريف: <strong>${escapeHtml(driverModeLabelAr)}</strong></span>
    <span>الإزاحة: <strong>X: ${offsetXMm}mm / Y: ${offsetYMm}mm</strong> | الحجم: <strong>${scalePct}%</strong> | الخط: <strong>${fontScale}%</strong> | النسخ: <strong>${copies}</strong></span>
  </div>

  <div class="preview-stage" id="preview-stage">
    ${labelPagesHtml}
  </div>

  <script nonce="${cspNonce}">
    (function() {
      function showAll() {
        document.querySelectorAll('.filter-tab').forEach(function(b) { b.classList.remove('active'); });
        var allBtn = document.getElementById('tab-all');
        if (allBtn) allBtn.classList.add('active');
        document.querySelectorAll('.label-wrapper').forEach(function(w) { w.style.display = 'flex'; });
      }
      function showTubeById(tubeId, btnEl) {
        document.querySelectorAll('.filter-tab').forEach(function(b) { b.classList.remove('active'); });
        if (btnEl) btnEl.classList.add('active');
        document.querySelectorAll('.label-wrapper').forEach(function(w) {
          w.style.display = w.getAttribute('data-tube-id') === tubeId ? 'flex' : 'none';
        });
      }
      function printAll() {
        document.body.classList.remove('print-single-mode');
        document.querySelectorAll('.label-wrapper').forEach(function(w) { w.classList.remove('print-active'); });
        showAll();
        setTimeout(function() { window.print(); }, 50);
      }
      function printSingle(index) {
        document.body.classList.add('print-single-mode');
        document.querySelectorAll('.label-wrapper').forEach(function(w) {
          var idx = parseInt(w.getAttribute('data-tube-index') || '', 10);
          if (idx === index) w.classList.add('print-active');
          else w.classList.remove('print-active');
        });
        setTimeout(function() {
          window.print();
          setTimeout(function() {
            document.body.classList.remove('print-single-mode');
            document.querySelectorAll('.label-wrapper').forEach(function(w) { w.classList.remove('print-active'); });
          }, 500);
        }, 50);
      }
      document.addEventListener('click', function(e) {
        var target = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
        if (!target) return;
        var action = target.getAttribute('data-action');
        if (action === 'show-all') showAll();
        else if (action === 'show-tube-id') showTubeById(target.getAttribute('data-tube-id') || '', target);
        else if (action === 'print-all') printAll();
        else if (action === 'print-single') {
          var idx = parseInt(target.getAttribute('data-tube-index') || '', 10);
          if (!isNaN(idx)) printSingle(idx);
        }
      });
      ${autoprint ? `window.addEventListener('load', function() { setTimeout(function() { window.print(); }, 220); });` : ''}
    })();
  </script>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'self'; script-src 'self' 'nonce-${cspNonce}'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:`,
    },
  });
}
