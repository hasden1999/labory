'use client';

import React, { useMemo, useState } from 'react';
import { AlertTriangle, CalendarClock, Trash2 } from 'lucide-react';
import { formatEnglishDate } from '../../../lib/formatters';
import { daysUntilDate, type InventoryLotItem } from '../model/types';

export interface LotsAndExpiryTabProps {
  lots: InventoryLotItem[];
  currency: string;
  onDisposeLot: (lot: InventoryLotItem) => void;
}

export default function LotsAndExpiryTab({
  lots,
  currency,
  onDisposeLot,
}: LotsAndExpiryTabProps) {
  const [filter, setFilter] = useState<'ALL' | 'EXPIRED' | 'EXPIRING_SOON' | 'VALID'>('ALL');
  const [search, setSearch] = useState('');

  const filteredLots = useMemo(() => {
    const q = search.trim().toLowerCase();
    const nowMs = Date.now();
    return lots.filter((l) => {
      if (filter !== 'ALL') {
        if (l.status === 'DISPOSED' || l.remainingPacks <= 0) return false;
        if (filter === 'EXPIRED' && !l.isExpired) return false;
        if (filter === 'EXPIRING_SOON') {
          if (l.isExpired || !l.expiryDate) return false;
          const ms = Date.parse(l.expiryDate);
          const thr = (l.alertThresholdDays || 30) * 86_400_000;
          if (!Number.isFinite(ms) || ms > nowMs + thr) return false;
        }
        if (filter === 'VALID' && l.isExpired) return false;
      }
      if (!q) return true;
      return (
        (l.itemName || '').toLowerCase().includes(q) ||
        (l.lotNumber || '').toLowerCase().includes(q) ||
        (l.supplier || '').toLowerCase().includes(q)
      );
    });
  }, [lots, filter, search]);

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
          gap: '10px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <CalendarClock size={17} color="#0f766e" />
          <span style={{ fontSize: '14px', fontWeight: 900, marginLeft: '6px' }}>
            الدفعات وتواريخ الصلاحية (مرتبة حسب الأقرب انتهاءً — FEFO)
          </span>
          {[
            { id: 'ALL', label: 'الكل' },
            { id: 'EXPIRED', label: 'منتهية الصلاحية' },
            { id: 'EXPIRING_SOON', label: 'قريبة الانتهاء' },
            { id: 'VALID', label: 'صالحة ونشطة' },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id as any)}
              style={{
                padding: '5px 12px',
                borderRadius: '999px',
                fontSize: '12px',
                fontWeight: 800,
                cursor: 'pointer',
                border: filter === f.id ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
                backgroundColor: filter === f.id ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-input)',
                color: filter === f.id ? '#0f766e' : 'var(--text-muted)',
              }}
            >
              {f.label}
            </button>
          ))}
        </div>

        <input
          type="text"
          aria-label="بحث في الدفعات"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="بحث باسم الكاشف أو رقم اللوط أو المورد..."
          style={{
            width: '260px',
            height: '34px',
            padding: '0 10px',
            borderRadius: '8px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-input)',
            color: 'var(--text-main)',
            fontSize: '12.5px',
          }}
        />
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: '0 14px' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)', fontSize: '12px' }}>
              <th style={{ textAlign: 'right', padding: '10px 8px' }}>الصنف</th>
              <th style={{ textAlign: 'center', padding: '10px 8px' }}>رقم التشغيلة (Lot)</th>
              <th style={{ textAlign: 'center', padding: '10px 8px' }}>المتبقي / الأولي</th>
              <th style={{ textAlign: 'center', padding: '10px 8px' }}>تاريخ الانتهاء</th>
              <th style={{ textAlign: 'center', padding: '10px 8px' }}>الحالة</th>
              <th style={{ textAlign: 'center', padding: '10px 8px' }}>التكلفة / المورد</th>
              <th style={{ textAlign: 'center', padding: '10px 8px' }}>إجراء</th>
            </tr>
          </thead>
          <tbody>
            {filteredLots.length === 0 ? (
              <tr>
                <td colSpan={7} style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
                  لا توجد دفعات مطابقة للفلتر المحدد
                </td>
              </tr>
            ) : (
              filteredLots.map((lot) => {
                const days = daysUntilDate(lot.expiryDate);
                const isSoon =
                  !lot.isExpired &&
                  days !== null &&
                  days <= (lot.alertThresholdDays || 30) &&
                  lot.remainingPacks > 0;
                const badge =
                  lot.status === 'DISPOSED'
                    ? { bg: '#f1f5f9', color: '#64748b', text: 'تم إتلافها' }
                    : lot.remainingPacks <= 0
                    ? { bg: '#f1f5f9', color: '#64748b', text: 'نفدت بالكامل' }
                    : lot.isExpired
                    ? { bg: '#fee2e2', color: '#dc2626', text: 'منتهية الصلاحية' }
                    : isSoon
                    ? { bg: '#fef3c7', color: '#b45309', text: `تنتهي خلال ${days} يوم` }
                    : { bg: '#dcfce7', color: '#15803d', text: 'صالحة' };

                return (
                  <tr key={lot.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <td style={{ padding: '10px 8px', fontWeight: 800 }}>
                      {lot.itemName || lot.itemId}
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>
                        تاريخ الاستلام: {lot.receivedDate ? formatEnglishDate(lot.receivedDate) : '—'}
                      </div>
                    </td>
                    <td style={{ padding: '10px 8px', textAlign: 'center', fontWeight: 800 }} dir="ltr">
                      {lot.lotNumber}
                    </td>
                    <td style={{ padding: '10px 8px', textAlign: 'center', fontWeight: 800 }}>
                      {lot.remainingPacks} / {lot.initialPacks} {lot.itemUnit || 'عبوة'}
                    </td>
                    <td style={{ padding: '10px 8px', textAlign: 'center', fontWeight: 700 }}>
                      {lot.expiryDate ? formatEnglishDate(lot.expiryDate) : 'مفتوح'}
                    </td>
                    <td style={{ padding: '10px 8px', textAlign: 'center' }}>
                      <span
                        style={{
                          padding: '3px 10px',
                          borderRadius: '999px',
                          backgroundColor: badge.bg,
                          color: badge.color,
                          fontSize: '11.5px',
                          fontWeight: 800,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        {lot.isExpired && lot.remainingPacks > 0 && <AlertTriangle size={12} />}
                        {badge.text}
                      </span>
                    </td>
                    <td style={{ padding: '10px 8px', textAlign: 'center', fontSize: '12px', color: 'var(--text-muted)' }}>
                      <div>{Number(lot.costPerPack || 0).toLocaleString('en-US')} {currency}</div>
                      <div>{lot.supplier || '—'}</div>
                    </td>
                    <td style={{ padding: '10px 8px', textAlign: 'center' }}>
                      {lot.status !== 'DISPOSED' && lot.remainingPacks > 0 ? (
                        <button
                          type="button"
                          onClick={() => onDisposeLot(lot)}
                          style={{
                            padding: '5px 10px',
                            borderRadius: '6px',
                            border: '1px solid rgba(220,38,38,0.35)',
                            backgroundColor: 'rgba(220,38,38,0.08)',
                            color: '#dc2626',
                            fontSize: '11.5px',
                            fontWeight: 800,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          <Trash2 size={13} />
                          <span>إتلاف</span>
                        </button>
                      ) : (
                        <span style={{ color: 'var(--text-muted)', fontSize: '11.5px' }}>—</span>
                      )}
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
}
