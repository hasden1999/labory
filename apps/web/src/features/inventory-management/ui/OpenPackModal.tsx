'use client';

import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, PackageOpen, X } from 'lucide-react';
import { formatEnglishDate, toEnglishDigits } from '../../../lib/formatters';
import { daysUntilDate, type InventoryItemRecord } from '../model/types';

export interface OpenPackModalProps {
  item: InventoryItemRecord;
  submitting?: boolean;
  onClose: () => void;
  onConfirm: (payload: {
    lotId?: string;
    packsToOpen: number;
    discardPreviousOpen: boolean;
    notes?: string;
  }) => Promise<void>;
}

export default function OpenPackModal({
  item,
  submitting = false,
  onClose,
  onConfirm,
}: OpenPackModalProps) {
  const validLots = useMemo(
    () =>
      (item.lots || []).filter(
        (l) => l.status !== 'DISPOSED' && l.remainingPacks > 0 && !l.isExpired
      ),
    [item.lots]
  );

  const [selectedLotId, setSelectedLotId] = useState<string>(validLots[0]?.id || '');
  const [packsToOpen, setPacksToOpen] = useState('1');
  const [discardPreviousOpen, setDiscardPreviousOpen] = useState(
    Boolean(item.isOpenVialExpired && item.openBalance > 0)
  );
  const [notes, setNotes] = useState('');
  const [err, setErr] = useState('');

  const parsedPacks = Math.max(1, Math.trunc(Number(toEnglishDigits(packsToOpen)) || 1));
  const addedUnits = Math.round(parsedPacks * (item.testsPerPack || 1) * 1000) / 1000;
  const resultingOpen = discardPreviousOpen
    ? addedUnits
    : Math.round(((item.openBalance || 0) + addedUnits) * 1000) / 1000;

  const stabilityDateStr = useMemo(() => {
    if (!item.openVialDays || item.openVialDays <= 0) return null;
    const d = new Date(Date.now() + item.openVialDays * 86_400_000);
    return formatEnglishDate(d.toISOString());
  }, [item.openVialDays]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await onConfirm({
        lotId: selectedLotId || undefined,
        packsToOpen: parsedPacks,
        discardPreviousOpen,
        notes: notes.trim() || undefined,
      });
    } catch (error: any) {
      setErr(error?.message || 'تعذر فتح العبوة');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="فتح عبوة جديدة"
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.62)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 130,
        padding: '14px',
      }}
    >
      <form
        dir="rtl"
        onSubmit={handleSubmit}
        style={{
          width: '480px',
          maxWidth: '95vw',
          backgroundColor: 'var(--bg-card)',
          borderRadius: '14px',
          border: '1px solid var(--border-color)',
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          gap: '13px',
          boxShadow: '0 20px 45px rgba(0,0,0,0.3)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <PackageOpen size={18} color="#0f766e" />
            <h3 style={{ margin: 0, fontSize: '15.5px', fontWeight: 900, color: 'var(--text-main)' }}>
              فتح عبوة جديدة — {item.name}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
          >
            <X size={18} />
          </button>
        </div>

        {err && (
          <div
            style={{
              padding: '8px 12px',
              borderRadius: '8px',
              backgroundColor: 'rgba(220,38,38,0.1)',
              border: '1px solid rgba(220,38,38,0.35)',
              color: '#dc2626',
              fontSize: '12.5px',
              fontWeight: 700,
            }}
          >
            {err}
          </div>
        )}

        <div
          style={{
            padding: '10px 12px',
            borderRadius: '9px',
            backgroundColor: 'rgba(15, 118, 110, 0.08)',
            border: '1px solid rgba(15, 118, 110, 0.25)',
            fontSize: '12.5px',
            display: 'flex',
            flexDirection: 'column',
            gap: '4px',
          }}
        >
          <div>
            المخزون المغلق المتاح:{' '}
            <strong>
              {item.quantity} {item.unit}
            </strong>{' '}
            ({item.testsPerPack} {item.consumptionUnit} لكل {item.unit})
          </div>
          <div>
            الرصيد المفتوح حالياً:{' '}
            <strong>
              {item.openBalance} {item.consumptionUnit}
            </strong>{' '}
            ➔ سيصبح:{' '}
            <strong style={{ color: '#0f766e' }}>
              {resultingOpen} {item.consumptionUnit}
            </strong>
          </div>
          {stabilityDateStr && (
            <div style={{ color: '#0369a1', fontWeight: 700 }}>
              <CheckCircle2 size={13} style={{ display: 'inline', verticalAlign: 'middle', marginLeft: '4px' }} />
              ينتهي ثبات العبوة المفتوحة بتاريخ: <span dir="ltr">{stabilityDateStr}</span> ({item.openVialDays} يوم)
            </div>
          )}
        </div>

        {validLots.length > 0 ? (
          <div>
            <label htmlFor="open-lot-select" style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
              اختر الدفعة (مرتبة تلقائياً حسب الأقرب انتهاءً — FEFO)
            </label>
            <select
              id="open-lot-select"
              value={selectedLotId}
              onChange={(e) => setSelectedLotId(e.target.value)}
              style={{
                width: '100%',
                height: '38px',
                padding: '0 10px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-main)',
                fontSize: '12.5px',
                fontWeight: 700,
              }}
            >
              {validLots.map((lot, idx) => {
                const days = daysUntilDate(lot.expiryDate);
                return (
                  <option key={lot.id} value={lot.id}>
                    {idx === 0 ? '★ (الأولى بالصرف FEFO) ' : ''}
                    {lot.lotNumber} — المتبقي: {lot.remainingPacks} {item.unit}
                    {lot.expiryDate ? ` — ينتهي ${formatEnglishDate(lot.expiryDate)}${days !== null ? ` (${days} يوم)` : ''}` : ' — بدون تاريخ انتهاء'}
                  </option>
                );
              })}
            </select>
          </div>
        ) : item.quantity <= 0 ? (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: '8px',
              backgroundColor: 'rgba(245, 158, 11, 0.12)',
              border: '1px solid rgba(245, 158, 11, 0.35)',
              color: '#b45309',
              fontSize: '12.5px',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <AlertTriangle size={16} />
            <span>لا توجد عبوات مغلقة صالحة في المخزون لفتحها — يرجى توريد دفعة جديدة أولاً.</span>
          </div>
        ) : null}

        <div style={{ display: 'grid', gridTemplateColumns: '130px 1fr', gap: '10px' }}>
          <div>
            <label htmlFor="open-packs-count" style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
              عدد العبوات للفتح
            </label>
            <input
              id="open-packs-count"
              type="text"
              dir="ltr"
              value={packsToOpen}
              onChange={(e) => setPacksToOpen(e.target.value)}
              style={{
                width: '100%',
                height: '36px',
                padding: '0 10px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-main)',
                fontWeight: 800,
                boxSizing: 'border-box',
              }}
            />
          </div>
          <div>
            <label htmlFor="open-notes" style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
              ملاحظات (اختياري)
            </label>
            <input
              id="open-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="مثال: وُضعت على جهاز الكيمياء"
              style={{
                width: '100%',
                height: '36px',
                padding: '0 10px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-main)',
                fontSize: '12.5px',
                boxSizing: 'border-box',
              }}
            />
          </div>
        </div>

        {item.openBalance > 0 && (
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '9px 10px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: item.isOpenVialExpired ? 'rgba(220,38,38,0.08)' : 'var(--bg-input)',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={discardPreviousOpen}
              onChange={(e) => setDiscardPreviousOpen(e.target.checked)}
            />
            <span>
              إتلاف المتبقي من العبوة المفتوحة السابقة ({item.openBalance} {item.consumptionUnit}) وتسجيله كهدر
              {item.isOpenVialExpired ? ' (موصى به — منتهية الثبات)' : ''}
            </span>
          </label>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
          <button
            type="button"
            onClick={onClose}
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
            type="submit"
            disabled={submitting || (validLots.length === 0 && item.quantity <= 0)}
            style={{
              padding: '8px 20px',
              borderRadius: '8px',
              border: 'none',
              backgroundColor: '#0f766e',
              color: '#ffffff',
              fontWeight: 800,
              cursor: submitting ? 'wait' : 'pointer',
              opacity: validLots.length === 0 && item.quantity <= 0 ? 0.5 : 1,
            }}
          >
            {submitting ? 'جاري الفتح...' : `تأكيد فتح ${parsedPacks} ${item.unit} (+${addedUnits} ${item.consumptionUnit})`}
          </button>
        </div>
      </form>
    </div>
  );
}
