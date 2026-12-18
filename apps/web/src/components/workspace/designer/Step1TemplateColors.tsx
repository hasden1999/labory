'use client';

import React, { useRef } from 'react';
import {
  FileText,
  Layers,
  Palette,
  Sparkles,
  Upload,
  Zap,
  CheckSquare,
  Square,
} from 'lucide-react';
import {
  HEADER_STYLE_TO_TEMPLATE_MAP,
  REPORT_HEADER_OPTIONS,
  type ReportHeaderOption,
} from '@lab/domain';
import ArchitecturalPresetsGallery from './ArchitecturalPresetsGallery';
import {
  CURATED_PALETTES,
  type DesignerSnapshot,
} from './designerState';
import {
  DesignerCard,
  DesignerDisclosure,
  SegmentedOption,
  type UpdateDesignFn,
} from './DesignerPrimitives';

interface Step1Props {
  state: DesignerSnapshot;
  update: UpdateDesignFn;
  searchQuery: string;
  approvedHeaderStyle?: string;
  advancedMode?: boolean;
  onToggleAdvanced?: () => void;
  extractedColors: string[];
  onSelectArchitectural: (opt: ReportHeaderOption) => void;
  onLetterheadUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onNotify: (type: 'success' | 'info' | 'warning' | 'error', msg: string, title?: string) => void;
}

const DARK_BG_MODERN_HEADER_STYLES = new Set<string>([
  'prism_wave',
  'diagonal_studio',
  'split_capsules',
  'navy_gold_prestige',
  'luminous_rings',
  'compact_colorful_a5',
  'bauhaus_mosaic_tiles',
  'smart_pass_ticket',
  'pill_stadium_banner',
  'intertwined_s_ribbons',
  'sculpted_notch_pocket',
  'crown_bridge_medallion',
  'aurora_floating_dock_pro',
]);

function buildLegacyTemplatePatch(hs: ReportHeaderOption): Partial<DesignerSnapshot> {
  const isMono = hs.id === 'minimal_pure';
  const isDark = DARK_BG_MODERN_HEADER_STYLES.has(hs.id);
  const p = hs.recommendedPrimary;
  const s = hs.recommendedSecondary;
  return {
    headerStyle: hs.id,
    reportTemplate: HEADER_STYLE_TO_TEMPLATE_MAP[hs.id] || hs.template,
    headerMode: 'DIGITAL',
    letterheadMode: 'DIGITAL_BACKGROUND',
    useLetterheadBackground: false,
    printColorMode: isMono ? 'BW_ARROWS' : 'COLOR',
    contactPlacement: 'header',
    ownerPlacement: 'header',
    showContactInfo: true,
    showDoctorInfo: true,
    ...(p
      ? {
          primaryColor: p,
          headerBgColor: p,
          labNameColor:
            hs.id === 'navy_gold_prestige'
              ? '#fbbf24'
              : isDark
                ? '#ffffff'
                : p,
        }
      : {}),
    ...(s ? { secondaryColor: s } : {}),
    ...(hs.recommendedTableHead ? { tableHeadStyle: hs.recommendedTableHead } : {}),
    headerTextColor: hs.id === 'navy_gold_prestige' ? '#fde68a' : '#ffffff',
  };
}

const CURATED_SIX_PRESETS: Array<{
  id: string;
  labelAr: string;
  descAr: string;
  apply: (state: DesignerSnapshot) => Partial<DesignerSnapshot>;
}> = [
  {
    id: 'classic',
    labelAr: 'كلاسيكي',
    descAr: 'تصميم طبي رسمي متوازن',
    apply: () => ({
      headerStyle: 'default',
      reportTemplate: 'CLASSIC',
      headerMode: 'DIGITAL',
      useLetterheadBackground: false,
      letterheadMode: 'DIGITAL_BACKGROUND',
      printColorMode: 'COLOR',
      contactPlacement: 'header',
      ownerPlacement: 'header',
      primaryColor: '#1e3a8a',
      headerBgColor: '#1e3a8a',
      secondaryColor: '#3b82f6',
      labNameColor: '#1e3a8a',
      headerTextColor: '#ffffff',
      tableHeadStyle: 'solid_dark',
    }),
  },
  {
    id: 'modern',
    labelAr: 'حديث',
    descAr: 'ترويسة معمارية عصرية',
    apply: () => ({
      headerStyle: 'suspended_wave_orb',
      reportTemplate: 'SUSPENDED_WAVE_ORB',
      headerMode: 'DIGITAL',
      useLetterheadBackground: false,
      letterheadMode: 'DIGITAL_BACKGROUND',
      printColorMode: 'COLOR',
      contactPlacement: 'header',
      ownerPlacement: 'header',
      primaryColor: '#0284c7',
      headerBgColor: '#0284c7',
      secondaryColor: '#06b6d4',
      labNameColor: '#0284c7',
      headerTextColor: '#ffffff',
      tableHeadStyle: 'gradient',
    }),
  },
  {
    id: 'official',
    labelAr: 'رسمي',
    descAr: 'إطار ملكي معتمد',
    apply: () => ({
      headerStyle: 'navy_gold_prestige',
      reportTemplate: 'NAVY_GOLD_PRESTIGE',
      headerMode: 'DIGITAL',
      useLetterheadBackground: false,
      letterheadMode: 'DIGITAL_BACKGROUND',
      printColorMode: 'COLOR',
      contactPlacement: 'header',
      ownerPlacement: 'header',
      primaryColor: '#0f172a',
      headerBgColor: '#0f172a',
      secondaryColor: '#d97706',
      labNameColor: '#fbbf24',
      headerTextColor: '#fde68a',
      tableHeadStyle: 'solid_dark',
    }),
  },
  {
    id: 'economic',
    labelAr: 'اقتصادي',
    descAr: 'مضغوط يوفر المساحة والحبر',
    apply: () => ({
      headerStyle: 'compact_colorful_a5',
      reportTemplate: 'COMPACT_COLORFUL_A5',
      headerMode: 'DIGITAL',
      useLetterheadBackground: false,
      letterheadMode: 'DIGITAL_BACKGROUND',
      printColorMode: 'COLOR',
      contactPlacement: 'header',
      ownerPlacement: 'header',
      primaryColor: '#0284c7',
      headerBgColor: '#0284c7',
      secondaryColor: '#0d9488',
      labNameColor: '#ffffff',
      headerTextColor: '#ffffff',
      tableRowSpacing: 'COMPACT',
      tableHeadStyle: 'gradient',
    }),
  },
  {
    id: 'laser',
    labelAr: 'ليزري',
    descAr: 'أحادي اللون للطباعة الليزرية',
    apply: () => ({
      headerStyle: 'minimal_pure',
      reportTemplate: 'MINIMAL_PURE_LINE',
      headerMode: 'DIGITAL',
      useLetterheadBackground: false,
      letterheadMode: 'DIGITAL_BACKGROUND',
      printColorMode: 'BW_ARROWS',
    }),
  },
  {
    id: 'preprinted',
    labelAr: 'ورق مروّس',
    descAr: 'ترك فراغ لورق المطبعة الجاهز',
    apply: () => ({
      headerMode: 'PREPRINTED',
      letterheadMode: 'PREPRINTED',
      useLetterheadBackground: false,
      topMarginMm: 35,
      bottomMarginMm: 25,
    }),
  },
];

export default function Step1TemplateColors({
  state,
  update,
  searchQuery,
  approvedHeaderStyle,
  advancedMode = false,
  onToggleAdvanced,
  extractedColors,
  onSelectArchitectural,
  onLetterheadUpload,
  onNotify,
}: Step1Props) {
  const letterheadInputRef = useRef<HTMLInputElement>(null);
  const [showAllTemplates, setShowAllTemplates] = React.useState(false);
  const showAdvanced = advancedMode || searchQuery.trim().length > 0;
  const approvedOpt = REPORT_HEADER_OPTIONS.find((o) => o.id === (approvedHeaderStyle || state.headerStyle));

  const paperMode: 'DIGITAL' | 'PREPRINTED' | 'BACKGROUND' =
    state.useLetterheadBackground && state.customLetterheadUrl
      ? 'BACKGROUND'
      : state.headerMode === 'PREPRINTED'
        ? 'PREPRINTED'
        : 'DIGITAL';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {/* Current Approved Design Banner + 6 Curated Quick Choices */}
      <DesignerCard
        title="القوالب والمظهر"
        subtitle="التصميم المعتمد حالياً مع 6 أنماط مقترحة سريعة — يمكنك فتح جميع القوالب في أي وقت"
        badge={approvedOpt ? approvedOpt.titleAr : state.headerStyle}
        icon={<Layers size={17} />}
        keywords="قالب ترويسة معماري كلاسيكي حديث رسمي اقتصادي ليزري مروّس كل القوالب template header style"
        searchQuery={searchQuery}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            padding: '9px 12px',
            borderRadius: '10px',
            background: 'var(--accent-cyan-subtle)',
            border: '1px solid var(--border-color)',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <span style={{ fontSize: '10.5px', fontWeight: 700, color: 'var(--text-muted)' }}>
              التصميم المعتمد حالياً في المختبر:
            </span>
            <strong style={{ fontSize: '12.5px', color: 'var(--text-main)' }}>
              {approvedOpt ? `${approvedOpt.titleAr} (${approvedOpt.titleEn})` : state.headerStyle}
            </strong>
          </div>
          <button
            type="button"
            onClick={() => setShowAllTemplates((v) => !v)}
            className="btn-secondary"
            style={{ fontSize: '11px', padding: '5px 10px', fontWeight: 800 }}
          >
            {showAllTemplates ? 'إخفاء كل القوالب' : `كل القوالب (${REPORT_HEADER_OPTIONS.length})`}
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '7px' }}>
          {CURATED_SIX_PRESETS.map((preset) => {
            const isSelected =
              (preset.id === 'preprinted' && state.headerMode === 'PREPRINTED') ||
              (preset.id === 'laser' && state.printColorMode === 'BW_ARROWS' && state.headerStyle === 'minimal_pure') ||
              (preset.id === 'classic' && state.headerStyle === 'default' && state.headerMode === 'DIGITAL' && state.printColorMode !== 'BW_ARROWS') ||
              (preset.id === 'modern' && state.headerStyle === 'suspended_wave_orb' && state.headerMode === 'DIGITAL' && state.printColorMode !== 'BW_ARROWS') ||
              (preset.id === 'official' && (state.headerStyle === 'navy_gold_prestige' || state.headerStyle === 'regal_box') && state.headerMode === 'DIGITAL' && state.printColorMode !== 'BW_ARROWS') ||
              (preset.id === 'economic' && (state.headerStyle === 'compact_colorful_a5' || state.headerStyle === 'compact_strip') && state.headerMode === 'DIGITAL' && state.printColorMode !== 'BW_ARROWS');
            return (
              <SegmentedOption
                key={preset.id}
                active={isSelected}
                title={preset.labelAr}
                description={preset.descAr}
                onClick={() => {
                  update(preset.apply(state));
                  onNotify('info', `تمت معاينة النمط المقترح: ${preset.labelAr} (في المسودة فقط)`);
                }}
              />
            );
          })}
        </div>

        {(showAllTemplates || searchQuery.trim().length > 0) && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', paddingTop: '8px', borderTop: '1px solid var(--border-color)' }}>
            <ArchitecturalPresetsGallery
              activeHeaderStyle={state.headerStyle}
              onSelectArchitectural={onSelectArchitectural}
              onSelectLegacy={(hs) => {
                update(buildLegacyTemplatePatch(hs));
                onNotify('info', `تم اختيار القالب: ${hs.titleAr} (في المسودة فقط)`);
              }}
            />
          </div>
        )}
      </DesignerCard>

      {/* 1. Paper / Letterhead Mode + Quick Presets (shown in Advanced or Search) */}
      {showAdvanced && (
      <DesignerCard
        title="نوع ورقة الطباعة والترويسة"
        subtitle="اختر بين ترويسة رقمية كاملة، ورق مطبعة مروّس جاهز، أو صورة فورمة المختبر كخلفية"
        icon={<FileText size={17} />}
        keywords="ورق مطبعة مروّس ترويسة رقمية خلفية فورمة جاهزة letterhead preprinted digital presets ليزر تفريغ النتائج"
        searchQuery={searchQuery}
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
          <SegmentedOption
            active={paperMode === 'DIGITAL'}
            title="🖥️ رقمي كامل"
            description="ترويسة وهوية كاملة بالطباعة"
            onClick={() =>
              update({
                headerMode: 'DIGITAL',
                useLetterheadBackground: false,
                letterheadMode: 'DIGITAL_BACKGROUND',
              })
            }
          />
          <SegmentedOption
            active={paperMode === 'PREPRINTED'}
            title="📄 ورق مطبعة مروّس"
            description="ترك فراغ علوي لورق المطبعة"
            onClick={() =>
              update({
                headerMode: 'PREPRINTED',
                useLetterheadBackground: false,
                letterheadMode: 'PREPRINTED',
              })
            }
          />
          <SegmentedOption
            active={paperMode === 'BACKGROUND'}
            title="🖼️ صورة فورمة جاهزة"
            description={state.customLetterheadUrl ? 'مرفوعة ومعتمدة كخلفية' : 'رفع صورة فورمة كاملة'}
            onClick={() => {
              if (state.customLetterheadUrl) {
                update({
                  headerMode: 'DIGITAL',
                  useLetterheadBackground: true,
                  letterheadMode: 'DIGITAL_BACKGROUND',
                });
              } else {
                letterheadInputRef.current?.click();
              }
            }}
          />
        </div>

        <input
          ref={letterheadInputRef}
          type="file"
          accept="image/*"
          onChange={onLetterheadUpload}
          style={{ display: 'none' }}
        />

        {state.customLetterheadUrl ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              padding: '9px 12px',
              background: 'var(--bg-input-deep)',
              borderRadius: '10px',
              border: '1px solid var(--border-color)',
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <img
                src={state.customLetterheadUrl}
                alt="Letterhead Preview"
                style={{
                  width: '40px',
                  height: '52px',
                  objectFit: 'cover',
                  borderRadius: '5px',
                  border: '1px solid var(--border-color)',
                }}
              />
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '7px',
                  cursor: 'pointer',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  color: 'var(--text-main)',
                }}
              >
                <input
                  type="checkbox"
                  checked={state.useLetterheadBackground}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    update({
                      useLetterheadBackground: checked,
                      letterheadMode: checked ? 'DIGITAL_BACKGROUND' : 'PREPRINTED',
                      ...(checked ? { headerMode: 'DIGITAL' } : {}),
                    });
                  }}
                  style={{ width: '15px', height: '15px' }}
                />
                <span>استخدام صورة الفورمة كخلفية عند الطباعة</span>
              </label>
            </div>
            <div style={{ display: 'flex', gap: '6px' }}>
              <button
                type="button"
                onClick={() => letterheadInputRef.current?.click()}
                className="btn-secondary"
                style={{ padding: '5px 10px', fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
              >
                <Upload size={12} />
                <span>تغيير</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  update({
                    customLetterheadUrl: '',
                    useLetterheadBackground: false,
                    letterheadMode: state.headerMode === 'PREPRINTED' ? 'PREPRINTED' : 'DIGITAL_BACKGROUND',
                  });
                  onNotify('info', 'تم إزالة خلفية الفورمة المخصصة');
                }}
                style={{
                  padding: '5px 10px',
                  borderRadius: '7px',
                  border: '1px solid rgba(239,68,68,0.35)',
                  background: 'rgba(239,68,68,0.1)',
                  color: '#ef4444',
                  fontSize: '11px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                حذف
              </button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
              هل لديك تصميم فورمة جاهز كصورة (PNG/JPG)؟ ارفعه مباشرة:
            </span>
            <button
              type="button"
              onClick={() => letterheadInputRef.current?.click()}
              className="btn-secondary"
              style={{ padding: '5px 11px', fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
            >
              <Upload size={13} />
              <span>رفع صورة فورمة كاملة</span>
            </button>
          </div>
        )}

        <DesignerDisclosure
          title="⚡ أوضاع الضبط السريع المسبقة (Quick Presets)"
          hint="ضبط فوري للهوامش والعناصر بنقرة واحدة"
          keywords="تفريغ للنتائج فقط results only التصميم الكامل full digital ليزر أبيض وأسود quick presets"
          searchQuery={searchQuery}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '8px' }}>
            <button
              type="button"
              onClick={() => {
                update({
                  headerMode: 'PREPRINTED',
                  letterheadMode: 'PREPRINTED',
                  useLetterheadBackground: false,
                  topMarginMm: 35,
                  bottomMarginMm: 25,
                  showLabName: false,
                  showLabSubtitle: false,
                  showContactInfo: false,
                  showDoctorInfo: false,
                  showPatientBox: false,
                  showReportBorder: false,
                  showFooter: false,
                  showFooterSignature: false,
                  enableQrCode: false,
                });
                onNotify('success', 'تم تفعيل وضع النتائج فقط للورق المروّس بالمطبعة!', 'النتائج فقط');
              }}
              className="btn-secondary"
              style={{
                padding: '8px 10px',
                fontSize: '11px',
                color: '#d97706',
                borderColor: 'rgba(217,119,6,0.45)',
                fontWeight: 800,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
              }}
            >
              <Square size={13} />
              <span>تفريغ للنتائج فقط</span>
            </button>

            <button
              type="button"
              onClick={() => {
                update({
                  headerMode: 'DIGITAL',
                  letterheadMode: 'DIGITAL_BACKGROUND',
                  useLetterheadBackground: false,
                  topMarginMm: 15,
                  bottomMarginMm: 15,
                  showLabName: true,
                  showLabSubtitle: true,
                  showContactInfo: true,
                  showDoctorInfo: true,
                  showPatientBox: true,
                  showReportBorder: true,
                  showFooter: true,
                  showFooterSignature: true,
                  enableQrCode: true,
                  reportTemplate: 'CLASSIC',
                  headerStyle: 'default',
                  primaryColor: '#0284c7',
                  headerBgColor: '#0284c7',
                  labNameColor: '#0284c7',
                  headerTextColor: '#ffffff',
                  printColorMode: 'COLOR',
                  contactPlacement: 'header',
                  ownerPlacement: 'header',
                });
                onNotify('success', 'تم استعادة التصميم الكامل الملون لورقة التقرير!', 'التصميم الكامل');
              }}
              className="btn-secondary"
              style={{
                padding: '8px 10px',
                fontSize: '11px',
                color: 'var(--accent-cyan)',
                fontWeight: 800,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
              }}
            >
              <CheckSquare size={13} />
              <span>التصميم الكامل الملون</span>
            </button>

            <button
              type="button"
              onClick={() => {
                update({
                  reportTemplate: 'BLACK_WHITE',
                  headerStyle: 'minimal_pure',
                  primaryColor: '#000000',
                  headerBgColor: '#000000',
                  secondaryColor: '#475569',
                  labNameColor: '#000000',
                  showReportBorder: true,
                });
                onNotify('success', 'تم تفعيل نمط أبيض وأسود ليزري!', 'أبيض وأسود');
              }}
              className="btn-secondary"
              style={{
                padding: '8px 10px',
                fontSize: '11px',
                fontWeight: 800,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
              }}
            >
              <Zap size={13} />
              <span>أبيض وأسود ليزري</span>
            </button>
          </div>
        </DesignerDisclosure>
      </DesignerCard>
      )}

      {/* 2. Curated Templates Gallery (Dropdown in Advanced) */}
      {showAdvanced && (
      <DesignerCard
        title="قالب الترويسة والهيكل المعماري"
        subtitle="12 تصميماً معمارياً مطبعياً حديثاً + 27 قالباً كلاسيكياً معتمداً متوافقة 100% مع الطباعة"
        badge={`${REPORT_HEADER_OPTIONS.length} قالباً`}
        icon={<Layers size={17} />}
        keywords="قالب ترويسة معماري كلاسيكي template header style architectural presets legacy gallery سنا البرق سويسري ملكي"
        searchQuery={searchQuery}
      >
        {!showAllTemplates && searchQuery.trim().length === 0 && (
          <ArchitecturalPresetsGallery
            activeHeaderStyle={state.headerStyle}
            onSelectArchitectural={onSelectArchitectural}
            onSelectLegacy={(hs) => {
              update(buildLegacyTemplatePatch(hs));
              onNotify('success', `تم اختيار نمط الترويسة: ${hs.titleAr}`, 'تحديث الترويسة');
            }}
          />
        )}

        <DesignerDisclosure
          title="اختيار سريع بالقائمة المنسدلة (جميع القوالب الـ 39)"
          keywords="قائمة القوالب select dropdown reportTemplate headerStyle"
          searchQuery={searchQuery}
        >
          <select
            value={state.headerStyle}
            onChange={(e) => {
              const val = e.target.value;
              const matchedOpt = REPORT_HEADER_OPTIONS.find((o) => o.id === val);
              if (matchedOpt?.group === 'architectural') {
                onSelectArchitectural(matchedOpt);
                return;
              }
              if (matchedOpt) {
                update(buildLegacyTemplatePatch(matchedOpt));
                onNotify('success', `تم تطبيق القالب: ${matchedOpt.titleAr}`, 'نمط الترويسة');
                return;
              }
              update({
                headerStyle: val,
                ...(HEADER_STYLE_TO_TEMPLATE_MAP[val]
                  ? { reportTemplate: HEADER_STYLE_TO_TEMPLATE_MAP[val] }
                  : {}),
                headerMode: 'DIGITAL',
                letterheadMode: 'DIGITAL_BACKGROUND',
                useLetterheadBackground: false,
                printColorMode: val === 'minimal_pure' ? 'BW_ARROWS' : 'COLOR',
              });
              onNotify('success', 'تم تحديث نمط الترويسة في المعاينة والطباعة', 'نمط الترويسة');
            }}
            className="input-control"
            style={{ width: '100%', height: '36px', fontSize: '12px', fontWeight: 700 }}
          >
            {REPORT_HEADER_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.titleAr} ({opt.titleEn})
              </option>
            ))}
          </select>
        </DesignerDisclosure>
      </DesignerCard>
      )}

      {/* 3. Colors & Medical Palettes */}
      <DesignerCard
        title="لوحات الألوان والهوية البصرية"
        subtitle="نقرة واحدة لتوحيد ألوان الترويسة والجدول، أو خصّص كل لون يدوياً"
        badge="12 لوحة طبية"
        icon={<Palette size={17} />}
        keywords="ألوان لوحة طبية لون أساسي ثانوي خلفية الورقة النص الفواصل الحدود primary secondary headerBg formBg textColor borderColor"
        searchQuery={searchQuery}
      >
        {extractedColors.length > 0 && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              padding: '8px 12px',
              borderRadius: '10px',
              background: 'var(--accent-cyan-subtle)',
              border: '1px solid var(--border-color)',
              flexWrap: 'wrap',
            }}
          >
            <span style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--accent-cyan)', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
              <Sparkles size={14} />
              <span>ألوان مستخرجة تلقائياً من شعارك:</span>
            </span>
            <div style={{ display: 'flex', gap: '6px' }}>
              {extractedColors.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => {
                    const isDarkStyle = DARK_BG_MODERN_HEADER_STYLES.has(state.headerStyle) || state.headerStyle === 'architect_diagonal_fold';
                    update({
                      primaryColor: hex,
                      headerBgColor: hex,
                      ...(!isDarkStyle ? { labNameColor: hex } : {}),
                      printColorMode: 'COLOR',
                    });
                    onNotify('success', `تم اعتماد لون الشعار (${hex})`, 'تناغم الهوية');
                  }}
                  style={{
                    width: '26px',
                    height: '26px',
                    borderRadius: '7px',
                    background: hex,
                    border: state.primaryColor === hex ? '2px solid var(--text-main)' : '1.5px solid #ffffff',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                    cursor: 'pointer',
                  }}
                  title={`اعتماد اللون ${hex}`}
                />
              ))}
            </div>
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))', gap: '8px' }}>
          {CURATED_PALETTES.map((pal) => {
            const active = state.primaryColor.toLowerCase() === pal.primary.toLowerCase();
            return (
              <button
                key={pal.name}
                type="button"
                onClick={() => {
                  const isDarkStyle = DARK_BG_MODERN_HEADER_STYLES.has(state.headerStyle) || state.headerStyle === 'architect_diagonal_fold';
                  update({
                    primaryColor: pal.primary,
                    headerBgColor: pal.primary,
                    secondaryColor: pal.secondary,
                    ...(!isDarkStyle ? { labNameColor: pal.primary } : {}),
                    printColorMode: 'COLOR',
                  });
                  onNotify('success', `تم تطبيق لوحة: ${pal.name}`, 'تناغم الألوان');
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '7px 10px',
                  borderRadius: '9px',
                  background: active ? 'var(--accent-cyan-subtle)' : 'var(--bg-input-deep)',
                  border: active ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                  cursor: 'pointer',
                  textAlign: 'right',
                }}
              >
                <div style={{ display: 'flex', flexShrink: 0, borderRadius: '5px', overflow: 'hidden', border: '1px solid rgba(0,0,0,0.12)' }}>
                  <div style={{ width: '13px', height: '22px', background: pal.primary }} />
                  <div style={{ width: '11px', height: '22px', background: pal.secondary }} />
                </div>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: active ? 800 : 600,
                    color: active ? 'var(--accent-cyan)' : 'var(--text-main)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {pal.name}
                </span>
              </button>
            );
          })}
        </div>

        <DesignerDisclosure
          title="تخصيص الألوان اليدوي الدقيق (7 ألوان)"
          hint="الأساسي، الثانوي، اسم المختبر، نص الترويسة، خلفية الورقة، النص، الحدود"
          keywords="لون أساسي ثانوي ترويسة اسم المختبر خلفية الورقة نص الترويسة نص الجدول الحدود الفواصل labNameColor hex color picker"
          searchQuery={searchQuery}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '10px' }}>
            {(
              [
                {
                  key: 'primaryColor',
                  label: 'اللون الرئيسي / الترويسة (Primary)',
                  value: state.primaryColor,
                  reset: '#1d4b8f',
                  resetLabel: 'أزرق',
                  onChange: (v: string) =>
                    update(
                      (prev) => {
                        const isDarkStyle =
                          DARK_BG_MODERN_HEADER_STYLES.has(prev.headerStyle) ||
                          prev.headerStyle === 'architect_diagonal_fold';
                        const shouldSyncName =
                          !isDarkStyle &&
                          prev.labNameColor.toLowerCase() === prev.primaryColor.toLowerCase();
                        return {
                          ...prev,
                          primaryColor: v,
                          headerBgColor: v,
                          ...(shouldSyncName ? { labNameColor: v } : {}),
                          printColorMode: 'COLOR',
                        };
                      },
                      { coalesceKey: 'color-primary' }
                    ),
                },
                {
                  key: 'secondaryColor',
                  label: 'اللون الثانوي المكمل (Secondary)',
                  value: state.secondaryColor,
                  reset: '#3b82f6',
                  resetLabel: 'سماوي',
                  onChange: (v: string) =>
                    update({ secondaryColor: v, printColorMode: 'COLOR' }, { coalesceKey: 'color-secondary' }),
                },
                {
                  key: 'labNameColor',
                  label: 'لون اسم المختبر (Lab Name)',
                  value: state.labNameColor,
                  reset: '#1d4b8f',
                  resetLabel: 'افتراضي',
                  onChange: (v: string) =>
                    update({ labNameColor: v, printColorMode: 'COLOR' }, { coalesceKey: 'labNameColor' }),
                },
                {
                  key: 'headerTextColor',
                  label: 'لون نص الترويسة (Header Text)',
                  value: state.headerTextColor,
                  reset: '#ffffff',
                  resetLabel: 'أبيض',
                  onChange: (v: string) =>
                    update({ headerTextColor: v, printColorMode: 'COLOR' }, { coalesceKey: 'color-header-text' }),
                },
                {
                  key: 'formBgColor',
                  label: 'لون خلفية الورقة (Paper Background)',
                  value: state.formBgColor,
                  reset: '#ffffff',
                  resetLabel: 'أبيض',
                  onChange: (v: string) => update({ formBgColor: v }, { coalesceKey: 'color-form-bg' }),
                },
                {
                  key: 'textColor',
                  label: 'لون النصوص الأساسية (Body Text)',
                  value: state.textColor,
                  reset: '#0f172a',
                  resetLabel: 'داكن',
                  onChange: (v: string) => update({ textColor: v }, { coalesceKey: 'color-body-text' }),
                },
                {
                  key: 'borderColor',
                  label: 'لون الفواصل والحدود (Borders)',
                  value: state.borderColor,
                  reset: '#cbd5e1',
                  resetLabel: 'فضي',
                  onChange: (v: string) => update({ borderColor: v }, { coalesceKey: 'color-border' }),
                },
              ] as const
            ).map((c) => (
              <div
                key={c.key}
                style={{
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '9px',
                  padding: '9px 10px',
                }}
              >
                <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-main)', display: 'block', marginBottom: '6px' }}>
                  {c.label}
                </span>
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                  <input
                    type="color"
                    value={c.value}
                    onChange={(e) => c.onChange(e.target.value)}
                    style={{
                      width: '34px',
                      height: '30px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-color)',
                      cursor: 'pointer',
                      background: 'transparent',
                      padding: '1px',
                    }}
                  />
                  <input
                    type="text"
                    dir="ltr"
                    value={c.value}
                    onChange={(e) => c.onChange(e.target.value)}
                    className="input-control"
                    style={{ height: '30px', fontSize: '11px', textAlign: 'center', fontWeight: 800, flex: 1 }}
                  />
                  <button
                    type="button"
                    onClick={() => c.onChange(c.reset)}
                    className="btn-secondary"
                    style={{ height: '30px', padding: '0 8px', fontSize: '10px', whiteSpace: 'nowrap' }}
                  >
                    {c.resetLabel}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </DesignerDisclosure>
      </DesignerCard>
    </div>
  );
}
