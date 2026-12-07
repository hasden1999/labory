export type StaffRole = 'OWNER' | 'PATHOLOGIST' | 'TECHNICIAN' | 'RECEPTION' | 'ACCOUNTANT';

export interface StaffMemberDto {
  id: string;
  name: string;
  username: string;
  email?: string | null;
  role: StaffRole | string;
  phone?: string | null;
  active: boolean;
  createdAt: string;
  hasPin?: boolean;
}

export interface StaffRoleMeta {
  role: StaffRole;
  labelAr: string;
  labelEn: string;
  shortDescAr: string;
  badgeBg: string;
  badgeColor: string;
  badgeBorder: string;
  defaultHomePath: string;
  allowedHighlights: string[];
  restrictedHighlights: string[];
  /**
   * Sidebar paths visible to this role in MULTI_USER mode.
   * Aligned with `apps/web/src/lib/rbacPolicy.ts`.
   */
  allowedRoutes: string[];
}

export const STAFF_ROLE_LIST: StaffRole[] = [
  'OWNER',
  'PATHOLOGIST',
  'TECHNICIAN',
  'RECEPTION',
  'ACCOUNTANT',
];

export const STAFF_ROLE_META: Record<StaffRole, StaffRoleMeta> = {
  OWNER: {
    role: 'OWNER',
    labelAr: 'مدير المختبر (المالك)',
    labelEn: 'OWNER',
    shortDescAr: 'صلاحيات كاملة لإدارة النظام، الموظفين، المالية، الإعدادات، النسخ الاحتياطي، وسجل التدقيق.',
    badgeBg: 'rgba(217, 119, 6, 0.14)',
    badgeColor: '#b45309',
    badgeBorder: 'rgba(217, 119, 6, 0.35)',
    defaultHomePath: '/',
    allowedHighlights: [
      'إنشاء وإدارة حسابات الموظفين والأدوار',
      'تبديل وضع التشغيل وسجل التدقيق الكامل',
      'النسخ الاحتياطي، الاستعادة، وسلة المحذوفات',
      'تعديل التحاليل والأسعار وتصميم الفورمة والإعدادات',
      'الاطلاع على صافي الأرباح والتقارير المالية الكاملة',
      'اعتماد وتعديل التقارير بعد الطباعة وحذف السجلات',
    ],
    restrictedHighlights: [],
    allowedRoutes: [
      '/',
      '/phlebotomy',
      '/patients',
      '/samples',
      '/results',
      '/financials',
      '/debts',
      '/expenses',
      '/doctors',
      '/dashboard',
      '/inventory',
      '/devices',
      '/catalog',
      '/settings',
      '/whatsapp',
      '/system',
      '/staff',
      '/license',
      '/audit-logs',
    ],
  },
  PATHOLOGIST: {
    role: 'PATHOLOGIST',
    labelAr: 'طبيب مختص / مشرف',
    labelEn: 'PATHOLOGIST',
    shortDescAr: 'إشراف سريري كامل: تسجيل المرضى، إدخال واعتماد النتائج، التعديل الرسمي بعد الطباعة، والقوالب.',
    badgeBg: 'rgba(16, 185, 129, 0.14)',
    badgeColor: '#047857',
    badgeBorder: 'rgba(16, 185, 129, 0.35)',
    defaultHomePath: '/',
    allowedHighlights: [
      'تسجيل المرضى والعينات وسحب الدم والباركود',
      'إدخال واعتماد النتائج والتعديل المنقّح بعد الطباعة',
      'طباعة التقارير وإرسالها عبر واتساب',
      'استقبال نتائج الأجهزة وصرف الكواشف',
    ],
    restrictedHighlights: [
      'إدارة حسابات الموظفين أو سجل التدقيق',
      'النسخ الاحتياطي وإعدادات النظام والأسعار',
      'التقارير المالية والأرباح وحذف السجلات',
    ],
    allowedRoutes: [
      '/',
      '/phlebotomy',
      '/patients',
      '/samples',
      '/results',
      '/inventory',
      '/devices',
      '/whatsapp',
    ],
  },
  TECHNICIAN: {
    role: 'TECHNICIAN',
    labelAr: 'فني مختبر',
    labelEn: 'TECHNICIAN',
    shortDescAr: 'إدخال النتائج، سحب العينات والباركود، ربط الأجهزة الطبية، وصرف وفتح عبوات الكواشف.',
    badgeBg: 'rgba(2, 132, 199, 0.14)',
    badgeColor: '#0369a1',
    badgeBorder: 'rgba(2, 132, 199, 0.35)',
    defaultHomePath: '/results',
    allowedHighlights: [
      'إدخال نتائج التحاليل والفورمات الخاصة',
      'طابور سحب العينات والباركود',
      'مطابقة واستقبال نتائج أجهزة التحليل',
      'فتح وصرف واستلام وجبات الكواشف',
      'طباعة التقارير وإرسال النتائج عبر واتساب',
    ],
    restrictedHighlights: [
      'تعديل التقارير بعد الطباعة أو حذف العينات',
      'الصندوق والمالية والديون والمصروفات',
      'إدارة الموظفين، الإعدادات، الكتالوج، والنسخ الاحتياطي',
    ],
    allowedRoutes: [
      '/',
      '/phlebotomy',
      '/patients',
      '/samples',
      '/results',
      '/inventory',
      '/devices',
      '/whatsapp',
    ],
  },
  RECEPTION: {
    role: 'RECEPTION',
    labelAr: 'موظف استقبال',
    labelEn: 'RECEPTION',
    shortDescAr: 'استقبال المرضى، تسجيل التحاليل، تحصيل الأجور والديون والنثريات، طباعة وإرسال التقارير.',
    badgeBg: 'rgba(124, 58, 237, 0.14)',
    badgeColor: '#6d28d9',
    badgeBorder: 'rgba(124, 58, 237, 0.35)',
    defaultHomePath: '/',
    allowedHighlights: [
      'تسجيل المرضى والزيارات واختيار التحاليل',
      'تحصيل المبالغ، متابعة الديون، وتسجيل النثريات',
      'إدارة شفت الصندوق وإضافة الأطباء المحيلين',
      'طباعة التقارير والإيصالات وإرسال واتساب',
    ],
    restrictedHighlights: [
      'إدخال أو تعديل نتائج التحاليل الطبية',
      'عرض ملخص الأرباح الصافية أو نسب الأطباء',
      'إدارة الموظفين، الكتالوج، الإعدادات، والأجهزة',
    ],
    allowedRoutes: [
      '/',
      '/patients',
      '/samples',
      '/financials',
      '/debts',
      '/expenses',
      '/doctors',
      '/whatsapp',
    ],
  },
  ACCOUNTANT: {
    role: 'ACCOUNTANT',
    labelAr: 'محاسب',
    labelEn: 'ACCOUNTANT',
    shortDescAr: 'إدارة الصندوق والشفتات والديون والمصروفات ونسب ودفعات الأطباء والتقارير المالية.',
    badgeBg: 'rgba(15, 118, 110, 0.14)',
    badgeColor: '#0f766e',
    badgeBorder: 'rgba(15, 118, 110, 0.35)',
    defaultHomePath: '/financials',
    allowedHighlights: [
      'إدارة الصندوق، شفتات الإغلاق، والمصروفات',
      'متابعة وتحصيل الديون والذمم',
      'حساب وصرف وإرسال تقارير نسب الأطباء',
      'عرض لوحة التقارير والاطلاع على المرضى والمخزون',
    ],
    restrictedHighlights: [
      'إدخال أو تعديل نتائج التحاليل الطبية',
      'حذف السجلات أو تعديل الأسعار والإعدادات',
      'إدارة الموظفين، النسخ الاحتياطي، وسجل التدقيق',
    ],
    allowedRoutes: [
      '/financials',
      '/debts',
      '/expenses',
      '/doctors',
      '/dashboard',
      '/patients',
      '/inventory',
    ],
  },
};

export interface RolePermissionMatrixRow {
  labelAr: string;
  roles: Record<StaffRole, 'FULL' | 'READ' | 'NONE'>;
}

export const ROLE_PERMISSION_MATRIX: RolePermissionMatrixRow[] = [
  {
    labelAr: 'تسجيل المرضى والعينات والطباعة',
    roles: { OWNER: 'FULL', PATHOLOGIST: 'FULL', TECHNICIAN: 'FULL', RECEPTION: 'FULL', ACCOUNTANT: 'READ' },
  },
  {
    labelAr: 'إدخال النتائج وسحب العينات والأجهزة',
    roles: { OWNER: 'FULL', PATHOLOGIST: 'FULL', TECHNICIAN: 'FULL', RECEPTION: 'NONE', ACCOUNTANT: 'NONE' },
  },
  {
    labelAr: 'تعديل التقارير رسمياً بعد الطباعة (Rev)',
    roles: { OWNER: 'FULL', PATHOLOGIST: 'FULL', TECHNICIAN: 'NONE', RECEPTION: 'NONE', ACCOUNTANT: 'NONE' },
  },
  {
    labelAr: 'التحصيل والديون والنثريات والشفتات',
    roles: { OWNER: 'FULL', PATHOLOGIST: 'READ', TECHNICIAN: 'NONE', RECEPTION: 'FULL', ACCOUNTANT: 'FULL' },
  },
  {
    labelAr: 'نسب ودفعات الأطباء ولوحة الإحصاءات',
    roles: { OWNER: 'FULL', PATHOLOGIST: 'NONE', TECHNICIAN: 'NONE', RECEPTION: 'NONE', ACCOUNTANT: 'FULL' },
  },
  {
    labelAr: 'الأرباح الصافية وربحية التحاليل وسجل الصندوق العام',
    roles: { OWNER: 'FULL', PATHOLOGIST: 'NONE', TECHNICIAN: 'NONE', RECEPTION: 'NONE', ACCOUNTANT: 'NONE' },
  },
  {
    labelAr: 'الكواشف والمخزون (فتح وصرف واستلام)',
    roles: { OWNER: 'FULL', PATHOLOGIST: 'FULL', TECHNICIAN: 'FULL', RECEPTION: 'NONE', ACCOUNTANT: 'READ' },
  },
  {
    labelAr: 'إرسال النتائج عبر واتساب',
    roles: { OWNER: 'FULL', PATHOLOGIST: 'FULL', TECHNICIAN: 'FULL', RECEPTION: 'FULL', ACCOUNTANT: 'NONE' },
  },
  {
    labelAr: 'التحاليل والأسعار وتصميم فورمة المختبر',
    roles: { OWNER: 'FULL', PATHOLOGIST: 'READ', TECHNICIAN: 'READ', RECEPTION: 'READ', ACCOUNTANT: 'READ' },
  },
  {
    labelAr: 'إدارة الموظفين، النسخ الاحتياطي، سجل التدقيق، والحذف',
    roles: { OWNER: 'FULL', PATHOLOGIST: 'NONE', TECHNICIAN: 'NONE', RECEPTION: 'NONE', ACCOUNTANT: 'NONE' },
  },
];

export function normalizeRoleClient(rawRole: unknown): StaffRole {
  const upper = String(rawRole || '')
    .trim()
    .toUpperCase();
  switch (upper) {
    case 'OWNER':
    case 'ADMIN':
    case 'SUPER_ADMIN':
    case 'MANAGER':
      return 'OWNER';
    case 'PATHOLOGIST':
    case 'DOCTOR':
    case 'SUPERVISOR':
      return 'PATHOLOGIST';
    case 'TECHNICIAN':
    case 'TECH':
    case 'LAB_TECH':
    case 'OPERATOR':
      return 'TECHNICIAN';
    case 'RECEPTION':
    case 'RECEPTIONIST':
    case 'FRONT_DESK':
      return 'RECEPTION';
    case 'ACCOUNTANT':
    case 'FINANCE':
    case 'CASHIER':
      return 'ACCOUNTANT';
    default:
      return 'TECHNICIAN';
  }
}

export function getStaffRoleMeta(rawRole: unknown): StaffRoleMeta {
  return STAFF_ROLE_META[normalizeRoleClient(rawRole)];
}

export function canRoleAccessRoute(rawRole: unknown, href: string): boolean {
  const role = normalizeRoleClient(rawRole);
  if (role === 'OWNER') return true;
  const cleanHref = href.split('?')[0].trim() || '/';
  const allowed = STAFF_ROLE_META[role]?.allowedRoutes || [];
  return allowed.some((route) => cleanHref === route || (route !== '/' && cleanHref.startsWith(`${route}/`)));
}

const ARABIC_TO_LATIN: Record<string, string> = {
  أ: 'a',
  إ: 'i',
  آ: 'a',
  ا: 'a',
  ب: 'b',
  ت: 't',
  ث: 'th',
  ج: 'j',
  ح: 'h',
  خ: 'kh',
  د: 'd',
  ذ: 'dh',
  ر: 'r',
  ز: 'z',
  س: 's',
  ش: 'sh',
  ص: 's',
  ض: 'd',
  ط: 't',
  ظ: 'z',
  ع: 'a',
  غ: 'gh',
  ف: 'f',
  ق: 'q',
  ك: 'k',
  ل: 'l',
  م: 'm',
  ن: 'n',
  ه: 'h',
  ة: 'a',
  و: 'w',
  ؤ: 'u',
  ي: 'y',
  ى: 'a',
  ئ: 'i',
  ء: '',
};

const ROLE_USERNAME_PREFIX: Record<StaffRole, string> = {
  OWNER: 'admin',
  PATHOLOGIST: 'dr',
  TECHNICIAN: 'tech',
  RECEPTION: 'rec',
  ACCOUNTANT: 'acc',
};

function transliterateToSlug(input: string): string {
  let out = '';
  for (const ch of input.trim().toLowerCase()) {
    if (/[a-z0-9]/.test(ch)) {
      out += ch;
    } else if (ARABIC_TO_LATIN[ch] !== undefined) {
      out += ARABIC_TO_LATIN[ch];
    } else if (ch === ' ' || ch === '_' || ch === '-' || ch === '.') {
      out += '_';
    }
  }
  return out
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 22);
}

export function generateStaffUsername(
  name: string,
  role: StaffRole,
  existingUsernames: string[] = []
): string {
  const existingSet = new Set(existingUsernames.map((u) => String(u || '').trim().toLowerCase()));
  const prefix = ROLE_USERNAME_PREFIX[role] || 'staff';
  const slug = transliterateToSlug(name);

  let base = slug ? (role === 'OWNER' && slug.startsWith('admin') ? slug : `${prefix}_${slug}`) : prefix;
  base = base.replace(/^([a-z]+)_\1_/, '$1_').slice(0, 26);
  if (base.length < 3) {
    base = `${prefix}_user`;
  }

  if (!existingSet.has(base.toLowerCase())) {
    return base;
  }

  for (let i = 2; i <= 99; i += 1) {
    const candidate = `${base}${i}`;
    if (!existingSet.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return `${prefix}_${Date.now().toString(36).slice(-4)}`;
}

function getRandomInt(maxExclusive: number): number {
  if (maxExclusive <= 1) return 0;
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    return buf[0] % maxExclusive;
  }
  return Math.floor(Math.random() * maxExclusive);
}

/**
 * Generates a readable strong password avoiding visually ambiguous characters (0/O/1/l/I).
 */
export function generateStrongPassword(length = 10): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '@#$%&*!';
  const all = upper + lower + digits + symbols;
  const safeLen = Math.max(8, Math.min(24, Math.floor(length)));

  const chars: string[] = [
    upper[getRandomInt(upper.length)],
    lower[getRandomInt(lower.length)],
    digits[getRandomInt(digits.length)],
    symbols[getRandomInt(symbols.length)],
  ];
  while (chars.length < safeLen) {
    chars.push(all[getRandomInt(all.length)]);
  }
  // Fisher-Yates shuffle
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = getRandomInt(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

const WEAK_PINS = new Set([
  '0000',
  '1111',
  '2222',
  '3333',
  '4444',
  '5555',
  '6666',
  '7777',
  '8888',
  '9999',
  '1234',
  '4321',
  '0123',
  '2580',
  '1212',
]);

export function generateQuickPin(length = 4): string {
  const safeLen = Math.max(4, Math.min(6, Math.floor(length)));
  for (let attempt = 0; attempt < 25; attempt += 1) {
    let pin = '';
    for (let i = 0; i < safeLen; i += 1) {
      pin += String(getRandomInt(10));
    }
    if (!WEAK_PINS.has(pin) && !/^(\d)\1+$/.test(pin)) {
      return pin;
    }
  }
  return '4829'.slice(0, safeLen);
}

export interface MultiUserReadiness {
  activeOwners: StaffMemberDto[];
  hasActiveOwner: boolean;
  isRealOwnerSession: boolean;
  canEnableDirectly: boolean;
}

export function evaluateMultiUserReadiness(
  staffList: StaffMemberDto[],
  currentSession?: {
    authenticated?: boolean;
    user?: { id?: string; role?: string; virtual?: boolean } | null;
  } | null
): MultiUserReadiness {
  const activeOwners = (Array.isArray(staffList) ? staffList : []).filter(
    (s) => s && s.active !== false && normalizeRoleClient(s.role) === 'OWNER'
  );
  const hasActiveOwner = activeOwners.length > 0;
  const isRealOwnerSession = Boolean(
    currentSession?.authenticated &&
      currentSession?.user &&
      !currentSession.user.virtual &&
      normalizeRoleClient(currentSession.user.role) === 'OWNER'
  );
  return {
    activeOwners,
    hasActiveOwner,
    isRealOwnerSession,
    canEnableDirectly: hasActiveOwner && isRealOwnerSession,
  };
}

export interface StaffMutationGuardResult {
  allowed: boolean;
  reason?: string;
}

export function canDeactivateOrDemoteStaff(
  target: StaffMemberDto,
  staffList: StaffMemberDto[],
  currentUserId?: string | null,
  action: 'DEACTIVATE' | 'DEMOTE' | 'DELETE' = 'DEACTIVATE'
): StaffMutationGuardResult {
  if (currentUserId && target.id === currentUserId) {
    if (action === 'DELETE') {
      return { allowed: false, reason: 'لا يمكنك حذف حسابك النشط حالياً.' };
    }
    if (action === 'DEACTIVATE') {
      return { allowed: false, reason: 'لا يمكنك تعطيل حسابك النشط حالياً.' };
    }
    return { allowed: false, reason: 'لا يمكنك تخفيض صلاحية حسابك النشط حالياً.' };
  }

  const targetIsActiveOwner =
    target.active !== false && normalizeRoleClient(target.role) === 'OWNER';
  if (targetIsActiveOwner) {
    const activeOwnersCount = (Array.isArray(staffList) ? staffList : []).filter(
      (s) => s && s.active !== false && normalizeRoleClient(s.role) === 'OWNER'
    ).length;
    if (activeOwnersCount <= 1) {
      return {
        allowed: false,
        reason:
          'لا يمكن تعطيل أو حذف أو تخفيض صلاحية آخر حساب مدير عام (OWNER) نشط؛ يرجى إنشاء مدير بديل أولاً لمنع إغلاق النظام.',
      };
    }
  }

  return { allowed: true };
}

export function formatCredentialsHandoverText(params: {
  labName?: string;
  name: string;
  role: StaffRole;
  username: string;
  password?: string;
  pin?: string;
  loginUrl?: string;
}): string {
  const roleMeta = getStaffRoleMeta(params.role);
  const lines = [
    params.labName ? `بيانات الدخول — ${params.labName}` : 'بيانات الدخول لنظام Labryo LIMS',
    `الاسم: ${params.name}`,
    `الصلاحية: ${roleMeta.labelAr} (${roleMeta.labelEn})`,
    `اسم المستخدم: ${params.username}`,
  ];
  if (params.password) {
    lines.push(`كلمة المرور: ${params.password}`);
  }
  if (params.pin) {
    lines.push(`رمز الدخول السريع (PIN): ${params.pin}`);
  }
  if (params.loginUrl) {
    lines.push(`رابط الدخول: ${params.loginUrl}`);
  }
  return lines.join('\n');
}
