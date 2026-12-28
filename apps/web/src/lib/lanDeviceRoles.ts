import { canRoleAccessRoute, type StaffRole } from './staffRoles';

export type PairedDeviceRole =
  | 'ADMIN'
  | 'PATHOLOGIST'
  | 'TECHNICIAN'
  | 'RECEPTION'
  | 'ACCOUNTANT'
  | 'OPERATOR'
  | 'VIEWER';

export const DEFAULT_PAIRED_DEVICE_ROLE: PairedDeviceRole = 'ADMIN';

export const VALID_PAIRED_DEVICE_ROLES: readonly PairedDeviceRole[] = [
  'ADMIN',
  'PATHOLOGIST',
  'TECHNICIAN',
  'RECEPTION',
  'ACCOUNTANT',
  'OPERATOR',
  'VIEWER',
] as const;

const VALID_PAIRED_DEVICE_ROLE_SET = new Set<string>(VALID_PAIRED_DEVICE_ROLES);

export interface PairedDeviceRoleMeta {
  role: PairedDeviceRole;
  labelAr: string;
  shortLabelAr: string;
  descriptionAr: string;
  mappedStaffRole: StaffRole | null;
  isFullAccess: boolean;
  badgeBg: string;
  badgeColor: string;
  badgeBorder: string;
}

export const PAIRED_DEVICE_ROLE_META: Record<PairedDeviceRole, PairedDeviceRoleMeta> = {
  ADMIN: {
    role: 'ADMIN',
    labelAr: 'كامل الصلاحيات (إدارة كاملة)',
    shortLabelAr: 'كامل الصلاحيات',
    descriptionAr:
      'يعمل الحاسوب الفرعي بصلاحيات كاملة مطابقة للحاسبة الرئيسية (المرضى، النتائج، المالية، الكتالوج، الإعدادات، والأجهزة) باستثناء النسخ الاحتياطي المحلي للخادم.',
    mappedStaffRole: 'OWNER',
    isFullAccess: true,
    badgeBg: 'rgba(16, 185, 129, 0.14)',
    badgeColor: '#059669',
    badgeBorder: 'rgba(16, 185, 129, 0.35)',
  },
  PATHOLOGIST: {
    role: 'PATHOLOGIST',
    labelAr: 'طبيب مختص / مشرف (نتائج واعتماد)',
    shortLabelAr: 'طبيب / مشرف',
    descriptionAr:
      'تسجيل المرضى، إدخال واعتماد النتائج، التعديل الرسمي بعد الطباعة، الأجهزة، والكواشف — دون الإعدادات الإدارية أو الأرباح الصافية.',
    mappedStaffRole: 'PATHOLOGIST',
    isFullAccess: false,
    badgeBg: 'rgba(13, 148, 136, 0.14)',
    badgeColor: '#0f766e',
    badgeBorder: 'rgba(13, 148, 136, 0.35)',
  },
  TECHNICIAN: {
    role: 'TECHNICIAN',
    labelAr: 'فني مختبر (نتائج وسحب وأجهزة)',
    shortLabelAr: 'فني مختبر',
    descriptionAr:
      'إدخال النتائج، سحب العينات والباركود، ربط الأجهزة الطبية، وصرف الكواشف — دون المالية أو تعديل الأسعار والإعدادات.',
    mappedStaffRole: 'TECHNICIAN',
    isFullAccess: false,
    badgeBg: 'rgba(2, 132, 199, 0.14)',
    badgeColor: '#0284c7',
    badgeBorder: 'rgba(2, 132, 199, 0.35)',
  },
  RECEPTION: {
    role: 'RECEPTION',
    labelAr: 'استقبال (تسجيل مرضى، تحصيل، طباعة)',
    shortLabelAr: 'استقبال',
    descriptionAr:
      'استقبال المرضى وتسجيل التحاليل، تحصيل المبالغ والديون، طباعة التقارير وإرسال واتساب — دون إدخال النتائج أو الإعدادات.',
    mappedStaffRole: 'RECEPTION',
    isFullAccess: false,
    badgeBg: 'rgba(124, 58, 237, 0.14)',
    badgeColor: '#7c3aed',
    badgeBorder: 'rgba(124, 58, 237, 0.35)',
  },
  ACCOUNTANT: {
    role: 'ACCOUNTANT',
    labelAr: 'محاسب (مالية وديون ونسب أطباء)',
    shortLabelAr: 'محاسب',
    descriptionAr:
      'إدارة الصندوق والشفتات والديون والمصروفات ونسب الأطباء — دون إدخال النتائج أو تعديل الأسعار والإعدادات.',
    mappedStaffRole: 'ACCOUNTANT',
    isFullAccess: false,
    badgeBg: 'rgba(217, 119, 6, 0.14)',
    badgeColor: '#b45309',
    badgeBorder: 'rgba(217, 119, 6, 0.35)',
  },
  OPERATOR: {
    role: 'OPERATOR',
    labelAr: 'فني تشغيل (صلاحية قديمة — نتائج فقط)',
    shortLabelAr: 'فني تشغيل',
    descriptionAr:
      'صلاحية تشغيل فني محدودة من الإصدارات السابقة (مكافئة لفني المختبر). يُنصح بترقيتها إلى «كامل الصلاحيات» أو اختيار دور محدد.',
    mappedStaffRole: 'TECHNICIAN',
    isFullAccess: false,
    badgeBg: 'rgba(100, 116, 139, 0.14)',
    badgeColor: '#475569',
    badgeBorder: 'rgba(100, 116, 139, 0.35)',
  },
  VIEWER: {
    role: 'VIEWER',
    labelAr: 'عرض ومراقبة فقط (بدون تعديل)',
    shortLabelAr: 'عرض فقط',
    descriptionAr:
      'جهاز عرض ومراقبة فقط لا يسمح بإضافة أو تعديل أي بيانات أو نتائج أو إعدادات.',
    mappedStaffRole: null,
    isFullAccess: false,
    badgeBg: 'rgba(239, 68, 68, 0.12)',
    badgeColor: '#dc2626',
    badgeBorder: 'rgba(239, 68, 68, 0.32)',
  },
};

/**
 * Primary selectable roles shown in Network Settings UI dropdowns (ordered from Full Access to View-Only).
 */
export const SELECTABLE_PAIRED_DEVICE_ROLES: readonly PairedDeviceRole[] = [
  'ADMIN',
  'PATHOLOGIST',
  'TECHNICIAN',
  'RECEPTION',
  'ACCOUNTANT',
  'VIEWER',
] as const;

export function normalizePairedDeviceRole(
  raw: unknown,
  fallback: PairedDeviceRole = DEFAULT_PAIRED_DEVICE_ROLE
): PairedDeviceRole {
  const upper = String(raw || '')
    .trim()
    .toUpperCase();
  if (upper === 'OWNER' || upper === 'FULL' || upper === 'FULL_ACCESS') {
    return 'ADMIN';
  }
  if (VALID_PAIRED_DEVICE_ROLE_SET.has(upper)) {
    return upper as PairedDeviceRole;
  }
  return fallback;
}

export function getPairedDeviceRoleMeta(raw: unknown): PairedDeviceRoleMeta {
  const normalized = normalizePairedDeviceRole(raw, 'OPERATOR');
  return PAIRED_DEVICE_ROLE_META[normalized] || PAIRED_DEVICE_ROLE_META.ADMIN;
}

export function canPairedDeviceRoleAccessRoute(deviceRole: unknown, href: string): boolean {
  const meta = getPairedDeviceRoleMeta(deviceRole);
  if (meta.isFullAccess) return true;
  if (!meta.mappedStaffRole) {
    // VIEWER devices have no clinical/admin write routes; allow root dashboard shell only
    const cleanHref = href.split('?')[0].trim() || '/';
    return cleanHref === '/';
  }
  return canRoleAccessRoute(meta.mappedStaffRole, href);
}
