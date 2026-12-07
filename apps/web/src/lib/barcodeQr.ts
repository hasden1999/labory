import QRCode from 'qrcode';

export type ReportQrMode = 'OFFLINE_CARD' | 'WHATSAPP_LINK' | 'VERIFY_URL';

// Standard Code 128B pattern widths (bar, space, bar, space, bar, space)
const CODE128_PATTERNS: string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', // 0-9
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132', // 10-19
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211', // 20-29
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313', // 30-39
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331', // 40-49
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111', // 50-59
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214', // 60-69
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111', // 70-79
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141', // 80-89
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141', // 90-99
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112', // 100-106 (104=StartB, 106=Stop)
];

function escapeAttr(val: string): string {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normalizeAsciiDigits(val: unknown): string {
  if (val === undefined || val === null) return '';
  return String(val)
    .replace(/[٠-٩]/g, (d) => '0123456789'['٠١٢٣٤٥٦٧٨٩'.indexOf(d)])
    .replace(/[۰-۹]/g, (d) => '0123456789'['۰۱۲۳۴۵۶۷۸۹'.indexOf(d)]);
}

/**
 * Generates a scannable Code-128 (auto Code-128C for dense numeric / Code-128B for alphanumeric)
 * vector SVG barcode with ISO-compliant quiet zones for thermal label & analyzer scanners.
 */
export function generateRealCode128Svg(
  text: string,
  height = 32,
  options?: {
    moduleWidth?: number;
    fill?: string;
    centered?: boolean;
    maxWidth?: string;
    quietZoneModules?: number;
  }
): string {
  const cleanText = normalizeAsciiDigits(text).replace(/[^\x20-\x7E]/g, '').trim() || '000000';
  const useCode128C = /^\d{4,}$/.test(cleanText) && cleanText.length % 2 === 0;
  const startCode = useCode128C ? 105 : 104; // 105 = Start C (numeric pairs), 104 = Start B
  let checksum = startCode;
  const codes: number[] = [startCode];

  if (useCode128C) {
    for (let i = 0, pos = 1; i < cleanText.length; i += 2, pos++) {
      const pairVal = parseInt(cleanText.slice(i, i + 2), 10);
      codes.push(pairVal);
      checksum += pairVal * pos;
    }
  } else {
    for (let i = 0; i < cleanText.length; i++) {
      const codeVal = cleanText.charCodeAt(i) - 32;
      codes.push(codeVal);
      checksum += codeVal * (i + 1);
    }
  }

  codes.push(checksum % 103);
  codes.push(106); // Stop pattern

  let modules = '';
  for (const code of codes) {
    const pattern = CODE128_PATTERNS[code] || CODE128_PATTERNS[0];
    for (let j = 0; j < pattern.length; j++) {
      const w = parseInt(pattern[j], 10);
      const isBar = j % 2 === 0;
      modules += (isBar ? '1' : '0').repeat(w);
    }
  }

  const moduleWidth = options?.moduleWidth ?? 1.35;
  const quietZoneModules = Math.max(4, options?.quietZoneModules ?? 10);
  const quietZone = moduleWidth * quietZoneModules;
  const totalWidth = modules.length * moduleWidth + quietZone * 2;
  const fill = options?.fill || '#000000';
  const maxWidth = options?.maxWidth || '170px';

  let rects = '';
  let currentX = quietZone;
  for (let i = 0; i < modules.length; i++) {
    if (modules[i] === '1') {
      rects += `<rect x="${currentX.toFixed(2)}" y="0" width="${moduleWidth.toFixed(2)}" height="${height}" fill="${fill}" />`;
    }
    currentX += moduleWidth;
  }

  const styleAttr = options?.centered !== false
    ? `width: 100%; max-width: ${maxWidth}; height: auto; display: block; margin: 0 auto;`
    : `width: 100%; max-width: ${maxWidth}; height: auto; display: block;`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth.toFixed(2)} ${height}" preserveAspectRatio="xMidYMid meet" style="${styleAttr}" shape-rendering="crispEdges">${rects}</svg>`;
}

/**
 * Generates a genuinely scannable QR Code SVG synchronously using the `qrcode` matrix engine.
 * Combines all dark modules into one crisp SVG <path> with quiet-zone padding.
 */
export function generateRealQrSvg(payload: string, size = 64, fgColor = '#0f172a'): string {
  const safeInput = String(payload || '').trim() || 'LABRYO VERIFIED REPORT';
  // Keep payload within comfortable camera readability size for small print dimensions
  const boundedInput = safeInput.length > 900 ? `${safeInput.slice(0, 896)}...` : safeInput;

  try {
    const qr = QRCode.create(boundedInput, { errorCorrectionLevel: 'M' });
    const count = qr.modules.size;
    const margin = 2;
    const total = count + margin * 2;
    const parts: string[] = [];

    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.modules.get(r, c)) {
          parts.push(`M${c + margin},${r + margin}h1v1h-1z`);
        }
      }
    }

    const color = /^#[0-9a-fA-F]{3,8}$/.test(fgColor) ? fgColor : '#0f172a';
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${total} ${total}" role="img" aria-label="Verification QR Code" style="display:block; background:#ffffff; border-radius:4px;" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${parts.join('')}" fill="${escapeAttr(color)}"/></svg>`;
  } catch {
    // Fallback shorter payload guarantees QR creation never fails even on unusual input
    const fallbackQr = QRCode.create(boundedInput.slice(0, 120) || 'LABRYO', { errorCorrectionLevel: 'L' });
    const count = fallbackQr.modules.size;
    const margin = 2;
    const total = count + margin * 2;
    const parts: string[] = [];
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (fallbackQr.modules.get(r, c)) {
          parts.push(`M${c + margin},${r + margin}h1v1h-1z`);
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${total} ${total}" style="display:block; background:#ffffff; border-radius:4px;" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${parts.join('')}" fill="#0f172a"/></svg>`;
  }
}

function fnv1aHex(str: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const partA = (h1 >>> 0).toString(16).toUpperCase().padStart(4, '0').slice(0, 4);
  const partB = (h2 >>> 0).toString(16).toUpperCase().padStart(4, '0').slice(0, 4);
  return `${partA}-${partB}`;
}

function formatIsoDateShort(dateInput: unknown): string {
  if (!dateInput) return '-';
  const d = new Date(dateInput as any);
  if (isNaN(d.getTime())) return normalizeAsciiDigits(dateInput);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

function normalizeWhatsAppPhone(raw: string): string {
  const digits = normalizeAsciiDigits(raw).replace(/\D/g, '');
  if (!digits) return '';
  // Iraqi local numbers like 07701234567 -> 9647701234567
  if (digits.length === 11 && digits.startsWith('07')) {
    return `964${digits.slice(1)}`;
  }
  if (digits.startsWith('00')) {
    return digits.slice(2);
  }
  return digits;
}

export interface BuildReportQrPayloadParams {
  mode?: ReportQrMode | string | null;
  sample?: any;
  patient?: any;
  tests?: any[];
  settings?: any;
  baseUrl?: string;
  verifyToken?: string;
  isBlank?: boolean;
}

/**
 * Builds the scannable QR payload for reports according to the selected mode:
 * - OFFLINE_CARD (default): readable Lab + Patient + Key Results + Integrity Code card (works 100% offline).
 * - WHATSAPP_LINK: opens WhatsApp inquiry pre-filled with sample verification details.
 * - VERIFY_URL: links directly to the laboratory's verify endpoint (with HMAC `?t=` token when provided).
 */
export function buildReportQrPayload({
  mode,
  sample,
  patient,
  tests,
  settings,
  baseUrl,
  verifyToken,
  isBlank = false,
}: BuildReportQrPayloadParams): string {
  const labName = String(settings?.labName || 'Medical Laboratory').trim();
  const phone = normalizeAsciiDigits(settings?.phone || settings?.whatsappNumber || '').trim();
  const address = String(settings?.address || '').trim();
  const resolvedMode = (mode || settings?.qrCodeMode || 'OFFLINE_CARD') as ReportQrMode;

  if (isBlank) {
    const lines = [
      `LAB: ${labName}`,
      phone ? `TEL: ${phone}` : '',
      address ? `ADDR: ${address}` : '',
      settings?.accreditationBadge ? `CERT: ${settings.accreditationBadge}` : '',
    ].filter(Boolean);
    return lines.join('\n') || labName;
  }

  const sampleId = String(sample?.id || '');
  const sampleNumber = normalizeAsciiDigits(sample?.sampleNumber || sample?.id || '0000');
  const patientName = String(patient?.name || sample?.patient?.name || 'Patient').trim();
  const dateStr = formatIsoDateShort(sample?.createdAt);

  if (resolvedMode === 'VERIFY_URL') {
    const cleanBase = String(baseUrl || settings?.serverBaseUrl || 'http://127.0.0.1:8080').replace(/\/+$/, '');
    const tokenSuffix =
      typeof verifyToken === 'string' && verifyToken.trim()
        ? `?t=${encodeURIComponent(verifyToken.trim())}`
        : '';
    return `${cleanBase}/verify/${sampleId || sampleNumber}${tokenSuffix}`;
  }

  if (resolvedMode === 'WHATSAPP_LINK') {
    const waDigits = normalizeWhatsAppPhone(settings?.whatsappNumber || settings?.phone || '');
    if (waDigits.length >= 9) {
      const msg = `تحية طيبة (${labName}) - التحقق من التقرير الطبي رقم #${sampleNumber} للمريض: ${patientName} (${dateStr})`;
      return `https://wa.me/${waDigits}?text=${encodeURIComponent(msg)}`;
    }
  }

  // Default: OFFLINE_CARD (Readable directly by any smartphone camera with zero internet/LAN needed)
  const genderLabel = patient?.gender === 'FEMALE' ? 'F' : patient?.gender === 'MALE' ? 'M' : '';
  const ageLabel = patient?.age ? `${normalizeAsciiDigits(patient.age)}y` : '';
  const demoSuffix = [ageLabel, genderLabel].filter(Boolean).join('/');

  const allTests = Array.isArray(tests) ? tests : Array.isArray(sample?.tests) ? sample.tests : [];
  const summaryLines: string[] = [];

  for (const t of allTests) {
    if (summaryLines.length >= 10) break;
    const rawVal = String(t?.resultValue ?? '').trim();
    if (!rawVal) continue;
    const testTitle = String(t?.test?.code || t?.test?.name || t?.code || t?.name || 'Test').trim();
    if (rawVal.startsWith('{') && rawVal.includes('_formType')) {
      summaryLines.push(`• ${testTitle}: Completed (Panel)`);
      continue;
    }
    const cleanVal = normalizeAsciiDigits(rawVal).replace(/\s+/g, ' ');
    const compactVal = cleanVal.length > 44 ? `${cleanVal.slice(0, 41)}...` : cleanVal;
    const unit = String(t?.test?.unit || t?.unit || '').trim();
    const flag = t?.isAbnormal ? ' [!]' : '';
    summaryLines.push(`• ${testTitle}: ${compactVal}${unit && unit !== '-' ? ` ${unit}` : ''}${flag}`);
  }

  const headerLines = [
    `LAB: ${labName}`,
    phone ? `TEL: ${phone}` : '',
    `SID: #${sampleNumber} | ${dateStr}`,
    `PT: ${patientName}${demoSuffix ? ` (${demoSuffix})` : ''}`,
  ].filter(Boolean);

  if (summaryLines.length > 0) {
    headerLines.push('RESULTS:');
    headerLines.push(...summaryLines);
    const totalWithVal = allTests.filter((t) => String(t?.resultValue ?? '').trim() !== '').length;
    if (totalWithVal > summaryLines.length) {
      headerLines.push(`+${totalWithVal - summaryLines.length} more on paper`);
    }
  } else {
    headerLines.push('STATUS: Sample Registered');
  }

  const corePayload = headerLines.join('\n');
  const sig = fnv1aHex(`${labName}|${sampleId}|${sampleNumber}|${patientName}|${summaryLines.join(';')}`);
  return `${corePayload}\nVER: ${sig}`;
}
