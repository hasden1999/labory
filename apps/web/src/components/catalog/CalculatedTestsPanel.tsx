'use client';

import React, { useMemo, useState, useEffect, useCallback } from 'react';
import {
  ArrowRight,
  Calculator,
  Check,
  Copy,
  FlaskConical,
  Info,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  ExternalLink,
} from 'lucide-react';
import { toEnglishDigits, formatTestDisplayName } from '../../lib/formatters';
import {
  buildCalculatedCatalogEntries,
  buildDefaultHelperValues,
  filterCalculatedCatalogEntries,
  probeFormulaEngineBehavior,
  summarizeCalculatedCatalogEntries,
  type CalculatedCatalogEntry,
  type CalculatedTestAutoMode,
} from './calculatedTestsHelpers';

export interface CalculatedTestsPanelProps {
  tests: any[];
  currency: string;
  embedded?: boolean;
  onClose: () => void;
  onOpenRanges: (test: any) => void;
  onLocateInCatalog: (test: any) => void;
}

const MODE_META: Record<
  CalculatedTestAutoMode,
  {
    badgeAr: string;
    shortAr: string;
    descriptionAr: string;
    bg: string;
    border: string;
    color: string;
  }
> = {
  AUTO_PURE: {
    badgeAr: 'تلقائي بالكامل (Auto)',
    shortAr: 'تلقائي بالكامل',
    descriptionAr:
      'يُحسب تلقائياً بالكامل في شاشة النتائج والطباعة فور إدخال نتائج الفحوصات المكوّنة له في نفس العينة (مع تحويل الوحدات تلقائياً).',
    bg: 'rgba(15, 118, 110, 0.12)',
    border: 'rgba(15, 118, 110, 0.35)',
    color: '#0f766e',
  },
  BIDIRECTIONAL: {
    badgeAr: 'تلقائي أو مباشر (Bidirectional)',
    shortAr: 'تلقائي أو مباشر',
    descriptionAr:
      'ثنائي الاتجاه: يُحسب تلقائياً عند توفر المدخلات، كما يقبل إدخال القيمة يدوياً أو من الجهاز مباشرةً دون أن يمسحها المحرك.',
    bg: 'rgba(2, 132, 199, 0.12)',
    border: 'rgba(2, 132, 199, 0.35)',
    color: '#0284c7',
  },
  AUXILIARY: {
    badgeAr: 'بحاسبة مساعدة (Auxiliary)',
    shortAr: 'يحتاج معطيات مساعدة',
    descriptionAr:
      'يُحسب تلقائياً عبر الحاسبة الفورية المصغّرة بجانب الفحص عند تزويده بمعطيات إضافية غير مخبرية (مثل الوزن، الطول، حجم الإدرار 24 ساعة، أو معامل ISI/Control).',
    bg: 'rgba(124, 58, 237, 0.12)',
    border: 'rgba(124, 58, 237, 0.35)',
    color: '#7c3aed',
  },
};

function formatRangeSummary(test: any): string {
  const txt = String(test?.refRangeText || test?.referenceRange || test?.normalRange || '').trim();
  if (txt) return txt;
  if (test?.refRangeLow != null && test?.refRangeHigh != null) {
    return `${test.refRangeLow} - ${test.refRangeHigh}`;
  }
  if (test?.refRangeHigh != null) return `<= ${test.refRangeHigh}`;
  if (test?.refRangeLow != null) return `>= ${test.refRangeLow}`;
  return 'غير محدد';
}

export default function CalculatedTestsPanel({
  tests,
  currency,
  embedded = false,
  onClose,
  onOpenRanges,
  onLocateInCatalog,
}: CalculatedTestsPanelProps) {
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [selectedMode, setSelectedMode] = useState<'ALL' | CalculatedTestAutoMode>('ALL');
  const [selectedTestId, setSelectedTestId] = useState<string | null>(null);
  const [copiedFormulaId, setCopiedFormulaId] = useState<string | null>(null);

  // Live sandbox simulator state (100% in-memory, zero DB writes)
  const [simValues, setSimValues] = useState<Record<string, string>>({});
  const [simAge, setSimAge] = useState<string>('45');
  const [simGender, setSimGender] = useState<'MALE' | 'FEMALE'>('MALE');

  const allEntries = useMemo(() => buildCalculatedCatalogEntries(tests), [tests]);
  const summary = useMemo(() => summarizeCalculatedCatalogEntries(allEntries), [allEntries]);

  const filteredEntries = useMemo(
    () =>
      filterCalculatedCatalogEntries(allEntries, {
        search,
        category: selectedCategory,
        mode: selectedMode,
      }),
    [allEntries, search, selectedCategory, selectedMode]
  );

  const selectedEntry: CalculatedCatalogEntry | null = useMemo(() => {
    if (filteredEntries.length === 0) return null;
    if (selectedTestId) {
      const found = filteredEntries.find((e) => String(e.test?.id) === selectedTestId);
      if (found) return found;
    }
    return filteredEntries[0];
  }, [filteredEntries, selectedTestId]);

  // Reset sandbox defaults whenever the user selects a different calculated test
  useEffect(() => {
    if (!selectedEntry) {
      setSimValues({});
      return;
    }
    const defaults = buildDefaultHelperValues(selectedEntry.meta.helperFields || []);
    setSimValues(defaults);
    if (defaults.age && Number(defaults.age) > 0) {
      setSimAge(defaults.age);
    } else {
      setSimAge('45');
    }
    setSimGender('MALE');
  }, [selectedEntry]);

  const liveSimulation = useMemo(() => {
    if (!selectedEntry) return null;
    const parsedAge = Number(toEnglishDigits(simAge));
    return probeFormulaEngineBehavior(selectedEntry.test, selectedEntry.meta, simValues, {
      age: Number.isFinite(parsedAge) && parsedAge > 0 ? parsedAge : undefined,
      gender: simGender,
    });
  }, [selectedEntry, simValues, simAge, simGender]);

  const handleCopyExpression = useCallback(async (formulaId: string, expression: string) => {
    try {
      await navigator.clipboard.writeText(expression);
      setCopiedFormulaId(formulaId);
      setTimeout(() => {
        setCopiedFormulaId((prev) => (prev === formulaId ? null : prev));
      }, 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  }, []);

  const handleResetSimulation = useCallback(() => {
    if (!selectedEntry) return;
    const defaults = buildDefaultHelperValues(selectedEntry.meta.helperFields || []);
    setSimValues(defaults);
    setSimAge(defaults.age && Number(defaults.age) > 0 ? defaults.age : '45');
    setSimGender('MALE');
  }, [selectedEntry]);

  return (
    <div
      dir="rtl"
      style={{
        flex: 1,
        backgroundColor: 'var(--bg-card)',
        border: '1px solid var(--border-color)',
        borderRadius: '12px',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        boxShadow: 'var(--shadow-card)',
        minHeight: embedded ? '600px' : 0,
      }}
    >
      {/* Top Sub-Header & Quick Mode Filter Bar */}
      <div
        style={{
          padding: '12px 16px',
          borderBottom: '1px solid var(--border-subtle)',
          background:
            'linear-gradient(135deg, rgba(15, 118, 110, 0.06) 0%, rgba(2, 132, 199, 0.04) 100%)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '10px',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 12px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-main)',
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            <ArrowRight size={14} />
            <span>العودة لكل التحاليل</span>
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <div
              style={{
                width: '30px',
                height: '30px',
                borderRadius: '8px',
                backgroundColor: 'rgba(15, 118, 110, 0.14)',
                color: '#0f766e',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Calculator size={16} />
            </div>
            <div>
              <div style={{ fontSize: '14px', fontWeight: 900, color: 'var(--text-main)' }}>
                دليل الفحوصات الحاسبية التلقائية ({summary.totalTests} فحص — {summary.uniqueFormulasCount} معادلة سريرية)
              </div>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600 }}>
                عرض كامل لكل الفحوصات التي تحسب تلقائياً داخل النظام، معادلاتها، مدخلاتها، وتجربتها فوراً بدون حفظ
              </div>
            </div>
          </div>
        </div>

        {/* Mode Summary Filter Pills */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          {(
            [
              {
                key: 'ALL' as const,
                label: 'الكل',
                count: summary.totalTests,
                color: '#0f766e',
                bg: 'rgba(15, 118, 110, 0.1)',
              },
              {
                key: 'AUTO_PURE' as const,
                label: 'تلقائي بالكامل',
                count: summary.pureAutoCount,
                color: '#0f766e',
                bg: 'rgba(15, 118, 110, 0.1)',
              },
              {
                key: 'BIDIRECTIONAL' as const,
                label: 'تلقائي أو مباشر',
                count: summary.bidirectionalCount,
                color: '#0284c7',
                bg: 'rgba(2, 132, 199, 0.1)',
              },
              {
                key: 'AUXILIARY' as const,
                label: 'بحاسبة مساعدة',
                count: summary.auxiliaryCount,
                color: '#7c3aed',
                bg: 'rgba(124, 58, 237, 0.1)',
              },
            ] as const
          ).map((tab) => {
            const active = selectedMode === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setSelectedMode(tab.key)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '5px 10px',
                  borderRadius: '999px',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  border: active ? `1.5px solid ${tab.color}` : '1px solid var(--border-color)',
                  backgroundColor: active ? tab.bg : 'var(--bg-card)',
                  color: active ? tab.color : 'var(--text-muted)',
                }}
              >
                <span>{tab.label}</span>
                <span
                  dir="ltr"
                  style={{
                    padding: '1px 6px',
                    borderRadius: '999px',
                    backgroundColor: active ? tab.color : 'var(--bg-input)',
                    color: active ? '#ffffff' : 'var(--text-main)',
                    fontSize: '10.5px',
                    fontWeight: 900,
                  }}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Specialty Pills + Search Row */}
      <div
        style={{
          padding: '10px 16px',
          borderBottom: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexShrink: 0,
          flexWrap: 'wrap',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            overflowX: 'auto',
            maxWidth: 'calc(100% - 310px)',
            minWidth: '220px',
            flex: 1,
            scrollbarWidth: 'thin',
          }}
        >
          {['ALL', ...summary.categories].map((cat) => {
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                style={{
                  padding: '4px 11px',
                  borderRadius: '999px',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  border: active ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
                  backgroundColor: active ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-input)',
                  color: active ? '#0f766e' : 'var(--text-muted)',
                  whiteSpace: 'nowrap',
                }}
              >
                {cat === 'ALL' ? 'كل التخصصات' : cat}
              </button>
            );
          })}
        </div>

        <div style={{ position: 'relative', width: '290px', flexShrink: 0 }}>
          <Search
            size={15}
            color="var(--text-muted)"
            style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ابحث بالاسم أو الكود أو المعادلة أو المدخلات..."
            style={{
              width: '100%',
              height: '34px',
              padding: '0 12px 0 32px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-input)',
              color: 'var(--text-main)',
              fontSize: '12.5px',
              fontWeight: 600,
              outline: 'none',
              boxSizing: 'border-box',
            }}
          />
        </div>
      </div>

      {/* Master-Detail Split Body */}
      <div
        style={{
          flex: 1,
          display: 'grid',
          gridTemplateColumns: 'minmax(320px, 1.05fr) minmax(380px, 1.25fr)',
          minHeight: 0,
          overflow: 'hidden',
        }}
      >
        {/* Right Column (RTL): Scrollable Calculated Tests List */}
        <div
          style={{
            borderLeft: '1px solid var(--border-subtle)',
            overflowY: 'auto',
            padding: '10px',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            minHeight: 0,
          }}
        >
          {filteredEntries.length === 0 ? (
            <div
              style={{
                padding: '40px 20px',
                textAlign: 'center',
                color: 'var(--text-muted)',
                fontWeight: 700,
                fontSize: '13px',
              }}
            >
              لا توجد فحوصات حاسبية مطابقة للبحث أو الفلتر الحالي
            </div>
          ) : (
            filteredEntries.map((entry) => {
              const { test, meta, mode } = entry;
              const isSelected = selectedEntry && String(selectedEntry.test?.id) === String(test?.id);
              const badge = MODE_META[mode];
              return (
                <button
                  key={String(test?.id || `${meta.formulaId}-${test?.code}`)}
                  type="button"
                  onClick={() => setSelectedTestId(String(test?.id))}
                  style={{
                    width: '100%',
                    textAlign: 'right',
                    padding: '10px 12px',
                    borderRadius: '10px',
                    border: isSelected
                      ? '1.5px solid #0f766e'
                      : '1px solid var(--border-subtle)',
                    backgroundColor: isSelected
                      ? 'rgba(15, 118, 110, 0.08)'
                      : 'var(--bg-surface, var(--bg-card))',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '5px',
                    transition: 'border-color 0.15s ease, background-color 0.15s ease',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
                      <span
                        dir="ltr"
                        style={{
                          fontSize: '11px',
                          fontWeight: 900,
                          color: '#0f766e',
                          backgroundColor: 'rgba(15, 118, 110, 0.12)',
                          padding: '2px 7px',
                          borderRadius: '6px',
                          flexShrink: 0,
                        }}
                      >
                        {test?.code || meta.formulaId}
                      </span>
                      <span
                        style={{
                          fontSize: '13px',
                          fontWeight: 800,
                          color: 'var(--text-main)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {formatTestDisplayName(test?.name || meta.label, test?.code)}
                      </span>
                    </div>

                    <span
                      style={{
                        fontSize: '10px',
                        fontWeight: 800,
                        padding: '2px 7px',
                        borderRadius: '999px',
                        backgroundColor: badge.bg,
                        color: badge.color,
                        border: `1px solid ${badge.border}`,
                        whiteSpace: 'nowrap',
                        flexShrink: 0,
                      }}
                    >
                      {badge.shortAr}
                    </span>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      fontSize: '11.5px',
                      color: 'var(--text-muted)',
                      fontWeight: 600,
                    }}
                  >
                    <span
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {test?.arabicName || meta.arabicLabel}
                    </span>
                    <span dir="ltr" style={{ fontSize: '10.5px', opacity: 0.85, flexShrink: 0 }}>
                      {meta.category}
                    </span>
                  </div>

                  <div
                    dir="ltr"
                    style={{
                      fontSize: '11px',
                      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                      color: isSelected ? '#0f766e' : 'var(--text-muted)',
                      backgroundColor: 'var(--bg-input)',
                      padding: '4px 8px',
                      borderRadius: '6px',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      textAlign: 'left',
                    }}
                  >
                    {meta.expression}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Left Column (RTL): Detailed Formula & Live Simulator Inspector */}
        <div
          style={{
            overflowY: 'auto',
            padding: '16px 18px',
            display: 'flex',
            flexDirection: 'column',
            gap: '14px',
            minHeight: 0,
            backgroundColor: 'var(--bg-primary)',
          }}
        >
          {!selectedEntry ? (
            <div
              style={{
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--text-muted)',
                fontWeight: 700,
                fontSize: '13.5px',
              }}
            >
              اختر فحصاً من القائمة لعرض تفاصيله ومعادلته السريرية
            </div>
          ) : (
            (() => {
              const { test, meta, mode, needsPatientAgeOrGender } = selectedEntry;
              const badge = MODE_META[mode];
              const rangeSummary = formatRangeSummary(test);
              const rangesCount = Array.isArray(test?.referenceRanges) ? test.referenceRanges.length : 0;

              return (
                <>
                  {/* Detail Header Card */}
                  <div
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      border: '1px solid var(--border-color)',
                      borderRadius: '12px',
                      padding: '14px 16px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        justifyContent: 'space-between',
                        gap: '10px',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <span
                            dir="ltr"
                            style={{
                              fontSize: '12px',
                              fontWeight: 900,
                              padding: '3px 9px',
                              borderRadius: '6px',
                              backgroundColor: 'rgba(15, 118, 110, 0.14)',
                              color: '#0f766e',
                            }}
                          >
                            {test?.code || meta.formulaId}
                          </span>
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 800,
                              padding: '3px 9px',
                              borderRadius: '999px',
                              backgroundColor: badge.bg,
                              color: badge.color,
                              border: `1px solid ${badge.border}`,
                            }}
                          >
                            {badge.badgeAr}
                          </span>
                          <span
                            dir="ltr"
                            style={{
                              fontSize: '11px',
                              fontWeight: 700,
                              padding: '3px 8px',
                              borderRadius: '6px',
                              backgroundColor: 'var(--bg-input)',
                              color: 'var(--text-muted)',
                            }}
                          >
                            {meta.category}
                          </span>
                        </div>

                        <h2
                          style={{
                            margin: '8px 0 2px 0',
                            fontSize: '16.5px',
                            fontWeight: 900,
                            color: 'var(--text-main)',
                          }}
                        >
                          {formatTestDisplayName(test?.name || meta.label, test?.code)}
                        </h2>
                        <div style={{ fontSize: '12.5px', color: 'var(--text-muted)', fontWeight: 700 }}>
                          {test?.arabicName || meta.arabicLabel}
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          onClick={() => onOpenRanges(test)}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '6px 11px',
                            borderRadius: '8px',
                            border: '1px solid rgba(15, 118, 110, 0.35)',
                            backgroundColor: 'rgba(15, 118, 110, 0.08)',
                            color: '#0f766e',
                            fontSize: '11.5px',
                            fontWeight: 800,
                            cursor: 'pointer',
                          }}
                        >
                          <SlidersHorizontal size={13} />
                          <span>تعديل النسب والشرائح</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onLocateInCatalog(test)}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '6px 11px',
                            borderRadius: '8px',
                            border: '1px solid var(--border-color)',
                            backgroundColor: 'var(--bg-input)',
                            color: 'var(--text-main)',
                            fontSize: '11.5px',
                            fontWeight: 800,
                            cursor: 'pointer',
                          }}
                        >
                          <ExternalLink size={13} />
                          <span>عرض في جدول الأسعار</span>
                        </button>
                      </div>
                    </div>

                    {/* Auto Mode Explanation */}
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '8px',
                        padding: '9px 11px',
                        borderRadius: '8px',
                        backgroundColor: badge.bg,
                        border: `1px solid ${badge.border}`,
                        fontSize: '12px',
                        color: 'var(--text-main)',
                        fontWeight: 600,
                        lineHeight: 1.55,
                      }}
                    >
                      <Info size={15} color={badge.color} style={{ flexShrink: 0, marginTop: '2px' }} />
                      <span>
                        {selectedEntry.isBidirectional && !selectedEntry.isPurelyDerivedFromSample
                          ? 'ثنائي الاتجاه + معطيات مساعدة: يقبل القراءة المباشرة من الجهاز أو الإدخال اليدوي، كما يمكن حسابه عبر الحاسبة المصغّرة عند إدخال المعطيات المساعدة المطلوبة أدناه.'
                          : badge.descriptionAr}
                      </span>
                    </div>

                    {/* Catalog Properties Grid */}
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                        gap: '8px',
                      }}
                    >
                      <div
                        style={{
                          padding: '8px 10px',
                          borderRadius: '8px',
                          backgroundColor: 'var(--bg-input)',
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 700 }}>
                          الوحدة
                        </div>
                        <div dir="ltr" style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--text-main)', marginTop: '2px', textAlign: 'right' }}>
                          {test?.unit || '—'}
                        </div>
                      </div>
                      <div
                        style={{
                          padding: '8px 10px',
                          borderRadius: '8px',
                          backgroundColor: 'var(--bg-input)',
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 700 }}>
                          السعر الحالي
                        </div>
                        <div style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--text-main)', marginTop: '2px' }}>
                          {Number(test?.price ?? 0).toLocaleString('en-US')} {currency}
                        </div>
                      </div>
                      <div
                        style={{
                          padding: '8px 10px',
                          borderRadius: '8px',
                          backgroundColor: 'var(--bg-input)',
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 700 }}>
                          المعدل الطبيعي
                        </div>
                        <div
                          dir="ltr"
                          title={rangeSummary}
                          style={{
                            fontSize: '12px',
                            fontWeight: 800,
                            color: 'var(--text-main)',
                            marginTop: '2px',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            textAlign: 'right',
                          }}
                        >
                          {rangeSummary}
                        </div>
                      </div>
                      <div
                        style={{
                          padding: '8px 10px',
                          borderRadius: '8px',
                          backgroundColor: 'var(--bg-input)',
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 700 }}>
                          شرائح النسب / المعرّف
                        </div>
                        <div style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-main)', marginTop: '2px' }}>
                          {rangesCount > 0 ? `${rangesCount} شريحة` : 'عام'} ·{' '}
                          <span dir="ltr" style={{ color: '#0f766e' }}>
                            {meta.formulaId}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Formula Box Card */}
                  <div
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      border: '1px solid var(--border-color)',
                      borderRadius: '12px',
                      padding: '14px 16px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                        <FlaskConical size={16} color="#0f766e" />
                        <span style={{ fontSize: '13.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                          المعادلة الرياضية المستخدمة
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleCopyExpression(meta.formulaId, meta.expression)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          padding: '4px 10px',
                          borderRadius: '7px',
                          border: '1px solid var(--border-color)',
                          backgroundColor: 'var(--bg-input)',
                          color: copiedFormulaId === meta.formulaId ? '#0f766e' : 'var(--text-main)',
                          fontSize: '11.5px',
                          fontWeight: 800,
                          cursor: 'pointer',
                        }}
                      >
                        {copiedFormulaId === meta.formulaId ? <Check size={13} /> : <Copy size={13} />}
                        <span>{copiedFormulaId === meta.formulaId ? 'تم النسخ' : 'نسخ المعادلة'}</span>
                      </button>
                    </div>

                    <div
                      dir="ltr"
                      style={{
                        padding: '12px 14px',
                        borderRadius: '9px',
                        backgroundColor: 'rgba(15, 23, 42, 0.06)',
                        border: '1px solid rgba(15, 118, 110, 0.28)',
                        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                        fontSize: '13.5px',
                        fontWeight: 800,
                        color: '#0f766e',
                        textAlign: 'left',
                        lineHeight: 1.6,
                        wordBreak: 'break-word',
                      }}
                    >
                      {meta.expression}
                    </div>

                    {/* Required Inputs */}
                    <div>
                      <div
                        style={{
                          fontSize: '12px',
                          fontWeight: 800,
                          color: 'var(--text-muted)',
                          marginBottom: '6px',
                        }}
                      >
                        المدخلات والعناصر التي تعتمد عليها المعادلة:
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                        {(meta.helperFields || []).map((field) => (
                          <div
                            key={field.key}
                            dir="ltr"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              padding: '4px 10px',
                              borderRadius: '8px',
                              backgroundColor: 'var(--bg-input)',
                              border: '1px solid var(--border-color)',
                              fontSize: '11.5px',
                              fontWeight: 800,
                              color: 'var(--text-main)',
                            }}
                          >
                            <span>{field.label}</span>
                            {field.unit && (
                              <span style={{ color: '#0f766e', fontWeight: 700 }}>[{field.unit}]</span>
                            )}
                            {field.defaultValue && (
                              <span style={{ color: 'var(--text-muted)', fontSize: '10.5px' }}>
                                (افتراضي: {field.defaultValue})
                              </span>
                            )}
                          </div>
                        ))}
                        {needsPatientAgeOrGender && (
                          <div
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              padding: '4px 10px',
                              borderRadius: '8px',
                              backgroundColor: 'rgba(2, 132, 199, 0.1)',
                              border: '1px solid rgba(2, 132, 199, 0.3)',
                              fontSize: '11.5px',
                              fontWeight: 800,
                              color: '#0284c7',
                            }}
                          >
                            <span>بيانات المريض (العمر / الجنس تلقائياً)</span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Live Formula Tester Card (Read-Only Sandbox, Zero DB Writes) */}
                  <div
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      border: '1px solid var(--border-color)',
                      borderRadius: '12px',
                      padding: '14px 16px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                        <Sparkles size={16} color="#0284c7" />
                        <span style={{ fontSize: '13.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                          جرّب المعادلة فوراً (معاينة تجريبية بدون حفظ)
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={handleResetSimulation}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          padding: '4px 10px',
                          borderRadius: '7px',
                          border: '1px solid var(--border-color)',
                          backgroundColor: 'var(--bg-input)',
                          color: 'var(--text-muted)',
                          fontSize: '11.5px',
                          fontWeight: 800,
                          cursor: 'pointer',
                        }}
                      >
                        <RotateCcw size={12} />
                        <span>قيم نموذجية</span>
                      </button>
                    </div>

                    {/* Inputs Grid */}
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
                        gap: '8px',
                      }}
                    >
                      {needsPatientAgeOrGender && (
                        <>
                          <label
                            style={{
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '3px',
                              fontSize: '11px',
                              fontWeight: 800,
                              color: 'var(--text-muted)',
                            }}
                          >
                            <span>عمر تجريبي (سنة)</span>
                            <input
                              type="number"
                              lang="en"
                              dir="ltr"
                              value={simAge}
                              onChange={(e) => {
                                const val = toEnglishDigits(e.target.value);
                                setSimAge(val);
                                if ((meta.helperFields || []).some((f) => f.key === 'age')) {
                                  setSimValues((prev) => ({ ...prev, age: val }));
                                }
                              }}
                              style={{
                                height: '32px',
                                padding: '0 8px',
                                borderRadius: '7px',
                                border: '1px solid var(--border-color)',
                                backgroundColor: 'var(--bg-input)',
                                color: 'var(--text-main)',
                                fontSize: '12.5px',
                                fontWeight: 700,
                              }}
                            />
                          </label>
                          <label
                            style={{
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '3px',
                              fontSize: '11px',
                              fontWeight: 800,
                              color: 'var(--text-muted)',
                            }}
                          >
                            <span>الجنس التجريبي</span>
                            <select
                              value={simGender}
                              onChange={(e) =>
                                setSimGender(e.target.value === 'FEMALE' ? 'FEMALE' : 'MALE')
                              }
                              style={{
                                height: '32px',
                                padding: '0 8px',
                                borderRadius: '7px',
                                border: '1px solid var(--border-color)',
                                backgroundColor: 'var(--bg-input)',
                                color: 'var(--text-main)',
                                fontSize: '12px',
                                fontWeight: 700,
                              }}
                            >
                              <option value="MALE">ذكر (Male)</option>
                              <option value="FEMALE">أنثى (Female)</option>
                            </select>
                          </label>
                        </>
                      )}

                      {(meta.helperFields || [])
                        .filter((f) => !(needsPatientAgeOrGender && f.key === 'age'))
                        .map((field) => {
                          const curVal = simValues[field.key] ?? '';
                          if (field.type === 'select' && Array.isArray(field.options)) {
                            return (
                              <label
                                key={field.key}
                                style={{
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: '3px',
                                  fontSize: '11px',
                                  fontWeight: 800,
                                  color: 'var(--text-muted)',
                                }}
                              >
                                <span dir="ltr" style={{ textAlign: 'right' }}>
                                  {field.label}
                                </span>
                                <select
                                  value={curVal}
                                  onChange={(e) =>
                                    setSimValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                                  }
                                  style={{
                                    height: '32px',
                                    padding: '0 8px',
                                    borderRadius: '7px',
                                    border: '1px solid var(--border-color)',
                                    backgroundColor: 'var(--bg-input)',
                                    color: 'var(--text-main)',
                                    fontSize: '12px',
                                    fontWeight: 700,
                                  }}
                                >
                                  {field.options.map((opt) => (
                                    <option key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            );
                          }

                          return (
                            <label
                              key={field.key}
                              style={{
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '3px',
                                fontSize: '11px',
                                fontWeight: 800,
                                color: 'var(--text-muted)',
                              }}
                            >
                              <span dir="ltr" style={{ textAlign: 'right' }}>
                                {field.label}
                                {field.unit ? ` (${field.unit})` : ''}
                              </span>
                              <input
                                type="number"
                                lang="en"
                                step="any"
                                dir="ltr"
                                placeholder={field.placeholder || ''}
                                value={curVal}
                                onChange={(e) =>
                                  setSimValues((prev) => ({
                                    ...prev,
                                    [field.key]: toEnglishDigits(e.target.value),
                                  }))
                                }
                                style={{
                                  height: '32px',
                                  padding: '0 8px',
                                  borderRadius: '7px',
                                  border: '1px solid var(--border-color)',
                                  backgroundColor: 'var(--bg-input)',
                                  color: 'var(--text-main)',
                                  fontSize: '12.5px',
                                  fontWeight: 700,
                                }}
                              />
                            </label>
                          );
                        })}
                    </div>

                    {/* Simulation Output Box */}
                    <div
                      style={{
                        padding: '10px 14px',
                        borderRadius: '9px',
                        backgroundColor: liveSimulation?.invalidReason
                          ? 'rgba(220, 38, 38, 0.08)'
                          : 'rgba(15, 118, 110, 0.08)',
                        border: liveSimulation?.invalidReason
                          ? '1px solid rgba(220, 38, 38, 0.3)'
                          : '1px solid rgba(15, 118, 110, 0.3)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: '10px',
                      }}
                    >
                      <div>
                        <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 700 }}>
                          الناتج التجريبي من محرك الحسابات:
                        </div>
                        <div
                          dir="ltr"
                          style={{
                            fontSize: '17px',
                            fontWeight: 900,
                            color: liveSimulation?.invalidReason ? '#dc2626' : '#0f766e',
                            marginTop: '2px',
                            textAlign: 'right',
                          }}
                        >
                          {liveSimulation?.formattedValue
                            ? `${liveSimulation.formattedValue}${test?.unit ? ` ${test.unit}` : ''}`
                            : 'أكمل المدخلات لحساب النتيجة'}
                        </div>
                      </div>

                      {(liveSimulation?.invalidReason || liveSimulation?.interpretation) && (
                        <div
                          dir="ltr"
                          style={{
                            fontSize: '11.5px',
                            fontWeight: 700,
                            color: liveSimulation?.invalidReason ? '#dc2626' : '#0f766e',
                            backgroundColor: 'var(--bg-card)',
                            padding: '5px 10px',
                            borderRadius: '7px',
                            border: '1px solid var(--border-subtle)',
                            maxWidth: '100%',
                          }}
                        >
                          {liveSimulation.invalidReason || liveSimulation.interpretation}
                        </div>
                      )}
                    </div>
                  </div>
                </>
              );
            })()
          )}
        </div>
      </div>
    </div>
  );
}
