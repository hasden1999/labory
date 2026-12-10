import type {
  LanNotificationCategory,
  LanNotificationItem,
  RawSseEventLike,
  WorkstationNotificationPrefs,
} from '../model/types';

export const NOTIFICATION_PREFS_STORAGE_KEY = 'labryo_lan_notification_prefs_v1';
export const MAX_STORED_NOTIFICATIONS = 30;
export const NOTIFICATION_DEDUP_WINDOW_MS = 4000;

export const NOTIFICATION_CATEGORY_META: Record<
  LanNotificationCategory,
  { labelAr: string; shortDescAr: string }
> = {
  SAMPLE_CREATED: {
    labelAr: 'تسجيل مريض / طلب جديد',
    shortDescAr: 'عند تسجيل عينة جديدة في الاستقبال (مع تمييز STAT)',
  },
  TUBES_COLLECTED: {
    labelAr: 'اكتمال سحب العينات',
    shortDescAr: 'عند تأكيد سحب أنابيب المريض في سحب الدم',
  },
  RESULT_READY: {
    labelAr: 'اكتمال النتيجة وجاهزيتها',
    shortDescAr: 'عند اكتمال إدخال نتائج المريض للطباعة والتسليم',
  },
  PANIC_VALUE: {
    labelAr: 'تنبيهات القيم الحرجة (Panic)',
    shortDescAr: 'عند رصد نتيجة حرجة تستوجب الانتباه الفوري',
  },
  DEVICE_IMPORT: {
    labelAr: 'وصول نتائج من الأجهزة الطبية',
    shortDescAr: 'عند استيراد نتائج تلقائياً من جهاز تحليل متصل',
  },
  SUPERVISOR_REVIEW: {
    labelAr: 'طلبات وملاحظات مراجعة المشرف',
    shortDescAr: 'عند إرسال عينة لمراجعة المشرف أو تسجيل ملاحظته',
  },
};

export function createDefaultNotificationPrefs(): WorkstationNotificationPrefs {
  return {
    enabled: true,
    soundEnabled: true,
    desktopNativeEnabled: true,
    suppressSelf: true,
    categories: {
      SAMPLE_CREATED: true,
      TUBES_COLLECTED: true,
      RESULT_READY: true,
      PANIC_VALUE: true,
      DEVICE_IMPORT: true,
      SUPERVISOR_REVIEW: true,
    },
  };
}

export function loadWorkstationNotificationPrefs(): WorkstationNotificationPrefs {
  const defaults = createDefaultNotificationPrefs();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(NOTIFICATION_PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaults;
    return {
      enabled: parsed.enabled !== false,
      soundEnabled: parsed.soundEnabled !== false,
      desktopNativeEnabled: parsed.desktopNativeEnabled !== false,
      suppressSelf: parsed.suppressSelf !== false,
      categories: {
        SAMPLE_CREATED: parsed.categories?.SAMPLE_CREATED !== false,
        TUBES_COLLECTED: parsed.categories?.TUBES_COLLECTED !== false,
        RESULT_READY: parsed.categories?.RESULT_READY !== false,
        PANIC_VALUE: parsed.categories?.PANIC_VALUE !== false,
        DEVICE_IMPORT: parsed.categories?.DEVICE_IMPORT !== false,
        SUPERVISOR_REVIEW: parsed.categories?.SUPERVISOR_REVIEW !== false,
      },
    };
  } catch {
    return defaults;
  }
}

export function saveWorkstationNotificationPrefs(prefs: WorkstationNotificationPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(NOTIFICATION_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {}
}

/**
 * Classifies a Zero-PHI SSE NetworkEvent into a workstation notification item,
 * enforcing self-echo suppression and per-workstation category preferences.
 */
export function classifyNetworkEventToNotification(
  event: RawSseEventLike,
  localWorkstationId: string | null | undefined,
  prefs: WorkstationNotificationPrefs
): LanNotificationItem | null {
  if (!prefs.enabled || !event || typeof event !== 'object') return null;

  const type = String(event.type || '').toUpperCase();
  const action = String(event.action || '').toUpperCase();
  const data = event.data && typeof event.data === 'object' ? event.data : {};
  const subtype = String(data.eventSubtype || '').toUpperCase();
  const actorWsId = typeof data.actorWorkstationId === 'string' ? data.actorWorkstationId.trim() : '';

  // Suppress self-echo from the same workstation unless disabled by user
  if (
    prefs.suppressSelf &&
    actorWsId &&
    localWorkstationId &&
    actorWsId === localWorkstationId
  ) {
    return null;
  }

  const sampleId = typeof event.recordId === 'string' && event.recordId.trim() ? event.recordId.trim() : undefined;
  const sampleNumber = data.sampleNumber !== undefined && data.sampleNumber !== null ? data.sampleNumber : undefined;
  const numTag = sampleNumber !== undefined ? `#${sampleNumber}` : '';
  const isUrgent = Boolean(data.isUrgent);
  const timestamp = typeof event.timestamp === 'number' && event.timestamp > 0 ? event.timestamp : Date.now();
  const eventId = typeof event.eventId === 'number' ? event.eventId : undefined;

  // 1. New Sample Registered
  if (type === 'SAMPLE' && action === 'CREATE') {
    if (!prefs.categories.SAMPLE_CREATED) return null;
    const testsCount = Number(data.testsCount || 0);
    return {
      id: `notif_${eventId ?? timestamp}_sample_new_${sampleId ?? ''}`,
      eventId,
      category: 'SAMPLE_CREATED',
      severity: isUrgent ? 'urgent' : 'info',
      title: isUrgent ? `حالة مستعجلة (STAT) — طلب جديد ${numTag}` : `تسجيل مريض جديد ${numTag}`,
      body:
        testsCount > 0
          ? `تم تسجيل طلب جديد (${testsCount} فحص)${isUrgent ? ' — أولوية قصوى' : ''}.`
          : `تم تسجيل طلب جديد على الشبكة${isUrgent ? ' — أولوية قصوى' : ''}.`,
      sampleId,
      sampleNumber,
      isUrgent,
      timestamp,
      read: false,
    };
  }

  // 2. Tubes Collected in Phlebotomy
  if (
    type === 'SAMPLE' &&
    action === 'UPDATE' &&
    (subtype === 'TUBES_COLLECTED' || data.tubeAction === 'COLLECT_ALL' || data.tubeAction === 'COLLECT')
  ) {
    if (!prefs.categories.TUBES_COLLECTED) return null;
    return {
      id: `notif_${eventId ?? timestamp}_tubes_${sampleId ?? ''}`,
      eventId,
      category: 'TUBES_COLLECTED',
      severity: 'info',
      title: `اكتمال سحب العينات ${numTag}`,
      body: `تم سحب أنابيب العينة ${numTag} وإرسالها للتحليل.`,
      sampleId,
      sampleNumber,
      isUrgent,
      timestamp,
      read: false,
    };
  }

  // 3. Device Automated Results Imported
  if (type === 'RESULT' && subtype === 'DEVICE_IMPORT') {
    if (!prefs.categories.DEVICE_IMPORT) return null;
    return {
      id: `notif_${eventId ?? timestamp}_device_${sampleId ?? ''}`,
      eventId,
      category: 'DEVICE_IMPORT',
      severity: 'info',
      title: `وصول نتائج من جهاز التحليل ${numTag}`,
      body: `تم استيراد نتائج آلية من جهاز التحليل للعينة ${numTag}.`,
      sampleId,
      sampleNumber,
      timestamp,
      read: false,
    };
  }

  // 4. Critical / Panic Value Detected
  if (type === 'RESULT' && (subtype === 'PANIC_VALUE' || Boolean(data.hasCritical))) {
    if (!prefs.categories.PANIC_VALUE) return null;
    return {
      id: `notif_${eventId ?? timestamp}_panic_${sampleId ?? ''}`,
      eventId,
      category: 'PANIC_VALUE',
      severity: 'urgent',
      title: `تنبيه قيمة حرجة (Panic) — عينة ${numTag}`,
      body: `تم رصد قيمة حرجة في نتائج العينة ${numTag} تستوجب المراجعة الفورية.`,
      sampleId,
      sampleNumber,
      isUrgent: true,
      timestamp,
      read: false,
    };
  }

  // 5. Results Completed & Ready for Delivery
  const normalizedStatus = String(data.status || '').toUpperCase();
  if (
    type === 'RESULT' &&
    (subtype === 'RESULT_READY' || normalizedStatus === 'READY' || normalizedStatus === 'COMPLETED')
  ) {
    if (!prefs.categories.RESULT_READY) return null;
    return {
      id: `notif_${eventId ?? timestamp}_ready_${sampleId ?? ''}`,
      eventId,
      category: 'RESULT_READY',
      severity: 'success',
      title: `اكتمال نتيجة المريض ${numTag}`,
      body: `أصبحت نتائج العينة ${numTag} مكتملة وجاهزة للطباعة والتسليم.`,
      sampleId,
      sampleNumber,
      isUrgent,
      timestamp,
      read: false,
    };
  }

  // 6. Supervisor Advisory Review Events
  if (type === 'REVIEW') {
    if (!prefs.categories.SUPERVISOR_REVIEW) return null;
    const reviewStatus = String(data.reviewStatus || '').toUpperCase();
    if (reviewStatus === 'REVIEWED') {
      return {
        id: `notif_${eventId ?? timestamp}_rev_done_${sampleId ?? ''}`,
        eventId,
        category: 'SUPERVISOR_REVIEW',
        severity: 'success',
        title: `تمت مراجعة المشرف للعينة ${numTag}`,
        body: `سجّل المشرف إتمام مراجعة العينة ${numTag}${data.hasNote ? ' مع إضافة ملاحظة للفني' : ''}.`,
        sampleId,
        sampleNumber,
        timestamp,
        read: false,
      };
    }
    if (reviewStatus === 'SHARED_WHATSAPP') {
      return {
        id: `notif_${eventId ?? timestamp}_rev_wa_${sampleId ?? ''}`,
        eventId,
        category: 'SUPERVISOR_REVIEW',
        severity: 'info',
        title: `مشاركة العينة ${numTag} مع المشرف عبر واتساب`,
        body: `تمت مشاركة تقرير العينة ${numTag} للمشرف عبر واتساب للمراجعة.`,
        sampleId,
        sampleNumber,
        timestamp,
        read: false,
      };
    }
    return {
      id: `notif_${eventId ?? timestamp}_rev_req_${sampleId ?? ''}`,
      eventId,
      category: 'SUPERVISOR_REVIEW',
      severity: 'warning',
      title: `طلب مراجعة المشرف — عينة ${numTag}`,
      body: `توجد عينة (${numTag}) بانتظار اطلاع المشرف (التسليم يبقى متاحاً).`,
      sampleId,
      sampleNumber,
      timestamp,
      read: false,
    };
  }

  return null;
}

export function isDuplicateNotification(
  incoming: LanNotificationItem,
  existing: LanNotificationItem[],
  windowMs = NOTIFICATION_DEDUP_WINDOW_MS
): boolean {
  return existing.some(
    (item) =>
      item.category === incoming.category &&
      item.sampleId &&
      incoming.sampleId &&
      item.sampleId === incoming.sampleId &&
      Math.abs(incoming.timestamp - item.timestamp) <= windowMs
  );
}
