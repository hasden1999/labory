'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  FolderArchive,
  Info,
  RefreshCw,
  ShieldCheck,
  AlertTriangle,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { formatEnglishDateTime } from '../../lib/formatters';
import { useToast } from '../Toast';
import ConfirmModal from '../ConfirmModal';

interface ArchiveFileEntry {
  year: number;
  fileName: string;
  sizeBytes: number;
  indexedSamplesCount: number;
  sha256: string | null;
  updatedAt: string | null;
}

interface EligibleYearEntry {
  year: number;
  eligibleSamples: number;
  openOrUnpaidSamples: number;
}

interface ArchiveStatusPayload {
  archiveDir: string;
  retentionYears: number;
  maxEligibleYear: number;
  totalArchivedSamples: number;
  archives: ArchiveFileEntry[];
  eligibleYears: EligibleYearEntry[];
}

interface ArchiveRunReport {
  year: number;
  archivePath: string;
  sha256: string | null;
  secondaryArchivePath: string | null;
  archivedSamples: number;
  archivedSampleTests: number;
  archivedSampleTubes: number;
  archivedHistograms: number;
  archivedFinancialTransactions: number;
  archivedInventoryTransactions: number;
  skippedOpenOrUnpaidSamples: number;
  reclaimedVacuumAttempted: boolean;
  durationMs: number;
}

interface ArchiveRunResponse {
  success?: boolean;
  archivedYearsCount?: number;
  reports?: ArchiveRunReport[];
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export default function AnnualArchivePanel() {
  const { showToast } = useToast();
  const [retentionYears, setRetentionYears] = useState<number>(3);
  const [status, setStatus] = useState<ArchiveStatusPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [runningTarget, setRunningTarget] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState<boolean>(false);
  const [lastReports, setLastReports] = useState<ArchiveRunReport[] | null>(null);
  const [confirmState, setConfirmState] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    targetYear?: number;
  }>({
    isOpen: false,
    title: '',
    message: '',
  });

  const loadStatus = useCallback(
    async (years: number) => {
      setLoading(true);
      setForbidden(false);
      try {
        const data = await apiRequest<ArchiveStatusPayload>(
          `/archive/status?retentionYears=${encodeURIComponent(String(years))}`,
          'GET',
          undefined,
          { forceRevalidate: true }
        );
        setStatus(data);
      } catch (err: any) {
        const code = Number(err?.status || err?.statusCode || 0);
        if (code === 401 || code === 403) {
          setForbidden(true);
          return;
        }
        showToast(err?.message || 'تعذر قراءة حالة الأرشفة السنوية', 'error');
      } finally {
        setLoading(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    void loadStatus(retentionYears);
  }, [loadStatus, retentionYears]);

  const executeArchive = async (targetYear?: number) => {
    setConfirmState((prev) => ({ ...prev, isOpen: false }));
    const key = targetYear ? `year:${targetYear}` : 'all';
    setRunningTarget(key);
    try {
      const payload = targetYear
        ? { year: targetYear, retentionYears }
        : { retentionYears };
      const res = await apiRequest<ArchiveRunResponse>('/archive/run', 'POST', payload);
      const reports = Array.isArray(res?.reports) ? res.reports : [];
      setLastReports(reports);

      const totalSamples = reports.reduce((acc, r) => acc + Number(r.archivedSamples || 0), 0);
      if (totalSamples > 0) {
        showToast(
          `تمت الأرشفة السنوية بنجاح: تم نقل (${totalSamples.toLocaleString('en-US')}) عينة مسدّدة مع التحقق الكامل من السلامة ✓`,
          'success'
        );
      } else {
        showToast('لا توجد عينات مسدّدة مؤهلة للأرشفة في الفترة المحددة.', 'info');
      }
      await loadStatus(retentionYears);
    } catch (err: any) {
      showToast(err?.message || 'فشل تنفيذ الأرشفة السنوية', 'error');
    } finally {
      setRunningTarget(null);
    }
  };

  const requestArchiveConfirmation = (targetYear?: number) => {
    if (!status) return;
    if (targetYear) {
      const yrInfo = status.eligibleYears.find((y) => y.year === targetYear);
      const eligibleCnt = yrInfo?.eligibleSamples ?? 0;
      const skippedCnt = yrInfo?.openOrUnpaidSamples ?? 0;
      setConfirmState({
        isOpen: true,
        targetYear,
        title: `تأكيد أرشفة سنة ${targetYear}`,
        message:
          `سيتم نقل (${eligibleCnt.toLocaleString('en-US')}) عينة مكتملة ومسدّدة من سنة ${targetYear} إلى ملف الأرشيف المستقل (archive_${targetYear}.db) مع فحص السلامة وتوقيع SHA-256.` +
          (skippedCnt > 0
            ? `\n• ستبقى (${skippedCnt.toLocaleString('en-US')}) عينة غير مسدّدة أو قيد الإنجاز حية داخل قاعدة البيانات.`
            : '') +
          `\n• ستبقى 100% من أسماء المرضى والبحث والديون والملخصات المالية حية، ويمكن إعادة طباعة التقارير المؤرشفة من «ملف المريض» بأي وقت.` +
          `\n• يُنصح بالتشغيل في نهاية الدوام عند هدوء العمل على الأجهزة الفرعية.`,
      });
      return;
    }

    const totalEligible = status.eligibleYears.reduce((sum, y) => sum + y.eligibleSamples, 0);
    const yearsList = status.eligibleYears.map((y) => y.year).join('، ');
    setConfirmState({
      isOpen: true,
      targetYear: undefined,
      title: 'تأكيد الأرشفة السنوية الشاملة',
      message:
        `سيتم أرشفة (${totalEligible.toLocaleString('en-US')}) عينة مكتملة ومسدّدة عبر السنوات (${yearsList}) إلى ملفات أرشيف سنوية مستقلة مع التحقق الكامل من السلامة.\n` +
        `• ستبقى جميع أسماء المرضى والديون والعينات غير المسدّدة والملخصات المالية حية 100%.\n` +
        `• يُنصح بالتشغيل في نهاية الدوام عند هدوء العمل على الأجهزة الفرعية.`,
    });
  };

  if (forbidden) {
    return null;
  }

  const eligibleYears = status?.eligibleYears || [];
  const archives = status?.archives || [];
  const totalEligibleSamples = eligibleYears.reduce((sum, y) => sum + Number(y.eligibleSamples || 0), 0);
  const isBusy = Boolean(runningTarget);

  return (
    <>
      <div
        dir="rtl"
        data-testid="annual-archive-panel"
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '12px',
          padding: '18px',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '8px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Archive size={18} color="#0f766e" />
            <div>
              <div style={{ fontSize: '14.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                الأرشفة السنوية الذكية (لإبقاء النظام سريعاً على المدى البعيد)
              </div>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600 }}>
                تنقل العينات القديمة المكتملة والمسدّدة إلى ملفات سنوية مستقلة مع إبقاء المرضى والبحث والديون والطباعة فورية 100%
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {status && status.totalArchivedSamples > 0 && (
              <span
                style={{
                  padding: '3px 10px',
                  borderRadius: '999px',
                  backgroundColor: 'rgba(15, 118, 110, 0.12)',
                  color: '#0f766e',
                  fontSize: '11.5px',
                  fontWeight: 800,
                }}
              >
                المؤرشف: {status.totalArchivedSamples.toLocaleString('en-US')} عينة
              </span>
            )}
            <button
              type="button"
              onClick={() => void loadStatus(retentionYears)}
              disabled={loading || isBusy}
              style={{
                background: 'none',
                border: 'none',
                color: '#0f766e',
                fontSize: '11.5px',
                fontWeight: 800,
                cursor: loading || isBusy ? 'wait' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              <RefreshCw size={12} />
              <span>{loading ? 'فحص...' : 'تحديث الحالة'}</span>
            </button>
          </div>
        </div>

        {/* Retention Policy + Primary Action Row */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '10px',
            padding: '10px 12px',
            borderRadius: '10px',
            backgroundColor: 'var(--bg-input)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <label
              htmlFor="archive-retention-select"
              style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-main)' }}
            >
              الاحتفاظ النشط بآخر:
            </label>
            <select
              id="archive-retention-select"
              value={retentionYears}
              disabled={loading || isBusy}
              onChange={(e) => setRetentionYears(Number(e.target.value))}
              style={{
                padding: '6px 10px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-main)',
                fontSize: '12px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              <option value={2}>سنتين (2 سنوات)</option>
              <option value={3}>3 سنوات (موصى به)</option>
              <option value={4}>4 سنوات</option>
              <option value={5}>5 سنوات</option>
            </select>
            {status && (
              <span style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600 }}>
                (السنوات المؤهلة: <strong dir="ltr">{status.maxEligibleYear}</strong> فما دون)
              </span>
            )}
          </div>

          {eligibleYears.length > 0 && (
            <button
              type="button"
              disabled={isBusy || loading}
              onClick={() => requestArchiveConfirmation(undefined)}
              style={{
                padding: '8px 14px',
                borderRadius: '8px',
                border: 'none',
                backgroundColor: '#0f766e',
                color: '#ffffff',
                fontSize: '12.5px',
                fontWeight: 800,
                cursor: isBusy ? 'wait' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                opacity: isBusy ? 0.7 : 1,
              }}
            >
              <Archive size={14} />
              <span>
                {runningTarget === 'all'
                  ? 'جاري تنفيذ الأرشفة...'
                  : `أرشفة جميع السنوات المؤهلة (${totalEligibleSamples.toLocaleString('en-US')} عينة)`}
              </span>
            </button>
          )}
        </div>

        {/* Last Archive Run Report */}
        {lastReports && lastReports.length > 0 && (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: '8px',
              border: '1px solid rgba(22, 163, 74, 0.35)',
              backgroundColor: 'rgba(22, 163, 74, 0.08)',
              color: '#15803d',
              fontSize: '12px',
              fontWeight: 700,
              display: 'flex',
              flexDirection: 'column',
              gap: '4px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 900 }}>
              <CheckCircle2 size={15} />
              <span>ملخص آخر عملية أرشفة ناجحة:</span>
            </div>
            {lastReports.map((rep) => (
              <div key={rep.year} style={{ fontSize: '11.5px', lineHeight: 1.6 }}>
                • سنة <strong>{rep.year}</strong>: أُرشفت{' '}
                <strong>{rep.archivedSamples.toLocaleString('en-US')}</strong> عينة (
                {rep.archivedSampleTests.toLocaleString('en-US')} فحص) في{' '}
                <span dir="ltr">{(rep.durationMs / 1000).toFixed(1)}s</span>
                {rep.skippedOpenOrUnpaidSamples > 0
                  ? ` • بقيت ${rep.skippedOpenOrUnpaidSamples} عينة غير مسدّدة حية`
                  : ''}
                {rep.secondaryArchivePath ? ' • تم النسخ للمسار الثانوي ✓' : ''}
              </div>
            ))}
          </div>
        )}

        {/* Eligible Years Section */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <div style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--text-main)' }}>
            السنوات القديمة المؤهلة للأرشفة ({eligibleYears.length})
          </div>

          {eligibleYears.length === 0 ? (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '8px',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-muted)',
                fontSize: '12px',
                fontWeight: 600,
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <Info size={15} color="#0284c7" style={{ flexShrink: 0 }} />
              <span>
                لا توجد سنوات مؤهلة للأرشفة حالياً وفق سياسة الاحتفاظ بآخر ({retentionYears}) سنوات. عندما تتراكم عينات قديمة من سنة{' '}
                <strong dir="ltr">{status?.maxEligibleYear ?? new Date().getFullYear() - retentionYears}</strong> فما دون ستظهر هنا تلقائياً.
              </span>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {eligibleYears.map((yr) => {
                const isRunningThis = runningTarget === `year:${yr.year}`;
                return (
                  <div
                    key={yr.year}
                    style={{
                      padding: '9px 12px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-subtle)',
                      backgroundColor: 'var(--bg-input)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '13px', fontWeight: 900, color: 'var(--text-main)' }}>
                        سنة {yr.year}
                      </div>
                      <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600 }}>
                        جاهز للأرشفة: <strong style={{ color: '#0f766e' }}>{yr.eligibleSamples.toLocaleString('en-US')}</strong> عينة مسدّدة
                        {yr.openOrUnpaidSamples > 0 && (
                          <span>
                            {' '}• ستبقى <strong style={{ color: '#b45309' }}>{yr.openOrUnpaidSamples.toLocaleString('en-US')}</strong> عينة غير مسدّدة حية
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={isBusy || loading}
                      onClick={() => requestArchiveConfirmation(yr.year)}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '7px',
                        border: '1px solid #0f766e',
                        backgroundColor: 'rgba(15, 118, 110, 0.1)',
                        color: '#0f766e',
                        fontSize: '12px',
                        fontWeight: 800,
                        cursor: isBusy ? 'wait' : 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '5px',
                      }}
                    >
                      <Archive size={13} />
                      <span>{isRunningThis ? 'جاري الأرشفة...' : `أرشفة ${yr.year}`}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Existing Archive Files */}
        {archives.length > 0 && (
          <div
            style={{
              borderTop: '1px solid var(--border-subtle)',
              paddingTop: '10px',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', fontWeight: 800, color: 'var(--text-main)' }}>
              <FolderArchive size={14} color="#0284c7" />
              <span>ملفات الأرشيف السنوي المحفوظة ({archives.length})</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {archives.map((arc) => (
                <div
                  key={arc.fileName}
                  style={{
                    padding: '8px 12px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-subtle)',
                    backgroundColor: 'var(--bg-input)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px',
                    flexWrap: 'wrap',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span dir="ltr" style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--text-main)' }}>
                        {arc.fileName}
                      </span>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 800,
                          padding: '1px 8px',
                          borderRadius: '999px',
                          backgroundColor: 'rgba(2, 132, 199, 0.12)',
                          color: '#0284c7',
                        }}
                      >
                        {arc.indexedSamplesCount.toLocaleString('en-US')} عينة مفهرسة
                      </span>
                      {arc.sha256 && (
                        <span
                          title={`SHA-256: ${arc.sha256}`}
                          style={{
                            fontSize: '10.5px',
                            fontWeight: 800,
                            padding: '1px 7px',
                            borderRadius: '999px',
                            backgroundColor: 'rgba(22, 163, 74, 0.12)',
                            color: '#15803d',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '3px',
                          }}
                        >
                          <ShieldCheck size={11} />
                          <span>SHA-256 ✓</span>
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600, marginTop: '2px' }}>
                      الحجم: <span dir="ltr">{formatBytes(arc.sizeBytes)}</span>
                      {arc.updatedAt ? ` • آخر تحديث: ${formatEnglishDateTime(arc.updatedAt)}` : ''}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Archive Path & Operational Guidance Footer */}
        {status?.archiveDir && (
          <div
            style={{
              padding: '8px 12px',
              borderRadius: '8px',
              backgroundColor: 'rgba(217, 119, 6, 0.06)',
              border: '1px solid rgba(217, 119, 6, 0.22)',
              fontSize: '11.5px',
              color: 'var(--text-muted)',
              lineHeight: 1.6,
              fontWeight: 600,
              display: 'flex',
              alignItems: 'flex-start',
              gap: '7px',
            }}
          >
            <AlertTriangle size={14} color="#d97706" style={{ flexShrink: 0, marginTop: '3px' }} />
            <div>
              مسار مجلد الأرشيف المستقل:{' '}
              <code
                dir="ltr"
                style={{
                  fontSize: '11px',
                  padding: '1px 6px',
                  borderRadius: '4px',
                  backgroundColor: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-main)',
                  unicodeBidi: 'isolate',
                }}
              >
                {status.archiveDir}
              </code>
              <br />
              تُنسخ ملفات الأرشيف تلقائياً إلى «مجلد النسخ الثانوي» عند تحديده أعلاه. عند نقل البرنامج لحاسبة جديدة بعد الأرشفة، احرص على نسخ هذا المجلد مع النسخة الاحتياطية اليومية.
            </div>
          </div>
        )}
      </div>

      <ConfirmModal
        isOpen={confirmState.isOpen}
        title={confirmState.title}
        message={confirmState.message}
        confirmText="نعم، ابدأ الأرشفة الآن"
        cancelText="إلغاء"
        type="warning"
        onConfirm={() => {
          void executeArchive(confirmState.targetYear);
        }}
        onCancel={() => setConfirmState((prev) => ({ ...prev, isOpen: false }))}
      />
    </>
  );
}
