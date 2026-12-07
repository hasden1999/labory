/**
 * Magic-Byte Image Upload Validator & Safe CSS URL Sanitizer (AUD-50 / AUD-05)
 *
 * Security invariants:
 * 1. Validates actual decoded binary Magic Bytes (`PNG`, `JPEG`, `WebP`, `GIF`),
 *    never trusting declared MIME prefixes alone.
 * 2. Strictly rejects `image/svg+xml` (stored XSS vector) and remote `http(s)://`
 *    URLs (SSRF / offline breakage / tracking beacon).
 * 3. Enforces hard decoded byte caps (`2 MB` for logo/watermark/stamp, `5 MB` for
 *    A4/A5 full-page letterhead backgrounds) to protect SQLite and memory.
 */

export const IMAGE_MAX_BYTES_LOGO = 2 * 1024 * 1024; // 2 MB
export const IMAGE_MAX_BYTES_LETTERHEAD = 5 * 1024 * 1024; // 5 MB

export class InvalidUploadedImageError extends Error {
  readonly code = 'INVALID_IMAGE_UPLOAD';
  readonly status = 400;
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = 'InvalidUploadedImageError';
    this.field = field;
  }
}

type DetectedImageType = 'png' | 'jpeg' | 'webp' | 'gif';

const DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i;
const SAFE_RELATIVE_IMAGE_PATH_RE = /^\/[a-zA-Z0-9_./-]+\.(png|jpe?g|webp|gif)$/i;

export function detectImageMagicBytes(buf: Buffer): DetectedImageType | null {
  if (!buf || buf.length < 4) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'png';
  }

  // JPEG: FF D8 FF
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'jpeg';
  }

  // WebP: "RIFF" .... "WEBP"
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'webp';
  }

  // GIF: "GIF87a" or "GIF89a"
  if (
    buf.length >= 6 &&
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) &&
    buf[5] === 0x61
  ) {
    return 'gif';
  }

  return null;
}

export interface ImageValidationResult {
  ok: boolean;
  value?: string;
  detectedType?: DetectedImageType | 'relative';
  byteLength?: number;
  reason?: string;
}

export function validateUploadedImageDataUrl(
  raw: unknown,
  maxBytes: number = IMAGE_MAX_BYTES_LOGO
): ImageValidationResult {
  if (raw === null || raw === undefined) {
    return { ok: true, value: '' };
  }
  if (typeof raw !== 'string') {
    return { ok: false, reason: 'تنسيق الصورة غير صالح (يجب أن يكون نص Data URL أو مساراً محلياً).' };
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, value: '' };
  }

  // Explicitly block remote URLs, SVG, javascript:, file:, and CSS/HTML breakouts
  if (/[\r\n"'()<>\\]/.test(trimmed)) {
    return { ok: false, reason: 'رابط الصورة يحتوي على محارف غير مسموح بها.' };
  }
  if (/^https?:\/\//i.test(trimmed) || /^file:/i.test(trimmed) || /^javascript:/i.test(trimmed)) {
    return { ok: false, reason: 'الروابط الخارجية غير مسموح بها للصور؛ يرجى رفع ملف صورة محلي (PNG/JPEG/WebP/GIF).' };
  }
  if (/^data:image\/svg\+xml/i.test(trimmed)) {
    return { ok: false, reason: 'ملفات SVG غير مسموح بها لأسباب أمنية؛ يرجى استخدام PNG أو JPEG أو WebP.' };
  }

  // Allow safe relative local public assets (e.g. /logo.png) with zero path traversal
  if (trimmed.startsWith('/')) {
    if (trimmed.includes('..') || trimmed.startsWith('//') || !SAFE_RELATIVE_IMAGE_PATH_RE.test(trimmed)) {
      return { ok: false, reason: 'مسار الصورة المحلي غير صالح.' };
    }
    return { ok: true, value: trimmed, detectedType: 'relative', byteLength: 0 };
  }

  const match = DATA_IMAGE_RE.exec(trimmed);
  if (!match) {
    return {
      ok: false,
      reason: 'صيغة الصورة غير مدعومة؛ الصيغ المسموح بها فقط هي PNG وJPEG وWebP وGIF.',
    };
  }

  const declaredSubtype = match[1].toLowerCase() === 'jpg' ? 'jpeg' : match[1].toLowerCase();
  const base64Clean = match[2].replace(/\s+/g, '');

  // Pre-check estimated byte length before decoding massive payloads into memory
  const estimatedBytes = Math.floor((base64Clean.length * 3) / 4);
  if (estimatedBytes > maxBytes + 64) {
    const maxMb = (maxBytes / (1024 * 1024)).toFixed(0);
    return {
      ok: false,
      reason: `حجم الصورة يتجاوز الحد الأقصى المسموح به (${maxMb} MB).`,
    };
  }

  let decoded: Buffer;
  try {
    decoded = Buffer.from(base64Clean, 'base64');
  } catch {
    return { ok: false, reason: 'تعذر فك تشفير بيانات الصورة (Base64 غير صالح).' };
  }

  if (decoded.length === 0) {
    return { ok: false, reason: 'ملف الصورة فارغ.' };
  }
  if (decoded.length > maxBytes) {
    const maxMb = (maxBytes / (1024 * 1024)).toFixed(0);
    return {
      ok: false,
      reason: `حجم الصورة يتجاوز الحد الأقصى المسموح به (${maxMb} MB).`,
    };
  }

  const detected = detectImageMagicBytes(decoded);
  if (!detected) {
    return {
      ok: false,
      reason: 'محتوى الملف الثنائي لا يطابق صورة صالحة (Magic Bytes غير صحيحة).',
    };
  }
  if (detected !== declaredSubtype) {
    return {
      ok: false,
      reason: `نوع الملف الفعلي (${detected.toUpperCase()}) لا يطابق الامتداد المعلن (${declaredSubtype.toUpperCase()}).`,
    };
  }

  return {
    ok: true,
    value: `data:image/${declaredSubtype};base64,${base64Clean}`,
    detectedType: detected,
    byteLength: decoded.length,
  };
}

/**
 * Sanitizes an image URL before interpolating into HTML `<img src>` or CSS `url('...')`.
 * Allows ONLY raster `data:image/(png|jpeg|jpg|webp|gif);base64,...` or safe relative `/...` paths.
 * Blocks `svg+xml`, `http(s)://`, `javascript:`, `file:`, and CSS/HTML breakout chars.
 */
export function sanitizeSafeImageUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n"'()<>\\]/.test(trimmed)) return '';
  if (trimmed.startsWith('/')) {
    if (trimmed.includes('..') || trimmed.startsWith('//')) return '';
    return SAFE_RELATIVE_IMAGE_PATH_RE.test(trimmed) ? trimmed : '';
  }
  if (DATA_IMAGE_RE.test(trimmed)) {
    return trimmed;
  }
  return '';
}
