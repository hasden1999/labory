'use client';

import React, { useState } from 'react';
import {
  CheckCircle2,
  FileText,
  Layers,
  Layout,
  MoveDown,
  MoveUp,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Type,
} from 'lucide-react';
import { isArchitecturalTemplate } from '@lab/domain';
import { DEFAULT_TABLE_COLUMNS, type FormTableColumn } from '../../LabContext';
import FontFamilyPicker from './FontFamilyPicker';
import FooterContactOwnerPanel from './FooterContactOwnerPanel';
import {
  DEFAULT_REPORT_FOOTER,
  buildShowFooterTogglePatch,
  type DesignerSnapshot,
} from './designerState';
import {
  DesignerCard,
  DesignerDisclosure,
  DesignerRange,
  SegmentedOption,
  ToggleRow,
  type UpdateDesignFn,
} from './DesignerPrimitives';

interface Step3Props {
  state: DesignerSnapshot;
  update: UpdateDesignFn;
  searchQuery: string;
  sectionFilter?: 'all' | 'results' | 'paper';
  advancedMode?: boolean;
  onToggleAdvanced?: () => void;
  onPaperSizeChange: (paperSize: 'A4' | 'A5') => void;
  onEnsureNormalPreview: () => void;
  onNotify: (type: 'success' | 'info' | 'warning' | 'error', msg: string, title?: string) => void;
}

const COLUMN_LABEL_MAP: Record<FormTableColumn['id'], string> = {
  testName: '📌 اسم الفحص',
  result: '🎯 النتيجة',
  previous: '🕒 النتيجة السابقة',
  unit: '📐 الوحدة',
  refRange: '📊 المعدل الطبيعي',
  method: '🔬 طريقة الفحص',
  notes: '📝 الملاحظات',
};

export default function Step3PaperTable({
  state,
  update,
  searchQuery,
  sectionFilter = 'all',
  advancedMode = true,
  onToggleAdvanced,
  onPaperSizeChange,
  onEnsureNormalPreview,
  onNotify,
}: Step3Props) {
  const [linkSideMargins, setLinkSideMargins] = useState(false);
  const showPaperSection = sectionFilter === 'all' || sectionFilter === 'paper' || searchQuery.trim().length > 0;
  const showResultsSection = sectionFilter === 'all' || sectionFilter === 'results' || searchQuery.trim().length > 0;
  const showAdvanced = advancedMode || searchQuery.trim().length > 0;

  const applyFontSizePreset = (size: 'SMALL' | 'MEDIUM' | 'LARGE') => {
    if (size === 'SMALL') {
      update({
        fontSize: size,
        testNameFontSize: 10.5,
        resultValueFontSize: 10.5,
        unitFontSize: 9.5,
        refRangeFontSize: 9.5,
        patientNameFontSize: 11.5,
        patientInfoFontSize: 9.5,
      });
    } else if (size === 'LARGE') {
      update({
        fontSize: size,
        testNameFontSize: 13.5,
        resultValueFontSize: 13.5,
        unitFontSize: 12,
        refRangeFontSize: 12,
        patientNameFontSize: 14.5,
        patientInfoFontSize: 12,
      });
    } else {
      update({
        fontSize: size,
        testNameFontSize: 12,
        resultValueFontSize: 12,
        unitFontSize: 11,
        refRangeFontSize: 11,
        patientNameFontSize: 13,
        patientInfoFontSize: 11,
      });
    }
  };

  const moveColumn = (index: number, direction: 'UP' | 'DOWN') => {
    const targetIndex = direction === 'UP' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= state.tableColumns.length) return;
    update((prev) => {
      const next = [...prev.tableColumns];
      [next[index], next[targetIndex]] = [next[targetIndex], next[index]];
      return { ...prev, tableColumns: next };
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {/* 1. Paper Size, Print Color Mode (BW+Arrows), Receipt Mode & Millimeter Margins */}
      {showPaperSection && (
      <DesignerCard
        title="الورقة والطباعة ووصل الضمان"
        subtitle="حجم الورقة، وضع الطباعة (ملوّن أو أسود مع أسهم)، وتفاصيل وصل الضمان الاجتماعي"
        badge={state.paperSize === 'A5' ? 'A5 (148×210 mm)' : 'A4 (210×297 mm)'}
        icon={<FileText size={17} />}
        keywords="حجم ورق A4 A5 هوامش مليمتر هامش علوي سفلي أيمن أيسر حشوة الترويسة برواز إطار الورقة أسود مع أسهم ليزر وصل ضمان تفصيلي المجموع فقط paperSize margins printColorMode receiptDisplayMode"
        searchQuery={searchQuery}
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px' }}>
          {([
            {
              id: 'A4' as const,
              title: '📄 ورق A4 قياسي كامل',
              desc: '210 × 297 ملم — للتقارير الشاملة وCBC',
            },
            {
              id: 'A5' as const,
              title: '📃 ورق A5 نصفي مدمج',
              desc: '148 × 210 ملم — للفحوصات المنفردة وتوفير الورق',
            },
          ]).map((opt) => {
            const active = state.paperSize === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onPaperSizeChange(opt.id)}
                style={{
                  textAlign: 'right',
                  padding: '10px 12px',
                  borderRadius: '10px',
                  border: active ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                  background: active ? 'var(--accent-cyan-subtle)' : 'var(--bg-input-deep)',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '3px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                  <strong style={{ fontSize: '12px', color: active ? 'var(--accent-cyan)' : 'var(--text-main)' }}>
                    {opt.title}
                  </strong>
                  {active && <CheckCircle2 size={15} color="var(--accent-cyan)" />}
                </div>
                <span style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>{opt.desc}</span>
              </button>
            );
          })}
        </div>

        {/* Item 4: Independent Print Color Mode (Color vs Black with Arrows) */}
        <div style={{ paddingTop: '6px', borderTop: '1px solid var(--border-color)' }}>
          <span style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-main)', display: 'block', marginBottom: '6px' }}>
            نمط لون الطباعة (مستقل عن القالب ويحفظ ألوان التصميم الأصلية):
          </span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px' }}>
            <SegmentedOption
              active={state.printColorMode !== 'BW_ARROWS'}
              title="ملوّن (الإخراج الحالي)"
              description="يحفظ ألوان الترويسة والنتائج حسب التصميم"
              onClick={() => update({ printColorMode: 'COLOR' })}
            />
            <SegmentedOption
              active={state.printColorMode === 'BW_ARROWS'}
              title="أسود مع أسهم (↑ ↓)"
              description="نصوص وحدود سوداء صريحة على أبيض مع أسهم الارتفاع والانخفاض"
              onClick={() => update({ printColorMode: 'BW_ARROWS' })}
            />
          </div>
        </div>

        {/* Item 5: Social Security Receipt Mode (Detailed vs Total Only) */}
        <div style={{ paddingTop: '6px', borderTop: '1px solid var(--border-color)' }}>
          <span style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-main)', display: 'block', marginBottom: '6px' }}>
            تفاصيل وصل الضمان الاجتماعي (يُطبّق في الاستقبال والمرضى والمالية):
          </span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px' }}>
            <SegmentedOption
              active={state.receiptDisplayMode !== 'TOTAL_ONLY'}
              title="تفصيلي (الافتراضي)"
              description="يعرض جدول الفحوصات وأسعارها والإجمالي والخصم والصافي"
              onClick={() => update({ receiptDisplayMode: 'DETAILED' })}
            />
            <SegmentedOption
              active={state.receiptDisplayMode === 'TOTAL_ONLY'}
              title="المجموع فقط"
              description="يحذف جدول الفحوصات ويعرض الصافي النهائي بعد الخصم فقط"
              onClick={() => update({ receiptDisplayMode: 'TOTAL_ONLY' })}
            />
          </div>
        </div>

        {showAdvanced ? (
        <>
        {/* Margin Presets */}
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          {[
            { label: '📄 ورق مروّس (35/25)', t: 35, b: 25, r: 12, l: 12 },
            { label: '🖥️ متوازن قياسي (15/15)', t: 15, b: 15, r: 12, l: 12 },
            { label: '🏛️ مطبعي أنيق (10/12)', t: 10, b: 12, r: 10, l: 10 },
            { label: '🖨️ آمن للطابعات (10/10/8/8)', t: 10, b: 10, r: 8, l: 8 },
            { label: '📐 ضيق جداً (8/8)', t: 8, b: 8, r: 8, l: 8 },
          ].map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                update({ topMarginMm: p.t, bottomMarginMm: p.b, rightMarginMm: p.r, leftMarginMm: p.l });
                onNotify('info', `تم تطبيق ${p.label} mm`);
              }}
              className="btn-secondary"
              style={{ fontSize: '11px', padding: '5px 9px' }}
            >
              {p.label}
            </button>
          ))}
        </div>

        {(state.topMarginMm < 8 || state.bottomMarginMm < 8 || state.leftMarginMm < 6 || state.rightMarginMm < 6) && (
          <div
            role="status"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              flexWrap: 'wrap',
              padding: '9px 11px',
              borderRadius: '9px',
              background: 'rgba(245, 158, 11, 0.1)',
              border: '1px solid rgba(245, 158, 11, 0.42)',
              fontSize: '11px',
              color: 'var(--text-main)',
            }}
          >
            <span style={{ lineHeight: 1.55, flex: '1 1 220px' }}>
              <strong style={{ color: '#b45309' }}>تنبيه هامش الطابعة الورقية:</strong> الهوامش الأقل من{' '}
              <code>8mm</code> أعلى/أسفل أو <code>6mm</code> يميناً/يساراً قد تقع في المنطقة غير القابلة للطباعة لبعض
              الطابعات وتُخفي العنوان أو التذييل رغم ظهورهما في المعاينة.
            </span>
            <button
              type="button"
              onClick={() => {
                update({
                  topMarginMm: Math.max(10, state.topMarginMm),
                  bottomMarginMm: Math.max(10, state.bottomMarginMm),
                  leftMarginMm: Math.max(8, state.leftMarginMm),
                  rightMarginMm: Math.max(8, state.rightMarginMm),
                });
                onNotify('success', 'تم ضبط الهوامش للحد الآمن للطابعات دون تغيير بقية التصميم ✓');
              }}
              style={{
                padding: '5px 10px',
                borderRadius: '7px',
                border: '1px solid rgba(217, 119, 6, 0.55)',
                background: 'rgba(245, 158, 11, 0.2)',
                color: '#92400e',
                fontSize: '11px',
                fontWeight: 800,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              ضبط هوامش آمنة تلقائياً
            </button>
          </div>
        )}

        <DesignerDisclosure
          title="معايرة الهوامش الأربعة وحشوة الترويسة بالمليمتر"
          hint={`T:${state.topMarginMm} • B:${state.bottomMarginMm} • R:${state.rightMarginMm} • L:${state.leftMarginMm} mm`}
          keywords="هامش علوي سفلي أيمن أيسر ربط الهامشين حشوة الترويسة إطار الورقة topMargin bottomMargin leftMargin rightMargin headerPaddingY"
          searchQuery={searchQuery}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '9px' }}>
            <DesignerRange
              label="الهامش العلوي (Top)"
              value={state.topMarginMm}
              unit="mm"
              min={0}
              max={100}
              onChange={(v) => update({ topMarginMm: v }, { coalesceKey: 'margin-top' })}
            />
            <DesignerRange
              label="الهامش السفلي (Bottom)"
              value={state.bottomMarginMm}
              unit="mm"
              min={0}
              max={100}
              onChange={(v) => update({ bottomMarginMm: v }, { coalesceKey: 'margin-bottom' })}
            />
            <DesignerRange
              label="الهامش الأيمن (Right)"
              value={state.rightMarginMm}
              unit="mm"
              min={0}
              max={50}
              extra={
                <button
                  type="button"
                  onClick={() => {
                    const next = !linkSideMargins;
                    setLinkSideMargins(next);
                    if (next) update({ leftMarginMm: state.rightMarginMm });
                  }}
                  style={{
                    padding: '1.5px 6px',
                    borderRadius: '5px',
                    border: linkSideMargins ? '1px solid #10b981' : '1px solid var(--border-color)',
                    background: linkSideMargins ? 'rgba(16,185,129,0.14)' : 'var(--bg-input-deep)',
                    color: linkSideMargins ? '#10b981' : 'var(--text-muted)',
                    fontSize: '9.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {linkSideMargins ? '🔗 مربوطان' : '🔓 منفصلان'}
                </button>
              }
              onChange={(v) =>
                update(
                  linkSideMargins ? { rightMarginMm: v, leftMarginMm: v } : { rightMarginMm: v },
                  { coalesceKey: 'margin-right' }
                )
              }
            />
            <DesignerRange
              label="الهامش الأيسر (Left)"
              value={state.leftMarginMm}
              unit="mm"
              min={0}
              max={50}
              onChange={(v) =>
                update(
                  linkSideMargins ? { leftMarginMm: v, rightMarginMm: v } : { leftMarginMm: v },
                  { coalesceKey: 'margin-left' }
                )
              }
            />
          </div>

          <DesignerRange
            label="حشوة الترويسة العمودية (Header Padding Y)"
            value={state.headerPaddingY}
            unit="px"
            min={4}
            max={36}
            onChange={(v) => update({ headerPaddingY: v }, { coalesceKey: 'header-padding' })}
          />

          <ToggleRow
            label="إطار ورقة التقرير الخارجي (Report Border)"
            description="إظهار برواز رسمي أنيق يحيط بالورقة"
            checked={state.showReportBorder}
            onChange={(checked) => update({ showReportBorder: checked })}
          />
        </DesignerDisclosure>
        </>
        ) : onToggleAdvanced ? (
          <button
            type="button"
            onClick={onToggleAdvanced}
            className="btn-secondary"
            style={{ fontSize: '11.5px', padding: '7px 12px', alignSelf: 'flex-start', fontWeight: 700 }}
          >
            فتح الخيارات المتقدمة (الهوامش بالمليمتر ومعايرة الورق المروّس)
          </button>
        ) : null}
      </DesignerCard>
      )}

      {/* 2. Patient Box Layout */}
      {showResultsSection && showAdvanced && (
      <DesignerCard
        title="بطاقة بيانات المريض"
        subtitle="التحكم في إظهار بطاقة المريض وشكلها داخل التقرير"
        icon={<Layout size={17} />}
        keywords="بيانات المريض صندوق المريض شريط مطبعي بطاقات شبكي مضغوط patient box layout editorial ribbon"
        searchQuery={searchQuery}
      >
        <ToggleRow
          label="إظهار صندوق معلومات المريض"
          description="الاسم، العمر، الجنس، رقم العينة، وتاريخ التقرير"
          checked={state.showPatientBox}
          onChange={(checked) => update({ showPatientBox: checked })}
        />

        {state.showPatientBox && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: '7px' }}>
            {([
              ['editorial_ribbon', 'شريط مطبعي سطر واحد'],
              ['cards', 'بطاقات عصرية'],
              ['grid', 'شبكي ثلاثي'],
              ['compact', 'مضغوط سطرين'],
              ['classic_box', 'صندوق رسمي'],
            ] as const).map(([id, title]) => (
              <SegmentedOption
                key={id}
                active={state.patientLayout === id}
                title={title}
                onClick={() => {
                  update({ patientLayout: id, showPatientBox: true });
                  onEnsureNormalPreview();
                }}
              />
            ))}
          </div>
        )}
      </DesignerCard>
      )}

      {/* 3. Results Table, Typography & Columns */}
      {showResultsSection && (
      <DesignerCard
        title="جدول النتائج والخطوط والأعمدة"
        subtitle="نمط الجدول، التجميع حسب الفئة، نطاق المديات، الخطوط المحلية (14 خطاً)، وإدارة الأعمدة"
        icon={<Type size={17} />}
        keywords="جدول النتائج خطوط هادئة تقليم لوني شبكة خلايا ترويسة الجدول تجميع الفئات الاختصاص الفواصل تباعد الأسطر المدى المرجعي مؤشر المعدل خط التقرير حجم الخط أعمدة الجدول table font columns"
        searchQuery={searchQuery}
      >
        {/* Clinical Purity Note */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '8px 11px',
            borderRadius: '9px',
            background: 'rgba(16, 185, 129, 0.08)',
            border: '1px solid rgba(16, 185, 129, 0.28)',
            fontSize: '11px',
            color: '#059669',
            fontWeight: 700,
          }}
        >
          <ShieldCheck size={16} style={{ flexShrink: 0 }} />
          <span>معيار سريري معتمد: تُبرز النتائج غير الطبيعية بوضوح (ألوان + أسهم في الوضع الملون، أو أسهم وتسطير عالي التباين في الوضع الليزري).</span>
        </div>

        {/* Table Style */}
        <div>
          <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
            نمط جدول النتائج:
          </span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '6px' }}>
            {([
              ['clean_lines', 'خطوط هادئة'],
              ['zebra', 'تقليم لوني'],
              ['grid', 'شبكة خلايا'],
              ['compact', 'كثيف مدمج'],
            ] as const).map(([id, title]) => (
              <SegmentedOption
                key={id}
                active={state.tableStyle === id}
                title={title}
                onClick={() => {
                  update({
                    tableStyle: id,
                    tableZebraStriping: id === 'zebra',
                    tableFullGrid: id === 'grid',
                    ...(id === 'compact'
                      ? { tableRowSpacing: 'COMPACT' }
                      : state.tableRowSpacing === 'COMPACT'
                        ? { tableRowSpacing: 'COMFORTABLE' }
                        : {}),
                  });
                  onEnsureNormalPreview();
                }}
              />
            ))}
          </div>
        </div>

        {/* Table Header Style */}
        <div>
          <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
            ترويسة الجدول (لجميع القوالب الـ 39):
          </span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '6px' }}>
            {([
              ['editorial_tint', 'خطوط وخلفية ناعمة'],
              ['gradient', 'شريط متدرج ملون'],
              ['journal_rules', 'تحريري (خط فقط)'],
              ['solid_dark', 'شريط داكن فخم'],
            ] as const).map(([id, title]) => (
              <SegmentedOption
                key={id}
                active={state.tableHeadStyle === id}
                title={title}
                onClick={() => {
                  update({ tableHeadStyle: id });
                  onEnsureNormalPreview();
                }}
              />
            ))}
          </div>
        </div>

        {/* Row Spacing Density */}
        <div>
          <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
            كثافة وتباعد الصفوف:
          </span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
            {([
              ['COMPACT', 'مضغوط', 'لاستيعاب فحوصات أكثر'],
              ['COMFORTABLE', 'مريح متوازن', 'القياس الموصى به'],
              ['RELAXED', 'واسع ورحب', 'لقراءة أسهل وأوضح'],
            ] as const).map(([id, title, desc]) => (
              <SegmentedOption
                key={id}
                active={state.tableRowSpacing === id}
                title={title}
                description={desc}
                onClick={() => update({ tableRowSpacing: id })}
              />
            ))}
          </div>
        </div>

        {/* Table Behavior Toggles */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '8px' }}>
          <ToggleRow
            label="تجميع الفحوصات حسب الفئة"
            description="فصل الفحوصات بعنوان لكل قسم"
            checked={state.groupByCategory}
            onChange={(checked) => update({ groupByCategory: checked })}
          />
          <ToggleRow
            label="فواصل أفقية بين الصفوف"
            description="إظهار خط فاصل أسفل كل فحص"
            checked={state.tableRowBorders}
            onChange={(checked) => update({ tableRowBorders: checked })}
          />
          <ToggleRow
            label="تظليل الصفوف المتناوبة (Zebra)"
            description="تظليل خفيف لسهولة تتبع الأرقام"
            checked={state.tableZebraStriping || state.tableStyle === 'zebra'}
            onChange={(checked) =>
              update({
                tableZebraStriping: checked,
                ...(checked && state.tableStyle === 'clean_lines'
                  ? { tableStyle: 'zebra' }
                  : !checked && state.tableStyle === 'zebra'
                    ? { tableStyle: 'clean_lines' }
                    : {}),
              })
            }
          />
          <ToggleRow
            label="شبكة حدود كاملة للخلايا"
            description="إظهار الفواصل العمودية والأفقية"
            checked={state.tableFullGrid}
            onChange={(checked) => update({ tableFullGrid: checked })}
          />
          <ToggleRow
            label="شريط مؤشر المعدل البصري"
            description="إظهار شريط توضيحي لموقع النتيجة"
            checked={state.showRangeBar}
            onChange={(checked) => update({ showRangeBar: checked })}
          />
        </div>

        {state.groupByCategory && (
          <div style={{ padding: '10px 12px', borderRadius: '10px', background: 'var(--bg-input-deep)', border: '1px solid var(--border-color)' }}>
            <span style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-main)', display: 'block', marginBottom: '7px' }}>
              نمط التجميع المعتمد:
            </span>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '7px' }}>
              <SegmentedOption
                active={state.groupingStyle === 'category'}
                title="حسب التصنيف التقليدي (Category)"
                description="التجميع القياسي حسب الأقسام المخبرية"
                onClick={() => update({ groupingStyle: 'category' })}
              />
              <SegmentedOption
                active={state.groupingStyle === 'specialty'}
                title="هرمي حسب الاختصاص (Specialty)"
                description="الاختصاص ➔ المجموعة ➔ الفحوصات"
                onClick={() => update({ groupingStyle: 'specialty' })}
              />
            </div>
          </div>
        )}

        {/* Reference Range Scope */}
        <div>
          <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
            نطاق طباعة المديات المرجعية (Reference Range Scope):
          </span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '7px' }}>
            <SegmentedOption
              active={state.printRangeScope === 'APPLICABLE_ONLY'}
              title="المدى المطابق للمريض فقط"
              description="حسب جنس وعمر المريض وقت الفحص"
              onClick={() => update({ printRangeScope: 'APPLICABLE_ONLY' })}
            />
            <SegmentedOption
              active={state.printRangeScope === 'ALL'}
              title="كافة المديات المرجعية"
              description="عرض جميع المديات المسجلة للفحص"
              onClick={() => update({ printRangeScope: 'ALL' })}
            />
          </div>
        </div>

        {/* Quick Font Scale */}
        <div>
          <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
            المقياس العام لخطوط التقرير:
          </span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '7px' }}>
            <SegmentedOption
              active={state.fontSize === 'SMALL'}
              title="صغير (10.5px)"
              description="اقتصادي للفحوصات الطويلة"
              onClick={() => applyFontSizePreset('SMALL')}
            />
            <SegmentedOption
              active={state.fontSize === 'MEDIUM'}
              title="متوسط (12px)"
              description="القياس السريري المتوازن"
              onClick={() => applyFontSizePreset('MEDIUM')}
            />
            <SegmentedOption
              active={state.fontSize === 'LARGE'}
              title="كبير (13.5px)"
              description="واضح جداً وسهل القراءة"
              onClick={() => applyFontSizePreset('LARGE')}
            />
          </div>
        </div>

        {/* Disclosure 1: 14 Offline Fonts + Independent Header Font */}
        <DesignerDisclosure
          title="نوع الخط العربي (14 خطاً محلياً أوفلاين + خط مستقل للترويسة)"
          hint={`الحالي: ${state.fontFamily}`}
          keywords="خط عربي خطوط أوفلاين تجوال كايرو مراعي أميري كوفي خط الترويسة fontFamily headerFontFamily"
          searchQuery={searchQuery}
        >
          <FontFamilyPicker
            fontFamily={state.fontFamily}
            headerFontFamily={state.headerFontFamily}
            onChangeFontFamily={(id) => update({ fontFamily: id })}
            onChangeHeaderFontFamily={(id) => update({ headerFontFamily: id })}
          />
        </DesignerDisclosure>

        {/* Disclosure 2: Per-Element Font Sizes & Weights */}
        <DesignerDisclosure
          title="أحجام وأوزان الخطوط لكل عنصر على حدة (8 عناصر)"
          hint="اسم الفحص، النتيجة، الوحدة، المعدل، الفورمات الجاهزة، بيانات المريض، العنوان"
          keywords="حجم خط اسم الفحص قيمة النتيجة الوحدة المعدل الطبيعي الفورمات الجاهزة إدرار خروج منوي اسم المريض بيانات المريض عنوان التقرير عريض bold normal"
          searchQuery={searchQuery}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '10px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <DesignerRange
                label="اسم الفحص (Investigation)"
                value={state.testNameFontSize}
                unit="px"
                min={9}
                max={18}
                step={0.5}
                onChange={(v) => update({ testNameFontSize: v }, { coalesceKey: 'fs-testName' })}
              />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '5px' }}>
                <SegmentedOption
                  active={state.testNameFontWeight === 'normal'}
                  title="عادي (Regular)"
                  onClick={() => update({ testNameFontWeight: 'normal' })}
                />
                <SegmentedOption
                  active={state.testNameFontWeight === 'bold'}
                  title="عريض (Bold)"
                  onClick={() => update({ testNameFontWeight: 'bold' })}
                />
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <DesignerRange
                label="قيمة النتيجة (Result Value)"
                value={state.resultValueFontSize}
                unit="px"
                min={9}
                max={18}
                step={0.5}
                onChange={(v) => update({ resultValueFontSize: v }, { coalesceKey: 'fs-resultValue' })}
              />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '5px' }}>
                <SegmentedOption
                  active={state.resultValueFontWeight === 'normal'}
                  title="عادي (Regular)"
                  onClick={() => update({ resultValueFontWeight: 'normal' })}
                />
                <SegmentedOption
                  active={state.resultValueFontWeight === 'bold'}
                  title="عريض (Bold)"
                  onClick={() => update({ resultValueFontWeight: 'bold' })}
                />
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <DesignerRange
                label="الوحدة (Unit)"
                value={state.unitFontSize}
                unit="px"
                min={8}
                max={16}
                step={0.5}
                onChange={(v) => update({ unitFontSize: v }, { coalesceKey: 'fs-unit' })}
              />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '5px' }}>
                <SegmentedOption
                  active={state.unitFontWeight !== 'bold'}
                  title="عادي (Regular)"
                  onClick={() => update({ unitFontWeight: 'normal' })}
                />
                <SegmentedOption
                  active={state.unitFontWeight === 'bold'}
                  title="عريض (Bold)"
                  onClick={() => update({ unitFontWeight: 'bold' })}
                />
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <DesignerRange
                label="المعدل الطبيعي (Ref. Range)"
                value={state.refRangeFontSize}
                unit="px"
                min={8}
                max={16}
                step={0.5}
                onChange={(v) => update({ refRangeFontSize: v }, { coalesceKey: 'fs-refRange' })}
              />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '5px' }}>
                <SegmentedOption
                  active={state.refRangeFontWeight !== 'bold'}
                  title="عادي (Regular)"
                  onClick={() => update({ refRangeFontWeight: 'normal' })}
                />
                <SegmentedOption
                  active={state.refRangeFontWeight === 'bold'}
                  title="عريض (Bold)"
                  onClick={() => update({ refRangeFontWeight: 'bold' })}
                />
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <DesignerRange
                label="حجم خط الفورمات الجاهزة (إدرار / خروج / منوي / CBC)"
                value={state.specialFormFontSize}
                unit="px"
                min={10}
                max={18}
                step={0.5}
                onChange={(v) => update({ specialFormFontSize: v }, { coalesceKey: 'fs-specialForm' })}
              />
              <DesignerRange
                label="تباعد أسطر وصفوف الفورمات الجاهزة (100% = الأصلي)"
                value={state.specialFormLineSpacingPct}
                unit="%"
                min={80}
                max={150}
                step={5}
                extra={
                  (state.specialFormFontSize !== 14 || state.specialFormLineSpacingPct !== 100) ? (
                    <button
                      type="button"
                      onClick={() => update({ specialFormFontSize: 14, specialFormLineSpacingPct: 100 })}
                      style={{
                        padding: '1.5px 6px',
                        borderRadius: '5px',
                        border: '1px solid var(--border-color)',
                        background: 'var(--bg-input-deep)',
                        color: 'var(--accent-cyan)',
                        fontSize: '9.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      استعادة الأصلي
                    </button>
                  ) : null
                }
                onChange={(v) => update({ specialFormLineSpacingPct: v }, { coalesceKey: 'ls-specialForm' })}
              />
            </div>

            <DesignerRange
              label="اسم المريض (Patient Name)"
              value={state.patientNameFontSize}
              unit="px"
              min={10}
              max={22}
              step={0.5}
              onChange={(v) => update({ patientNameFontSize: v }, { coalesceKey: 'fs-patientName' })}
            />

            <DesignerRange
              label="تفاصيل المريض (Patient Info)"
              value={state.patientInfoFontSize}
              unit="px"
              min={8}
              max={18}
              step={0.5}
              onChange={(v) => update({ patientInfoFontSize: v }, { coalesceKey: 'fs-patientInfo' })}
            />

            <DesignerRange
              label="عنوان التقرير (Report Title)"
              value={state.reportTitleFontSize}
              unit="px"
              min={14}
              max={28}
              onChange={(v) => update({ reportTitleFontSize: v }, { coalesceKey: 'fs-reportTitle' })}
            />
          </div>
        </DesignerDisclosure>

        {/* Disclosure 3: Table Columns Manager */}
        <DesignerDisclosure
          title="إدارة أعمدة الجدول (الترتيب، الإظهار، التسمية، المحاذاة)"
          hint={`${state.tableColumns.filter((c) => c.visible).length} من ${state.tableColumns.length} أعمدة ظاهرة`}
          keywords="أعمدة جدول الفحوصات ترتيب محاذاة تسمية العمود اسم الفحص النتيجة السابقة الوحدة المعدل الطبيعي طريقة الفحص الملاحظات tableColumns"
          searchQuery={searchQuery}
        >
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="button"
              onClick={() => {
                update({ tableColumns: DEFAULT_TABLE_COLUMNS });
                onNotify('info', 'تمت استعادة الأعمدة الافتراضية للجدول');
              }}
              className="btn-secondary"
              style={{ fontSize: '10.5px', padding: '4px 9px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
            >
              <RotateCcw size={12} />
              <span>استعادة الأعمدة الافتراضية</span>
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
            {state.tableColumns.map((col, idx) => (
              <div
                key={col.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  background: 'var(--bg-card)',
                  padding: '8px 10px',
                  borderRadius: '9px',
                  border: '1px solid var(--border-color)',
                  opacity: col.visible ? 1 : 0.6,
                  gap: '8px',
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <button
                      type="button"
                      onClick={() => moveColumn(idx, 'UP')}
                      disabled={idx === 0}
                      title="تحريك لأعلى"
                      style={{
                        background: 'none',
                        border: 'none',
                        color: idx === 0 ? 'var(--text-dim)' : 'var(--accent-cyan)',
                        cursor: idx === 0 ? 'default' : 'pointer',
                        padding: 0,
                      }}
                    >
                      <MoveUp size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveColumn(idx, 'DOWN')}
                      disabled={idx === state.tableColumns.length - 1}
                      title="تحريك لأسفل"
                      style={{
                        background: 'none',
                        border: 'none',
                        color: idx === state.tableColumns.length - 1 ? 'var(--text-dim)' : 'var(--accent-cyan)',
                        cursor: idx === state.tableColumns.length - 1 ? 'default' : 'pointer',
                        padding: 0,
                      }}
                    >
                      <MoveDown size={13} />
                    </button>
                  </div>

                  <input
                    type="checkbox"
                    checked={col.visible}
                    id={`col-vis-${col.id}`}
                    onChange={() =>
                      update((prev) => ({
                        ...prev,
                        tableColumns: prev.tableColumns.map((c, i) =>
                          i === idx ? { ...c, visible: !c.visible } : c
                        ),
                      }))
                    }
                    style={{ width: '15px', height: '15px', cursor: 'pointer' }}
                  />
                  <label htmlFor={`col-vis-${col.id}`} style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-main)', cursor: 'pointer' }}>
                    {COLUMN_LABEL_MAP[col.id] || col.id}
                  </label>
                </div>

                <input
                  type="text"
                  value={col.label}
                  onChange={(e) => {
                    const label = e.target.value;
                    update(
                      (prev) => ({
                        ...prev,
                        tableColumns: prev.tableColumns.map((c, i) => (i === idx ? { ...c, label } : c)),
                      }),
                      { coalesceKey: `col-label-${col.id}` }
                    );
                  }}
                  className="input-control"
                  style={{ height: '30px', fontSize: '11px', padding: '0 8px', flex: 1, minWidth: '140px' }}
                  placeholder="تسمية العمود"
                />

                <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                  {(['right', 'center', 'left'] as const).map((al) => (
                    <button
                      key={al}
                      type="button"
                      onClick={() =>
                        update((prev) => ({
                          ...prev,
                          tableColumns: prev.tableColumns.map((c, i) => (i === idx ? { ...c, align: al } : c)),
                        }))
                      }
                      style={{
                        padding: '4px 8px',
                        borderRadius: '6px',
                        border: col.align === al ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                        background: col.align === al ? 'var(--accent-cyan-subtle)' : 'transparent',
                        color: col.align === al ? 'var(--accent-cyan)' : 'var(--text-muted)',
                        cursor: 'pointer',
                        fontSize: '10px',
                        fontWeight: 700,
                      }}
                    >
                      {al === 'right' ? 'يمين' : al === 'center' ? 'وسط' : 'يسار'}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </DesignerDisclosure>
      </DesignerCard>
      )}

      {/* 4. Footer, Bottom Contact Bar & Owner Signature / Stamp */}
      {showPaperSection && showAdvanced && (
      <DesignerCard
        title="التذييل وموضع التواصل وتوقيع وختم المختبر"
        subtitle="عبارة الاعتماد القانوني، شريط التواصل السفلي، وبطاقة توقيع وختم صاحب المختبر"
        icon={<Sliders size={17} />}
        keywords="تذييل التقرير عبارة الاعتماد توقيع ختم صورة الختم شريط التواصل السفلي صاحب المختبر footer signature stamp contactPlacement ownerPlacement"
        searchQuery={searchQuery}
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '8px' }}>
          <ToggleRow
            label="إظهار تذييل التقرير الرسمي (Footer)"
            description="عبارة الاعتماد القانوني والجودة أسفل الورقة"
            checked={state.showFooter}
            onChange={(checked) => update(buildShowFooterTogglePatch(checked, state.reportFooter))}
          />
          <ToggleRow
            label="إظهار التوقيع والتفويض بالفوتر"
            description="منطقة توقيع وختم الطبيب السريري"
            checked={state.showFooterSignature}
            onChange={(checked) => update({ showFooterSignature: checked })}
          />
        </div>

        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '4px' }}>
            <label className="input-label" style={{ fontSize: '11.5px', fontWeight: 700, margin: 0 }}>
              نص تذييل التقرير الرسمي (Report Footer)
            </label>
            {!state.reportFooter.trim() && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => update({ reportFooter: DEFAULT_REPORT_FOOTER, showFooter: true })}
                style={{ fontSize: '10.5px', padding: '3px 8px', fontWeight: 700 }}
              >
                إدراج النص الرسمي الافتراضي
              </button>
            )}
          </div>
          <textarea
            rows={2}
            className="input-control"
            value={state.reportFooter}
            placeholder="اكتب نص تذييل التقرير الرسمي هنا ليظهر في المعاينة والطباعة..."
            onChange={(e) => update({ reportFooter: e.target.value }, { coalesceKey: 'reportFooter' })}
            style={{ fontSize: '11.5px', resize: 'vertical' }}
          />
          {state.showFooter && !state.reportFooter.trim() && (
            <div
              style={{
                marginTop: '6px',
                padding: '6px 10px',
                borderRadius: '8px',
                background: 'rgba(245, 158, 11, 0.12)',
                border: '1px solid rgba(245, 158, 11, 0.35)',
                color: 'var(--text-main)',
                fontSize: '11px',
                fontWeight: 600,
              }}
            >
              مفتاح تذييل التقرير مفعّل لكن حقل النص فارغ حالياً؛ اكتب النص المطلوب أو اضغط «إدراج النص الرسمي الافتراضي» ثم احفظ ليظهر في الطباعة.
            </div>
          )}
        </div>

        <DesignerDisclosure
          title="إعدادات شريط التواصل السفلي وبطاقة التوقيع والختم المتقدمة"
          hint="الموضع، التصميم، الخط، إظهار العناصر، ورفع صورة الختم"
          keywords="موضع عنوان المختبر شريط التواصل السفلي صاحب المختبر توقيع خط التوقيع ختم صورة الختم contactPlacement ownerPlacement customStampUrl"
          searchQuery={searchQuery}
        >
          <FooterContactOwnerPanel
            contactPlacement={
              state.contactPlacement ||
              (isArchitecturalTemplate(state.headerStyle) || isArchitecturalTemplate(state.reportTemplate)
                ? 'footer'
                : 'header')
            }
            footerContactStyle={state.footerContactStyle}
            contactFontSize={state.contactFontSize}
            workingHours={state.workingHours}
            showAddress={state.showAddress}
            showPhone={state.showPhone}
            showWhatsapp={state.showWhatsapp}
            showWorkingHours={state.showWorkingHours}
            ownerPlacement={state.ownerPlacement || 'header'}
            ownerAlign={state.ownerAlign}
            ownerCardStyle={state.ownerCardStyle}
            showSignLine={state.showSignLine}
            showStamp={state.showStamp}
            customStampUrl={state.customStampUrl}
            onChange={(patch) => update(patch as Partial<DesignerSnapshot>, { coalesceKey: 'footer-owner-patch' })}
          />
        </DesignerDisclosure>
      </DesignerCard>
      )}
    </div>
  );
}
