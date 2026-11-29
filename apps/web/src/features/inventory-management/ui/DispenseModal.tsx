'use client';

import React, { useMemo, useState } from 'react';
import { ArrowUpRight, X } from 'lucide-react';
import { formatEnglishDate, toEnglishDigits } from '../../../lib/formatters';
import type { InventoryDispenseReason, InventoryItemRecord } from '../model/types';

export interface DispenseModalProps {
  item: InventoryItemRecord;
  submitting?: boolean;
  onClose: () => void;
  onConfirm: (payload: {
    quantity: number;
    source: 'OPEN' | 'SEALED';
    reason: InventoryDispenseReason;
    lotId?: string;
    notes?: string;
  }) => Promise<void>;
}

const fieldStyle: React.CSSProperties = {
  width: '100%',
  height: '36px',
  padding: '0 10px',
  borderRadius: '8px',
  border: '1px solid var(--border-color)',
  backgroundColor: 'var(--bg-input)',
  color: 'var(--text-main)',
  fontSize: '13px',
  fontWeight: 600,
  boxSizing: 'border-box',
  outline: 'none',
};

const DISPENSE_REASONS: Array<{ id: InventoryDispenseReason; label: string }> = [
  { id: 'QC', label: 'ضبط جودة (QC)' },
  { id: 'CALIBRATION', label: 'معايرة جهاز (Calibration)' },
  { id: 'REPEAT_TEST', label: 'إعادة فحص (Repeat)' },
  { id: 'WASTE', label: 'تالف / هدر' },
  { id: 'MANUAL_OUT', label: 'صرف يدوي' },
  { id: 'ADJUSTMENT', label: 'تسوية جرد' },
];

export default function DispenseModal({
  item,
  submitting = false,
  onClose,
  onConfirm,
}: DispenseModalProps) {
  const isPackaged = item.testsPerPack > 1;
  const [source, setSource] = useState<'OPEN' | 'SEALED'>(
    isPackaged && item.openBalance > 0 ? 'OPEN' : isPackaged ? 'OPEN' : 'SEALED'
  );
  const [reason, setReason] = useState<InventoryDispenseReason>('QC');
  const [quantity, setQuantity] = useState('1');
  const [lotId, setLotId] = useState('');
  const [notes, setNotes] = useState('');
  const [err, setErr] = useState('');

  const activeLots = useMemo(
    () => (item.lots || []).filter((l) => l.status !== 'DISPOSED' && l.remainingPacks > 0),
    [item.lots]
  );

  const unitLabel = source === 'SEALED' ? item.unit : item.consumptionUnit;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    const qty = Number(toEnglishDigits(quantity));
    if (!Number.isFinite(qty) || qty <= 0) {
      setErr('يرجى إدخال كمية صالحة أكبر من صفر');
      return;
    }
    try {
      await onConfirm({
        quantity: qty,
        source,
        reason,
        lotId: source === 'SEALED' && lotId ? lotId : undefined,
        notes: notes.trim() || undefined,
      });
    } catch (error: any) {
      setErr(error?.message || 'تعذر تسجيل الصرف');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="صرف يدوي أو تالف أو ضبط جودة"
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
          width: '470px',
          maxWidth: '95vw',
          backgroundColor: 'var(--bg-card)',
          borderRadius: '14px',
          border: '1px solid var(--border-color)',
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
          boxShadow: '0 20px 45px rgba(0,0,0,0.3)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <ArrowUpRight size={18} color="#d97706" />
            <h3 style={{ margin: 0, fontSize: '15.5px', fontWeight: 900, color: 'var(--text-main)' }}>
              صرف يدوي / تالف / QC — {item.name}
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
            padding: '9px 12px',
            borderRadius: '9px',
            backgroundColor: 'var(--bg-input)',
            border: '1px solid var(--border-color)',
            fontSize: '12.5px',
            display: 'flex',
            justifyContent: 'space-between',
          }}
        >
          <span>المغلق: <strong>{item.quantity} {item.unit}</strong></span>
          <span>المفتوح: <strong>{item.openBalance} {item.consumptionUnit}</strong></span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
          <div>
            <label htmlFor="disp-reason" style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
              سبب الصرف
            </label>
            <select
              id="disp-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value as InventoryDispenseReason)}
              style={fieldStyle}
            >
              {DISPENSE_REASONS.map((r) => (
                <option key={r.id} value={r.id}>{r.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="disp-source" style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
              مصدر السحب
            </label>
            <select
              id="disp-source"
              value={source}
              onChange={(e) => setSource(e.target.value as 'OPEN' | 'SEALED')}
              style={fieldStyle}
            >
              <option value="OPEN">من الرصيد المفتوح ({item.consumptionUnit})</option>
              <option value="SEALED">من العبوات المغلقة ({item.unit})</option>
            </select>
          </div>
        </div>

        {source === 'SEALED' && activeLots.length > 0 && (
          <div>
            <label htmlFor="disp-lot" style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
              الدفعة (اختياري — تلقائياً الأقدم FEFO)
            </label>
            <select
              id="disp-lot"
              value={lotId}
              onChange={(e) => setLotId(e.target.value)}
              style={fieldStyle}
            >
              <option value="">تلقائي (الأقرب انتهاءً — FEFO)</option>
              {activeLots.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.lotNumber} — المتبقي {l.remainingPacks} {item.unit}
                  {l.expiryDate ? ` (${formatEnglishDate(l.expiryDate)})` : ''}
                </option>
              ))}
            </select>
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr', gap: '10px' }}>
          <div>
            <label htmlFor="disp-qty" style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
              الكمية ({unitLabel})
            </label>
            <input
              id="disp-qty"
              type="text"
              dir="ltr"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              style={fieldStyle}
            />
          </div>
          <div>
            <label htmlFor="disp-notes" style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
              ملاحظات
            </label>
            <input
              id="disp-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="مثال: ضبط جودة صباحي لجهاز الكيمياء"
              style={fieldStyle}
            />
          </div>
        </div>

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
            disabled={submitting}
            style={{
              padding: '8px 20px',
              borderRadius: '8px',
              border: 'none',
              backgroundColor: '#d97706',
              color: '#ffffff',
              fontWeight: 800,
              cursor: submitting ? 'wait' : 'pointer',
            }}
          >
            {submitting ? 'جاري التسجيل...' : `تسجيل الصرف (-${quantity || 0} ${unitLabel})`}
          </button>
        </div>
      </form>
    </div>
  );
}
