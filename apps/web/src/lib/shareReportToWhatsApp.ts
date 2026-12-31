import { toEnglishDigits } from './formatters';

/**
 * Single entry point for sharing a medical report image/PDF to a patient's WhatsApp chat.
 *
 * - Priority 0 (Linked WhatsApp Web Session via QR): If a WhatsApp Web session is connected,
 *   sends the report directly in the background via POST /api/whatsapp/send-result (Baileys)
 *   with zero focus-stealing and zero manual clicks.
 * - Priority 1 (Inside the Electron desktop app): uses electronDesktop bridge.
 * - Priority 2 (Browser / Live Preview on host PC): invokes POST /api/whatsapp/share-desktop.
 */
export interface ShareReportResult {
  ok: boolean;
  mode: 'whatsapp_web' | 'desktop' | 'web';
  deliveryState?: 'delivered' | 'queued' | 'opened_manual' | 'failed';
  /** Arabic, user-facing message (success or failure explanation) */
  message: string;
}

interface ShareReportParams {
  sampleId: string;
  /** Phone already normalized or raw (e.g. 07XXXXXXXXX or 9647XXXXXXXXX) */
  phone: string;
  caption?: string;
  /** Optional report section (e.g. cbc, gue) */
  section?: string;
  /** Optional media format ('image' by default, or 'pdf' document) */
  format?: 'image' | 'pdf';
  /** Optional selected test IDs to include in the report */
  testIds?: string[];
  /** Optional paper size (A4 or A5) */
  paperSize?: 'A4' | 'A5';
  /** Optional hide previous results flag */
  hidePrevious?: boolean;
  /** Skip Baileys WhatsApp Web session and force Desktop Direct Share with report images */
  bypassWhatsAppWeb?: boolean;
  /** Whether sharing should also mark the sample as DELIVERED to the patient (default: true; set false for supervisor review or referring doctor shares) */
  markDelivered?: boolean;
  /** Recipient role for WhatsApp result sharing (default: 'PATIENT'; 'DOCTOR' disables marking patient delivery and uses doctor greeting) */
  recipientRole?: 'PATIENT' | 'DOCTOR';
  /** Optional referring doctor display name when recipientRole is 'DOCTOR' */
  doctorName?: string;
}

export interface ReportPdfParams {
  sampleId: string;
  sampleNumber?: string | number;
  patientName?: string;
  section?: string;
  testIds?: string[];
  paperSize?: 'A4' | 'A5';
  hidePrevious?: boolean;
  download?: boolean;
  reportDate?: string;
}

export function isLoopbackHostBrowser(): boolean {
  if (typeof window === 'undefined' || !window.location) return false;
  const host = String(window.location.hostname || '').trim().toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
}

export function buildWhatsAppAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {};
  try {
    const storage =
      typeof localStorage !== 'undefined'
        ? localStorage
        : typeof window !== 'undefined'
          ? (window as any).localStorage
          : undefined;
    if (storage && typeof storage.getItem === 'function') {
      const deviceToken = storage.getItem('labryo_device_token');
      if (deviceToken) {
        headers['x-device-token'] = deviceToken;
      }
      const wsId = storage.getItem('labryo_workstation_id');
      if (wsId) {
        headers['x-workstation-id'] = wsId;
      }
    }
  } catch {}
  if (extra) {
    Object.assign(headers, extra);
  }
  return headers;
}

export function buildReportPdfUrl(params: ReportPdfParams): string {
  const qs = new URLSearchParams();
  if (params.section && params.section !== 'all') qs.set('section', params.section);
  if (Array.isArray(params.testIds) && params.testIds.length > 0) {
    qs.set('testIds', params.testIds.join(','));
  }
  if (params.paperSize) qs.set('paperSize', params.paperSize);
  if (params.hidePrevious) qs.set('hidePrevious', 'true');
  if (params.reportDate && params.reportDate.trim()) qs.set('reportDate', params.reportDate.trim());
  if (params.download) qs.set('download', '1');
  qs.set('_t', String(Date.now()));
  const qStr = qs.toString();
  return `/api/samples/${encodeURIComponent(params.sampleId)}/pdf${qStr ? `?${qStr}` : ''}`;
}

export async function downloadReportPdf(
  params: ReportPdfParams
): Promise<{ ok: boolean; message: string; fileName?: string; blob?: Blob }> {
  try {
    const url = buildReportPdfUrl({ ...params, download: true });
    const res = await fetch(url, {
      cache: 'no-store',
      credentials: 'same-origin',
      headers: buildWhatsAppAuthHeaders(),
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      return {
        ok: false,
        message: errData?.message || 'تعذر توليد ملف PDF للتقرير الطبي.',
      };
    }
    const blob = await res.blob();
    const safePatient = (params.patientName || 'مريض').replace(/[\\/:*?"<>|\s]/g, '_');
    const numPart = params.sampleNumber ? `_${params.sampleNumber}` : '';
    const fileName = `تقرير_طبي_عينة${numPart}_${safePatient}.pdf`;

    const objectUrl = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = fileName;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
    }

    return {
      ok: true,
      fileName,
      blob,
      message: `تم حفظ ملف PDF (${fileName}) بنجاح ✓`,
    };
  } catch (err: any) {
    return {
      ok: false,
      message: err?.message || 'حدث خطأ أثناء حفظ ملف PDF.',
    };
  }
}

export async function shareReportPdfNative(
  params: ReportPdfParams & { title?: string; text?: string }
): Promise<{ ok: boolean; mode: 'native_share' | 'download'; message: string }> {
  try {
    const url = buildReportPdfUrl({ ...params, download: false });
    const res = await fetch(url, {
      cache: 'no-store',
      credentials: 'same-origin',
      headers: buildWhatsAppAuthHeaders(),
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      return {
        ok: false,
        mode: 'download',
        message: errData?.message || 'تعذر تجهيز ملف PDF للمشاركة.',
      };
    }
    const blob = await res.blob();
    const safePatient = (params.patientName || 'مريض').replace(/[\\/:*?"<>|\s]/g, '_');
    const numPart = params.sampleNumber ? `_${params.sampleNumber}` : '';
    const fileName = `تقرير_طبي_عينة${numPart}_${safePatient}.pdf`;

    if (typeof navigator !== 'undefined' && typeof (navigator as any).share === 'function') {
      try {
        const pdfFile = new File([blob], fileName, { type: 'application/pdf' });
        const canShare =
          typeof (navigator as any).canShare === 'function'
            ? (navigator as any).canShare({ files: [pdfFile] })
            : true;
        if (canShare) {
          await (navigator as any).share({
            title: params.title || `التقرير الطبي - ${params.patientName || ''}`,
            text: params.text || '',
            files: [pdfFile],
          });
          return {
            ok: true,
            mode: 'native_share',
            message: 'تمت مشاركة ملف PDF بنجاح ✓',
          };
        }
      } catch (shareErr: any) {
        if (shareErr?.name === 'AbortError') {
          return { ok: false, mode: 'native_share', message: 'تم إلغاء المشاركة.' };
        }
      }
    }

    // Fallback to direct file download on desktop browsers without Web Share files support
    const objectUrl = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = fileName;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
    }

    return {
      ok: true,
      mode: 'download',
      message: `تم تنزيل ملف PDF (${fileName}) بنجاح ويمكنك مشاركته مباشرة ✓`,
    };
  } catch (err: any) {
    return {
      ok: false,
      mode: 'download',
      message: err?.message || 'حدث خطأ أثناء مشاركة ملف PDF.',
    };
  }
}

function normalizePhone(raw: string): string {
  let clean = toEnglishDigits(raw || '').replace(/[^0-9]/g, '');
  if (clean.startsWith('07') && clean.length === 11) return '964' + clean.slice(1);
  if (clean.startsWith('7') && clean.length === 10) return '964' + clean;
  return clean;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('read-failed'));
    reader.readAsDataURL(blob);
  });
}

async function fetchReportPng(
  sampleId: string,
  section?: string,
  extra?: { testIds?: string[]; paperSize?: 'A4' | 'A5'; hidePrevious?: boolean }
): Promise<Blob> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 60000);
  try {
    const qs = new URLSearchParams({ format: 'png' });
    if (section && section !== 'all') qs.set('section', section);
    if (Array.isArray(extra?.testIds) && extra!.testIds.length > 0) qs.set('testIds', extra!.testIds.join(','));
    if (extra?.paperSize) qs.set('paperSize', extra.paperSize);
    if (extra?.hidePrevious) qs.set('hidePrevious', 'true');
    const res = await fetch(`/api/samples/${sampleId}/image?${qs.toString()}`, {
      signal: controller.signal,
      credentials: 'same-origin',
      headers: buildWhatsAppAuthHeaders(),
    });
    if (!res.ok) throw new Error(`image-http-${res.status}`);
    return await res.blob();
  } finally {
    clearTimeout(timeoutId);
  }
}

async function generateReportDataUrl(
  sampleId: string,
  section?: string,
  extra?: { testIds?: string[]; paperSize?: 'A4' | 'A5'; hidePrevious?: boolean }
): Promise<string> {
  const hasFilter = Boolean((extra?.testIds && extra.testIds.length > 0) || extra?.paperSize || extra?.hidePrevious);
  const bridge = typeof window !== 'undefined' ? (window as any).electronDesktop : undefined;
  if (!hasFilter && isLoopbackHostBrowser() && bridge?.generateReportImage) {
    try {
      const res = await bridge.generateReportImage({ sampleId, section });
      if (res?.success && res.dataUrl) {
        return res.dataUrl;
      }
    } catch (nativeErr) {
      console.warn('[WhatsAppShare] Native desktop image generation error:', nativeErr);
    }
  }

  try {
    const blob = await fetchReportPng(sampleId, section, extra);
    return await blobToDataUrl(blob);
  } catch (err) {
    console.warn('[WhatsAppShare] HTTP PNG generation fallback note:', err);
    return '';
  }
}

export async function generateReportDataUrls(
  sampleId: string,
  section?: string,
  extra?: { testIds?: string[]; paperSize?: 'A4' | 'A5'; hidePrevious?: boolean }
): Promise<string[]> {
  const hasFilter = Boolean((extra?.testIds && extra.testIds.length > 0) || extra?.paperSize || extra?.hidePrevious);
  const bridge = typeof window !== 'undefined' ? (window as any).electronDesktop : undefined;
  if (!hasFilter && isLoopbackHostBrowser() && bridge?.generateReportImage) {
    try {
      const res = await bridge.generateReportImage({ sampleId, section });
      if (res?.success && Array.isArray(res.dataUrls) && res.dataUrls.length > 0) {
        return res.dataUrls.filter(Boolean);
      }
    } catch (nativeErr) {
      console.warn('[WhatsAppShare] Native desktop multi-image generation note:', nativeErr);
    }
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 60000);
  try {
    const qsParams = new URLSearchParams();
    if (section && section !== 'all') qsParams.set('section', section);
    if (Array.isArray(extra?.testIds) && extra!.testIds.length > 0) qsParams.set('testIds', extra!.testIds.join(','));
    if (extra?.paperSize) qsParams.set('paperSize', extra.paperSize);
    if (extra?.hidePrevious) qsParams.set('hidePrevious', 'true');
    const qsStr = qsParams.toString();
    const qs = qsStr ? `?${qsStr}` : '';
    const res = await fetch(`/api/samples/${sampleId}/images${qs}`, {
      signal: controller.signal,
      cache: 'no-store',
      credentials: 'same-origin',
      headers: buildWhatsAppAuthHeaders(),
    });
    if (res.ok) {
      const data = await res.json();
      if (data && Array.isArray(data.pages) && data.pages.length > 0) {
        return data.pages.map((p: any) => p.dataUrl).filter(Boolean);
      }
    }
  } catch (err) {
    console.warn('[WhatsAppShare] /api/samples/[id]/images fetch note:', err);
  } finally {
    clearTimeout(timeoutId);
  }

  // Fallback to single page data URL
  const single = await generateReportDataUrl(sampleId, section, extra);
  return single ? [single] : [];
}

/**
 * Automatically sends the completed medical report via the linked WhatsApp Web session
 * when auto-send is enabled in settings. Runs silently in the background.
 */
export async function autoSendReportViaWhatsAppWeb({
  sampleId,
  phone,
  caption,
  section,
  format = 'image',
  testIds,
  paperSize,
  hidePrevious,
  forceSend = false,
  skipStatusPrecheck = false,
  markDelivered,
  recipientRole = 'PATIENT',
  doctorName,
}: ShareReportParams & { forceSend?: boolean; skipStatusPrecheck?: boolean }): Promise<ShareReportResult> {
  const isDoctorRecipient = recipientRole === 'DOCTOR';
  const effectiveMarkDelivered = isDoctorRecipient ? false : markDelivered !== false;
  const cleanPhone = normalizePhone(phone);
  if (!cleanPhone) {
    return {
      ok: false,
      mode: 'whatsapp_web',
      deliveryState: 'failed',
      message: isDoctorRecipient
        ? 'رقم هاتف الطبيب المحيل غير متوفر أو غير صالح للإرسال عبر واتساب.'
        : 'رقم هاتف المريض غير متوفر للإرسال التلقائي عبر واتساب.',
    };
  }

  try {
    if (!skipStatusPrecheck) {
      const statusRes = await fetch('/api/whatsapp/status', {
        cache: 'no-store',
        credentials: 'same-origin',
        headers: buildWhatsAppAuthHeaders(),
      });
      if (statusRes.status === 401 || statusRes.status === 403) {
        const errData = await statusRes.json().catch(() => ({}));
        return {
          ok: false,
          mode: 'whatsapp_web',
          deliveryState: 'failed',
          message:
            errData?.message ||
            (statusRes.status === 403
              ? 'صلاحية هذا الجهاز الفرعي لا تسمح بالإرسال عبر واتساب المختبر.'
              : 'يرجى إتمام اقتران هذا الجهاز بالشبكة المحلية من صفحة /connect أولاً.'),
        };
      }
      if (!statusRes.ok) {
        return {
          ok: false,
          mode: 'whatsapp_web',
          deliveryState: 'failed',
          message: 'تعذر التحقق من حالة اتصال واتساب ويب.',
        };
      }
      const statusData = await statusRes.json();
      const canUseWhatsAppWeb = Boolean(
        statusData?.connected || (statusData?.hasSavedSession && !statusData?.conflictBlocked)
      );
      if (!canUseWhatsAppWeb) {
        return {
          ok: false,
          mode: 'whatsapp_web',
          deliveryState: 'failed',
          message: 'تم حفظ النتيجة، ولكن واتساب ويب غير متصل حالياً. يرجى ربط الباركود من الإعدادات لتفعيل الإرسال التلقائي.',
        };
      }
    }

    // If format is 'image', on the host loopback Electron app, and no custom test/paper filters are applied,
    // use native Electron capture; on LAN Thin Client / browsers, let the central server generate images in memory.
    const hasFilter = Boolean((testIds && testIds.length > 0) || paperSize || hidePrevious);
    let imagesBase64: string[] = [];
    const bridge = typeof window !== 'undefined' ? (window as any).electronDesktop : undefined;
    if (format === 'image' && !hasFilter && isLoopbackHostBrowser() && bridge?.generateReportImage) {
      try {
        const res = await bridge.generateReportImage({ sampleId, section });
        if (res?.success && Array.isArray(res.dataUrls) && res.dataUrls.length > 0) {
          imagesBase64 = res.dataUrls.filter(Boolean);
        }
      } catch (e) {
        console.warn('[WhatsAppShare] Native capture skipped, server will generate images:', e);
      }
    }
    const imageBase64 = imagesBase64.length > 0 ? imagesBase64[0] : '';
    const isManualDirect = Boolean(forceSend);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 90000);
    let sendRes: Response;
    try {
      sendRes = await fetch('/api/whatsapp/send-result', {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildWhatsAppAuthHeaders({ 'Content-Type': 'application/json' }),
        signal: controller.signal,
        body: JSON.stringify({
          sampleId,
          phone: cleanPhone,
          caption,
          section,
          format,
          ...(Array.isArray(testIds) && testIds.length > 0 ? { testIds } : {}),
          ...(paperSize ? { paperSize } : {}),
          ...(hidePrevious ? { hidePrevious: true } : {}),
          ...(isDoctorRecipient ? { recipientRole: 'DOCTOR' } : {}),
          ...(isDoctorRecipient && doctorName ? { doctorName } : {}),
          ...(!effectiveMarkDelivered ? { markDelivered: false } : {}),
          autoSend: !isManualDirect,
          directSend: isManualDirect,
          forceSend: isManualDirect,
          ...(format === 'image' && imagesBase64.length > 0 ? { imagesBase64 } : {}),
          ...(format === 'image' && imageBase64 ? { imageBase64 } : {}),
        }),
      });
    } finally {
      clearTimeout(timeoutId);
    }

    const sendData = await sendRes.json().catch(() => ({}));
    if (sendRes.status === 401 || sendRes.status === 403) {
      return {
        ok: false,
        mode: 'whatsapp_web',
        deliveryState: 'failed',
        message:
          sendData?.message ||
          (sendRes.status === 403
            ? 'صلاحية هذا الجهاز لا تسمح بالإرسال عبر واتساب المختبر.'
            : 'يرجى تسجيل الدخول أو إتمام اقتران هذا الجهاز بالشبكة المحلية من صفحة /connect أولاً.'),
      };
    }
    if (sendRes.ok && sendData?.delivered) {
      return {
        ok: true,
        mode: 'whatsapp_web',
        deliveryState: 'delivered',
        message:
          sendData.message ||
          (isDoctorRecipient
            ? 'تم إرسال التقرير الطبي إلى واتساب الطبيب المحيل بنجاح ✓'
            : 'تم إرسال التقرير الطبي تلقائياً إلى واتساب المريض بنجاح ✓'),
      };
    }
    if ((sendRes.ok || sendRes.status === 202) && sendData?.queued) {
      return {
        ok: true,
        mode: 'whatsapp_web',
        deliveryState: 'queued',
        message:
          sendData.message ||
          'الواتساب يعيد الاتصال حالياً — تم حفظ التقرير في صندوق الصادر وسيُرسل تلقائياً فور عودة الاتصال.',
      };
    }

    return {
      ok: false,
      mode: 'whatsapp_web',
      deliveryState: 'failed',
      message: sendData?.message || 'تعذر الإرسال عبر واتساب ويب.',
    };
  } catch (err: any) {
    return {
      ok: false,
      mode: 'whatsapp_web',
      deliveryState: 'failed',
      message: err?.message || 'حدث خطأ أثناء الإرسال التلقائي عبر واتساب ويب.',
    };
  }
}

function notifySampleDeliveredBestEffort(sampleId: string, channel: string): void {
  if (!sampleId || typeof fetch !== 'function') return;
  try {
    void fetch(`/api/samples/${encodeURIComponent(sampleId)}/mark-delivered`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildWhatsAppAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ channel }),
      keepalive: true,
    }).catch(() => {});
  } catch {}
}

async function tryCopyDataUrlImageToBrowserClipboard(dataUrl: string): Promise<boolean> {
  if (
    !dataUrl ||
    typeof navigator === 'undefined' ||
    !navigator.clipboard?.write ||
    typeof (window as any).ClipboardItem !== 'function'
  ) {
    return false;
  }
  try {
    const res = await fetch(dataUrl);
    let blob = await res.blob();
    // Browser ClipboardItem broadly supports image/png; convert JPEG data URLs to PNG via canvas
    if (blob.type !== 'image/png' && typeof document !== 'undefined') {
      const img = new Image();
      const loaded = await new Promise<boolean>((resolve) => {
        img.onload = () => resolve(true);
        img.onerror = () => resolve(false);
        img.src = dataUrl;
      });
      if (loaded && img.naturalWidth > 0 && img.naturalHeight > 0) {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0);
          const pngBlob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob((b) => resolve(b), 'image/png')
          );
          if (pngBlob) blob = pngBlob;
        }
      }
    }
    if (blob.type !== 'image/png') return false;
    const ClipboardItemCtor = (window as any).ClipboardItem;
    await navigator.clipboard.write([new ClipboardItemCtor({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}

export async function shareReportToWhatsApp({
  sampleId,
  phone,
  caption,
  section,
  format = 'image',
  testIds,
  paperSize,
  hidePrevious,
  bypassWhatsAppWeb = false,
  markDelivered = true,
  recipientRole = 'PATIENT',
  doctorName,
}: ShareReportParams): Promise<ShareReportResult> {
  const isDoctorRecipient = recipientRole === 'DOCTOR';
  const effectiveMarkDelivered = isDoctorRecipient ? false : markDelivered;
  const cleanPhone = normalizePhone(phone);
  if (!cleanPhone) {
    return {
      ok: false,
      mode: 'desktop',
      deliveryState: 'failed',
      message: isDoctorRecipient
        ? 'رقم هاتف الطبيب المحيل غير متوفر أو غير صالح.'
        : 'رقم الهاتف غير متوفر أو غير صالح.',
    };
  }

  const isLoopback = isLoopbackHostBrowser();

  // Priority 0: If WhatsApp Web is linked on the main server (connected or has a valid saved session),
  // dispatch directly via the central server (Baileys + Outbox) without falling back to local whatsapp://.
  if (!bypassWhatsAppWeb) {
    try {
      const statusRes = await fetch('/api/whatsapp/status', {
        cache: 'no-store',
        credentials: 'same-origin',
        headers: buildWhatsAppAuthHeaders(),
      });
      if (statusRes.status === 401 || statusRes.status === 403) {
        return {
          ok: false,
          mode: 'whatsapp_web',
          deliveryState: 'failed',
          message:
            statusRes.status === 403
              ? 'صلاحية هذا الجهاز الفرعي لا تسمح بالإرسال عبر واتساب المختبر.'
              : 'يرجى إتمام اقتران هذا الجهاز بالشبكة المحلية من صفحة /connect أولاً.',
        };
      }
      if (statusRes.ok) {
        const statusData = await statusRes.json();
        const canUseWhatsAppWeb = Boolean(
          statusData?.connected || (statusData?.hasSavedSession && !statusData?.conflictBlocked)
        );
        if (canUseWhatsAppWeb) {
          const directRes = await autoSendReportViaWhatsAppWeb({
            sampleId,
            phone: cleanPhone,
            caption,
            section,
            format,
            testIds,
            paperSize,
            hidePrevious,
            markDelivered: effectiveMarkDelivered,
            recipientRole,
            doctorName,
            forceSend: true,
            skipStatusPrecheck: true,
          });
          return directRes;
        }
        if (!isLoopback) {
          return {
            ok: false,
            mode: 'whatsapp_web',
            deliveryState: 'failed',
            message:
              'واتساب المختبر غير مربوط بالباركود (QR) على الحاسبة الرئيسية حالياً. يرجى ربط الرقم من صفحة «ربط الواتساب» على الحاسبة الرئيسية لتفعيل الإرسال المباشر من جميع الأجهزة الفرعية.',
          };
        }
        if (format === 'pdf') {
          // Host loopback fallback when WhatsApp Web is not linked: download PDF and open WhatsApp chat
          const dl = await downloadReportPdf({ sampleId, section, testIds, paperSize, hidePrevious });
          if (!dl.ok) {
            return { ok: false, mode: 'web', deliveryState: 'failed', message: dl.message };
          }
          const encodedText = caption ? `&text=${encodeURIComponent(caption)}` : '';
          const desktopUrl = `whatsapp://send?phone=${cleanPhone}${encodedText}`;
          try {
            window.location.href = desktopUrl;
          } catch {
            window.open(desktopUrl, '_blank');
          }
          if (effectiveMarkDelivered) {
            notifySampleDeliveredBestEffort(sampleId, 'WHATSAPP_PDF_HANDOFF');
          }
          return {
            ok: true,
            mode: 'desktop',
            deliveryState: 'opened_manual',
            message: isDoctorRecipient
              ? `تم تنزيل ملف PDF (${dl.fileName}) وفتح محادثة الطبيب المحيل في واتساب؛ يمكنك سحب الملف وإرساله مباشرة (أو ربط واتساب ويب من الإعدادات للإرسال المباشر).`
              : `تم تنزيل ملف PDF (${dl.fileName}) وفتح محادثة المريض في واتساب؛ يمكنك سحب الملف وإرساله مباشرة (أو ربط واتساب ويب من الإعدادات للإرسال المباشر).`,
          };
        }
      } else if (!isLoopback) {
        return {
          ok: false,
          mode: 'whatsapp_web',
          deliveryState: 'failed',
          message: 'تعذر التحقق من حالة واتساب المختبر على الحاسبة الرئيسية. تأكد من الاتصال بالشبكة المحلية وحاول مرة أخرى.',
        };
      }
    } catch {
      if (!isLoopback) {
        return {
          ok: false,
          mode: 'whatsapp_web',
          deliveryState: 'failed',
          message: 'تعذر الاتصال بالحاسبة الرئيسية للتحقق من حالة واتساب المختبر.',
        };
      }
    }
  }

  const extra = { testIds, paperSize, hidePrevious };
  const bridge = typeof window !== 'undefined' ? (window as any).electronDesktop : undefined;

  // Path 1: Inside Electron Desktop App
  if (bridge?.shareToWhatsApp) {
    const imagesBase64 = await generateReportDataUrls(sampleId, section, extra);
    if (!imagesBase64 || imagesBase64.length === 0) {
      return {
        ok: false,
        mode: 'desktop',
        deliveryState: 'failed',
        message: 'تعذر تجهيز صور التقرير، لم يتم فتح واتساب. أعد المحاولة.',
      };
    }

    try {
      const res = await bridge.shareToWhatsApp({
        phone: cleanPhone,
        imagesBase64,
        imageBase64: imagesBase64[0],
        caption,
      });
      if (res?.success) {
        if (effectiveMarkDelivered) {
          notifySampleDeliveredBestEffort(sampleId, 'WHATSAPP_DESKTOP_ELECTRON');
        }
        return {
          ok: true,
          mode: 'desktop',
          deliveryState: 'delivered',
          message:
            imagesBase64.length > 1
              ? `تم إرسال ${imagesBase64.length} صور للتقرير مع الكليشة عبر واتساب لسطح المكتب بنجاح ✓`
              : 'تم إرسال صورة التقرير مع الكليشة عبر واتساب لسطح المكتب بنجاح ✓',
        };
      }
      if (res?.opened) {
        return {
          ok: true,
          mode: 'desktop',
          deliveryState: 'opened_manual',
          message:
            res?.error ||
            'تم فتح المحادثة في واتساب ونسخ صور التقرير في الحافظة — اضغط Ctrl+V للإرفاق والإرسال.',
        };
      }
      return {
        ok: false,
        mode: 'desktop',
        deliveryState: 'failed',
        message: res?.error || 'تعذر فتح تطبيق واتساب لسطح المكتب.',
      };
    } catch (err: any) {
      console.warn('[WhatsAppShare] bridge error:', err);
      return {
        ok: false,
        mode: 'desktop',
        deliveryState: 'failed',
        message: 'تعذر الاتصال بخدمة سطح المكتب لفتح واتساب.',
      };
    }
  }

  // Path 2: Browser / Live Preview -> Generate separate PNGs, write first to Clipboard, and invoke Host Automation
  let imagesBase64: string[] = [];
  try {
    imagesBase64 = await generateReportDataUrls(sampleId, section, extra);
  } catch (err) {
    console.warn('[WhatsAppShare] browser images generation failed:', err);
  }

  // Trigger server-side multi-format clipboard & auto-paste automation ONLY on host loopback
  // (/api/whatsapp/share-desktop is strictly loopback-only and returns 403 on LAN devices).
  if (isLoopback) {
    try {
      const res = await fetch('/api/whatsapp/share-desktop', {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildWhatsAppAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          sampleId,
          phone: cleanPhone,
          caption,
          section,
          ...(Array.isArray(testIds) && testIds.length > 0 ? { testIds } : {}),
          ...(paperSize ? { paperSize } : {}),
          ...(hidePrevious ? { hidePrevious: true } : {}),
          imagesBase64,
          imageBase64: imagesBase64.length > 0 ? imagesBase64[0] : '',
        }),
      });
      if (res.ok) {
        if (effectiveMarkDelivered) {
          notifySampleDeliveredBestEffort(sampleId, 'WHATSAPP_DESKTOP_SERVER');
        }
        return {
          ok: true,
          mode: 'desktop',
          message: imagesBase64.length > 1
            ? `تم فتح المحادثة في واتساب لسطح المكتب وإرفاق ${imagesBase64.length} صور منفصلة مع النص بنجاح.`
            : 'تم فتح المحادثة في واتساب لسطح المكتب وإرفاق صورة التقرير الطبي مع النص بنجاح.',
        };
      }
    } catch (e) {
      console.warn('[WhatsAppShare] server dispatch failed:', e);
    }
  }

  // Fallback direct user-gesture navigation if server endpoint was unreachable (e.g. LAN browser):
  // copy first report image to the browser clipboard so the operator can immediately paste with Ctrl+V.
  const copiedImageToClipboard =
    imagesBase64.length > 0 ? await tryCopyDataUrlImageToBrowserClipboard(imagesBase64[0]) : false;

  const encodedText = caption ? `&text=${encodeURIComponent(caption)}` : '';
  const desktopUrl = `whatsapp://send?phone=${cleanPhone}${encodedText}`;
  try {
    window.location.href = desktopUrl;
  } catch {
    window.open(desktopUrl, '_blank');
  }
  if (effectiveMarkDelivered) {
    notifySampleDeliveredBestEffort(sampleId, 'WHATSAPP_DESKTOP_LINK');
  }

  return {
    ok: true,
    mode: 'desktop',
    message: copiedImageToClipboard
      ? 'تم فتح المحادثة في واتساب ونسخ صورة التقرير في الحافظة — اضغط Ctrl+V داخل المحادثة لإرفاق الصورة ثم إرسال.'
      : 'تم فتح المحادثة بالنص فقط لأن أتمتة سطح المكتب غير متاحة من هذا المتصفح؛ استخدم تطبيق سطح المكتب أو انسخ صور التقرير لإرفاقها.',
  };
}
