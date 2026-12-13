'use client';

import React, { useEffect, useState } from 'react';
import { Archive, ChevronDown, ChevronUp, Printer, Loader2 } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { formatEnglishDate, formatTestDisplayName } from '../../lib/formatters';

interface ArchivedVisitIndexItem {
  id: string;
  sampleId: string;
  sampleNumber: number;
  archiveYear: number;
  sampleDate: string;
  testsCount: number;
  summaryPreview: string;
  archivedAt: string;
  printUrl: string;
}

interface ArchivedVisitsListResponse {
  patientId: string;
  totalArchived: number;
  years: number[];
  archivedVisits: ArchivedVisitIndexItem[];
}

interface ArchivedSampleDetailResponse {
  sample?: {
    id?: string;
    sampleNumber?: number;
    tests?: Array<{
      id?: string;
      testId?: string;
      resultValue?: string | null;
      unit?: string | null;
      isAbnormal?: boolean;
      test?: { name?: string; code?: string; unit?: string };
    }>;
  };
  archiveYear?: number;
  isArchived?: boolean;
}

export interface PatientArchivedVisitsSectionProps {
  patientId: string | null;
  paperSize?: 'A4' | 'A5' | string;
  onPreviewPrint: (printUrl: string) => void;
}

export function buildArchivedVisitPrintUrl(
  visit: Pick<ArchivedVisitIndexItem, 'sampleId' | 'archiveYear' | 'printUrl'>,
  paperSize: string = 'A4'
): string {
  const base =
    visit.printUrl && visit.printUrl.trim()
      ? visit.printUrl.trim()
      : `/api/samples/${encodeURIComponent(visit.sampleId)}/print?archiveYear=${encodeURIComponent(String(visit.archiveYear))}`;
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}force=true&paperSize=${encodeURIComponent(paperSize || 'A4')}&_t=${Date.now()}`;
}

export default function PatientArchivedVisitsSection({
  patientId,
  paperSize = 'A4',
  onPreviewPrint,
}: PatientArchivedVisitsSectionProps) {
  const [loading, setLoading] = useState(false);
  const [visits, setVisits] = useState<ArchivedVisitIndexItem[]>([]);
  const [expandedBySampleId, setExpandedBySampleId] = useState<Record<string, boolean>>({});
  const [loadingDetailBySampleId, setLoadingDetailBySampleId] = useState<Record<string, boolean>>({});
  const [detailBySampleId, setDetailBySampleId] = useState<Record<string, ArchivedSampleDetailResponse>>({});
  const [detailErrorBySampleId, setDetailErrorBySampleId] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!patientId) {
      setVisits([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setExpandedBySampleId({});
    setDetailBySampleId({});
    setDetailErrorBySampleId({});

    apiRequest<ArchivedVisitsListResponse>(
      `/patients/${encodeURIComponent(patientId)}/archived-samples`,
      'GET',
      undefined,
      { forceRevalidate: true }
    )
      .then((res) => {
        if (cancelled) return;
        setVisits(Array.isArray(res?.archivedVisits) ? res.archivedVisits : []);
      })
      .catch(() => {
        if (!cancelled) setVisits([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [patientId]);

  const toggleDetails = async (item: ArchivedVisitIndexItem) => {
    const key = item.sampleId;
    const isCurrentlyOpen = Boolean(expandedBySampleId[key]);
    if (isCurrentlyOpen) {
      setExpandedBySampleId((prev) => ({ ...prev, [key]: false }));
      return;
    }
    setExpandedBySampleId((prev) => ({ ...prev, [key]: true }));

    if (detailBySampleId[key] || !patientId) return;

    setLoadingDetailBySampleId((prev) => ({ ...prev, [key]: true }));
    setDetailErrorBySampleId((prev) => ({ ...prev, [key]: '' }));
    try {
      const qs = new URLSearchParams({
        sampleId: item.sampleId,
        archiveYear: String(item.archiveYear),
      });
      const detail = await apiRequest<ArchivedSampleDetailResponse>(
        `/patients/${encodeURIComponent(patientId)}/archived-samples?${qs.toString()}`,
        'GET',
        undefined,
        { forceRevalidate: true }
      );
      setDetailBySampleId((prev) => ({ ...prev, [key]: detail }));
    } catch (err: any) {
      setDetailErrorBySampleId((prev) => ({
        ...prev,
        [key]: err?.message || 'تعذر قراءة تفاصيل الزيارة من ملف الأرشيف السنوي',
      }));
    } finally {
      setLoadingDetailBySampleId((prev) => ({ ...prev, [key]: false }));
    }
  };

  if (loading || visits.length === 0) {
    return null;
  }

  return (
    <div
      data-testid="patient-archived-visits-section"
      style={{
        marginTop: '6px',
        paddingTop: '12px',
        borderTop: '1.5px dashed var(--border-color)',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
          <Archive size={16} color="#b45309" />
          <span style={{ fontSize: '13.5px', fontWeight: 900, color: 'var(--text-main)' }}>
            الزيارات المؤرشفة في الأرشيف السنوي ({visits.length})
          </span>
        </div>
        <span
          style={{
            fontSize: '11px',
            fontWeight: 700,
            color: '#b45309',
            backgroundColor: 'rgba(217, 119, 6, 0.1)',
            padding: '2px 8px',
            borderRadius: '999px',
          }}
        >
          للقراءة وإعادة الطباعة
        </span>
      </div>

      {visits.map((item) => {
        const isOpen = Boolean(expandedBySampleId[item.sampleId]);
        const isLoadingDetail = Boolean(loadingDetailBySampleId[item.sampleId]);
        const detail = detailBySampleId[item.sampleId];
        const detailErr = detailErrorBySampleId[item.sampleId];
        const archivedTests = Array.isArray(detail?.sample?.tests) ? detail.sample.tests : [];

        return (
          <div
            key={item.id}
            style={{
              border: '1px solid rgba(217, 119, 6, 0.35)',
              backgroundColor: 'rgba(217, 119, 6, 0.04)',
              borderRadius: '12px',
              padding: '12px 14px',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 900, fontSize: '13.5px', color: '#b45309' }}>
                  عينة #{item.sampleNumber}
                </span>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 800,
                    padding: '2px 8px',
                    borderRadius: '999px',
                    backgroundColor: 'rgba(217, 119, 6, 0.14)',
                    color: '#b45309',
                  }}
                >
                  أرشيف {item.archiveYear}
                </span>
                <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600 }}>
                  تاريخ: {formatEnglishDate(item.sampleDate)}
                </span>
              </div>
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 800,
                  padding: '2px 8px',
                  borderRadius: '999px',
                  backgroundColor: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-muted)',
                }}
              >
                {item.testsCount} فحص
              </span>
            </div>

            {item.summaryPreview && (
              <div
                style={{
                  fontSize: '11.5px',
                  color: 'var(--text-muted)',
                  fontWeight: 600,
                  backgroundColor: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '7px',
                  padding: '6px 10px',
                }}
              >
                {item.summaryPreview}
              </div>
            )}

            {isOpen && (
              <div
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderRadius: '8px',
                  padding: '8px 12px',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                {isLoadingDetail ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--text-muted)', fontWeight: 700 }}>
                    <Loader2 size={14} className="animate-spin" />
                    <span>جاري قراءة النتائج من أرشيف {item.archiveYear}...</span>
                  </div>
                ) : detailErr ? (
                  <div style={{ fontSize: '12px', color: '#dc2626', fontWeight: 700 }}>{detailErr}</div>
                ) : archivedTests.length === 0 ? (
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600 }}>
                    لا توجد تفاصيل فحوصات إضافية لهذه الزيارة.
                  </div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '6px' }}>
                    {archivedTests.map((t, idx) => {
                      const tName =
                        formatTestDisplayName(t.test?.name, t.test?.code) ||
                        t.test?.code ||
                        'تحليل';
                      const tVal = t.resultValue;
                      const tUnit = t.unit || t.test?.unit || '';
                      return (
                        <div
                          key={t.id || idx}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            fontSize: '12px',
                            padding: '4px 8px',
                            borderRadius: '6px',
                            backgroundColor: 'var(--bg-input)',
                            border: '1px solid var(--border-subtle)',
                          }}
                        >
                          <span style={{ fontWeight: 700, color: 'var(--text-main)' }}>{tName}:</span>
                          <span
                            dir="ltr"
                            style={{
                              fontWeight: 800,
                              color: tVal ? (t.isAbnormal ? '#dc2626' : '#0f766e') : 'var(--text-muted)',
                            }}
                          >
                            {tVal ? `${tVal} ${tUnit}`.trim() : '—'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                onClick={() => void toggleDetails(item)}
                style={{
                  padding: '5px 11px',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-card)',
                  color: 'var(--text-main)',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                {isOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                <span>{isOpen ? 'إخفاء النتائج' : 'عرض النتائج'}</span>
              </button>
              <button
                type="button"
                onClick={() => onPreviewPrint(buildArchivedVisitPrintUrl(item, paperSize))}
                style={{
                  padding: '5px 12px',
                  borderRadius: '6px',
                  border: 'none',
                  backgroundColor: '#1e293b',
                  color: '#ffffff',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                <Printer size={13} />
                <span>طباعة تقرير هذه العينة</span>
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
