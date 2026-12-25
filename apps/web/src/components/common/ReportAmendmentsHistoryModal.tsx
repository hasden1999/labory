'use client';

import React, { useState } from 'react';
import {
  History,
  X,
  User,
  Clock,
  FileText,
  Printer,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ArrowLeft,
  ShieldCheck,
} from 'lucide-react';
import { formatEnglishDateTime } from '../../lib/formatters';

export interface SampleAmendmentRecord {
  id: string;
  version: number;
  reason: string;
  previousSnapshotJson?: string | null;
  changesJson?: string | null;
  amendedById?: string | null;
  amendedByName?: string | null;
  createdAt: string;
}

export interface ReportHistorySampleSummary {
  id: string;
  sampleNumber: number | string;
  patientName?: string | null;
  status?: string | null;
  printCount?: number | null;
  printedAt?: string | null;
  deliveredAt?: string | null;
  verifiedAt?: string | null;
  reportVersion?: number | null;
  lastAmendmentReason?: string | null;
  patientAgeSnapshot?: string | null;
  patientGenderSnapshot?: string | null;
  amendments?: SampleAmendmentRecord[];
}

interface ParsedDiffItem {
  code?: string | null;
  name?: string | null;
  oldValue?: string | null;
  newValue?: string | null;
  source?: string | null;
}

interface ParsedPreviousSnapshot {
  reportVersion?: number;
  status?: string;
  notes?: string | null;
  tests?: Array<{
    code?: string | null;
    name?: string | null;
    resultValue?: string | null;
    unit?: string | null;
    status?: string | null;
  }>;
}

function parseJsonObject<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface ReportAmendmentsHistoryModalProps {
  sample: ReportHistorySampleSummary;
  loading?: boolean;
  onClose: () => void;
  onPreviewPrint?: (sampleId: string) => void;
}

export default function ReportAmendmentsHistoryModal({
  sample,
  loading = false,
  onClose,
  onPreviewPrint,
}: ReportAmendmentsHistoryModalProps) {
  const [expandedSnapshots, setExpandedSnapshots] = useState<Record<string, boolean>>({});
  const amendments = Array.isArray(sample.amendments) ? sample.amendments : [];
  const reportVersion = Number(sample.reportVersion || 1);
  const printCount = Number(sample.printCount || 0);

  const toggleSnapshot = (id: string) => {
    setExpandedSnapshots((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div
      dir="rtl"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.65)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 150,
        padding: '20px',
        backdropFilter: 'blur(3px)',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: 'var(--bg-card, #ffffff)',
          border: '1px solid var(--border-color, #e2e8f0)',
          borderRadius: '16px',
          width: '100%',
          maxWidth: '720px',
          maxHeight: '86vh',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 24px 48px -12px rgba(15, 23, 42, 0.35)',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '15px 20px',
            borderBottom: '1px solid var(--border-color)',
            background: 'linear-gradient(135deg, rgba(15, 118, 110, 0.1) 0%, rgba(217, 119, 6, 0.08) 100%)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: '38px',
                height: '38px',
                borderRadius: '10px',
                backgroundColor: '#0f766e',
                color: '#ffffff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <History size={20} />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: '15.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                سجل نسخ وتعديلات التقرير الطبي (العينة #{sample.sampleNumber})
              </h3>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px', fontWeight: 600 }}>
                {sample.patientName ? `${sample.patientName} • ` : ''}
                الإصدار الحالي: <strong>Rev #{reportVersion}</strong>
                {sample.patientAgeSnapshot ? ` • البيانات المثبتة: ${sample.patientAgeSnapshot}` : ''}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {onPreviewPrint && (
              <button
                type="button"
                onClick={() => onPreviewPrint(sample.id)}
                className="btn-secondary"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '6px 12px',
                  fontSize: '12px',
                  fontWeight: 800,
                }}
              >
                <Printer size={14} />
                <span>معاينة التقرير</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                color: 'var(--text-muted)',
                padding: '4px',
              }}
            >
              <X size={19} />
            </button>
          </div>
        </div>

        {/* Report Lifecycle Strip */}
        <div
          style={{
            padding: '12px 20px',
            borderBottom: '1px solid var(--border-subtle)',
            backgroundColor: 'var(--bg-input)',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
            gap: '8px',
            flexShrink: 0,
          }}
        >
          <div
            style={{
              padding: '8px 10px',
              borderRadius: '9px',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
            }}
          >
            <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 700 }}>عدد مرات الطباعة</div>
            <div style={{ fontSize: '13.5px', fontWeight: 900, color: 'var(--text-main)', marginTop: '2px' }}>
              {printCount} {printCount === 1 ? 'مرة' : 'مرات'}
            </div>
            {sample.printedAt && (
              <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontFamily: 'monospace', marginTop: '2px' }}>
                {formatEnglishDateTime(sample.printedAt)}
              </div>
            )}
          </div>

          <div
            style={{
              padding: '8px 10px',
              borderRadius: '9px',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
            }}
          >
            <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 700 }}>حالة الاعتماد والتسليم</div>
            <div style={{ fontSize: '13px', fontWeight: 900, color: '#0f766e', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '4px' }}>
              <CheckCircle2 size={14} />
              <span>
                {sample.deliveredAt
                  ? 'مسلّم للمريض'
                  : sample.verifiedAt
                    ? 'معتمد سريرياً'
                    : sample.status || 'مكتمل'}
              </span>
            </div>
            {(sample.deliveredAt || sample.verifiedAt) && (
              <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontFamily: 'monospace', marginTop: '2px' }}>
                {formatEnglishDateTime(sample.deliveredAt || sample.verifiedAt || '')}
              </div>
            )}
          </div>

          <div
            style={{
              padding: '8px 10px',
              borderRadius: '9px',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
            }}
          >
            <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 700 }}>التعديلات الرسمية</div>
            <div style={{ fontSize: '13.5px', fontWeight: 900, color: reportVersion > 1 ? '#b45309' : 'var(--text-main)', marginTop: '2px' }}>
              {amendments.length} {amendments.length === 1 ? 'تعديل' : 'تعديلات'} (Rev #{reportVersion})
            </div>
            <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
              {reportVersion > 1 ? 'تقرير منقّح وموثق' : 'النسخة الأصلية بدون تعديل'}
            </div>
          </div>
        </div>

        {/* Amendments Timeline */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {loading ? (
            <div style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)', fontSize: '13px', fontWeight: 700 }}>
              جارٍ تحميل سجل النسخ والتعديلات...
            </div>
          ) : amendments.length === 0 ? (
            <div
              style={{
                padding: '28px 18px',
                borderRadius: '12px',
                border: '1px dashed var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                textAlign: 'center',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <ShieldCheck size={28} color="#0f766e" />
              <div style={{ fontSize: '14px', fontWeight: 900, color: 'var(--text-main)' }}>
                لم يطرأ أي تعديل رسمي بعد الطباعة
              </div>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', maxWidth: '420px', lineHeight: 1.6 }}>
                هذا التقرير لا يزال على نسخته الأصلية (Rev #1). في حال إجراء أي تعديل رسمي لاحقاً سيظهر هنا جدول الفروقات الكامل مع السبب والنسخة السابقة.
              </div>
            </div>
          ) : (
            amendments.map((am) => {
              const diffs = parseJsonObject<ParsedDiffItem[]>(am.changesJson, []);
              const prevSnap = parseJsonObject<ParsedPreviousSnapshot | null>(am.previousSnapshotJson, null);
              const isExpanded = Boolean(expandedSnapshots[am.id]);

              return (
                <div
                  key={am.id}
                  style={{
                    borderRadius: '12px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-card)',
                    overflow: 'hidden',
                  }}
                >
                  {/* Amendment Header */}
                  <div
                    style={{
                      padding: '10px 14px',
                      backgroundColor: 'rgba(217, 119, 6, 0.08)',
                      borderBottom: '1px solid var(--border-subtle)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: '8px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span
                        style={{
                          padding: '2px 9px',
                          borderRadius: '999px',
                          backgroundColor: '#b45309',
                          color: '#ffffff',
                          fontSize: '11.5px',
                          fontWeight: 900,
                        }}
                      >
                        الإصدار Rev #{am.version}
                      </span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '12px', fontWeight: 800, color: 'var(--text-main)' }}>
                        <User size={13} color="#0f766e" />
                        {am.amendedByName || am.amendedById || 'مدير المختبر'}
                      </span>
                    </div>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        fontSize: '11.5px',
                        color: 'var(--text-muted)',
                        fontFamily: 'monospace',
                      }}
                    >
                      <Clock size={12} />
                      {formatEnglishDateTime(am.createdAt)}
                    </span>
                  </div>

                  {/* Reason & Diff Table */}
                  <div style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div
                      style={{
                        padding: '8px 10px',
                        borderRadius: '8px',
                        backgroundColor: 'var(--bg-input)',
                        fontSize: '12.5px',
                        color: 'var(--text-main)',
                        lineHeight: 1.55,
                      }}
                    >
                      <strong style={{ color: '#b45309' }}>سبب التعديل:</strong> {am.reason}
                    </div>

                    {Array.isArray(diffs) && diffs.length > 0 && (
                      <div style={{ overflowX: 'auto' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                          <thead>
                            <tr style={{ backgroundColor: 'var(--bg-input)', color: 'var(--text-muted)' }}>
                              <th style={{ textAlign: 'right', padding: '6px 10px', fontWeight: 800 }}>التحليل</th>
                              <th style={{ textAlign: 'right', padding: '6px 10px', fontWeight: 800 }}>القيمة السابقة</th>
                              <th style={{ textAlign: 'center', padding: '6px 4px', width: '24px' }}></th>
                              <th style={{ textAlign: 'right', padding: '6px 10px', fontWeight: 800 }}>القيمة الجديدة</th>
                            </tr>
                          </thead>
                          <tbody>
                            {diffs.map((item, idx) => (
                              <tr key={`${am.id}-diff-${idx}`} style={{ borderTop: '1px solid var(--border-subtle)' }}>
                                <td style={{ padding: '7px 10px', fontWeight: 800, color: 'var(--text-main)' }}>
                                  {item.name || item.code || 'تحليل'}
                                  {item.source === 'DERIVED' && (
                                    <span style={{ fontSize: '10px', color: 'var(--text-muted)', marginRight: '6px' }}>
                                      (محسوب تلقائياً)
                                    </span>
                                  )}
                                  {item.source === 'ADD_ON' && (
                                    <span style={{ fontSize: '10px', color: '#0284c7', marginRight: '6px' }}>
                                      (فحص إلحاقي)
                                    </span>
                                  )}
                                </td>
                                <td
                                  style={{
                                    padding: '7px 10px',
                                    color: '#dc2626',
                                    textDecoration: item.oldValue ? 'line-through' : 'none',
                                    fontFamily: 'monospace',
                                    fontWeight: 700,
                                  }}
                                >
                                  {item.oldValue ?? '—'}
                                </td>
                                <td style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                                  <ArrowLeft size={13} />
                                </td>
                                <td
                                  style={{
                                    padding: '7px 10px',
                                    color: '#0f766e',
                                    fontFamily: 'monospace',
                                    fontWeight: 900,
                                  }}
                                >
                                  {item.newValue === 'ADD_ON_TEST' ? 'تمت إضافته للزيارة' : (item.newValue ?? '—')}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {/* Collapsible Full Pre-Amendment Snapshot */}
                    {prevSnap && Array.isArray(prevSnap.tests) && prevSnap.tests.length > 0 && (
                      <div>
                        <button
                          type="button"
                          onClick={() => toggleSnapshot(am.id)}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '5px 10px',
                            borderRadius: '7px',
                            border: '1px solid var(--border-color)',
                            backgroundColor: 'var(--bg-input)',
                            color: 'var(--text-main)',
                            fontSize: '11.5px',
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          <FileText size={13} color="#0284c7" />
                          <span>
                            {isExpanded
                              ? 'إخفاء اللقطة الكاملة لما قبل التعديل'
                              : `عرض اللقطة الكاملة للنسخة السابقة Rev #${prevSnap.reportVersion || am.version - 1} (${prevSnap.tests.length} فحص)`}
                          </span>
                          {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                        </button>

                        {isExpanded && (
                          <div
                            style={{
                              marginTop: '8px',
                              padding: '10px',
                              borderRadius: '9px',
                              backgroundColor: 'var(--bg-input)',
                              border: '1px solid var(--border-color)',
                              display: 'grid',
                              gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
                              gap: '6px',
                            }}
                          >
                            {prevSnap.tests.map((t, idx) => (
                              <div
                                key={`${am.id}-snap-${idx}`}
                                style={{
                                  padding: '6px 8px',
                                  borderRadius: '7px',
                                  backgroundColor: 'var(--bg-card)',
                                  border: '1px solid var(--border-subtle)',
                                  fontSize: '11.5px',
                                }}
                              >
                                <div style={{ fontWeight: 800, color: 'var(--text-main)' }}>
                                  {t.name || t.code || 'فحص'}
                                </div>
                                <div style={{ fontFamily: 'monospace', color: 'var(--text-muted)', marginTop: '2px' }}>
                                  {t.resultValue ?? '—'} {t.unit || ''}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
