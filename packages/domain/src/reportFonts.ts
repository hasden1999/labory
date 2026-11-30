/**
 * Offline Report Font Registry (14 Arabic + Latin clinical typography families).
 * All bundled `.woff2` files live in `apps/web/public/fonts/` and are served locally
 * so previews, direct print, Electron/Puppeteer PDF, and WhatsApp PNGs match 100% offline.
 */

export type ReportFontId =
  | 'Cairo'
  | 'Tajawal'
  | 'Almarai'
  | 'IBM Plex Sans Arabic'
  | 'Alexandria'
  | 'Readex Pro'
  | 'Rubik'
  | 'Changa'
  | 'Amiri'
  | 'Noto Naskh Arabic'
  | 'Noto Kufi Arabic'
  | 'El Messiri'
  | 'Harmattan'
  | 'System';

export interface ReportFontOption {
  id: ReportFontId;
  slug: string | null;
  labelAr: string;
  labelEn: string;
  category: 'modern' | 'clinical' | 'editorial' | 'classic';
  descriptionAr: string;
  cssFamily: string;
  isSystem?: boolean;
}

const SYSTEM_FALLBACK_STACK =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

const ARABIC_UNICODE_RANGE =
  'U+0600-06FF, U+0750-077F, U+0870-0891, U+0897-08E1, U+08E3-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC';

const LATIN_UNICODE_RANGE =
  'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD';

export const REPORT_FONT_OPTIONS: ReportFontOption[] = [
  {
    id: 'Cairo',
    slug: 'cairo',
    labelAr: 'كايرو',
    labelEn: 'Cairo',
    category: 'modern',
    descriptionAr: 'هندسي عصري متوازن — مثالي للتقارير والهيدرات',
    cssFamily: `'Cairo', ${SYSTEM_FALLBACK_STACK}`,
  },
  {
    id: 'Tajawal',
    slug: 'tajawal',
    labelAr: 'تجوال',
    labelEn: 'Tajawal',
    category: 'clinical',
    descriptionAr: 'ناعم وعالي المقروئية — ممتاز للجداول الكثيفة',
    cssFamily: `'Tajawal', ${SYSTEM_FALLBACK_STACK}`,
  },
  {
    id: 'Almarai',
    slug: 'almarai',
    labelAr: 'المراعي',
    labelEn: 'Almarai',
    category: 'clinical',
    descriptionAr: 'حديث وواضح جداً للأرقام والنتائج المخبرية',
    cssFamily: `'Almarai', ${SYSTEM_FALLBACK_STACK}`,
  },
  {
    id: 'IBM Plex Sans Arabic',
    slug: 'ibm-plex-sans-arabic',
    labelAr: 'IBM Plex عربي',
    labelEn: 'IBM Plex Sans Arabic',
    category: 'clinical',
    descriptionAr: 'سريري وأكاديمي عالمي على طراز المستشفيات الكبرى',
    cssFamily: `'IBM Plex Sans Arabic', ${SYSTEM_FALLBACK_STACK}`,
  },
  {
    id: 'Alexandria',
    slug: 'alexandria',
    labelAr: 'الإسكندرية',
    labelEn: 'Alexandria',
    category: 'modern',
    descriptionAr: 'معماري فاخر وأنيق للترويسات والمختبرات الحديثة',
    cssFamily: `'Alexandria', ${SYSTEM_FALLBACK_STACK}`,
  },
  {
    id: 'Readex Pro',
    slug: 'readex-pro',
    labelAr: 'ريدكس برو',
    labelEn: 'Readex Pro',
    category: 'clinical',
    descriptionAr: 'مصمم علمياً لسهولة القراءة والوضوح المطبعي',
    cssFamily: `'Readex Pro', ${SYSTEM_FALLBACK_STACK}`,
  },
  {
    id: 'Rubik',
    slug: 'rubik',
    labelAr: 'روبيك',
    labelEn: 'Rubik',
    category: 'modern',
    descriptionAr: 'عصري بزوايا ناعمة ومتناسق مع النصوص الإنجليزية',
    cssFamily: `'Rubik', ${SYSTEM_FALLBACK_STACK}`,
  },
  {
    id: 'Changa',
    slug: 'changa',
    labelAr: 'تشانغا',
    labelEn: 'Changa',
    category: 'editorial',
    descriptionAr: 'مطبعي بارز وقوي لعناوين وترويسات المختبرات',
    cssFamily: `'Changa', ${SYSTEM_FALLBACK_STACK}`,
  },
  {
    id: 'Amiri',
    slug: 'amiri',
    labelAr: 'أميري (نسخ مطبعي)',
    labelEn: 'Amiri',
    category: 'classic',
    descriptionAr: 'نسخ كلاسيكي فاخر للتصاميم الملكية والدبلوماسية',
    cssFamily: `'Amiri', Georgia, 'Times New Roman', serif`,
  },
  {
    id: 'Noto Naskh Arabic',
    slug: 'noto-naskh-arabic',
    labelAr: 'نوتو نسخ',
    labelEn: 'Noto Naskh Arabic',
    category: 'classic',
    descriptionAr: 'نسخ رسمي رصين ومعتمد للوثائق والتقارير الرسمية',
    cssFamily: `'Noto Naskh Arabic', ${SYSTEM_FALLBACK_STACK}`,
  },
  {
    id: 'Noto Kufi Arabic',
    slug: 'noto-kufi-arabic',
    labelAr: 'نوتو كوفي',
    labelEn: 'Noto Kufi Arabic',
    category: 'editorial',
    descriptionAr: 'كوفي هندسي فخم جداً لاسم المختبر والشعارات',
    cssFamily: `'Noto Kufi Arabic', ${SYSTEM_FALLBACK_STACK}`,
  },
  {
    id: 'El Messiri',
    slug: 'el-messiri',
    labelAr: 'المسيري',
    labelEn: 'El Messiri',
    category: 'editorial',
    descriptionAr: 'فني عربي راقٍ يمنح هوية بصرية مميزة للمختبر',
    cssFamily: `'El Messiri', ${SYSTEM_FALLBACK_STACK}`,
  },
  {
    id: 'Harmattan',
    slug: 'harmattan',
    labelAr: 'هرمتان',
    labelEn: 'Harmattan',
    category: 'classic',
    descriptionAr: 'تقليدي رسمي شديد الوضوح ومناسب لطباعة الليزر',
    cssFamily: `'Harmattan', ${SYSTEM_FALLBACK_STACK}`,
  },
  {
    id: 'System',
    slug: null,
    labelAr: 'خط النظام الافتراضي',
    labelEn: 'System Default',
    category: 'clinical',
    descriptionAr: 'خط نظام ويندوز القياسي المتوافق مع التثبيتات القديمة',
    cssFamily: `system-ui, ${SYSTEM_FALLBACK_STACK}`,
    isSystem: true,
  },
];

const FONT_MAP = new Map<string, ReportFontOption>(
  REPORT_FONT_OPTIONS.map((f) => [f.id.toLowerCase(), f])
);

export function findReportFont(fontId?: string | null): ReportFontOption {
  const key = String(fontId || '').trim().toLowerCase();
  if (key && FONT_MAP.has(key)) {
    return FONT_MAP.get(key)!;
  }
  return FONT_MAP.get('tajawal')!;
}

export function resolveReportFontCss(fontId?: string | null): string {
  return findReportFont(fontId).cssFamily;
}

export function getBundledFontFileNames(fontId?: string | null): string[] {
  const font = findReportFont(fontId);
  if (!font.slug) return [];
  return [
    `${font.slug}-arabic-400.woff2`,
    `${font.slug}-latin-400.woff2`,
    `${font.slug}-arabic-700.woff2`,
    `${font.slug}-latin-700.woff2`,
  ];
}

/**
 * Generates offline `@font-face` CSS rules for one or more selected font IDs.
 * Emits only the needed families so HTML stays compact and `document.fonts.ready`
 * settles immediately in Preview, Direct Print, Electron PDF, and WhatsApp PNGs.
 */
export function buildReportFontFacesCss(
  fontIds: Array<string | null | undefined>,
  basePath = '/fonts'
): string {
  const seen = new Set<string>();
  const cleanBase = String(basePath || '/fonts').replace(/\/+$/, '');
  const rules: string[] = [];

  for (const rawId of fontIds) {
    if (!rawId) continue;
    const font = findReportFont(rawId);
    if (!font.slug || seen.has(font.id)) continue;
    seen.add(font.id);

    const safeName = font.id.replace(/'/g, "\\'");
    const slug = font.slug;

    // Regular (400..500) + Bold/Black (600..900) for both Arabic and Latin subsets
    rules.push(
      `@font-face { font-family: '${safeName}'; font-style: normal; font-weight: 400 500; font-display: swap; src: url('${cleanBase}/${slug}-arabic-400.woff2') format('woff2'); unicode-range: ${ARABIC_UNICODE_RANGE}; }`,
      `@font-face { font-family: '${safeName}'; font-style: normal; font-weight: 400 500; font-display: swap; src: url('${cleanBase}/${slug}-latin-400.woff2') format('woff2'); unicode-range: ${LATIN_UNICODE_RANGE}; }`,
      `@font-face { font-family: '${safeName}'; font-style: normal; font-weight: 600 900; font-display: swap; src: url('${cleanBase}/${slug}-arabic-700.woff2') format('woff2'); unicode-range: ${ARABIC_UNICODE_RANGE}; }`,
      `@font-face { font-family: '${safeName}'; font-style: normal; font-weight: 600 900; font-display: swap; src: url('${cleanBase}/${slug}-latin-700.woff2') format('woff2'); unicode-range: ${LATIN_UNICODE_RANGE}; }`
    );
  }

  return rules.join('\n    ');
}

/**
 * Generates `@font-face` CSS for ALL bundled fonts (used inside the Font Picker UI
 * in PaperDesignerV2 so users can preview every font live before choosing it).
 */
export function buildAllReportFontFacesCss(basePath = '/fonts'): string {
  return buildReportFontFacesCss(
    REPORT_FONT_OPTIONS.filter((f) => !f.isSystem).map((f) => f.id),
    basePath
  );
}
