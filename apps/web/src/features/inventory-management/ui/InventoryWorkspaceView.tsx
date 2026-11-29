'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarClock,
  Edit3,
  ExternalLink,
  History,
  Link2,
  Package,
  PackageOpen,
  PackagePlus,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { useLab } from '../../../components/LabContext';
import { useToast } from '../../../components/Toast';
import { formatEnglishDate } from '../../../lib/formatters';
import {
  createInventoryItem,
  deleteInventoryItem,
  dispenseInventoryStock,
  disposeInventoryLot,
  fetchCatalogTestsLite,
  fetchInventoryAlerts,
  fetchInventoryItems,
  fetchInventoryLots,
  fetchTestRecipes,
  openInventoryPack,
  receiveInventoryLot,
  removeTestRecipe,
  saveTestRecipe,
  updateInventoryItem,
} from '../api/inventoryApi';
import {
  CATEGORY_LABELS_AR,
  daysUntilDate,
  type CatalogTestLite,
  type InventoryAlertsResponse,
  type InventoryItemRecord,
  type InventoryLotItem,
  type TestReagentRecipeItem,
} from '../model/types';
import DispenseModal from './DispenseModal';
import ItemFormModal from './ItemFormModal';
import LotsAndExpiryTab from './LotsAndExpiryTab';
import OpenPackModal from './OpenPackModal';
import ReceiveLotModal from './ReceiveLotModal';
import RecipesManagerTab from './RecipesManagerTab';
import TransactionsLogTab from './TransactionsLogTab';

export interface InventoryWorkspaceViewProps {
  mode?: 'FULL' | 'EMBEDDED';
  onAlertsChanged?: (alerts: InventoryAlertsResponse) => void;
  externalOpenAddTrigger?: number;
}

type InventoryTabId = 'ITEMS' | 'RECIPES' | 'LOTS' | 'TRANSACTIONS';
type StockFilterId = 'ALL' | 'LOW' | 'NEEDS_OPEN' | 'EXPIRING_SOON' | 'EXPIRED' | 'OPEN_EXPIRED';

export default function InventoryWorkspaceView({
  mode = 'FULL',
  onAlertsChanged,
  externalOpenAddTrigger = 0,
}: InventoryWorkspaceViewProps) {
  const toast = useToast();
  const { labProfile } = useLab();
  const currency = labProfile?.currency || 'د.ع';

  const [activeTab, setActiveTab] = useState<InventoryTabId>('ITEMS');
  const [items, setItems] = useState<InventoryItemRecord[]>([]);
  const [alerts, setAlerts] = useState<InventoryAlertsResponse>({
    lowStockCount: 0,
    expiredCount: 0,
    expiringSoonCount: 0,
    openVialExpiredCount: 0,
    needsOpenPackCount: 0,
    totalAlertsCount: 0,
    lowStock: [],
    expired: [],
    expiringSoon: [],
    openVialExpired: [],
    needsOpenPack: [],
  });
  const [lots, setLots] = useState<InventoryLotItem[]>([]);
  const [recipes, setRecipes] = useState<TestReagentRecipeItem[]>([]);
  const [catalogTests, setCatalogTests] = useState<CatalogTestLite[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);

  // Filters
  const [stockFilter, setStockFilter] = useState<StockFilterId>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [txFocusedItemId, setTxFocusedItemId] = useState<string>('ALL');

  // Modals
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItemRecord | null>(null);
  const [openingItem, setOpeningItem] = useState<InventoryItemRecord | null>(null);
  const [receivingItem, setReceivingItem] = useState<InventoryItemRecord | null>(null);
  const [dispensingItem, setDispensingItem] = useState<InventoryItemRecord | null>(null);
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<InventoryItemRecord | null>(null);
  const [confirmDisposeLot, setConfirmDisposeLot] = useState<InventoryLotItem | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const [itemsRes, alertsRes] = await Promise.all([
          fetchInventoryItems(),
          fetchInventoryAlerts(),
        ]);
        setItems(itemsRes);
        setAlerts(alertsRes);
        onAlertsChanged?.(alertsRes);

        if (mode === 'FULL') {
          const [lotsRes, recipesRes, testsRes] = await Promise.all([
            fetchInventoryLots().catch(() => []),
            fetchTestRecipes().catch(() => []),
            fetchCatalogTestsLite().catch(() => []),
          ]);
          setLots(lotsRes);
          setRecipes(recipesRes);
          setCatalogTests(testsRes);
        }
        setRefreshTick((t) => t + 1);
      } catch (err: any) {
        if (!silent) toast.error(err?.message || 'تعذر تحميل بيانات المخزون والكواشف');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [mode, onAlertsChanged, toast]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useEffect(() => {
    if (externalOpenAddTrigger > 0) {
      setShowCreateModal(true);
    }
  }, [externalOpenAddTrigger]);

  // Real-time LAN / SSE auto-refresh
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const triggerRefresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void loadData(true);
      }, 280);
    };
    window.addEventListener('labryo:inventory', triggerRefresh);
    window.addEventListener('labryo:result', triggerRefresh);
    window.addEventListener('labryo:sync-reconnect', triggerRefresh);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('labryo:inventory', triggerRefresh);
      window.removeEventListener('labryo:result', triggerRefresh);
      window.removeEventListener('labryo:sync-reconnect', triggerRefresh);
    };
  }, [loadData]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (stockFilter === 'LOW' && !item.isLowStock) return false;
      if (stockFilter === 'NEEDS_OPEN' && !item.isOpenPackEmpty) return false;
      if (stockFilter === 'EXPIRING_SOON' && !item.isExpiringSoon) return false;
      if (stockFilter === 'EXPIRED' && !item.isExpired) return false;
      if (stockFilter === 'OPEN_EXPIRED' && !item.isOpenVialExpired) return false;
      if (!q) return true;
      const inTests = (item.linkedTests || []).some(
        (t) =>
          t.testName.toLowerCase().includes(q) ||
          (t.testCode || '').toLowerCase().includes(q)
      );
      return (
        item.name.toLowerCase().includes(q) ||
        (item.catalogCode || '').toLowerCase().includes(q) ||
        (item.lotNumber || '').toLowerCase().includes(q) ||
        (item.supplier || '').toLowerCase().includes(q) ||
        inTests
      );
    });
  }, [items, stockFilter, searchQuery]);

  // Action handlers
  const handleCreateItem = async (payload: Record<string, any>) => {
    setSubmitting(true);
    try {
      await createInventoryItem(payload);
      toast.success('تمت إضافة الصنف والدفعة للمخزون بنجاح');
      setShowCreateModal(false);
      await loadData(true);
    } finally {
      setSubmitting(false);
    }
  };

  const handleEditItem = async (payload: Record<string, any>) => {
    if (!editingItem) return;
    setSubmitting(true);
    try {
      await updateInventoryItem(editingItem.id, payload);
      toast.success('تم تحديث بيانات الكاشف بنجاح');
      setEditingItem(null);
      await loadData(true);
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmOpenPack = async (payload: {
    lotId?: string;
    packsToOpen: number;
    discardPreviousOpen: boolean;
    notes?: string;
  }) => {
    if (!openingItem) return;
    setSubmitting(true);
    try {
      const updated = await openInventoryPack(openingItem.id, payload);
      toast.success(
        `تم فتح ${payload.packsToOpen} ${openingItem.unit} من "${openingItem.name}" — الرصيد المفتوح الآن: ${updated.openBalance} ${updated.consumptionUnit}`
      );
      setOpeningItem(null);
      await loadData(true);
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmReceiveLot = async (payload: any) => {
    if (!receivingItem) return;
    setSubmitting(true);
    try {
      await receiveInventoryLot(receivingItem.id, payload);
      toast.success(`تم توريد الدفعة الجديدة للصنف "${receivingItem.name}" بنجاح`);
      setReceivingItem(null);
      await loadData(true);
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDispense = async (payload: any) => {
    if (!dispensingItem) return;
    setSubmitting(true);
    try {
      await dispenseInventoryStock(dispensingItem.id, payload);
      toast.success(`تم تسجيل عملية الصرف للصنف "${dispensingItem.name}" بنجاح`);
      setDispensingItem(null);
      await loadData(true);
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDeleteItem = async () => {
    if (!confirmDeleteItem) return;
    setSubmitting(true);
    try {
      await deleteInventoryItem(confirmDeleteItem.id);
      toast.success(`تم حذف "${confirmDeleteItem.name}" من المخزون`);
      setConfirmDeleteItem(null);
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || 'تعذر حذف الصنف');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDisposeLot = async () => {
    if (!confirmDisposeLot) return;
    setSubmitting(true);
    try {
      await disposeInventoryLot(confirmDisposeLot.id, 'إتلاف دفعة منتهية الصلاحية');
      toast.success(`تم إتلاف الدفعة (${confirmDisposeLot.lotNumber}) وتسجيلها في سجل الحركات`);
      setConfirmDisposeLot(null);
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || 'تعذر إتلاف الدفعة');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveRecipe = async (payload: any) => {
    try {
      await saveTestRecipe(payload);
      toast.success('تم حفظ وصفة الصرف وربط الكاشف بالتحليل بنجاح');
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || 'تعذر حفظ وصفة الصرف');
    }
  };

  const handleDeleteRecipe = async (recipeId: string) => {
    try {
      await removeTestRecipe(recipeId, true);
      toast.success('تمت إزالة المادة من وصفة التحليل');
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || 'تعذر إزالة المادة');
    }
  };

  const renderItemsPanel = () => (
    <section
      style={{
        flex: 1,
        height: '100%',
        backgroundColor: 'var(--bg-card)',
        border: '1px solid var(--border-color)',
        borderRadius: '12px',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        boxShadow: 'var(--shadow-card)',
        minWidth: 0,
        minHeight: 0,
      }}
    >
      {/* Top Filter Bar */}
      <div
        style={{
          padding: '11px 14px',
          borderBottom: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
          flexWrap: 'wrap',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '7px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '14.5px', fontWeight: 900, color: 'var(--text-main)', marginLeft: '6px' }}>
            المخزون والكواشف الطبية
          </span>
          {[
            { id: 'ALL' as const, label: `الكل (${items.length})` },
            { id: 'LOW' as const, label: `نواقص الرصيد (${alerts.lowStockCount || 0})` },
            { id: 'NEEDS_OPEN' as const, label: `بحاجة لفتح عبوة (${alerts.needsOpenPackCount || 0})` },
            { id: 'EXPIRING_SOON' as const, label: `قريب الانتهاء (${alerts.expiringSoonCount || 0})` },
            { id: 'EXPIRED' as const, label: `منتهية الصلاحية (${alerts.expiredCount || 0})` },
            ...(alerts.openVialExpiredCount > 0
              ? [{ id: 'OPEN_EXPIRED' as const, label: `مفتوح منتهي الثبات (${alerts.openVialExpiredCount})` }]
              : []),
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStockFilter(f.id)}
              style={{
                padding: '5px 11px',
                borderRadius: '999px',
                fontSize: '11.5px',
                fontWeight: 800,
                cursor: 'pointer',
                border: stockFilter === f.id ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
                backgroundColor: stockFilter === f.id ? 'rgba(15, 118, 110, 0.12)' : 'var(--bg-input)',
                color: stockFilter === f.id ? '#0f766e' : 'var(--text-muted)',
              }}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <div style={{ position: 'relative', width: '230px' }}>
            <Search
              size={14}
              color="var(--text-muted)"
              style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
            />
            <input
              type="text"
              aria-label="بحث عن كاشف أو كود تحليل"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث عن كاشف أو كود تحليل..."
              style={{
                width: '100%',
                height: '33px',
                padding: '0 10px 0 30px',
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

          {mode === 'EMBEDDED' && (
            <Link
              href="/inventory"
              style={{
                padding: '6px 12px',
                borderRadius: '8px',
                backgroundColor: '#0f766e',
                color: '#ffffff',
                textDecoration: 'none',
                fontSize: '12px',
                fontWeight: 800,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                whiteSpace: 'nowrap',
              }}
            >
              <ExternalLink size={13} />
              <span>إدارة الكواشف والوصفات</span>
            </Link>
          )}
        </div>
      </div>

      {/* Scrollable Inventory Table */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '0 12px' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)', fontSize: '11.5px' }}>
              <th style={{ textAlign: 'right', padding: '10px 6px', fontWeight: 800 }}>الكاشف / المادة</th>
              <th style={{ textAlign: 'center', padding: '10px 6px', fontWeight: 800 }}>المخزن المغلق</th>
              <th style={{ textAlign: 'center', padding: '10px 6px', fontWeight: 800 }}>المفتوح قيد التشغيل</th>
              <th style={{ textAlign: 'center', padding: '10px 6px', fontWeight: 800 }}>التحاليل المرتبطة</th>
              <th style={{ textAlign: 'center', padding: '10px 6px', fontWeight: 800 }}>الصلاحية / اللوط</th>
              <th style={{ textAlign: 'center', padding: '10px 6px', fontWeight: 800 }}>الإجراءات</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
                  جاري تحميل المخزون والكواشف...
                </td>
              </tr>
            ) : filteredItems.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
                  لا توجد مواد مطابقة في المخزون. اضغط «إضافة كاشف للمخزون» للبدء.
                </td>
              </tr>
            ) : (
              filteredItems.map((item) => {
                const isPackaged = item.testsPerPack > 1;
                const openPct = isPackaged
                  ? Math.min(100, Math.round((item.openBalance / Math.max(1, item.testsPerPack)) * 100))
                  : 100;
                const stabDays = daysUntilDate(item.calculatedStabilityExpiry);
                const expDays = daysUntilDate(item.nearestExpiryDate);

                return (
                  <tr key={item.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    {/* Name & Cost */}
                    <td style={{ padding: '10px 6px' }}>
                      <div style={{ fontWeight: 900, color: 'var(--text-main)', fontSize: '13px' }}>
                        {item.name}
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '2px' }}>
                        <span>{CATEGORY_LABELS_AR[item.category] || item.category}</span>
                        <span>• {item.storageCondition || '2-8°C'}</span>
                        <span>
                          • تكلفة {item.consumptionUnit}:{' '}
                          <strong>{item.costPerTest.toLocaleString('en-US')} {currency}</strong>
                        </span>
                      </div>
                    </td>

                    {/* Sealed Packs */}
                    <td style={{ padding: '10px 6px', textAlign: 'center' }}>
                      <div
                        style={{
                          fontWeight: 900,
                          fontSize: '13.5px',
                          color: item.isLowStock ? '#dc2626' : 'var(--text-main)',
                        }}
                      >
                        {item.quantity} {item.unit}
                      </div>
                      <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 700 }}>
                        {isPackaged
                          ? `(${item.testsPerPack} ${item.consumptionUnit}/${item.unit})`
                          : `إجمالي: ${item.totalAvailableUnits} ${item.consumptionUnit}`}
                      </div>
                      {item.isLowStock && (
                        <span style={{ display: 'inline-block', fontSize: '10.5px', fontWeight: 800, color: '#dc2626' }}>
                          ⚠️ رصيد منخفض
                        </span>
                      )}
                    </td>

                    {/* Open Balance + Stability */}
                    <td style={{ padding: '10px 6px', textAlign: 'center', minWidth: '145px' }}>
                      {isPackaged ? (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px' }}>
                          <div style={{ fontWeight: 900, fontSize: '13px', color: item.openBalance <= 0 ? '#d97706' : '#0f766e' }}>
                            {item.openBalance} {item.consumptionUnit}
                          </div>
                          <div
                            style={{
                              width: '100px',
                              height: '6px',
                              borderRadius: '999px',
                              backgroundColor: 'var(--border-subtle)',
                              overflow: 'hidden',
                            }}
                          >
                            <div
                              style={{
                                width: `${openPct}%`,
                                height: '100%',
                                backgroundColor:
                                  item.isOpenVialExpired
                                    ? '#dc2626'
                                    : openPct <= 15
                                    ? '#f59e0b'
                                    : '#0f766e',
                              }}
                            />
                          </div>
                          {item.isOpenVialExpired ? (
                            <span style={{ fontSize: '10.5px', fontWeight: 800, color: '#dc2626' }}>
                              ⚠️ انتهى ثبات المفتوح!
                            </span>
                          ) : item.isOpenPackEmpty ? (
                            <span style={{ fontSize: '10.5px', fontWeight: 800, color: '#d97706' }}>
                              بحاجة لفتح عبوة
                            </span>
                          ) : stabDays !== null && item.openBalance > 0 ? (
                            <span style={{ fontSize: '10.5px', fontWeight: 700, color: stabDays <= 3 ? '#d97706' : '#0369a1' }}>
                              ثبات متبقٍ: {stabDays} يوم
                            </span>
                          ) : (
                            <span style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                              إجمالي متاح: {item.totalAvailableUnits}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 700 }}>
                          صرف مباشر ({item.consumptionUnit})
                        </span>
                      )}
                    </td>

                    {/* Linked Tests / Recipes */}
                    <td style={{ padding: '10px 6px', textAlign: 'center' }}>
                      {item.linkedTests && item.linkedTests.length > 0 ? (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', justifyContent: 'center' }}>
                          {item.linkedTests.slice(0, 3).map((lt) => (
                            <span
                              key={lt.id}
                              style={{
                                padding: '2px 8px',
                                borderRadius: '999px',
                                fontSize: '11px',
                                fontWeight: 800,
                                backgroundColor: '#f0fdf4',
                                color: '#15803d',
                                border: '1px solid #bbf7d0',
                              }}
                            >
                              {lt.testCode || lt.testName} ({lt.quantityPerTest})
                            </span>
                          ))}
                          {item.linkedTests.length > 3 && (
                            <span style={{ fontSize: '11px', fontWeight: 800, color: '#0f766e' }}>
                              +{item.linkedTests.length - 3}
                            </span>
                          )}
                        </div>
                      ) : item.catalogCode ? (
                        <span
                          style={{
                            padding: '2px 8px',
                            borderRadius: '999px',
                            fontSize: '11px',
                            fontWeight: 800,
                            backgroundColor: '#f0fdf4',
                            color: '#15803d',
                            border: '1px solid #bbf7d0',
                          }}
                        >
                          #{item.catalogCode}
                        </span>
                      ) : (
                        <span style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>يدوي</span>
                      )}
                    </td>

                    {/* Expiry & Lot */}
                    <td style={{ padding: '10px 6px', textAlign: 'center' }}>
                      <div
                        style={{
                          fontWeight: 800,
                          color: item.isExpired
                            ? '#dc2626'
                            : item.isExpiringSoon
                            ? '#d97706'
                            : 'var(--text-main)',
                        }}
                      >
                        {item.nearestExpiryDate ? formatEnglishDate(item.nearestExpiryDate) : 'مفتوح'}
                      </div>
                      <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 600 }}>
                        {item.lotNumber ? `Lot: ${item.lotNumber}` : ''}
                        {item.expiredLotsCount > 0 && (
                          <span style={{ color: '#dc2626', fontWeight: 800, display: 'block' }}>
                            ⚠️ {item.expiredLotsCount} دفعة منتهية
                          </span>
                        )}
                        {!item.isExpired && item.isExpiringSoon && expDays !== null && (
                          <span style={{ color: '#d97706', fontWeight: 800, display: 'block' }}>
                            متبقٍ {expDays} يوم
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Actions */}
                    <td style={{ padding: '10px 6px', textAlign: 'center' }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap', justifyContent: 'center' }}>
                        <button
                          type="button"
                          onClick={() => setOpeningItem(item)}
                          title="فتح عبوة جديدة وفق FEFO"
                          style={{
                            padding: '4px 9px',
                            borderRadius: '6px',
                            border: '1px solid #0f766e',
                            backgroundColor: 'rgba(15, 118, 110, 0.08)',
                            color: '#0f766e',
                            fontSize: '11px',
                            fontWeight: 800,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '3px',
                          }}
                        >
                          <PackageOpen size={13} />
                          <span>فتح عبوة</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setReceivingItem(item)}
                          title="توريد دفعة جديدة"
                          style={{
                            padding: '4px 8px',
                            borderRadius: '6px',
                            border: '1px solid #0284c7',
                            backgroundColor: 'rgba(2, 132, 199, 0.08)',
                            color: '#0284c7',
                            fontSize: '11px',
                            fontWeight: 800,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '3px',
                          }}
                        >
                          <PackagePlus size={13} />
                          <span>توريد</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setDispensingItem(item)}
                          title="صرف يدوي / تالف / QC"
                          style={{
                            padding: '4px 8px',
                            borderRadius: '6px',
                            border: '1px solid #d97706',
                            backgroundColor: 'rgba(217, 119, 6, 0.08)',
                            color: '#b45309',
                            fontSize: '11px',
                            fontWeight: 800,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '3px',
                          }}
                        >
                          <ArrowUpRight size={13} />
                          <span>صرف</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setEditingItem(item)}
                          title="تعديل بيانات الصنف"
                          aria-label={`تعديل ${item.name}`}
                          style={{
                            padding: '5px',
                            borderRadius: '6px',
                            border: '1px solid var(--border-color)',
                            backgroundColor: 'var(--bg-input)',
                            color: 'var(--text-main)',
                            cursor: 'pointer',
                            display: 'inline-flex',
                          }}
                        >
                          <Edit3 size={13} />
                        </button>

                        {mode === 'FULL' && (
                          <button
                            type="button"
                            onClick={() => {
                              setTxFocusedItemId(item.id);
                              setActiveTab('TRANSACTIONS');
                            }}
                            title="عرض سجل حركات الصنف"
                            aria-label={`سجل حركات ${item.name}`}
                            style={{
                              padding: '5px',
                              borderRadius: '6px',
                              border: '1px solid var(--border-color)',
                              backgroundColor: 'var(--bg-input)',
                              color: '#0f766e',
                              cursor: 'pointer',
                              display: 'inline-flex',
                            }}
                          >
                            <History size={13} />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => setConfirmDeleteItem(item)}
                          title="حذف الصنف"
                          aria-label={`حذف ${item.name}`}
                          style={{
                            padding: '5px',
                            borderRadius: '6px',
                            border: '1px solid rgba(239, 68, 68, 0.3)',
                            backgroundColor: 'rgba(239, 68, 68, 0.06)',
                            color: '#ef4444',
                            cursor: 'pointer',
                            display: 'inline-flex',
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );

  return (
    <div
      dir="rtl"
      style={{
        height: '100%',
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: mode === 'FULL' ? 'var(--bg-primary)' : 'transparent',
        overflow: 'hidden',
        minWidth: 0,
        minHeight: 0,
      }}
    >
      {mode === 'FULL' && (
        <>
          {/* Full Workspace Header */}
          <header
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '12px 16px 6px 16px',
              flexShrink: 0,
              flexWrap: 'wrap',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: '10px',
                  background: 'linear-gradient(135deg, #0f766e 0%, #0d9488 100%)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#ffffff',
                }}
              >
                <Package size={19} />
              </div>
              <div>
                <h1 style={{ margin: 0, fontSize: '16px', fontWeight: 900, color: 'var(--text-main)' }}>
                  إدارة المخزون والكواشف والصرف
                </h1>
                <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600 }}>
                  الخصم التلقائي يتم عند اعتماد النتيجة • ترتيب الدفعات حسب الأقرب انتهاءً (FEFO)
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setShowCreateModal(true)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '8px 16px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#0f766e',
                  color: '#ffffff',
                  fontSize: '13px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  boxShadow: '0 2px 6px rgba(15, 118, 110, 0.25)',
                }}
              >
                <Plus size={16} />
                <span>إضافة كاشف للمخزون</span>
              </button>

              <button
                type="button"
                onClick={() => void loadData(false)}
                title="تحديث البيانات"
                aria-label="تحديث البيانات"
                style={{
                  width: '35px',
                  height: '35px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-card)',
                  color: 'var(--text-muted)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                }}
              >
                <RefreshCw size={15} />
              </button>
            </div>
          </header>

          {/* Compact Alert KPI Strip */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))',
              gap: '8px',
              padding: '6px 16px',
              flexShrink: 0,
            }}
          >
            {[
              {
                label: 'إجمالي الأصناف',
                val: items.length,
                color: '#0f766e',
                onClick: () => {
                  setActiveTab('ITEMS');
                  setStockFilter('ALL');
                },
              },
              {
                label: 'نواقص الرصيد',
                val: alerts.lowStockCount || 0,
                color: (alerts.lowStockCount || 0) > 0 ? '#dc2626' : '#16a34a',
                onClick: () => {
                  setActiveTab('ITEMS');
                  setStockFilter('LOW');
                },
              },
              {
                label: 'بحاجة لفتح عبوة',
                val: alerts.needsOpenPackCount || 0,
                color: (alerts.needsOpenPackCount || 0) > 0 ? '#d97706' : '#16a34a',
                onClick: () => {
                  setActiveTab('ITEMS');
                  setStockFilter('NEEDS_OPEN');
                },
              },
              {
                label: 'قريب الانتهاء',
                val: alerts.expiringSoonCount || 0,
                color: (alerts.expiringSoonCount || 0) > 0 ? '#d97706' : '#16a34a',
                onClick: () => {
                  setActiveTab('ITEMS');
                  setStockFilter('EXPIRING_SOON');
                },
              },
              {
                label: 'منتهي الصلاحية / الثبات',
                val: (alerts.expiredCount || 0) + (alerts.openVialExpiredCount || 0),
                color: (alerts.expiredCount || 0) + (alerts.openVialExpiredCount || 0) > 0 ? '#dc2626' : '#16a34a',
                onClick: () => {
                  setActiveTab('ITEMS');
                  setStockFilter('EXPIRED');
                },
              },
            ].map((kpi) => (
              <button
                key={kpi.label}
                type="button"
                onClick={kpi.onClick}
                style={{
                  padding: '8px 12px',
                  borderRadius: '10px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-card)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  cursor: 'pointer',
                  textAlign: 'right',
                }}
              >
                <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)' }}>
                  {kpi.label}
                </span>
                <strong style={{ fontSize: '16px', fontWeight: 900, color: kpi.color }}>
                  {kpi.val}
                </strong>
              </button>
            ))}
          </div>

          {/* 4 Navigation Tabs */}
          <nav
            aria-label="تبويبات المخزون والكواشف"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '4px 16px 6px 16px',
              flexShrink: 0,
              flexWrap: 'wrap',
            }}
          >
            {[
              { id: 'ITEMS' as const, label: 'المخزون والكواشف', icon: <Package size={14} /> },
              {
                id: 'RECIPES' as const,
                label: `وصفات الصرف للتحاليل (${recipes.length})`,
                icon: <Link2 size={14} />,
              },
              {
                id: 'LOTS' as const,
                label: `الدفعات والصلاحيات FEFO (${lots.length})`,
                icon: <CalendarClock size={14} />,
              },
              {
                id: 'TRANSACTIONS' as const,
                label: 'سجل الحركات والتقارير',
                icon: <History size={14} />,
              },
            ].map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '7px 14px',
                    borderRadius: '9px',
                    fontSize: '12.5px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    border: isActive ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
                    backgroundColor: isActive ? '#0f766e' : 'var(--bg-card)',
                    color: isActive ? '#ffffff' : 'var(--text-main)',
                  }}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>
        </>
      )}

      {/* Active Body */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          padding: mode === 'FULL' ? '4px 16px 14px 16px' : 0,
          overflow: 'hidden',
        }}
      >
        {mode === 'EMBEDDED' || activeTab === 'ITEMS' ? (
          renderItemsPanel()
        ) : activeTab === 'RECIPES' ? (
          <RecipesManagerTab
            items={items}
            tests={catalogTests}
            recipes={recipes}
            currency={currency}
            onSaveRecipe={handleSaveRecipe}
            onDeleteRecipe={handleDeleteRecipe}
          />
        ) : activeTab === 'LOTS' ? (
          <LotsAndExpiryTab
            lots={lots}
            currency={currency}
            onDisposeLot={(l) => setConfirmDisposeLot(l)}
          />
        ) : (
          <TransactionsLogTab
            items={items}
            currency={currency}
            initialItemId={txFocusedItemId}
            refreshSignal={refreshTick}
          />
        )}
      </div>

      {/* Modals */}
      {showCreateModal && (
        <ItemFormModal
          mode="CREATE"
          currency={currency}
          saving={submitting}
          onClose={() => setShowCreateModal(false)}
          onSubmit={handleCreateItem}
        />
      )}

      {editingItem && (
        <ItemFormModal
          mode="EDIT"
          initialItem={editingItem}
          currency={currency}
          saving={submitting}
          onClose={() => setEditingItem(null)}
          onSubmit={handleEditItem}
        />
      )}

      {openingItem && (
        <OpenPackModal
          item={openingItem}
          submitting={submitting}
          onClose={() => setOpeningItem(null)}
          onConfirm={handleConfirmOpenPack}
        />
      )}

      {receivingItem && (
        <ReceiveLotModal
          item={receivingItem}
          currency={currency}
          submitting={submitting}
          onClose={() => setReceivingItem(null)}
          onConfirm={handleConfirmReceiveLot}
        />
      )}

      {dispensingItem && (
        <DispenseModal
          item={dispensingItem}
          submitting={submitting}
          onClose={() => setDispensingItem(null)}
          onConfirm={handleConfirmDispense}
        />
      )}

      {/* Delete Item Confirmation Modal */}
      {confirmDeleteItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="تأكيد حذف الصنف"
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 140,
            padding: '14px',
          }}
        >
          <div
            dir="rtl"
            style={{
              width: '410px',
              maxWidth: '95vw',
              backgroundColor: 'var(--bg-card)',
              borderRadius: '14px',
              border: '1px solid var(--border-color)',
              padding: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#dc2626', fontWeight: 900, fontSize: '15px' }}>
              <AlertTriangle size={19} />
              <span>تأكيد حذف الصنف من المخزون</span>
            </div>
            <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-main)', lineHeight: 1.6 }}>
              هل أنت متأكد من حذف <strong>{confirmDeleteItem.name}</strong>؟ سيؤدي ذلك إلى حذف جميع دفعاته وسجل حركاته ووصفات ربطه بالتحاليل نهائياً.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                onClick={() => setConfirmDeleteItem(null)}
                style={{
                  padding: '8px 16px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirmDeleteItem()}
                style={{
                  padding: '8px 18px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#dc2626',
                  color: '#ffffff',
                  fontWeight: 800,
                  cursor: submitting ? 'wait' : 'pointer',
                }}
              >
                {submitting ? 'جاري الحذف...' : 'نعم، احذف الصنف'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dispose Lot Confirmation Modal */}
      {confirmDisposeLot && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="تأكيد إتلاف الدفعة"
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 140,
            padding: '14px',
          }}
        >
          <div
            dir="rtl"
            style={{
              width: '410px',
              maxWidth: '95vw',
              backgroundColor: 'var(--bg-card)',
              borderRadius: '14px',
              border: '1px solid var(--border-color)',
              padding: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#dc2626', fontWeight: 900, fontSize: '15px' }}>
              <AlertTriangle size={19} />
              <span>تأكيد إتلاف الدفعة</span>
            </div>
            <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-main)', lineHeight: 1.6 }}>
              سيتم تصفير الدفعة <strong>{confirmDisposeLot.lotNumber}</strong> ({confirmDisposeLot.remainingPacks} {confirmDisposeLot.itemUnit || 'عبوة'}) من <strong>{confirmDisposeLot.itemName}</strong> وتوثيقها في سجل الحركات كإتلاف منتهي الصلاحية.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                onClick={() => setConfirmDisposeLot(null)}
                style={{
                  padding: '8px 16px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirmDisposeLot()}
                style={{
                  padding: '8px 18px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#dc2626',
                  color: '#ffffff',
                  fontWeight: 800,
                  cursor: submitting ? 'wait' : 'pointer',
                }}
              >
                {submitting ? 'جاري الإتلاف...' : 'تأكيد الإتلاف'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
