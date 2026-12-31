'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  FileJson,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import {
  SIMPLE_TEST_FORM_PACK_TYPE,
  applyLocalEditToCustomSimpleForm,
  buildIndependentCopySimpleTestFormPack,
  buildPreviewSampleValuesForSimpleForm,
  detectSimpleTestFormConflicts,
  exportCustomSimpleFormAsPack,
  formatSimpleFormPartialInstallWarning,
  listCustomSimpleFormsFromSettings,
  parseAndValidateSimpleTestFormPack,
  prepareSimpleTestFormImportExecution,
  removeCustomSimpleFormFromRegistry,
  renderCustomSimpleFormBodyHtml,
  restoreCustomSimpleFormToBaseline,
  upsertCustomSimpleFormInRegistry,
  type CustomSimpleFormDefinition,
  type SimpleFormFieldDefinition,
  type SimpleTestFormConflictStrategy,
  type StoredCustomSimpleFormRecord,
} from '@/lib/customSimpleForms';

export interface CustomSimpleFormPackModalProps {
  isOpen: boolean;
  labProfile: Record<string, any>;
  catalogTests: any[];
  onClose: () => void;
  onRefreshCatalogAndSettings: (updatedSettings: Record<string, any>) => Promise<void> | void;
  onNotify: (type: 'success' | 'info' | 'warning' | 'error', msg: string, title?: string) => void;
}

export default function CustomSimpleFormPackModal({
  isOpen,
  labProfile,
  catalogTests,
  onClose,
  onRefreshCatalogAndSettings,
  onNotify,
}: CustomSimpleFormPackModalProps) {
  const [activeTab, setActiveTab] = useState<'import' | 'installed'>('import');
  const [importText, setImportText] = useState<string>('');
  const [conflictStrategy, setConflictStrategy] = useState<SimpleTestFormConflictStrategy>('CREATE_NEW_COPY');
  const [partialInstallWarning, setPartialInstallWarning] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Local editor state
  const [editingFormId, setEditingFormId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<CustomSimpleFormDefinition | null>(null);
  const [editPrice, setEditPrice] = useState<number>(0);
  const [exportModalJson, setExportModalJson] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const installedForms: StoredCustomSimpleFormRecord[] = useMemo(
    () => listCustomSimpleFormsFromSettings(labProfile),
    [labProfile]
  );

  const validation = useMemo(() => {
    if (!importText.trim()) return null;
    return parseAndValidateSimpleTestFormPack(importText);
  }, [importText]);

  const conflictReport = useMemo(() => {
    if (!validation?.ok || !validation.pack) return null;
    return detectSimpleTestFormConflicts(
      validation.pack,
      catalogTests,
      labProfile?.customSimpleForms
    );
  }, [validation, catalogTests, labProfile?.customSimpleForms]);

  useEffect(() => {
    if (!conflictReport) {
      setConflictStrategy('CREATE_NEW_COPY');
      return;
    }
    setConflictStrategy(conflictReport.recommendedStrategy);
  }, [
    conflictReport?.recommendedStrategy,
    conflictReport?.canUpdateExisting,
    conflictReport?.canCreateNewCopy,
    conflictReport?.existingFormRecord?.formId,
    conflictReport?.suggestedUniquePackId,
  ]);

  useEffect(() => {
    setPartialInstallWarning(null);
  }, [importText]);

  const importPreviewHtml = useMemo(() => {
    if (!validation?.ok || !validation.pack) return '';
    const def = validation.pack.formDefinition;
    const sampleVals = buildPreviewSampleValuesForSimpleForm(def);
    return renderCustomSimpleFormBodyHtml({
      definition: def,
      values: sampleVals,
      primaryColor: labProfile?.primaryColor || '#1e3a8a',
      paperSize: def.paperPreference === 'A5' ? 'A5' : (labProfile?.paperSize === 'A5' ? 'A5' : 'A4'),
    });
  }, [validation, labProfile?.primaryColor, labProfile?.paperSize]);

  const editPreviewHtml = useMemo(() => {
    if (!editDraft) return '';
    const sampleVals = buildPreviewSampleValuesForSimpleForm(editDraft);
    return renderCustomSimpleFormBodyHtml({
      definition: editDraft,
      values: sampleVals,
      primaryColor: labProfile?.primaryColor || '#1e3a8a',
      paperSize: editDraft.paperPreference === 'A5' ? 'A5' : (labProfile?.paperSize === 'A5' ? 'A5' : 'A4'),
    });
  }, [editDraft, labProfile?.primaryColor, labProfile?.paperSize]);

  if (!isOpen) return null;

  const handleConfirmImport = async () => {
    if (!validation?.ok || !validation.pack || !conflictReport) return;

    const effectiveStrategy: SimpleTestFormConflictStrategy =
      conflictStrategy === 'UPDATE_EXISTING' && conflictReport.canUpdateExisting
        ? 'UPDATE_EXISTING'
        : 'CREATE_NEW_COPY';

    // Pre-flight validation: enforces capacity limit, linked-only update guard, and built-in
    // protection strictly BEFORE any write to TestCatalog or Settings.
    const plan = prepareSimpleTestFormImportExecution(
      validation.pack,
      conflictReport,
      effectiveStrategy,
      labProfile?.customSimpleForms
    );
    if (!plan.ok) {
      onNotify('error', plan.error, 'تعذر بدء التثبيت');
      return;
    }

    setPartialInstallWarning(null);
    setSaving(true);
    let catalogWriteSucceeded = false;
    let createdNewCatalogTest = false;
    let resolvedTestId = plan.resolvedTestId;
    let resolvedTestCode = plan.resolvedCode;
    let resolvedTestName = plan.resolvedName;

    try {
      const pack = validation.pack;

      if (plan.mode === 'UPDATE_EXISTING') {
        const target = conflictReport.updateExistingTarget;
        const patched = await apiRequest(`/tests/${encodeURIComponent(plan.targetCatalogTestId)}`, 'PATCH', {
          name: pack.testCatalog.name,
          arabicName: pack.testCatalog.arabicName ?? target?.arabicName,
          category: pack.testCatalog.category,
          price: pack.testCatalog.price,
          unit: pack.testCatalog.unit ?? target?.unit,
          sampleType: pack.testCatalog.sampleType ?? target?.sampleType,
          tubeType: pack.testCatalog.tubeType ?? target?.tubeType,
          refRangeText: pack.testCatalog.refRangeText ?? target?.refRangeText,
        });
        catalogWriteSucceeded = true;
        resolvedTestId = patched?.id || plan.targetCatalogTestId;
        resolvedTestCode = patched?.code || plan.resolvedCode;
        resolvedTestName = patched?.name || plan.resolvedName;
      } else {
        const created = await apiRequest('/tests', 'POST', {
          id: plan.resolvedTestId,
          code: plan.resolvedCode,
          name: plan.resolvedName,
          arabicName: pack.testCatalog.arabicName || null,
          category: pack.testCatalog.category,
          price: pack.testCatalog.price,
          unit: pack.testCatalog.unit || null,
          sampleType: pack.testCatalog.sampleType || 'Swab',
          tubeType: pack.testCatalog.tubeType || null,
          refRangeText: pack.testCatalog.refRangeText || null,
        });
        catalogWriteSucceeded = true;
        createdNewCatalogTest = true;
        resolvedTestId = created?.id || plan.resolvedTestId;
        resolvedTestCode = created?.code || plan.resolvedCode;
        resolvedTestName = created?.name || plan.resolvedName;
      }

      const finalPackForRegistry =
        plan.mode === 'CREATE_NEW_COPY'
          ? buildIndependentCopySimpleTestFormPack(plan.effectivePack, {
              packId: plan.targetFormId,
              testId: resolvedTestId,
              testCode: resolvedTestCode,
              testName: resolvedTestName,
              arabicName: pack.testCatalog.arabicName,
              category: pack.testCatalog.category,
              price: pack.testCatalog.price,
            })
          : plan.effectivePack;

      const nextRegistry = upsertCustomSimpleFormInRegistry(
        labProfile?.customSimpleForms,
        finalPackForRegistry,
        {
          testId: resolvedTestId,
          testCode: resolvedTestCode,
          testName: resolvedTestName,
          arabicName: pack.testCatalog.arabicName,
          category: pack.testCatalog.category,
          price: pack.testCatalog.price,
        },
        { mode: plan.mode }
      );

      const savedSettings = await apiRequest('/settings', 'POST', {
        customSimpleForms: nextRegistry,
      });

      await onRefreshCatalogAndSettings(savedSettings);
      setImportText('');
      setPartialInstallWarning(null);
      setActiveTab('installed');
      onNotify(
        'success',
        plan.mode === 'CREATE_NEW_COPY'
          ? `تم إنشاء نسخة مستقلة للفحص «${resolvedTestName}» (${resolvedTestCode}) وحفظها في الدليل وبيانات المختبر مع إبقاء الأصل كما هو ✓`
          : `تم تحديث الفحص المرتبط «${resolvedTestName}» وحفظ الإصدار السابق تلقائياً ✓`,
        'استيراد فحص مخصص'
      );
    } catch (err: any) {
      if (catalogWriteSucceeded) {
        // Never auto-delete the catalog test: clearly warn the user that installation is incomplete.
        const incompleteMsg = formatSimpleFormPartialInstallWarning({
          createdNewCatalogTest,
          testName: resolvedTestName,
          testCode: resolvedTestCode,
          reason: err?.message,
        });
        setPartialInstallWarning(incompleteMsg);
        onNotify('warning', incompleteMsg, 'تثبيت غير مكتمل');
      } else {
        onNotify('error', err?.message || 'تعذر حفظ الفحص المستورد.');
      }
    } finally {
      setSaving(false);
    }
  };

  const openLocalEditor = (rec: StoredCustomSimpleFormRecord) => {
    setEditingFormId(rec.formId);
    setEditDraft(JSON.parse(JSON.stringify(rec.activeDefinition)));
    setEditPrice(rec.price);
  };

  const handleSaveLocalEdit = async () => {
    if (!editingFormId || !editDraft) return;
    const rec = installedForms.find((f) => f.formId === editingFormId);
    if (!rec) return;

    const applied = applyLocalEditToCustomSimpleForm(
      labProfile?.customSimpleForms,
      editingFormId,
      editDraft,
      { price: editPrice }
    );
    if (!applied.ok) {
      onNotify('error', applied.errors[0] || 'بيانات التعديل غير صالحة.');
      return;
    }

    setSaving(true);
    try {
      if (rec.testId && editPrice !== rec.price) {
        try {
          await apiRequest(`/tests/${encodeURIComponent(rec.testId)}`, 'PATCH', {
            price: editPrice,
          });
        } catch (priceErr: any) {
          onNotify(
            'error',
            priceErr?.message || 'تعذر مزامنة السعر الجديد مع دليل التحاليل؛ لم يتم حفظ التعديل لمنع تضارب الأسعار.',
            'فشل تحديث السعر'
          );
          return;
        }
      }
      const savedSettings = await apiRequest('/settings', 'POST', {
        customSimpleForms: applied.registry,
      });
      await onRefreshCatalogAndSettings(savedSettings);
      setEditingFormId(null);
      setEditDraft(null);
      onNotify(
        'success',
        'تم حفظ التعديل المحلي مع أرشفة الإصدار السابق وحماية كافة النتائج القديمة ✓',
        'تعديل فورمة مخصصة'
      );
    } catch (err: any) {
      onNotify('error', err?.message || 'تعذر حفظ التعديل المحلي.');
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreBaseline = async (rec: StoredCustomSimpleFormRecord) => {
    const nextReg = restoreCustomSimpleFormToBaseline(labProfile?.customSimpleForms, rec.formId);
    if (!nextReg) return;
    setSaving(true);
    try {
      const savedSettings = await apiRequest('/settings', 'POST', {
        customSimpleForms: nextReg,
      });
      await onRefreshCatalogAndSettings(savedSettings);
      if (editingFormId === rec.formId) {
        setEditingFormId(null);
        setEditDraft(null);
      }
      onNotify(
        'success',
        `تمت استعادة «${rec.testName}» إلى الأصل المستورد دون التأثير على النتائج المحفوظة سابقاً ✓`,
        'استعادة للأصل'
      );
    } catch (err: any) {
      onNotify('error', err?.message || 'تعذر الاستعادة إلى الأصل.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportRecord = (rec: StoredCustomSimpleFormRecord) => {
    const pack = exportCustomSimpleFormAsPack(rec);
    setExportModalJson(JSON.stringify(pack, null, 2));
  };

  const updateDraftField = (idx: number, patch: Partial<SimpleFormFieldDefinition>) => {
    setEditDraft((prev) => {
      if (!prev) return prev;
      const fields = [...prev.fields];
      fields[idx] = { ...fields[idx], ...patch };
      return { ...prev, fields };
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      dir="rtl"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.58)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
        zIndex: 120,
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '940px',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '14px',
          overflow: 'hidden',
          boxShadow: '0 22px 54px rgba(0,0,0,0.34)',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '13px 18px',
            borderBottom: '1px solid var(--border-color)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            background: 'var(--bg-card-subtle)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <FileJson size={19} color="#0f766e" />
            <div>
              <strong style={{ fontSize: '14.5px', color: 'var(--text-main)', display: 'block' }}>
                حزم الفحوصات البسيطة المخصصة ({SIMPLE_TEST_FORM_PACK_TYPE})
              </strong>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                استيراد ومعاينة فحوصات مخصصة مثل المسحات المباشرة • تعديل محلي • استعادة للأصل • حماية كاملة للنتائج السابقة
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Tabs */}
        <div
          style={{
            padding: '10px 18px',
            borderBottom: '1px solid var(--border-color)',
            display: 'flex',
            gap: '8px',
          }}
        >
          <button
            type="button"
            onClick={() => setActiveTab('import')}
            style={{
              padding: '6px 14px',
              borderRadius: '8px',
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer',
              border: activeTab === 'import' ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
              background: activeTab === 'import' ? 'rgba(15,118,110,0.12)' : 'var(--bg-input)',
              color: activeTab === 'import' ? '#0f766e' : 'var(--text-main)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
            }}
          >
            <Upload size={13} />
            <span>استيراد فحص JSON جديد</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('installed')}
            style={{
              padding: '6px 14px',
              borderRadius: '8px',
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer',
              border: activeTab === 'installed' ? '1.5px solid #0284c7' : '1px solid var(--border-color)',
              background: activeTab === 'installed' ? 'rgba(2,132,199,0.12)' : 'var(--bg-input)',
              color: activeTab === 'installed' ? '#0284c7' : 'var(--text-main)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
            }}
          >
            <Edit3 size={13} />
            <span>الفحوصات المخصصة المثبّتة ({installedForms.length})</span>
          </button>
        </div>

        {/* Body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {activeTab === 'import' ? (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  اختر ملف JSON أو الصق محتواه للمعاينة والفحص الأمني وفحص التعارضات قبل الإضافة:
                </span>
                <label className="btn-secondary" style={{ padding: '6px 12px', fontSize: '11.5px', cursor: 'pointer', fontWeight: 700 }}>
                  اختيار ملف JSON
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (!f) return;
                      const r = new FileReader();
                      r.onload = () => setImportText(String(r.result || ''));
                      r.readAsText(f);
                    }}
                  />
                </label>
              </div>

              <textarea
                dir="ltr"
                rows={7}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder='{"packType": "labryo.simple_test_form.v1", "schemaVersion": 1, "meta": {...}, "testCatalog": {...}, "formDefinition": {...}}'
                className="input-control"
                style={{ fontFamily: 'monospace', fontSize: '11px', textAlign: 'left', resize: 'vertical' }}
              />

              {validation && !validation.ok && (
                <div
                  role="alert"
                  style={{
                    background: 'rgba(220, 38, 38, 0.08)',
                    border: '1px solid rgba(220, 38, 38, 0.38)',
                    borderRadius: '10px',
                    padding: '10px 12px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#dc2626', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
                    <AlertTriangle size={15} />
                    <span>تم رفض الملف ({validation.errors.length} خطأ تحقق):</span>
                  </div>
                  <ul style={{ margin: 0, paddingRight: '18px', fontSize: '11.5px', lineHeight: 1.55 }}>
                    {validation.errors.slice(0, 8).map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                </div>
              )}

              {validation?.ok && validation.pack && conflictReport && (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'minmax(280px, 1fr) minmax(320px, 1.15fr)',
                    gap: '14px',
                    alignItems: 'start',
                  }}
                >
                  {/* Summary & Conflicts */}
                  <div
                    style={{
                      background: 'var(--bg-input-deep)',
                      border: conflictReport.hardBlocked
                        ? '1.5px solid #dc2626'
                        : '1px solid rgba(15,118,110,0.4)',
                      borderRadius: '10px',
                      padding: '12px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '9px',
                      fontSize: '12px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: conflictReport.hardBlocked ? '#dc2626' : '#0f766e', fontWeight: 800 }}>
                      {conflictReport.hardBlocked ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />}
                      <span>{validation.pack.meta.titleAr} (v{validation.pack.meta.version})</span>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', fontSize: '11.5px' }}>
                      <div>الاسم: <strong dir="ltr">{validation.pack.testCatalog.name}</strong></div>
                      <div>الكود: <strong dir="ltr">{validation.pack.testCatalog.code}</strong></div>
                      <div>القسم: <strong>{validation.pack.testCatalog.category}</strong></div>
                      <div>السعر: <strong>{validation.pack.testCatalog.price.toLocaleString()}</strong></div>
                      <div>عدد الأسطر: <strong>{validation.pack.formDefinition.fields.length}</strong></div>
                      <div>التخطيط: <strong>{validation.pack.formDefinition.bodyLayout === 'report_lines' ? 'سطور مفتوحة' : 'جدول مضغوط'}</strong></div>
                    </div>

                    {conflictReport.hardBlocked && (
                      <div style={{ color: '#dc2626', fontWeight: 700, fontSize: '11.5px' }}>
                        ⛔ {conflictReport.hardBlockReason}
                      </div>
                    )}

                    {!conflictReport.hardBlocked && conflictReport.warnings.length > 0 && (
                      <div
                        style={{
                          background: 'rgba(245,158,11,0.1)',
                          border: '1px solid rgba(245,158,11,0.4)',
                          borderRadius: '8px',
                          padding: '8px 10px',
                          fontSize: '11px',
                          color: '#92400e',
                        }}
                      >
                        {conflictReport.warnings.map((w, i) => (
                          <div key={i}>⚠ {w}</div>
                        ))}
                      </div>
                    )}

                    {partialInstallWarning && (
                      <div
                        role="alert"
                        data-partial-install-alert="1"
                        style={{
                          background: 'rgba(220, 38, 38, 0.09)',
                          border: '1.5px solid rgba(220, 38, 38, 0.5)',
                          borderRadius: '8px',
                          padding: '9px 10px',
                          fontSize: '11.5px',
                          color: '#991b1b',
                          fontWeight: 700,
                          lineHeight: 1.5,
                        }}
                      >
                        ⚠ {partialInstallWarning}
                      </div>
                    )}

                    {!conflictReport.hardBlocked &&
                      (conflictReport.hasCatalogConflict || Boolean(conflictReport.existingFormRecord)) && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '11.5px' }}>
                        <strong>خيار حل التعارض في الدليل:</strong>
                        <label
                          style={{
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: '6px',
                            cursor: conflictReport.canUpdateExisting ? 'pointer' : 'not-allowed',
                            opacity: conflictReport.canUpdateExisting ? 1 : 0.6,
                          }}
                        >
                          <input
                            type="radio"
                            disabled={!conflictReport.canUpdateExisting}
                            checked={conflictStrategy === 'UPDATE_EXISTING' && conflictReport.canUpdateExisting}
                            onChange={() => setConflictStrategy('UPDATE_EXISTING')}
                            style={{ marginTop: '3px' }}
                          />
                          <span>
                            {conflictReport.canUpdateExisting && conflictReport.updateExistingTarget ? (
                              <>
                                تحديث الفحص المرتبط نفسه (
                                <strong dir="ltr">{conflictReport.updateExistingTarget.code}</strong>) مع حماية نتائجه السابقة
                              </>
                            ) : (
                              <>تحديث الفحص الموجود غير متاح: {conflictReport.updateExistingBlockedReason}</>
                            )}
                          </span>
                        </label>
                        <label
                          style={{
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: '6px',
                            cursor: conflictReport.canCreateNewCopy ? 'pointer' : 'not-allowed',
                            opacity: conflictReport.canCreateNewCopy ? 1 : 0.6,
                          }}
                        >
                          <input
                            type="radio"
                            disabled={!conflictReport.canCreateNewCopy}
                            checked={conflictStrategy === 'CREATE_NEW_COPY' && conflictReport.canCreateNewCopy}
                            onChange={() => setConflictStrategy('CREATE_NEW_COPY')}
                            style={{ marginTop: '3px' }}
                          />
                          <span>
                            {conflictReport.canCreateNewCopy ? (
                              <>
                                إنشاء نسخة مستقلة جديدة بكود فريد (<code dir="ltr">{conflictReport.suggestedUniqueCode}</code>) ومعرّف حزمة مستقل (<code dir="ltr">{conflictReport.suggestedUniquePackId}</code>) مع إبقاء الأصل كما هو
                              </>
                            ) : (
                              <>{conflictReport.createNewCopyBlockedReason}</>
                            )}
                          </span>
                        </label>
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={
                        saving ||
                        conflictReport.hardBlocked ||
                        (conflictStrategy === 'UPDATE_EXISTING' && !conflictReport.canUpdateExisting) ||
                        (conflictStrategy === 'CREATE_NEW_COPY' && !conflictReport.canCreateNewCopy)
                      }
                      onClick={handleConfirmImport}
                      style={{
                        marginTop: '4px',
                        padding: '8px 14px',
                        borderRadius: '8px',
                        border: 'none',
                        background:
                          conflictReport.hardBlocked ||
                          (conflictStrategy === 'UPDATE_EXISTING' && !conflictReport.canUpdateExisting) ||
                          (conflictStrategy === 'CREATE_NEW_COPY' && !conflictReport.canCreateNewCopy)
                            ? '#94a3b8'
                            : '#0f766e',
                        color: '#ffffff',
                        fontSize: '12.5px',
                        fontWeight: 800,
                        cursor:
                          saving ||
                          conflictReport.hardBlocked ||
                          (conflictStrategy === 'UPDATE_EXISTING' && !conflictReport.canUpdateExisting) ||
                          (conflictStrategy === 'CREATE_NEW_COPY' && !conflictReport.canCreateNewCopy)
                            ? 'not-allowed'
                            : 'pointer',
                      }}
                    >
                      {saving ? 'جاري التثبيت...' : 'اعتماد وإضافة الفحص إلى الدليل'}
                    </button>
                  </div>

                  {/* Live Report Preview */}
                  <div style={{ background: '#f1f5f9', borderRadius: '10px', border: '1px solid var(--border-color)', padding: '10px' }}>
                    <div style={{ fontSize: '11px', fontWeight: 800, color: '#334155', marginBottom: '6px' }}>
                      معاينة شكل التقرير المطبوع (افتراضي):
                    </div>
                    <div
                      style={{
                        background: '#ffffff',
                        border: '1px solid #cbd5e1',
                        borderRadius: '6px',
                        padding: '8px 6px 14px',
                        minHeight: '220px',
                      }}
                      dangerouslySetInnerHTML={{ __html: importPreviewHtml }}
                    />
                  </div>
                </div>
              )}
            </>
          ) : editingFormId && editDraft ? (
            /* Local Editor View */
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(300px, 1.1fr) minmax(280px, 1fr)', gap: '14px', alignItems: 'start' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '12px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong>تعديل محلي للفورمة (النتائج السابقة محمية تلقائياً)</strong>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingFormId(null);
                      setEditDraft(null);
                    }}
                    className="btn-secondary"
                    style={{ padding: '4px 10px', fontSize: '11px' }}
                  >
                    رجوع للقائمة
                  </button>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px', gap: '8px' }}>
                  <div>
                    <label style={{ fontSize: '11px', fontWeight: 700, display: 'block', marginBottom: '3px' }}>عنوان الفورمة في التقرير</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={editDraft.bannerTitle}
                      onChange={(e) => setEditDraft({ ...editDraft, bannerTitle: e.target.value })}
                      className="input-control"
                      style={{ height: '33px', fontSize: '12px', textAlign: 'left' }}
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: '11px', fontWeight: 700, display: 'block', marginBottom: '3px' }}>السعر</label>
                    <input
                      type="number"
                      min={0}
                      value={editPrice}
                      onChange={(e) => setEditPrice(Math.max(0, Number(e.target.value) || 0))}
                      className="input-control"
                      style={{ height: '33px', fontSize: '12px' }}
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                  <div>
                    <label style={{ fontSize: '11px', fontWeight: 700, display: 'block', marginBottom: '3px' }}>شكل العنوان</label>
                    <select
                      value={editDraft.bannerStyle}
                      onChange={(e) => setEditDraft({ ...editDraft, bannerStyle: e.target.value as any })}
                      className="input-control"
                      style={{ height: '33px', fontSize: '11.5px' }}
                    >
                      <option value="oval">بيضاوي (Oval)</option>
                      <option value="ribbon">شريط مستطيل</option>
                      <option value="clean">عنوان بخط سفلي</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ fontSize: '11px', fontWeight: 700, display: 'block', marginBottom: '3px' }}>نمط العرض</label>
                    <select
                      value={editDraft.bodyLayout}
                      onChange={(e) => setEditDraft({ ...editDraft, bodyLayout: e.target.value as any })}
                      className="input-control"
                      style={{ height: '33px', fontSize: '11.5px' }}
                    >
                      <option value="report_lines">سطور تقرير مفتوحة</option>
                      <option value="compact_table">جدول مضغوط</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ fontSize: '11px', fontWeight: 700, display: 'block', marginBottom: '3px' }}>حجم الخط ({editDraft.fontSizePx}px)</label>
                    <input
                      type="range"
                      min={11}
                      max={20}
                      value={editDraft.fontSizePx}
                      onChange={(e) => setEditDraft({ ...editDraft, fontSizePx: Number(e.target.value) })}
                      style={{ width: '100%', marginTop: '7px' }}
                    />
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '11.5px' }}>
                    <span>لون العنوان:</span>
                    <input
                      type="color"
                      value={editDraft.bannerColor === 'INHERIT' ? (labProfile?.primaryColor || '#1e3a8a') : editDraft.bannerColor}
                      onChange={(e) => setEditDraft({ ...editDraft, bannerColor: e.target.value })}
                      style={{ width: '30px', height: '26px', border: '1px solid var(--border-color)', borderRadius: '5px' }}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => setEditDraft({ ...editDraft, bannerColor: 'INHERIT' })}
                    className="btn-secondary"
                    style={{ padding: '3px 8px', fontSize: '11px' }}
                  >
                    وراثة لون الفورمة
                  </button>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '11.5px', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={editDraft.highlightAbnormal}
                      onChange={(e) => setEditDraft({ ...editDraft, highlightAbnormal: e.target.checked })}
                    />
                    <span>تلوين الشذوذ</span>
                  </label>
                </div>

                {/* Fields List Editor */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '4px' }}>
                  <strong style={{ fontSize: '12px' }}>الأسطر/الحقول ({editDraft.fields.length}/16):</strong>
                  {editDraft.fields.length < 16 && (
                    <button
                      type="button"
                      onClick={() => {
                        const used = new Set(editDraft.fields.map((x) => x.key));
                        let idxNum = editDraft.fields.length + 1;
                        while (used.has(`field_${idxNum}`)) idxNum += 1;
                        setEditDraft({
                          ...editDraft,
                          fields: [
                            ...editDraft.fields,
                            {
                              key: `field_${idxNum}`,
                              label: `Item ${idxNum}`,
                              kind: 'text',
                              options: ['NIL'],
                            },
                          ],
                        });
                      }}
                      className="btn-secondary"
                      style={{ padding: '3px 9px', fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                    >
                      <Plus size={12} />
                      <span>إضافة سطر</span>
                    </button>
                  )}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '260px', overflowY: 'auto' }}>
                  {editDraft.fields.map((f, idx) => (
                    <div
                      key={`${f.key}-${idx}`}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '5px',
                        padding: '6px 8px',
                        borderRadius: '8px',
                        background: 'var(--bg-input-deep)',
                        border: '1px solid var(--border-color)',
                      }}
                    >
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '1fr 125px 70px 28px',
                          gap: '6px',
                          alignItems: 'center',
                        }}
                      >
                        <input
                          type="text"
                          dir="ltr"
                          value={f.label}
                          onChange={(e) => updateDraftField(idx, { label: e.target.value })}
                          className="input-control"
                          style={{ height: '30px', fontSize: '11.5px', textAlign: 'left' }}
                        />
                        <select
                          value={f.kind}
                          onChange={(e) => {
                            const nextKind = e.target.value as SimpleFormFieldDefinition['kind'];
                            const patch: Partial<SimpleFormFieldDefinition> = { kind: nextKind };
                            if (nextKind === 'select' && (!Array.isArray(f.options) || f.options.length === 0)) {
                              patch.options = ['NIL', 'FEW', 'MODERATE', 'MANY'];
                            }
                            updateDraftField(idx, patch);
                          }}
                          className="input-control"
                          style={{ height: '30px', fontSize: '11px' }}
                        >
                          <option value="descriptor_count_unit">وصف + عدد + وحدة</option>
                          <option value="bracketed_value">قيمة بين قوسين</option>
                          <option value="text">نص + خيارات</option>
                          <option value="select">قائمة مغلقة</option>
                        </select>
                        <input
                          type="text"
                          dir="ltr"
                          value={f.unit || ''}
                          onChange={(e) => updateDraftField(idx, { unit: e.target.value || undefined })}
                          placeholder="الوحدة"
                          className="input-control"
                          style={{ height: '30px', fontSize: '11px', textAlign: 'left' }}
                        />
                        <button
                          type="button"
                          disabled={editDraft.fields.length <= 1}
                          onClick={() =>
                            setEditDraft({
                              ...editDraft,
                              fields: editDraft.fields.filter((_, i) => i !== idx),
                            })
                          }
                          style={{
                            height: '30px',
                            width: '28px',
                            borderRadius: '6px',
                            border: '1px solid rgba(239,68,68,0.35)',
                            background: 'rgba(239,68,68,0.08)',
                            color: '#ef4444',
                            cursor: editDraft.fields.length <= 1 ? 'not-allowed' : 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                      {(f.kind === 'select' || f.kind === 'bracketed_value' || f.kind === 'text') && (
                        <input
                          type="text"
                          dir="ltr"
                          value={Array.isArray(f.options) ? f.options.join(', ') : ''}
                          onChange={(e) => {
                            const list = e.target.value
                              .split(/[,،]/)
                              .map((item) => item.trim())
                              .filter(Boolean);
                            updateDraftField(idx, { options: list.length > 0 ? list : undefined });
                          }}
                          placeholder="خيارات القائمة مفصولة بفاصلة: NIL, FEW, +, ++, +++"
                          className="input-control"
                          style={{ height: '27px', fontSize: '11px', textAlign: 'left' }}
                        />
                      )}
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveLocalEdit}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '8px',
                    border: 'none',
                    background: '#0f766e',
                    color: '#ffffff',
                    fontSize: '12.5px',
                    fontWeight: 800,
                    cursor: saving ? 'wait' : 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                  }}
                >
                  <Save size={14} />
                  <span>{saving ? 'جاري الحفظ...' : 'حفظ التعديل المحلي (إصدار جديد)'}</span>
                </button>
              </div>

              <div style={{ background: '#f1f5f9', borderRadius: '10px', border: '1px solid var(--border-color)', padding: '10px' }}>
                <div style={{ fontSize: '11px', fontWeight: 800, color: '#334155', marginBottom: '6px' }}>
                  معاينة فورية بعد التعديل:
                </div>
                <div
                  style={{
                    background: '#ffffff',
                    border: '1px solid #cbd5e1',
                    borderRadius: '6px',
                    padding: '8px 6px 14px',
                    minHeight: '220px',
                  }}
                  dangerouslySetInnerHTML={{ __html: editPreviewHtml }}
                />
              </div>
            </div>
          ) : installedForms.length === 0 ? (
            <div style={{ padding: '28px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '12.5px' }}>
              لا توجد فحوصات بسيطة مخصصة مثبّتة بعد. يمكنك استيراد ملف JSON من التبويب الأول.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {installedForms.map((rec) => (
                <div
                  key={rec.formId}
                  style={{
                    padding: '11px 14px',
                    borderRadius: '10px',
                    background: 'var(--bg-input-deep)',
                    border: '1px solid var(--border-color)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '10px',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: '13px', color: 'var(--text-main)' }}>{rec.testName}</strong>
                      <code dir="ltr" style={{ fontSize: '11px', padding: '1px 6px', borderRadius: '5px', background: 'var(--bg-card)', border: '1px solid var(--border-color)' }}>
                        {rec.testCode}
                      </code>
                      <span style={{ fontSize: '10.5px', fontWeight: 700, padding: '1px 7px', borderRadius: '999px', background: 'rgba(15,118,110,0.12)', color: '#0f766e' }}>
                        v{rec.localVersion} • {rec.activeDefinition.fields.length} أسطر
                      </span>
                      {rec.isLocallyEdited && (
                        <span style={{ fontSize: '10.5px', fontWeight: 700, padding: '1px 7px', borderRadius: '999px', background: 'rgba(245,158,11,0.14)', color: '#b45309' }}>
                          معدّل محلياً
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '3px' }}>
                      {rec.baseline.pack.meta.titleAr} • السعر: {rec.price.toLocaleString()} • إصدارات محفوظة للأرشفة: {rec.versionHistory.length + 1}
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => openLocalEditor(rec)}
                      className="btn-secondary"
                      style={{ padding: '5px 10px', fontSize: '11.5px', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                    >
                      <Edit3 size={12} />
                      <span>تعديل محلي</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportRecord(rec)}
                      className="btn-secondary"
                      style={{ padding: '5px 10px', fontSize: '11.5px', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                    >
                      <Download size={12} />
                      <span>تصدير JSON</span>
                    </button>
                    {rec.isLocallyEdited && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleRestoreBaseline(rec)}
                        style={{
                          padding: '5px 10px',
                          borderRadius: '7px',
                          border: '1px solid rgba(217,119,6,0.45)',
                          background: 'rgba(245,158,11,0.12)',
                          color: '#b45309',
                          fontSize: '11.5px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        <RotateCcw size={12} />
                        <span>استعادة للأصل</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={saving}
                      onClick={async () => {
                        const ok = window.confirm(
                          `هل تريد إزالة الفورمة المخصصة "${rec.testName}" من سجل الفورمات المثبّتة؟\nملاحظة: التقارير والنتائج السابقة المحفوظة تبقى محمية بالكامل بلقطتها المجمدة (_snapshot).`
                        );
                        if (!ok) return;
                        const nextReg = removeCustomSimpleFormFromRegistry(labProfile?.customSimpleForms, rec.formId);
                        if (!nextReg) return;
                        setSaving(true);
                        try {
                          const savedSettings = await apiRequest('/settings', 'POST', {
                            customSimpleForms: nextReg,
                          });
                          await onRefreshCatalogAndSettings(savedSettings);
                          if (editingFormId === rec.formId) {
                            setEditingFormId(null);
                            setEditDraft(null);
                          }
                          onNotify('info', `تمت إزالة الفورمة المخصصة "${rec.testName}" من القائمة.`, 'إزالة فورمة');
                        } catch (err: any) {
                          onNotify('error', err?.message || 'تعذر إزالة الفورمة المخصصة.');
                        } finally {
                          setSaving(false);
                        }
                      }}
                      style={{
                        padding: '5px 10px',
                        borderRadius: '7px',
                        border: '1px solid rgba(239,68,68,0.4)',
                        background: 'rgba(239,68,68,0.08)',
                        color: '#dc2626',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        cursor: saving ? 'wait' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      <Trash2 size={12} />
                      <span>إزالة</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Export Sub-box */}
          {exportModalJson && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '10px',
                border: '1px solid rgba(2,132,199,0.4)',
                background: 'var(--bg-input-deep)',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: '12px' }}>ملف JSON المُصدّر للفحص المخصص:</strong>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(exportModalJson);
                      onNotify('success', 'تم نسخ JSON الفحص إلى الحافظة ✓');
                    }}
                    className="btn-secondary"
                    style={{ padding: '4px 9px', fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                  >
                    <Copy size={12} />
                    <span>نسخ</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const blob = new Blob([exportModalJson], { type: 'application/json;charset=utf-8' });
                      const url = URL.createObjectURL(blob);
                      try {
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `labryo-simple-form-${new Date().toISOString().slice(0, 10)}.json`;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                      } finally {
                        setTimeout(() => URL.revokeObjectURL(url), 5000);
                      }
                    }}
                    className="btn-cyan-primary"
                    style={{ padding: '4px 9px', fontSize: '11px', border: 'none', borderRadius: '6px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                  >
                    <Download size={12} />
                    <span>تنزيل</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setExportModalJson(null)}
                    style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
                  >
                    <X size={15} />
                  </button>
                </div>
              </div>
              <textarea
                dir="ltr"
                rows={7}
                readOnly
                value={exportModalJson}
                className="input-control"
                style={{ fontFamily: 'monospace', fontSize: '11px', textAlign: 'left' }}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
