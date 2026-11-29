'use client';

import React, { useState, useCallback, useMemo } from 'react';
import nextDynamic from 'next/dynamic';
import ReceptionHeader from './ReceptionHeader';
import PatientCardPanel from './PatientCardPanel';
import CatalogCartPanel from './CatalogCartPanel';
import ResultsGridPanel from './ResultsGridPanel';
import UnifiedActionBar from './UnifiedActionBar';
import { UnifiedWorkspaceReturn } from '../model/types';
import { useShiftNavigation } from '../lib/useShiftNavigation';
import {
  isGueTest,
  isGseTest,
  isCbcTest,
  isSfaTest,
  isCultureTest,
  isAmhTest,
  isBhcgTest,
} from '../../../lib/testClassifier';

// Specialized Workstation Modals (SSR disabled for performance)
const UrineFormModal = nextDynamic(() => import('../../../components/UrineFormModal'), { ssr: false });
const GseModal = nextDynamic(() => import('../../../components/workstations/GseModal'), { ssr: false });
const CbcModal = nextDynamic(() => import('../../../components/workstations/CbcModal'), { ssr: false });
const SemenFormModal = nextDynamic(() => import('../../../components/workstations/SemenFormModal'), { ssr: false });
const ChemistryModal = nextDynamic(() => import('../../../components/workstations/ChemistryModal'), { ssr: false });
const MicrobiologyModal = nextDynamic(() => import('../../../components/workstations/MicrobiologyModal'), { ssr: false });
const AmhFormModal = nextDynamic(() => import('../../../components/workstations/AmhFormModal'), { ssr: false });
const BhcgFormModal = nextDynamic(() => import('../../../components/workstations/BhcgFormModal'), { ssr: false });

type SpecialModalType = 'GUE' | 'GSE' | 'CBC' | 'SFA' | 'AMH' | 'BHCG' | 'CHEMISTRY' | 'MICROBIOLOGY' | null;

interface UnifiedWorkspaceProps {
  workspace: UnifiedWorkspaceReturn;
}

export default function UnifiedWorkspace({ workspace }: UnifiedWorkspaceProps) {

  // Active Specialized Workstation Modal state
  const [activeSpecialModal, setActiveSpecialModal] = useState<SpecialModalType>(null);
  const [targetSpecialTestId, setTargetSpecialTestId] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<'patient' | 'catalog' | 'results'>('patient');

  const selectedCount = workspace.selectedTests?.length || 0;
  const completedCount = useMemo(() => {
    return (workspace.selectedTests || []).filter((t) => {
      const val = workspace.results[t.id]?.value;
      return val !== undefined && val !== null && String(val).trim() !== '';
    }).length;
  }, [workspace.selectedTests, workspace.results]);

  // Wire Shift navigation hook (disabled if modal is open)
  useShiftNavigation({
    enabled: activeSpecialModal === null,
  });

  const handleOpenSpecialModal = useCallback((type: 'GUE' | 'GSE' | 'CBC' | 'SFA' | 'CHEMISTRY' | 'MICROBIOLOGY', testId?: string) => {
    setActiveSpecialModal(type);
    setTargetSpecialTestId(testId || null);
  }, []);

  const handleCloseSpecialModal = useCallback(() => {
    setActiveSpecialModal(null);
    setTargetSpecialTestId(null);
  }, []);

  // Helper to locate target test item in current results
  const findTargetResultItem = useCallback(
    (predicate: (t: { code: string; name: string }) => boolean) => {
      if (targetSpecialTestId && workspace.results[targetSpecialTestId]) {
        return workspace.results[targetSpecialTestId];
      }
      const entries = Object.values(workspace.results);
      return entries.find((e) =>
        predicate({
          code: (e.testCode || e.testId || '').toUpperCase().trim(),
          name: (e.testName || '').toLowerCase().trim(),
        })
      );
    },
    [workspace.results, targetSpecialTestId]
  );

  // Construct synthetic sample context ONLY when a clinical workstation modal is actually open
  const displaySampleNumber = workspace.activeSampleNumber
    ? String(workspace.activeSampleNumber)
    : 'INTAKE';

  const syntheticSample = useMemo(() => {
    if (!activeSpecialModal) return null;
    return {
      id: workspace.activeSampleId || workspace.patient.id || 'new-intake',
      sampleNumber: displaySampleNumber,
      patient: {
        name: workspace.patient.name || 'Walk-in Patient',
        gender: workspace.patient.gender,
        ageYears: workspace.patient.ageYears,
        ageMonths: workspace.patient.ageMonths,
        ageDays: workspace.patient.ageDays,
      },
      tests: Object.values(workspace.results).map((r) => ({
        id: r.testId,
        testId: r.testId,
        resultValue: r.value,
        isAbnormal: r.status === 'HIGH' || r.status === 'LOW' || r.status === 'PANIC',
        test: {
          id: r.testId,
          code: r.testCode,
          name: r.testName,
          category: r.category,
        },
      })),
    };
  }, [activeSpecialModal, displaySampleNumber, workspace.activeSampleId, workspace.patient, workspace.results]);

  return (
    <div
      dir="rtl"
      className="unified-workspace-root"
      style={{
        height: '100%',
        width: '100%',
        maxHeight: '100%',
        maxWidth: '100%',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'row',
        backgroundColor: 'var(--bg-primary)',
        color: 'var(--text-main)',
        fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif",
        userSelect: 'none',
        boxSizing: 'border-box',
        transition: 'background-color 0.15s ease, color 0.15s ease',
      }}
    >
      {/* Main Reception Workspace Area (Sidebar is rendered persistently by AppShell) */}
      <div
        style={{
          flex: 1,
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          minWidth: 0,
        }}
      >
        {/* Top Header Bar with Quick Action Buttons & Status */}
        <ReceptionHeader workspace={workspace} />

        {/* Mobile 3-Step Tab Switcher (< 768px only) */}
        <div
          className="mobile-only-flex"
          role="tablist"
          aria-label="خطوات العمل"
          style={{
            display: 'none',
            padding: '6px 8px 0 8px',
            gap: '6px',
            flexShrink: 0,
            backgroundColor: 'var(--bg-primary)',
          }}
        >
          {[
            { id: 'patient' as const, label: '1. المريض', color: '#2563eb' },
            { id: 'catalog' as const, label: `2. الفحوصات (${selectedCount})`, color: '#0d9488' },
            { id: 'results' as const, label: `3. النتائج (${completedCount}/${selectedCount})`, color: '#059669' },
          ].map((tab) => {
            const active = mobileTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setMobileTab(tab.id)}
                style={{
                  flex: 1,
                  minHeight: '40px',
                  padding: '6px 8px',
                  borderRadius: '9px',
                  border: active ? `2px solid ${tab.color}` : '1px solid var(--border-color)',
                  backgroundColor: active ? `${tab.color}18` : 'var(--bg-card)',
                  color: active ? tab.color : 'var(--text-muted)',
                  fontSize: '12px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Panels Container (Right to Left: Patient -> Tests -> Results) */}
        <div
          className="unified-panels-row"
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'row',
            gap: '12px',
            padding: '12px',
            overflow: 'hidden',
            boxSizing: 'border-box',
            minHeight: 0,
          }}
        >
          {/* Panel 1: Patient (~312px) */}
          <PatientCardPanel
            workspace={workspace}
            className={`workspace-panel-patient${mobileTab === 'patient' ? '' : ' panel-mobile-hidden'}`}
          />

          {/* Panel 2: Tests (Flexible) */}
          <CatalogCartPanel
            workspace={workspace}
            onOpenSpecialModal={handleOpenSpecialModal}
            className={`workspace-panel-catalog${mobileTab === 'catalog' ? '' : ' panel-mobile-hidden'}`}
          />

          {/* Panel 3: Results (~588px, collapses to 68px strip when no test is selected) */}
          <ResultsGridPanel
            workspace={workspace}
            onOpenSpecialModal={handleOpenSpecialModal}
            className={`workspace-panel-results${mobileTab === 'results' ? '' : ' panel-mobile-hidden'}`}
          />
        </div>

        {/* 3. Bottom Action Bar */}
        <UnifiedActionBar workspace={workspace} />
      </div>

      {/* 4. Specialized Workstation Modals */}
      {/* 4.1 URINE (GUE) MODAL */}
      {activeSpecialModal === 'GUE' && (
        <UrineFormModal
          isOpen={activeSpecialModal === 'GUE'}
          onClose={handleCloseSpecialModal}
          patientName={workspace.patient.name || 'Walk-in Patient'}
          sampleNumber={displaySampleNumber}
          initialData={
            (() => {
              const item = findTargetResultItem(isGueTest);
              return item?.value || '';
            })()
          }
          onApply={(formattedResult: string) => {
            handleCloseSpecialModal();
            const item = findTargetResultItem(isGueTest);
            if (item) {
              workspace.updateResultValue(item.testId, formattedResult);
            }
          }}
        />
      )}

      {/* 4.2 STOOL (GSE) MODAL */}
      {activeSpecialModal === 'GSE' && syntheticSample && (
        <GseModal
          isOpen={activeSpecialModal === 'GSE'}
          onClose={handleCloseSpecialModal}
          sample={syntheticSample}
          initialValue={
            (() => {
              const item = findTargetResultItem(isGseTest);
              return item?.value || '';
            })()
          }
          onSave={(serialized: string) => {
            handleCloseSpecialModal();
            const item = findTargetResultItem(isGseTest);
            if (item) {
              workspace.updateResultValue(item.testId, serialized);
            }
          }}
        />
      )}

      {/* 4.3 CBC ANALYSIS MODAL */}
      {activeSpecialModal === 'CBC' && syntheticSample && (
        <CbcModal
          isOpen={activeSpecialModal === 'CBC'}
          onClose={handleCloseSpecialModal}
          sample={syntheticSample}
          initialValue={
            (() => {
              const item = findTargetResultItem(isCbcTest);
              return item?.value || '';
            })()
          }
          onSave={(serialized: string) => {
            handleCloseSpecialModal();
            const item = findTargetResultItem(isCbcTest);
            if (item) {
              workspace.updateResultValue(item.testId, serialized);
            }
          }}
        />
      )}

      {/* 4.4 SEMEN FLUID ANALYSIS (SFA) MODAL */}
      {activeSpecialModal === 'SFA' && (
        <SemenFormModal
          isOpen={activeSpecialModal === 'SFA'}
          onClose={handleCloseSpecialModal}
          patientName={workspace.patient.name || 'Walk-in Patient'}
          sampleNumber={displaySampleNumber}
          initialData={
            (() => {
              const item = findTargetResultItem(isSfaTest);
              return item?.value || '';
            })()
          }
          onApply={(formattedResult: string) => {
            handleCloseSpecialModal();
            const item = findTargetResultItem(isSfaTest);
            if (item) {
              workspace.updateResultValue(item.testId, formattedResult);
            }
          }}
        />
      )}

      {/* 4.5 CHEMISTRY WORKSTATION MODAL */}
      {activeSpecialModal === 'CHEMISTRY' && syntheticSample && (
        <ChemistryModal
          isOpen={activeSpecialModal === 'CHEMISTRY'}
          onClose={handleCloseSpecialModal}
          sample={syntheticSample}
          initialValue={
            (() => {
              const item = findTargetResultItem(({ code, name }) => code.includes('CHOL') || code.includes('CREAT') || code.includes('UREA') || name.includes('chemistry'));
              return item?.value || '';
            })()
          }
          onSave={async (serialized: string) => {
            handleCloseSpecialModal();
            const item = findTargetResultItem(({ code, name }) => code.includes('CHOL') || code.includes('CREAT') || code.includes('UREA') || name.includes('chemistry'));
            if (item) {
              workspace.updateResultValue(item.testId, serialized);
            }
          }}
        />
      )}

      {/* 4.6 MICROBIOLOGY WORKSTATION MODAL */}
      {activeSpecialModal === 'MICROBIOLOGY' && syntheticSample && (
        <MicrobiologyModal
          isOpen={activeSpecialModal === 'MICROBIOLOGY'}
          onClose={handleCloseSpecialModal}
          sample={syntheticSample}
          initialValue={
            (() => {
              const item = findTargetResultItem(isCultureTest);
              return item?.value || '';
            })()
          }
          onSave={async (serialized: string) => {
            handleCloseSpecialModal();
            const item = findTargetResultItem(isCultureTest);
            if (item) {
              workspace.updateResultValue(item.testId, serialized);
            }
          }}
        />
      )}

      {/* 4.7 ANTI-MULLERIAN HORMONE (AMH) MODAL */}
      {activeSpecialModal === 'AMH' && (
        <AmhFormModal
          isOpen={activeSpecialModal === 'AMH'}
          onClose={handleCloseSpecialModal}
          patientName={workspace.patient.name || 'Walk-in Patient'}
          patientGender={workspace.patient.gender}
          patientAge={workspace.patient.ageYears !== '' ? workspace.patient.ageYears : undefined}
          initialData={
            (() => {
              const item = findTargetResultItem(isAmhTest);
              return item?.value || '';
            })()
          }
          onApply={(formattedResult: string) => {
            handleCloseSpecialModal();
            const item = findTargetResultItem(isAmhTest);
            if (item) {
              workspace.updateResultValue(item.testId, formattedResult);
            }
          }}
        />
      )}

      {/* 4.8 TOTAL BETA-HCG MODAL */}
      {activeSpecialModal === 'BHCG' && (
        <BhcgFormModal
          isOpen={activeSpecialModal === 'BHCG'}
          onClose={handleCloseSpecialModal}
          patientName={workspace.patient.name || 'Walk-in Patient'}
          patientGender={workspace.patient.gender}
          patientAge={workspace.patient.ageYears !== '' ? workspace.patient.ageYears : undefined}
          initialData={
            (() => {
              const item = findTargetResultItem(isBhcgTest);
              return item?.value || '';
            })()
          }
          onApply={(formattedResult: string) => {
            handleCloseSpecialModal();
            const item = findTargetResultItem(isBhcgTest);
            if (item) {
              workspace.updateResultValue(item.testId, formattedResult);
            }
          }}
        />
      )}
    </div>
  );
}
