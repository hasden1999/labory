'use client';

import React, { useMemo, useState } from 'react';
import { PackagePlus, X } from 'lucide-react';
import { toEnglishDigits } from '../../../lib/formatters';
import type { InventoryFinanceMode, InventoryItemRecord } from '../model/types';

export interface ReceiveLotModalProps {
  item: InventoryItemRecord;
  currency: string;
  submitting?: boolean;
  onClose: () => void;
  onConfirm: (payload: {
    packs: number;
    lotNumber?: string;
    expiryDate?: string | null;
    costPerPack?: number;
    supplier?: string | null;
    notes?: string | null;
    financeMode: InventoryFinanceMode;
    paymentMethod: string;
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

export default function ReceiveLotModal({
  item,
  currency,
  submitting = false,
  onClose,
  onConfirm,
}: ReceiveLotModalProps) {
  const [packs, setPacks] = useState('1');
  const [lotNumber, setLotNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [costPerPack, setCostPerPack] = useState(
    item.costPerUnit ? String(item.costPerUnit) : ''
  );
  const [supplier, setSupplier] = useState(item.supplier || '');
  const [notes, setNotes] = useState('');
  const [financeMode, setFinanceMode] = useState<InventoryFinanceMode>('NONE');
  const [paymentMethod, setPaymentMethod] = useState('نقداً');
  const [err, setErr] = useState('');

  const parsedPacks = Math.max(0, Number(toEnglishDigits(packs)) || 0);
  const parsedCost = Math.max(0, Number(toEnglishDigits(costPerPack)) || 0);
  const totalAmount = useMemo(
    () => Math.round(parsedPacks * parsedCost * 100) / 100,
    [parsedPacks, parsedCost]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (parsedPacks <= 0) {
      setErr('يرجى إدخال عدد العبوات الواردة (أكبر من صفر)');
      return;
    }
    if (expiryDate) {
      const parsedExp = new Date(`${expiryDate}T23:59:59`);
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      if (Number.isFinite(parsedExp.getTime()) && parsedExp.getTime() < todayStart.getTime()) {
        setErr('لا يمكن توريد دفعة منتهية الصلاحية — يرجى التحقق من تاريخ الانتهاء');
        return;
      }
    }
    try {
      await onConfirm({
        packs: parsedPacks,
        lotNumber: lotNumber.trim() || undefined,
        expiryDate: expiryDate || null,
        costPerPack: parsedCost,
        supplier: supplier.trim() || null,
        notes: notes.trim() || null,
        financeMode,
        paymentMethod,
      });
    } catch (error: any) {
      setErr(error?.message || 'تعذر تسجيل توريد الدفعة');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="توريد دفعة جديدة"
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
          width: '520px',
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
            <PackagePlus size={18} color="#0284c7" />
            <h3 style={{ margin: 0, fontSize: '15.5px', fontWeight: 900, color: 'var(--text-main)' }}>
              توريد دفعة جديدة — {item.name}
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

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
          <div>
            <label htmlFor="recv-packs" style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
              الكمية الواردة ({item.unit}) *
            </label>
            <input
              id="recv-packs"
              type="text"
              dir="ltr"
              value={packs}
              onChange={(e) => setPacks(e.target.value)}
              style={fieldStyle}
            />
          </div>
          <div>
            <label htmlFor="recv-cost" style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
              سعر العبوة ({currency})
            </label>
            <input
              id="recv-cost"
              type="text"
              dir="ltr"
              value={costPerPack}
              onChange={(e) => setCostPerPack(e.target.value)}
              style={fieldStyle}
            />
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
          <div>
            <label htmlFor="recv-lot" style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
              رقم التشغيلة (Lot Number)
            </label>
            <input
              id="recv-lot"
              type="text"
              dir="ltr"
              value={lotNumber}
              onChange={(e) => setLotNumber(e.target.value)}
              placeholder="تلقائي إذا تُرك فارغاً"
              style={fieldStyle}
            />
          </div>
          <div>
            <label htmlFor="recv-expiry" style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
              تاريخ انتهاء الصلاحية
            </label>
            <input
              id="recv-expiry"
              type="date"
              value={expiryDate}
              onChange={(e) => setExpiryDate(e.target.value)}
              style={fieldStyle}
            />
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
          <div>
            <label htmlFor="recv-supplier" style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
              المورد / المكتب العلمي
            </label>
            <input
              id="recv-supplier"
              type="text"
              value={supplier}
              onChange={(e) => setSupplier(e.target.value)}
              placeholder="اسم المورد"
              style={fieldStyle}
            />
          </div>
          <div>
            <label htmlFor="recv-notes" style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
              ملاحظات / رقم القائمة
            </label>
            <input
              id="recv-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="اختياري"
              style={fieldStyle}
            />
          </div>
        </div>

        {/* Flexible optional financial integration */}
        <div
          style={{
            padding: '12px',
            borderRadius: '10px',
            backgroundColor: 'rgba(2, 132, 199, 0.06)',
            border: '1px solid rgba(2, 132, 199, 0.25)',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12.5px', fontWeight: 800 }}>
            <span style={{ color: '#0369a1' }}>الربط المالي (اختياري ومرن)</span>
            <span>
              إجمالي القيمة:{' '}
              <strong style={{ color: '#0f766e' }}>
                {totalAmount.toLocaleString('en-US')} {currency}
              </strong>
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: financeMode === 'EXPENSE' ? '1.4fr 1fr' : '1fr', gap: '10px' }}>
            <select
              aria-label="خيار الترحيل المالي"
              value={financeMode}
              onChange={(e) => setFinanceMode(e.target.value as InventoryFinanceMode)}
              style={fieldStyle}
            >
              <option value="NONE">مخزني فقط — بدون قيد مالي (افتراضي)</option>
              <option value="EXPENSE">ترحيل كمصروف كواشف في الصندوق فوراً</option>
              <option value="SUPPLIER_DEBT">تسجيل كذمة للمورد (شراء آجل)</option>
            </select>
            {financeMode === 'EXPENSE' && (
              <select
                aria-label="طريقة الدفع"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                style={fieldStyle}
              >
                <option value="نقداً">نقداً</option>
                <option value="زين كاش">زين كاش</option>
                <option value="تحويل">تحويل</option>
                <option value="بطاقة">بطاقة</option>
              </select>
            )}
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
              backgroundColor: '#0284c7',
              color: '#ffffff',
              fontWeight: 800,
              cursor: submitting ? 'wait' : 'pointer',
            }}
          >
            {submitting ? 'جاري التوريد...' : `تأكيد توريد +${parsedPacks} ${item.unit}`}
          </button>
        </div>
      </form>
    </div>
  );
}
