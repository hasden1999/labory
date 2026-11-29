'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Download, History, RefreshCw } from 'lucide-react';
import { downloadArabicCsv } from '../../../lib/csvExport';
import { formatEnglishDate, formatEnglishDateTime } from '../../../lib/formatters';
import { fetchInventoryTransactions } from '../api/inventoryApi';
import {
  REASON_LABELS_AR,
  TX_TYPE_LABELS_AR,
  type InventoryItemRecord,
  type InventoryTransactionItem,
} from '../model/types';

export interface TransactionsLogTabProps {
  items: InventoryItemRecord[];
  currency: string;
  initialItemId?: string;
  refreshSignal?: number;
}

export default function TransactionsLogTab({
  items,
  currency,
  initialItemId = 'ALL',
  refreshSignal = 0,
}: TransactionsLogTabProps) {
  const [itemId, setItemId] = useState(initialItemId || 'ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [reasonFilter, setReasonFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<InventoryTransactionItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (initialItemId) {
      setItemId(initialItemId);
      setPage(1);
    }
  }, [initialItemId]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchInventoryTransactions({
        itemId,
        type: typeFilter,
        reason: reasonFilter,
        search,
        page,
        limit: 40,
      });
      setRows(res.transactions);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } finally {
      setLoading(false);
    }
  }, [itemId, typeFilter, reasonFilter, search, page]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  const handleExportCsv = () => {
    if (rows.length === 0) return;
    const headers = [
      'التاريخ والوقت',
      'الصنف',
      'النوع',
      'السبب',
      'الكمية',
      `تكلفة الوحدة (${currency})`,
      'الموظف',
      'الملاحظات',
    ];
    const csvRows = rows.map((r) => [
      formatEnglishDateTime(r.date),
      r.itemName || r.itemId,
      TX_TYPE_LABELS_AR[r.type] || r.type,
      (r.reason && REASON_LABELS_AR[r.reason]) || r.reason || '—',
      r.quantity,
      Number(r.unitCost || 0),
      r.performedBy || '—',
      r.notes || '',
    ]);
    downloadArabicCsv(
      `حركات_المخزون_${formatEnglishDate(new Date(), 'ISO')}.csv`,
      headers,
      csvRows
    );
  };

  return (
    <section
      dir="rtl"
      style={{
        flex: 1,
        minHeight: 0,
        backgroundColor: 'var(--bg-card)',
        border: '1px solid var(--border-color)',
        borderRadius: '12px',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          padding: '12px 16px',
          borderBottom: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <History size={17} color="#0f766e" />
          <span style={{ fontSize: '14px', fontWeight: 900 }}>سجل الحركات ({total})</span>

          <select
            aria-label="تصفية حسب الصنف"
            value={itemId}
            onChange={(e) => {
              setItemId(e.target.value);
              setPage(1);
            }}
            style={{
              height: '33px',
              padding: '0 8px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-input)',
              color: 'var(--text-main)',
              fontSize: '12px',
              fontWeight: 700,
            }}
          >
            <option value="ALL">جميع الكواشف والمستلزمات</option>
            {items.map((it) => (
              <option key={it.id} value={it.id}>{it.name}</option>
            ))}
          </select>

          <select
            aria-label="تصفية حسب نوع الحركة"
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.target.value);
              setPage(1);
            }}
            style={{
              height: '33px',
              padding: '0 8px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-input)',
              color: 'var(--text-main)',
              fontSize: '12px',
              fontWeight: 700,
            }}
          >
            <option value="ALL">جميع الأنواع</option>
            {Object.entries(TX_TYPE_LABELS_AR).map(([k, lbl]) => (
              <option key={k} value={k}>{lbl}</option>
            ))}
          </select>

          <select
            aria-label="تصفية حسب السبب"
            value={reasonFilter}
            onChange={(e) => {
              setReasonFilter(e.target.value);
              setPage(1);
            }}
            style={{
              height: '33px',
              padding: '0 8px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-input)',
              color: 'var(--text-main)',
              fontSize: '12px',
              fontWeight: 700,
            }}
          >
            <option value="ALL">جميع الأسباب</option>
            {Object.entries(REASON_LABELS_AR).map(([k, lbl]) => (
              <option key={k} value={k}>{lbl}</option>
            ))}
          </select>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <input
            type="text"
            aria-label="بحث في سجل الحركات"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="بحث بالملاحظة أو الصنف..."
            style={{
              width: '200px',
              height: '33px',
              padding: '0 10px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-input)',
              color: 'var(--text-main)',
              fontSize: '12px',
            }}
          />
          <button
            type="button"
            onClick={() => void load()}
            title="تحديث السجل"
            aria-label="تحديث السجل"
            style={{
              height: '33px',
              padding: '0 10px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-input)',
              color: 'var(--text-main)',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
            }}
          >
            <RefreshCw size={14} />
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={rows.length === 0}
            style={{
              height: '33px',
              padding: '0 12px',
              borderRadius: '8px',
              border: '1px solid #0f766e',
              backgroundColor: 'rgba(15, 118, 110, 0.08)',
              color: '#0f766e',
              fontSize: '12px',
              fontWeight: 800,
              cursor: rows.length === 0 ? 'not-allowed' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
            }}
          >
            <Download size={14} />
            <span>تصدير Excel</span>
          </button>
        </div>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: '0 14px' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)', fontSize: '12px' }}>
              <th style={{ textAlign: 'right', padding: '10px 8px' }}>التاريخ</th>
              <th style={{ textAlign: 'right', padding: '10px 8px' }}>الصنف</th>
              <th style={{ textAlign: 'center', padding: '10px 8px' }}>الحركة / السبب</th>
              <th style={{ textAlign: 'center', padding: '10px 8px' }}>الكمية</th>
              <th style={{ textAlign: 'right', padding: '10px 8px' }}>الملاحظات</th>
              <th style={{ textAlign: 'center', padding: '10px 8px' }}>بواسطة</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)' }}>
                  جاري تحميل سجل الحركات...
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)' }}>
                  لا توجد حركات مخزنية مسجلة
                </td>
              </tr>
            ) : (
              rows.map((tx) => {
                const isPositive = tx.type === 'IN' || tx.type === 'REFUND';
                const isOpen = tx.type === 'OPEN_PACK';
                const unitLbl =
                  tx.type === 'IN' || tx.reason === 'EXPIRED_DISPOSAL'
                    ? tx.itemUnit || 'عبوة'
                    : tx.consumptionUnit || 'فحص';
                return (
                  <tr key={tx.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <td style={{ padding: '9px 8px', whiteSpace: 'nowrap', color: 'var(--text-muted)', fontWeight: 600 }} dir="ltr">
                      {formatEnglishDateTime(tx.date)}
                    </td>
                    <td style={{ padding: '9px 8px', fontWeight: 800 }}>
                      {tx.itemName || tx.itemId}
                    </td>
                    <td style={{ padding: '9px 8px', textAlign: 'center' }}>
                      <span
                        style={{
                          padding: '3px 9px',
                          borderRadius: '999px',
                          fontSize: '11px',
                          fontWeight: 800,
                          backgroundColor: isPositive
                            ? '#dcfce7'
                            : isOpen
                            ? '#e0f2fe'
                            : '#fef3c7',
                          color: isPositive ? '#15803d' : isOpen ? '#0369a1' : '#b45309',
                        }}
                      >
                        {(tx.reason && REASON_LABELS_AR[tx.reason]) ||
                          TX_TYPE_LABELS_AR[tx.type] ||
                          tx.type}
                      </span>
                    </td>
                    <td
                      style={{
                        padding: '9px 8px',
                        textAlign: 'center',
                        fontWeight: 900,
                        color: isPositive ? '#15803d' : isOpen ? '#0284c7' : '#dc2626',
                      }}
                    >
                      {isPositive ? '+' : isOpen ? '↻ ' : '-'}
                      {tx.quantity} {unitLbl}
                    </td>
                    <td style={{ padding: '9px 8px', color: 'var(--text-main)' }}>
                      {tx.notes || '—'}
                    </td>
                    <td style={{ padding: '9px 8px', textAlign: 'center', color: 'var(--text-muted)', fontWeight: 600 }}>
                      {tx.performedBy || '—'}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div
          style={{
            padding: '8px 14px',
            borderTop: '1px solid var(--border-subtle)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            fontSize: '12px',
          }}
        >
          <span style={{ color: 'var(--text-muted)', fontWeight: 700 }}>
            صفحة {page} من {totalPages}
          </span>
          <div style={{ display: 'flex', gap: '6px' }}>
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              style={{
                padding: '4px 10px',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                cursor: page <= 1 ? 'not-allowed' : 'pointer',
              }}
            >
              السابق
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              style={{
                padding: '4px 10px',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                cursor: page >= totalPages ? 'not-allowed' : 'pointer',
              }}
            >
              التالي
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
