'use client';

import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { Search, X, Star, Plus, Check, FolderPlus, Trash2, Pencil } from 'lucide-react';
import { UnifiedWorkspaceReturn } from '../model/types';
import { RECEPTION_CATEGORIES } from '../lib/catalogOrdering';
import {
  filterVisibleQuickBundles,
  filterUserCustomPanels,
  resolveQuickBundleTestIds,
  extractPanelTestIds,
  type QuickBundleDefinition,
} from '../lib/quickBundles';
import { useToast } from '../../../components/Toast';
import { useConfirmDialog } from '../../../components/common/ConfirmModal';
import { apiRequest } from '../../../lib/api';
import { isGueTest, isGseTest, isCbcTest, isSfaTest } from '../../../lib/testClassifier';
import { formatTestDisplayName, toEnglishDigits } from '../../../lib/formatters';
import { matchesClinicalFormulaSearch } from '@lab-manager/domain';

interface CatalogCartPanelProps {
  workspace: UnifiedWorkspaceReturn;
  onOpenSpecialModal?: (modalType: 'GUE' | 'GSE' | 'CBC' | 'SFA' | 'CHEMISTRY' | 'MICROBIOLOGY') => void;
  className?: string;
}

type EditingPanelTarget =
  | { kind: 'custom'; panel: any }
  | { kind: 'builtin'; bundle: QuickBundleDefinition }
  | null;

// Pass individual values so React can skip the catalog when only the patient or results change.
function catalogInputs(w: UnifiedWorkspaceReturn) {
  return {
    catalogTests: w.catalogTests,
    selectedTests: w.selectedTests,
    addTestToCart: w.addTestToCart,
    removeTestFromCart: w.removeTestFromCart,
    searchQuery: w.searchQuery,
    setSearchQuery: w.setSearchQuery,
    selectedCategory: w.selectedCategory,
    setSelectedCategory: w.setSelectedCategory,
    filteredCatalog: w.filteredCatalog,
    categoryCounts: w.categoryCounts,
    isFavoriteTest: w.isFavoriteTest,
    toggleFavoriteTest: w.toggleFavoriteTest,
    applyBundle: w.applyBundle,
    hiddenQuickBundles: w.hiddenQuickBundles,
    hideQuickBundle: w.hideQuickBundle,
    customPanels: w.customPanels,
    applyPanel: w.applyPanel,
    refreshPanels: w.refreshPanels,
    updateCatalogTestPrice: w.updateCatalogTestPrice,
  };
}

export default function CatalogCartPanel({ workspace, className }: CatalogCartPanelProps) {
  return <CatalogContent {...catalogInputs(workspace)} className={className} />;
}

const CatalogContent = React.memo(function CatalogContent(
  props: ReturnType<typeof catalogInputs> & { className?: string }
) {
  const toast = useToast();
  const { confirm, confirmModal } = useConfirmDialog();

  const {
    className,
    catalogTests = [],
    selectedTests,
    addTestToCart,
    removeTestFromCart,
    searchQuery,
    setSearchQuery,
    selectedCategory,
    setSelectedCategory,
    filteredCatalog,
    categoryCounts = {},
    isFavoriteTest,
    toggleFavoriteTest,
    applyBundle,
    hiddenQuickBundles = [],
    hideQuickBundle,
    customPanels = [],
    applyPanel,
    refreshPanels,
    updateCatalogTestPrice,
  } = props;

  const [highlightedIndex, setHighlightedIndex] = useState<number>(0);
  const [visibleCatalogCount, setVisibleCatalogCount] = useState<number>(60);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setVisibleCatalogCount(60);
  }, [selectedCategory, searchQuery]);

  const displayedCatalog = useMemo(() => {
    if (filteredCatalog.length <= visibleCatalogCount) return filteredCatalog;
    return filteredCatalog.slice(0, visibleCatalogCount);
  }, [filteredCatalog, visibleCatalogCount]);

  // Custom / Built-in Panels Modal & Interaction State
  const [showAddPanelModal, setShowAddPanelModal] = useState(false);
  const [editingPanelTarget, setEditingPanelTarget] = useState<EditingPanelTarget>(null);
  const [newPanelName, setNewPanelName] = useState('');
  const [newPanelPrice, setNewPanelPrice] = useState('');
  const [newPanelDescription, setNewPanelDescription] = useState('');
  const [selectedTestIdsForNewPanel, setSelectedTestIdsForNewPanel] = useState<string[]>([]);
  const [panelSearchQuery, setPanelSearchQuery] = useState('');
  const [isSubmittingPanel, setIsSubmittingPanel] = useState(false);
  const [hasManuallyEditedPanelPrice, setHasManuallyEditedPanelPrice] = useState(false);

  // Inline Price Editing State (Item 11)
  const [editingPriceTestId, setEditingPriceTestId] = useState<string | null>(null);
  const [tempPriceValue, setTempPriceValue] = useState<string>('');
  const [savingPrice, setSavingPrice] = useState(false);

  const handleSavePrice = async (testId: string) => {
    const cleanNum = toEnglishDigits(tempPriceValue).replace(/[^0-9]/g, '');
    const num = parseInt(cleanNum, 10);
    if (isNaN(num) || num < 0) {
      toast.error('يرجى كتابة سعر صحيح');
      return;
    }
    try {
      setSavingPrice(true);
      if (updateCatalogTestPrice) {
        await updateCatalogTestPrice(testId, num);
        toast.success('تم تحديث وحفظ سعر الفحص بنجاح!');
      }
      setEditingPriceTestId(null);
    } catch (err: any) {
      toast.error(err?.message || 'فشل تحديث السعر');
    } finally {
      setSavingPrice(false);
    }
  };

  const visibleQuickBundles = useMemo(
    () => filterVisibleQuickBundles(hiddenQuickBundles),
    [hiddenQuickBundles]
  );

  // Filter out the legacy seeded profiles to only show true user-added / promoted panels
  const userCustomPanels = useMemo(
    () => filterUserCustomPanels(customPanels),
    [customPanels]
  );

  const catalogByIdMap = useMemo(() => {
    if (!showAddPanelModal) return null;
    const map = new Map<string, any>();
    for (const t of catalogTests || []) {
      if (t && t.id) map.set(String(t.id), t);
    }
    return map;
  }, [catalogTests, showAddPanelModal]);

  const selectedTestsObjectsForPanel = useMemo(() => {
    if (!catalogByIdMap) return [];
    return selectedTestIdsForNewPanel
      .map((id) => catalogByIdMap.get(String(id)))
      .filter(Boolean);
  }, [selectedTestIdsForNewPanel, catalogByIdMap]);

  // Sum of individual test prices in the panel creation/edit modal
  const sumOfSelectedPrices = useMemo(() => {
    if (!showAddPanelModal || !selectedTestIdsForNewPanel.length) return 0;
    const selectedSet = new Set(selectedTestIdsForNewPanel);
    return (catalogTests || [])
      .filter((t) => selectedSet.has(String(t.id)))
      .reduce((sum, t) => sum + (Number(t.price) || 0), 0);
  }, [showAddPanelModal, selectedTestIdsForNewPanel, catalogTests]);

  // Auto-fill price suggestion ONLY when creating a new panel and user hasn't edited price manually
  useEffect(() => {
    if (
      showAddPanelModal &&
      !editingPanelTarget &&
      !hasManuallyEditedPanelPrice &&
      sumOfSelectedPrices > 0 &&
      (!newPanelPrice || newPanelPrice === '0')
    ) {
      setNewPanelPrice(String(sumOfSelectedPrices));
    }
  }, [showAddPanelModal, editingPanelTarget, hasManuallyEditedPanelPrice, sumOfSelectedPrices, newPanelPrice]);

  // Filter tests inside the modal (pin selected tests at the top when search is empty so editing is effortless)
  const filteredCatalogForNewPanel = useMemo(() => {
    if (!showAddPanelModal) return [];
    const q = panelSearchQuery.toLowerCase().trim();
    const selectedSet = new Set(selectedTestIdsForNewPanel);
    const list = !q
      ? catalogTests || []
      : (catalogTests || []).filter((t: any) => {
          const name = (t.name || '').toLowerCase();
          const code = (t.code || '').toLowerCase();
          const arabic = (t.arabicName || '').toLowerCase();
          return name.includes(q) || code.includes(q) || arabic.includes(q) || matchesClinicalFormulaSearch(t, q);
        });

    if (!q && selectedSet.size > 0) {
      const pinned: any[] = [];
      const rest: any[] = [];
      for (const t of list) {
        if (selectedSet.has(String(t.id))) pinned.push(t);
        else rest.push(t);
      }
      return [...pinned, ...rest];
    }
    return list;
  }, [showAddPanelModal, catalogTests, panelSearchQuery, selectedTestIdsForNewPanel]);

  const closePanelModal = useCallback(() => {
    setShowAddPanelModal(false);
    setEditingPanelTarget(null);
    setPanelSearchQuery('');
    setHasManuallyEditedPanelPrice(false);
  }, []);

  const openCreatePanelModal = useCallback(() => {
    setEditingPanelTarget(null);
    setNewPanelName('');
    setNewPanelPrice('');
    setNewPanelDescription('');
    setSelectedTestIdsForNewPanel([]);
    setPanelSearchQuery('');
    setHasManuallyEditedPanelPrice(false);
    setShowAddPanelModal(true);
  }, []);

  const openEditBuiltinBundleModal = useCallback(
    (bundle: QuickBundleDefinition) => {
      const resolvedIds = resolveQuickBundleTestIds(bundle.key, catalogTests);
      setEditingPanelTarget({ kind: 'builtin', bundle });
      setNewPanelName(bundle.name);
      setNewPanelPrice('');
      setNewPanelDescription('');
      setSelectedTestIdsForNewPanel(resolvedIds);
      setPanelSearchQuery('');
      setHasManuallyEditedPanelPrice(true);
      setShowAddPanelModal(true);
    },
    [catalogTests]
  );

  const openEditCustomPanelModal = useCallback(
    (panel: any) => {
      if (!panel || !panel.id) return;
      const extractedIds = extractPanelTestIds(panel, catalogTests);
      setEditingPanelTarget({ kind: 'custom', panel });
      setNewPanelName(String(panel.name || ''));
      const numericPrice = Number(panel.price || 0);
      setNewPanelPrice(numericPrice > 0 ? String(numericPrice) : '');
      setNewPanelDescription(String(panel.description || ''));
      setSelectedTestIdsForNewPanel(extractedIds);
      setPanelSearchQuery('');
      setHasManuallyEditedPanelPrice(true);
      setShowAddPanelModal(true);
    },
    [catalogTests]
  );

  // Create or Update Package (handles new custom panel, editing custom panel, and editing built-in quick bundle)
  const handleSavePanel = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = newPanelName.trim();
    if (!trimmedName || selectedTestIdsForNewPanel.length === 0) {
      toast.warning('يرجى كتابة اسم الباقة واختيار فحص واحد على الأقل', 'بيانات ناقصة');
      return;
    }

    const parsedPrice =
      newPanelPrice.trim() === ''
        ? 0
        : Math.max(0, Number(toEnglishDigits(newPanelPrice).replace(/[^0-9.]/g, '')) || 0);

    const payload = {
      name: trimmedName,
      description: newPanelDescription.trim() || null,
      price: parsedPrice,
      testIds: selectedTestIdsForNewPanel,
    };

    try {
      setIsSubmittingPanel(true);

      if (editingPanelTarget?.kind === 'custom') {
        await apiRequest(
          `/tests/panels/${encodeURIComponent(String(editingPanelTarget.panel.id))}`,
          'PATCH',
          payload
        );
        toast.success(`تم تحديث باقة "${trimmedName}" بنجاح!`, 'تم التعديل');
      } else if (editingPanelTarget?.kind === 'builtin') {
        await apiRequest('/tests/panels', 'POST', payload);
        if (hideQuickBundle) {
          await hideQuickBundle(editingPanelTarget.bundle.key);
        }
        toast.success(`تم تعديل وحفظ باقة "${trimmedName}" بنجاح!`, 'تم التعديل');
      } else {
        await apiRequest('/tests/panels', 'POST', payload);
        toast.success(`تم إنشاء باقة (${trimmedName}) بنجاح!`, 'تم الحفظ');
      }

      closePanelModal();
      setNewPanelName('');
      setNewPanelPrice('');
      setNewPanelDescription('');
      setSelectedTestIdsForNewPanel([]);
      if (refreshPanels) {
        await refreshPanels();
      }
    } catch (err: any) {
      toast.error(err?.message || 'خطأ أثناء حفظ الباقة', 'فشل الحفظ');
    } finally {
      setIsSubmittingPanel(false);
    }
  };

  // Delete Built-in Quick Bundle (persisted in SQLite Settings.extendedJson)
  const handleDeleteBuiltinBundle = async (bundle: QuickBundleDefinition) => {
    const confirmed = await confirm({
      title: 'حذف الباقة السريعة',
      message: `هل أنت متأكد من حذف باقة "${bundle.name}" من الشاشة الرئيسية؟`,
      confirmText: 'نعم، حذف الباقة',
      cancelText: 'إلغاء',
      variant: 'danger',
    });
    if (!confirmed) return;

    try {
      if (hideQuickBundle) {
        await hideQuickBundle(bundle.key);
      }
      toast.success(`تم حذف باقة "${bundle.name}" بنجاح`, 'تم الحذف');
    } catch (err: any) {
      toast.error(err?.message || 'خطأ أثناء حذف الباقة', 'فشل الحذف');
    }
  };

  // Delete Custom Panel
  const handleDeleteCustomPanel = async (panel: any) => {
    if (!panel || !panel.id) return;
    const confirmed = await confirm({
      title: 'حذف الباقة',
      message: `هل أنت متأكد من حذف باقة "${panel.name}"؟`,
      confirmText: 'نعم، حذف الباقة',
      cancelText: 'إلغاء',
      variant: 'danger',
    });
    if (!confirmed) return;

    try {
      await apiRequest(`/tests/panels/${encodeURIComponent(String(panel.id))}`, 'DELETE');
      toast.success(`تم حذف باقة "${panel.name}" بنجاح`, 'تم الحذف');
      if (refreshPanels) {
        await refreshPanels();
      }
    } catch (err: any) {
      toast.error(err?.message || 'خطأ أثناء حذف الباقة', 'فشل الحذف');
    }
  };

  // Set of selected test IDs & Codes for O(1) checks
  const selectedTestIds = useMemo(() => {
    return new Set(selectedTests.map((t) => String(t.id)));
  }, [selectedTests]);

  const selectedTestCodes = useMemo(() => {
    return new Set(selectedTests.map((t) => (t.code || '').toUpperCase().trim()).filter(Boolean));
  }, [selectedTests]);

  const isTestSelected = useCallback(
    (test: any) => {
      if (!test) return false;
      if (selectedTestIds.has(String(test.id))) return true;
      const code = (test.code || '').toUpperCase().trim();
      return code ? selectedTestCodes.has(code) : false;
    },
    [selectedTestIds, selectedTestCodes]
  );

  // Helper to determine if a test has a specialized form
  const hasDedicatedForm = useCallback((test: any): boolean => {
    return isGueTest(test) || isGseTest(test) || isCbcTest(test) || isSfaTest(test);
  }, []);

  const handleToggleTest = useCallback(
    (test: any) => {
      const selected = isTestSelected(test);
      if (selected) {
        removeTestFromCart(test.id);
      } else {
        addTestToCart(test);
      }
    },
    [isTestSelected, removeTestFromCart, addTestToCart]
  );

  // Global key listener for '/' search focus
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && document.activeElement !== searchInputRef.current) {
        const activeEl = document.activeElement as HTMLElement | null;
        const activeTag = activeEl?.tagName?.toLowerCase() || '';
        const isEditable =
          activeTag === 'input' ||
          activeTag === 'textarea' ||
          activeTag === 'select' ||
          Boolean(activeEl?.isContentEditable) ||
          activeEl?.getAttribute('contenteditable') === 'true';
        const hasOpenModal =
          showAddPanelModal ||
          Boolean(document.querySelector('[role="dialog"][aria-modal="true"], .modal-overlay'));
        if (!isEditable && !hasOpenModal) {
          e.preventDefault();
          searchInputRef.current?.focus();
        }
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [showAddPanelModal]);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setSearchQuery('');
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (filteredCatalog.length > 0) {
        const target = filteredCatalog[highlightedIndex] || filteredCatalog[0];
        if (target) {
          handleToggleTest(target);
        }
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev + 1) % Math.max(1, filteredCatalog.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev - 1 + filteredCatalog.length) % Math.max(1, filteredCatalog.length));
    }
  };

  return (
    <div
      className={className}
      style={{
        flex: 1,
        minWidth: '340px',
        backgroundColor: 'var(--bg-card)',
        borderRadius: '14px',
        border: '2.5px solid #0d9488',
        boxShadow: '0 4px 16px rgba(13, 148, 136, 0.12), 0 1px 3px rgba(0, 0, 0, 0.05)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        height: '100%',
        transition: 'background-color 0.15s ease, border-color 0.15s ease',
      }}
    >
      {/* 1. Panel Header: Centered Section Title Only */}
      <div
        dir="rtl"
        style={{
          padding: '12px 16px',
          background: 'linear-gradient(135deg, #0f766e 0%, #0d9488 100%)',
          color: '#ffffff',
          boxShadow: '0 2px 8px rgba(13, 148, 136, 0.25)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          textAlign: 'center',
          flexShrink: 0,
        }}
      >
        <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#ffffff', letterSpacing: '-0.2px' }}>
          قائمة اختيار الفحوصات
        </h2>
      </div>

      {/* 2. Search Bar */}
      <div style={{ padding: '12px 16px 8px 16px', flexShrink: 0 }}>
        <div
          style={{
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
          }}
        >
          <Search
            size={16}
            style={{
              position: 'absolute',
              right: '12px',
              color: 'var(--text-muted)',
              pointerEvents: 'none',
            }}
          />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setHighlightedIndex(0);
            }}
            onKeyDown={handleSearchKeyDown}
            placeholder="ابحث بالاسم أو الرمز (مثل CBC, FBS, GUE)..."
            style={{
              width: '100%',
              height: '38px',
              padding: '0 38px 0 32px',
              fontSize: '14px',
              color: 'var(--text-main)',
              backgroundColor: 'var(--bg-input)',
              border: '1px solid var(--border-color)',
              borderRadius: '8px',
              outline: 'none',
              boxSizing: 'border-box',
              transition: 'border-color 0.15s ease',
            }}
            onFocus={(e) => (e.target.style.borderColor = '#0f766e')}
            onBlur={(e) => (e.target.style.borderColor = 'var(--border-color)')}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              style={{
                position: 'absolute',
                left: '10px',
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                color: 'var(--text-muted)',
                padding: '2px',
                display: 'flex',
                alignItems: 'center',
              }}
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {/* 3. Profiles Row */}
      <div
        style={{
          padding: '0 16px 10px 16px',
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          flexWrap: 'wrap',
          flexShrink: 0,
          borderBottom: '1px solid var(--border-color)',
        }}
      >
        <span
          style={{
            fontSize: '12px',
            fontWeight: 700,
            color: 'var(--text-muted)',
            direction: 'rtl',
          }}
        >
          الباقات السريعة:
        </span>
        {visibleQuickBundles.map((bundle) => (
          <div
            key={bundle.key}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              flexShrink: 0,
              backgroundColor: 'rgba(20, 184, 166, 0.12)',
              border: '1px solid rgba(20, 184, 166, 0.28)',
              borderRadius: '7px',
              overflow: 'hidden',
              transition: 'border-color 0.15s ease',
            }}
          >
            <button
              type="button"
              onClick={() => {
                applyBundle(bundle.key);
                toast.info(`Added ${bundle.name} profile`);
              }}
              title={`إضافة فحوصات باقة ${bundle.name}`}
              style={{
                padding: '4px 8px',
                fontSize: '12px',
                fontWeight: 600,
                color: 'var(--accent-teal)',
                backgroundColor: 'transparent',
                border: 'none',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                flexShrink: 0,
                transition: 'all 0.15s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = '#0f766e';
                e.currentTarget.style.color = '#ffffff';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'transparent';
                e.currentTarget.style.color = 'var(--accent-teal)';
              }}
            >
              {bundle.label}
            </button>
            <span
              aria-hidden="true"
              style={{
                width: '1px',
                height: '14px',
                backgroundColor: 'rgba(20, 184, 166, 0.28)',
                flexShrink: 0,
              }}
            />
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openEditBuiltinBundleModal(bundle);
              }}
              title={`تعديل باقة ${bundle.name}`}
              aria-label={`تعديل باقة ${bundle.name}`}
              style={{
                padding: '4px 5px',
                backgroundColor: 'transparent',
                color: 'var(--accent-teal)',
                border: 'none',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                transition: 'all 0.15s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = 'rgba(15, 118, 110, 0.18)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'transparent';
              }}
            >
              <Pencil size={11} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleDeleteBuiltinBundle(bundle);
              }}
              title={`حذف باقة ${bundle.name}`}
              aria-label={`حذف باقة ${bundle.name}`}
              style={{
                padding: '4px 5px',
                backgroundColor: 'transparent',
                color: 'var(--text-muted)',
                border: 'none',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                transition: 'all 0.15s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = 'rgba(239, 68, 68, 0.16)';
                e.currentTarget.style.color = '#ef4444';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'transparent';
                e.currentTarget.style.color = 'var(--text-muted)';
              }}
            >
              <Trash2 size={11} />
            </button>
          </div>
        ))}

        {/* Custom & Edited Panels (Always show clear Edit & Delete controls) */}
        {userCustomPanels.map((panel: any) => (
          <div
            key={panel.id}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              backgroundColor: 'var(--accent-cyan-subtle)',
              border: '1px solid rgba(56, 189, 248, 0.3)',
              borderRadius: '7px',
              overflow: 'hidden',
              transition: 'border-color 0.15s ease',
            }}
          >
            <button
              type="button"
              onClick={() => {
                if (applyPanel) {
                  const count = applyPanel(panel);
                  toast.info(`Added ${panel.name} (${count} tests)`);
                }
              }}
              title={panel.description || panel.name}
              style={{
                padding: '4px 8px',
                fontSize: '12px',
                fontWeight: 600,
                color: 'var(--accent-cyan)',
                backgroundColor: 'transparent',
                border: 'none',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                flexShrink: 0,
                transition: 'all 0.15s ease',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = '#2563eb';
                e.currentTarget.style.color = '#ffffff';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'transparent';
                e.currentTarget.style.color = 'var(--accent-cyan)';
              }}
            >
              <span>
                + {panel.name}{' '}
                {Number(panel.price || 0) > 0
                  ? `(${Number(panel.price).toLocaleString('en-US')} د.ع)`
                  : ''}
              </span>
            </button>
            <span
              aria-hidden="true"
              style={{
                width: '1px',
                height: '14px',
                backgroundColor: 'rgba(56, 189, 248, 0.3)',
                flexShrink: 0,
              }}
            />
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openEditCustomPanelModal(panel);
              }}
              title={`تعديل باقة ${panel.name}`}
              aria-label={`تعديل باقة ${panel.name}`}
              style={{
                padding: '4px 5px',
                backgroundColor: 'transparent',
                color: 'var(--accent-cyan)',
                border: 'none',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                transition: 'all 0.15s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = 'rgba(37, 99, 235, 0.16)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'transparent';
              }}
            >
              <Pencil size={11} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleDeleteCustomPanel(panel);
              }}
              title={`حذف باقة ${panel.name}`}
              aria-label={`حذف باقة ${panel.name}`}
              style={{
                padding: '4px 5px',
                backgroundColor: 'transparent',
                color: 'var(--text-muted)',
                border: 'none',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                transition: 'all 0.15s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = 'rgba(239, 68, 68, 0.16)';
                e.currentTarget.style.color = '#ef4444';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'transparent';
                e.currentTarget.style.color = 'var(--text-muted)';
              }}
            >
              <Trash2 size={11} />
            </button>
          </div>
        ))}

        {/* Add Package Button */}
        <button
          type="button"
          onClick={openCreatePanelModal}
          title="إضافة باقة تحاليل مخصصة جديدة لتظهر هنا"
          style={{
            padding: '4px 10px',
            fontSize: '12px',
            fontWeight: 600,
            color: 'var(--text-muted)',
            backgroundColor: 'var(--bg-input)',
            border: '1px dashed var(--border-color)',
            borderRadius: '6px',
            cursor: 'pointer',
            transition: 'all 0.15s ease',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = 'var(--bg-card-hover)';
            e.currentTarget.style.borderColor = '#0f766e';
            e.currentTarget.style.color = 'var(--accent-teal)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = 'var(--bg-input)';
            e.currentTarget.style.borderColor = 'var(--border-color)';
            e.currentTarget.style.color = 'var(--text-muted)';
          }}
        >
          <Plus size={13} />
          <span>إضافة باقة</span>
        </button>
      </div>

      {/* 4. Body Layout: Category Rail on Right + Tests List on Left */}
      <div
        style={{
          flex: 1,
          display: 'flex',
          overflow: 'hidden',
        }}
      >
        {/* Category Rail (Right edge inside panel in RTL) */}
        <div
          style={{
            width: '148px',
            borderLeft: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-card-subtle)',
            display: 'flex',
            flexDirection: 'column',
            overflowY: 'auto',
            padding: '6px 0',
            flexShrink: 0,
          }}
        >
          {RECEPTION_CATEGORIES.map((cat) => {
            const isActive = selectedCategory === cat.id;
            const count = categoryCounts[cat.id] ?? 0;
            const isFavCat = Boolean(cat.isFavorite || cat.id === 'FAVORITES');

            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                title={
                  isFavCat
                    ? 'قائمة التحاليل المفضلة التي تختارها يدوياً بالضغط على النجمة بجانب أي تحليل'
                    : cat.id === 'MOST_USED'
                      ? 'قائمة ذكية يتم ترتيبها تلقائياً حسب الفحوصات الأكثر طلباً في المختبر'
                      : undefined
                }
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '6px',
                  padding: '8px 10px',
                  background: isActive
                    ? isFavCat
                      ? 'rgba(245, 158, 11, 0.16)'
                      : 'rgba(20, 184, 166, 0.15)'
                    : 'transparent',
                  border: 'none',
                  borderRight: isActive
                    ? isFavCat
                      ? '3px solid #f59e0b'
                      : '3px solid var(--accent-teal)'
                    : '3px solid transparent',
                  cursor: 'pointer',
                  textAlign: 'right',
                  width: '100%',
                  transition: 'background 0.15s ease',
                }}
              >
                <div dir="ltr" style={{ display: 'flex', alignItems: 'center', gap: '5px', flex: 1, minWidth: 0 }}>
                  {cat.isStar && <Star size={13} fill="var(--accent-teal)" color="var(--accent-teal)" style={{ flexShrink: 0 }} />}
                  {isFavCat && <Star size={13} fill="#f59e0b" color="#f59e0b" style={{ flexShrink: 0 }} />}
                  <span
                    title={cat.label}
                    style={{
                      fontSize: '12px',
                      fontWeight: isActive ? 700 : 500,
                      color: isActive ? (isFavCat ? '#d97706' : 'var(--accent-teal)') : 'var(--text-main)',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {cat.label}
                  </span>
                </div>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 600,
                    color: isActive ? (isFavCat ? '#d97706' : 'var(--accent-teal)') : 'var(--text-muted)',
                    direction: 'ltr',
                    unicodeBidi: 'isolate',
                    flexShrink: 0,
                  }}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Tests List & Headers Container */}
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          {/* Subheader: Aligned with RTL row columns (Right: Code & Test + hint | Left: Price) */}
          <div
            style={{
              padding: '6px 16px',
              borderBottom: '1px solid var(--border-subtle)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              fontSize: '11px',
              fontWeight: 700,
              color: 'var(--text-muted)',
              backgroundColor: 'var(--table-header-bg)',
              flexShrink: 0,
            }}
          >
            {/* Right side in RTL (over Checkbox + Star + Code + Test Name) */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '14px', minWidth: 0 }}>
              <span>Code</span>
              <span>Test</span>
              <span
                style={{
                  fontSize: '10.5px',
                  fontWeight: 500,
                  color: selectedCategory === 'FAVORITES' && !searchQuery.trim() ? '#d97706' : 'var(--accent-teal)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {selectedCategory === 'FAVORITES' && !searchQuery.trim()
                  ? 'قائمة تحاليلك المفضلة — اضغط على النجمة للإضافة أو الإزالة'
                  : 'مرتبة حسب الأهمية السريرية وتكرار الطلب في المختبر'}
              </span>
            </div>

            {/* Left side in RTL (over Price column) */}
            <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
              <span>Price (IQD)</span>
            </div>
          </div>

          {/* Tests List (Single-line rows with progressive windowing for fast mount) */}
          <div
            onScroll={(e) => {
              if (visibleCatalogCount >= filteredCatalog.length) return;
              const el = e.currentTarget;
              if (el.scrollHeight - el.scrollTop - el.clientHeight < 220) {
                setVisibleCatalogCount((prev) => Math.min(filteredCatalog.length, prev + 60));
              }
            }}
            style={{
              flex: 1,
              overflowY: 'auto',
              padding: '2px 0',
            }}
          >
          {filteredCatalog.length === 0 ? (
            selectedCategory === 'FAVORITES' && !searchQuery.trim() ? (
              <div
                dir="rtl"
                style={{
                  padding: '44px 20px',
                  textAlign: 'center',
                  color: 'var(--text-muted)',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <Star size={28} color="#f59e0b" fill="rgba(245, 158, 11, 0.16)" />
                <div style={{ fontSize: '13.5px', fontWeight: 700, color: 'var(--text-main)' }}>
                  لا توجد تحاليل في قائمة المفضلة بعد
                </div>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)', maxWidth: '300px', lineHeight: 1.6 }}>
                  اضغط على أيقونة النجمة بجانب أي تحليل في الأقسام أو البحث لإضافته هنا للوصول السريع.
                </div>
              </div>
            ) : (
              <div
                style={{
                  padding: '40px 20px',
                  textAlign: 'center',
                  color: 'var(--text-muted)',
                  fontSize: '13px',
                }}
              >
                No matching tests found.
              </div>
            )
          ) : (
            <>
            {displayedCatalog.map((test, index) => {
              const selected = isTestSelected(test);
              const dedicatedForm = hasDedicatedForm(test);
              const isHighlighted = index === highlightedIndex;
              const isFav = isFavoriteTest ? isFavoriteTest(test) : false;

              return (
                <div
                  key={test.id || test.code}
                  onClick={() => handleToggleTest(test)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '8px 16px',
                    backgroundColor: selected
                      ? 'rgba(20, 184, 166, 0.14)'
                      : isHighlighted
                      ? 'var(--bg-card-hover)'
                      : 'transparent',
                    borderBottom: '1px solid var(--border-subtle)',
                    cursor: 'pointer',
                    userSelect: 'none',
                    transition: 'background-color 0.12s ease',
                  }}
                  onMouseEnter={(e) => {
                    if (!selected) e.currentTarget.style.backgroundColor = 'var(--bg-card-hover)';
                  }}
                  onMouseLeave={(e) => {
                    if (!selected) e.currentTarget.style.backgroundColor = isHighlighted ? 'var(--bg-card-hover)' : 'transparent';
                  }}
                >
                  {/* Right side: Checkbox + Code + Name + Form Badge */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: '120px', flex: 1, overflow: 'hidden' }}>
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() => {}} // Handled by row click
                      style={{
                        width: '16px',
                        height: '16px',
                        accentColor: '#0f766e',
                        cursor: 'pointer',
                        flexShrink: 0,
                      }}
                    />
                    {toggleFavoriteTest && (
                      <button
                        type="button"
                        aria-label={isFav ? 'إزالة من المفضلة' : 'إضافة إلى المفضلة'}
                        title={isFav ? 'إزالة من المفضلة' : 'إضافة إلى المفضلة'}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleFavoriteTest(test);
                        }}
                        style={{
                          background: 'none',
                          border: 'none',
                          padding: '2px',
                          margin: 0,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer',
                          flexShrink: 0,
                          borderRadius: '4px',
                          color: isFav ? '#f59e0b' : 'var(--text-dim)',
                          opacity: isFav ? 1 : 0.65,
                          transition: 'transform 0.12s ease, opacity 0.12s ease, color 0.12s ease',
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.opacity = '1';
                          e.currentTarget.style.transform = 'scale(1.12)';
                          if (!isFav) e.currentTarget.style.color = '#f59e0b';
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.opacity = isFav ? '1' : '0.65';
                          e.currentTarget.style.transform = 'scale(1)';
                          if (!isFav) e.currentTarget.style.color = 'var(--text-dim)';
                        }}
                      >
                        <Star size={14} fill={isFav ? '#f59e0b' : 'none'} color="currentColor" />
                      </button>
                    )}
                    {test.code && (
                      <span
                        style={{
                          fontSize: '12px',
                          fontWeight: 800,
                          color: selected ? '#0f766e' : 'var(--accent-teal, #0d9488)',
                          backgroundColor: selected ? 'rgba(15, 118, 110, 0.18)' : 'rgba(20, 184, 166, 0.12)',
                          padding: '1px 6px',
                          borderRadius: '4px',
                          fontFamily: 'monospace',
                          letterSpacing: '0.4px',
                          flexShrink: 0,
                          direction: 'ltr',
                          unicodeBidi: 'isolate',
                        }}
                      >
                        {test.code}
                      </span>
                    )}
                    <span
                      style={{
                        fontSize: '13.5px',
                        fontWeight: selected ? 700 : 500,
                        color: 'var(--text-main)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        direction: 'ltr',
                        unicodeBidi: 'isolate',
                        textAlign: 'left',
                        minWidth: '80px',
                      }}
                    >
                      {formatTestDisplayName(test.name, test.code)}
                    </span>
                    {dedicatedForm && (
                      <span
                        style={{
                          fontSize: '10px',
                          fontWeight: 700,
                          color: 'var(--color-warning)',
                          backgroundColor: 'rgba(245, 158, 11, 0.15)',
                          padding: '1px 5px',
                          borderRadius: '4px',
                          flexShrink: 0,
                        }}
                      >
                        فورمة
                      </span>
                    )}
                  </div>

                  {/* Left side: Price (with inline editing support) */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      flexShrink: 0,
                    }}
                  >

                    {editingPriceTestId === test.id ? (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                      >
                        <input
                          type="text"
                          lang="en"
                          dir="ltr"
                          inputMode="numeric"
                          value={tempPriceValue}
                          onChange={(e) => setTempPriceValue(toEnglishDigits(e.target.value).replace(/[^0-9]/g, ''))}
                          autoFocus
                          onKeyDown={async (e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              await handleSavePrice(test.id);
                            } else if (e.key === 'Escape') {
                              setEditingPriceTestId(null);
                            }
                          }}
                          style={{
                            width: '70px',
                            height: '24px',
                            padding: '0 4px',
                            fontSize: '12px',
                            fontWeight: 800,
                            borderRadius: '4px',
                            border: '1.5px solid var(--accent-cyan)',
                            background: 'var(--bg-input)',
                            color: 'var(--text-main)',
                            textAlign: 'center',
                            outline: 'none',
                          }}
                        />
                        <button
                          type="button"
                          disabled={savingPrice}
                          onClick={() => handleSavePrice(test.id)}
                          style={{
                            padding: '2px 6px',
                            fontSize: '10px',
                            fontWeight: 800,
                            borderRadius: '4px',
                            border: 'none',
                            background: '#0f766e',
                            color: '#fff',
                            cursor: 'pointer',
                          }}
                        >
                          حفظ
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingPriceTestId(null)}
                          style={{
                            padding: '2px 4px',
                            fontSize: '10px',
                            borderRadius: '4px',
                            border: '1px solid var(--border-color)',
                            background: 'transparent',
                            color: 'var(--text-muted)',
                            cursor: 'pointer',
                          }}
                        >
                          ✕
                        </button>
                      </div>
                    ) : (
                      <span
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingPriceTestId(test.id);
                          setTempPriceValue(String(test.price || 0));
                        }}
                        title="اضغط لتعديل السعر وحفظه في البرنامج مباشرة"
                        style={{
                          fontSize: '12.5px',
                          fontWeight: 700,
                          color: selected ? 'var(--accent-teal)' : 'var(--text-main)',
                          direction: 'ltr',
                          unicodeBidi: 'isolate',
                          minWidth: '55px',
                          textAlign: 'left',
                          cursor: 'pointer',
                          padding: '2px 5px',
                          borderRadius: '4px',
                          transition: 'all 0.12s ease',
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.backgroundColor = 'rgba(20, 184, 166, 0.15)';
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.backgroundColor = 'transparent';
                        }}
                      >
                        {Number(test.price || 0).toLocaleString('en-US')} IQD
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
            {filteredCatalog.length > visibleCatalogCount && (
              <div style={{ padding: '10px 16px', textAlign: 'center' }}>
                <button
                  type="button"
                  onClick={() => setVisibleCatalogCount((prev) => Math.min(filteredCatalog.length, prev + 80))}
                  style={{
                    padding: '6px 14px',
                    fontSize: '12px',
                    fontWeight: 700,
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--accent-teal)',
                    cursor: 'pointer',
                  }}
                >
                  عرض المزيد ({filteredCatalog.length - visibleCatalogCount} تحليل متبقٍ)
                </button>
              </div>
            )}
            </>
          )}
        </div>
      </div>
    </div>

    {/* Modal: Add / Edit Diagnostic Package */}
    {showAddPanelModal && (
      <div
        role="dialog"
        aria-modal="true"
        style={{
          position: 'fixed',
          inset: 0,
          backgroundColor: 'rgba(15, 23, 42, 0.65)',
          zIndex: 9999,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '16px',
          backdropFilter: 'blur(3px)',
          direction: 'rtl',
        }}
        onClick={closePanelModal}
      >
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '12px',
            width: '100%',
            maxWidth: '560px',
            maxHeight: '90vh',
            display: 'flex',
            flexDirection: 'column',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.35), 0 8px 10px -6px rgba(0, 0, 0, 0.2)',
            overflow: 'hidden',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Modal Header */}
          <div
            style={{
              padding: '16px 20px',
              borderBottom: '1px solid var(--border-color)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              backgroundColor: 'var(--bg-card-subtle)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {editingPanelTarget ? (
                <Pencil size={18} color="var(--accent-teal)" />
              ) : (
                <FolderPlus size={20} color="var(--accent-teal)" />
              )}
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: 'var(--text-main)' }}>
                {editingPanelTarget ? 'تعديل الباقة' : 'إضافة باقة تحاليل مخصصة'}
              </h3>
            </div>
            <button
              type="button"
              onClick={closePanelModal}
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                color: 'var(--text-muted)',
                display: 'flex',
                alignItems: 'center',
                padding: '4px',
                borderRadius: '4px',
              }}
            >
              <X size={18} />
            </button>
          </div>

          {/* Modal Body */}
          <form onSubmit={handleSavePanel} style={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden' }}>
            <div style={{ padding: '16px 20px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px', flex: 1 }}>
              {/* Panel Name */}
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: 'var(--text-main)', marginBottom: '6px' }}>
                  اسم الباقة <span style={{ color: '#ef4444' }}>*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="مثال: باقة الفيتامينات، باقة الرياضيين، باقة الشامل الصغير..."
                  value={newPanelName}
                  onChange={(e) => setNewPanelName(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '13px',
                    outline: 'none',
                    direction: 'rtl',
                  }}
                />
              </div>

              {/* Price */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px', gap: '8px', flexWrap: 'wrap' }}>
                  <label style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-main)' }}>
                    سعر الباقة (د.ع) <span style={{ fontSize: '11px', color: 'var(--text-dim)', fontWeight: 500 }}>(اختياري)</span>
                  </label>
                  {sumOfSelectedPrices > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setHasManuallyEditedPanelPrice(true);
                        setNewPanelPrice(String(sumOfSelectedPrices));
                      }}
                      title="انقر لتعبئة مجموع أسعار الفحوصات الفردية"
                      style={{
                        fontSize: '11px',
                        color: 'var(--text-muted)',
                        background: 'rgba(20, 184, 166, 0.08)',
                        border: '1px solid rgba(20, 184, 166, 0.25)',
                        borderRadius: '6px',
                        padding: '2px 8px',
                        cursor: 'pointer',
                      }}
                    >
                      مجموع الفحوصات الفردية:{' '}
                      <strong style={{ color: 'var(--accent-teal)' }}>
                        {sumOfSelectedPrices.toLocaleString('en-US')} د.ع
                      </strong>
                    </button>
                  )}
                </div>
                <input
                  type="number"
                  lang="en"
                  dir="ltr"
                  min="0"
                  step="500"
                  placeholder="اتركه فارغاً أو 0 لاستخدام أسعار الفحوصات الفردية"
                  value={newPanelPrice}
                  onChange={(e) => {
                    setHasManuallyEditedPanelPrice(true);
                    setNewPanelPrice(toEnglishDigits(e.target.value));
                  }}
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '13px',
                    outline: 'none',
                    direction: 'ltr',
                    textAlign: 'right',
                  }}
                />
              </div>

              {/* Description (Optional) */}
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: 'var(--text-main)', marginBottom: '6px' }}>
                  وصف الباقة <span style={{ fontSize: '11px', color: 'var(--text-dim)' }}>(اختياري)</span>
                </label>
                <input
                  type="text"
                  placeholder="ملاحظات أو وصف لمحتوى الباقة..."
                  value={newPanelDescription}
                  onChange={(e) => setNewPanelDescription(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '13px',
                    outline: 'none',
                    direction: 'rtl',
                  }}
                />
              </div>

              {/* Tests Selection */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <label style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-main)' }}>
                    الفحوصات المشمولة بالباقة <span style={{ color: '#ef4444' }}>*</span>
                  </label>
                  <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--accent-teal)', backgroundColor: 'rgba(20, 184, 166, 0.15)', padding: '2px 8px', borderRadius: '10px' }}>
                    تم اختيار {selectedTestIdsForNewPanel.length} فحص
                  </span>
                </div>

                {/* Selected Tests Chips Strip (Quick review & 1-click removal when editing) */}
                {selectedTestsObjectsForPanel.length > 0 && (
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: '5px',
                      marginBottom: '8px',
                      padding: '6px',
                      borderRadius: '6px',
                      backgroundColor: 'rgba(20, 184, 166, 0.06)',
                      border: '1px solid rgba(20, 184, 166, 0.2)',
                    }}
                  >
                    {selectedTestsObjectsForPanel.map((t: any) => (
                      <span
                        key={t.id}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '2px 7px',
                          borderRadius: '5px',
                          fontSize: '11px',
                          fontWeight: 700,
                          backgroundColor: 'var(--bg-card)',
                          border: '1px solid var(--accent-teal)',
                          color: 'var(--text-main)',
                        }}
                      >
                        <span dir="ltr">{t.code || formatTestDisplayName(t.name, t.code)}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedTestIdsForNewPanel((prev) => prev.filter((id) => id !== String(t.id)))
                          }
                          title={`إزالة ${t.name || t.code}`}
                          style={{
                            background: 'none',
                            border: 'none',
                            padding: 0,
                            cursor: 'pointer',
                            color: '#ef4444',
                            display: 'inline-flex',
                            alignItems: 'center',
                          }}
                        >
                          <X size={11} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                {/* Filter Tests Input */}
                <div style={{ position: 'relative', marginBottom: '8px' }}>
                  <input
                    type="text"
                    placeholder="ابحث عن فحص لإضافته للباقة بالاسم أو الرمز..."
                    value={panelSearchQuery}
                    onChange={(e) => setPanelSearchQuery(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '6px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '12px',
                      outline: 'none',
                      direction: 'rtl',
                    }}
                  />
                </div>

                {/* Scrollable Tests Picker */}
                <div
                  style={{
                    maxHeight: '180px',
                    overflowY: 'auto',
                    border: '1px solid var(--border-color)',
                    borderRadius: '6px',
                    padding: '4px',
                    backgroundColor: 'var(--bg-card-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '3px',
                  }}
                >
                  {filteredCatalogForNewPanel
                    .slice(0, Math.max(80, selectedTestIdsForNewPanel.length + 40))
                    .map((test: any) => {
                      const isSelected = selectedTestIdsForNewPanel.includes(String(test.id));
                      return (
                        <div
                          key={test.id}
                          onClick={() => {
                            if (isSelected) {
                              setSelectedTestIdsForNewPanel(prev => prev.filter(id => id !== String(test.id)));
                            } else {
                              setSelectedTestIdsForNewPanel(prev => Array.from(new Set([...prev, String(test.id)])));
                            }
                          }}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            padding: '6px 10px',
                            borderRadius: '4px',
                            backgroundColor: isSelected ? 'rgba(20, 184, 166, 0.16)' : 'var(--bg-card)',
                            border: `1px solid ${isSelected ? 'var(--accent-teal)' : 'var(--border-color)'}`,
                            cursor: 'pointer',
                            fontSize: '12px',
                            transition: 'all 0.1s ease',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <div
                              style={{
                                width: '16px',
                                height: '16px',
                                borderRadius: '3px',
                                border: `1.5px solid ${isSelected ? '#0f766e' : 'var(--text-dim)'}`,
                                backgroundColor: isSelected ? '#0f766e' : 'var(--bg-input)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                              }}
                            >
                              {isSelected && <Check size={12} color="#ffffff" strokeWidth={3} />}
                            </div>
                            {test.code && (
                              <span style={{ fontSize: '11px', padding: '1px 5px', borderRadius: '3px', backgroundColor: 'rgba(20, 184, 166, 0.12)', color: 'var(--accent-teal, #0d9488)', fontWeight: 800, fontFamily: 'monospace' }}>
                                {test.code}
                              </span>
                            )}
                            <span style={{ fontWeight: isSelected ? 700 : 500, color: 'var(--text-main)' }}>
                              {formatTestDisplayName(test.name, test.code)}
                            </span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                              {(Number(test.price) || 0).toLocaleString('en-US')} د.ع
                            </span>
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div
              style={{
                padding: '12px 20px',
                borderTop: '1px solid var(--border-color)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'flex-end',
                gap: '10px',
                backgroundColor: 'var(--bg-card-subtle)',
              }}
            >
              <button
                type="button"
                onClick={closePanelModal}
                style={{
                  padding: '6px 14px',
                  fontSize: '13px',
                  fontWeight: 500,
                  color: 'var(--text-muted)',
                  backgroundColor: 'var(--bg-input)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '6px',
                  cursor: 'pointer',
                }}
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={isSubmittingPanel || !newPanelName.trim() || selectedTestIdsForNewPanel.length === 0}
                style={{
                  padding: '6px 18px',
                  fontSize: '13px',
                  fontWeight: 600,
                  color: '#ffffff',
                  backgroundColor: isSubmittingPanel || !newPanelName.trim() || selectedTestIdsForNewPanel.length === 0 ? 'var(--text-dim)' : '#0f766e',
                  border: 'none',
                  borderRadius: '6px',
                  cursor: isSubmittingPanel || !newPanelName.trim() || selectedTestIdsForNewPanel.length === 0 ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                {isSubmittingPanel
                  ? 'جاري الحفظ...'
                  : editingPanelTarget
                    ? 'حفظ التعديلات'
                    : 'حفظ وإضافة الباقة'}
              </button>
            </div>
          </form>
        </div>
      </div>
    )}
    {confirmModal}
  </div>
  );
});
