'use client';

import React, { useMemo, useState } from 'react';
import { Package, X } from 'lucide-react';
import { toEnglishDigits } from '../../../lib/formatters';
import {
  CATEGORY_LABELS_AR,
  type InventoryCategory,
  type InventoryFinanceMode,
  type InventoryItemRecord,
} from '../model/types';

export interface ItemFormModalProps {
  mode: 'CREATE' | 'EDIT';
  initialItem?: InventoryItemRecord | null;
  currency: string;
  saving?: boolean;
  onClose: () => void;
  onSubmit: (payload: Record<string, any>) => Promise<void>;
}

const inputStyle: React.CSSProperties = {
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

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: '12px',
  fontWeight: 800,
  color: 'var(--text-main)',
  marginBottom: '4px',
};

export default function ItemFormModal({
  mode,
  initialItem,
  currency,
  saving = false,
  onClose,
  onSubmit,
}: ItemFormModalProps) {
  const isEdit = mode === 'EDIT' && Boolean(initialItem);

  const [name, setName] = useState(initialItem?.name || '');
  const [category, setCategory] = useState<InventoryCategory>(
    ((initialItem?.category as InventoryCategory) || 'REAGENT')
  );
  const [unit, setUnit] = useState(initialItem?.unit || 'عبوة');
  const [testsPerPack, setTestsPerPack] = useState(
    String(initialItem?.testsPerPack ?? (category === 'CONSUMABLE' ? 1 : 100))
  );
  const [consumptionUnit, setConsumptionUnit] = useState(
    initialItem?.consumptionUnit || 'فحص'
  );
  const [quantity, setQuantity] = useState(
    isEdit ? String(initialItem?.quantity ?? 0) : '1'
  );
  const [openBalance, setOpenBalance] = useState(
    isEdit ? String(initialItem?.openBalance ?? 0) : '0'
  );
  const [reorderThreshold, setReorderThreshold] = useState(
    String(initialItem?.reorderThreshold ?? 2)
  );
  const [costPerUnit, setCostPerUnit] = useState(
    initialItem?.costPerUnit ? String(initialItem.costPerUnit) : ''
  );
  const [openVialDays, setOpenVialDays] = useState(
    initialItem?.openVialDays ? String(initialItem.openVialDays) : ''
  );
  const [alertThresholdDays, setAlertThresholdDays] = useState(
    String(initialItem?.alertThresholdDays ?? 30)
  );
  const [storageCondition, setStorageCondition] = useState(
    initialItem?.storageCondition || '2-8°C'
  );
  const [supplier, setSupplier] = useState(initialItem?.supplier || '');
  const [lotNumber, setLotNumber] = useState(initialItem?.lotNumber || '');
  const [expiryDate, setExpiryDate] = useState(
    initialItem?.expiryDate ? initialItem.expiryDate.slice(0, 10) : ''
  );
  const [catalogCode, setCatalogCode] = useState(initialItem?.catalogCode || '');
  const [autoOpenPack, setAutoOpenPack] = useState(Boolean(initialItem?.autoOpenPack));
  const [openFirstPack, setOpenFirstPack] = useState(false);
  const [financeMode, setFinanceMode] = useState<InventoryFinanceMode>('NONE');
  const [paymentMethod, setPaymentMethod] = useState('نقداً');
  const [errorMsg, setErrorMsg] = useState('');

  const parsedPacks = Math.max(0, Number(toEnglishDigits(quantity)) || 0);
  const parsedTpp = Math.max(0.0001, Number(toEnglishDigits(testsPerPack)) || 1);
  const parsedCost = Math.max(0, Number(toEnglishDigits(costPerUnit)) || 0);

  const previewCostPerTest = useMemo(
    () => (parsedTpp > 0 ? Math.round((parsedCost / parsedTpp) * 100) / 100 : parsedCost),
    [parsedCost, parsedTpp]
  );
  const previewTotalCost = useMemo(
    () => Math.round(parsedPacks * parsedCost * 100) / 100,
    [parsedPacks, parsedCost]
  );

  const handleCategoryChange = (nextCat: InventoryCategory) => {
    setCategory(nextCat);
    if (!isEdit) {
      if (nextCat === 'CONSUMABLE') {
        setUnit('قطعة');
        setTestsPerPack('1');
        setConsumptionUnit('قطعة');
        setStorageCondition('15-25°C');
      } else {
        if (unit === 'قطعة') setUnit('عبوة');
        if (testsPerPack === '1') setTestsPerPack('100');
        setConsumptionUnit('فحص');
        setStorageCondition('2-8°C');
      }
    }
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!name.trim()) {
      setErrorMsg('يرجى إدخال اسم الكاشف أو المادة');
      return;
    }
    const payload: Record<string, any> = {
      name: name.trim(),
      category,
      unit: unit.trim() || 'عبوة',
      testsPerPack: parsedTpp,
      consumptionUnit: consumptionUnit.trim() || 'فحص',
      reorderThreshold: Math.max(0, Number(toEnglishDigits(reorderThreshold)) || 0),
      costPerUnit: parsedCost,
      openVialDays: openVialDays.trim() ? Math.max(1, Math.trunc(Number(toEnglishDigits(openVialDays)))) : null,
      alertThresholdDays: Math.max(1, Math.trunc(Number(toEnglishDigits(alertThresholdDays)) || 30)),
      storageCondition,
      supplier: supplier.trim() || null,
      lotNumber: lotNumber.trim() || undefined,
      expiryDate: expiryDate || null,
      catalogCode: catalogCode.trim() || null,
      autoOpenPack,
    };

    if (isEdit) {
      payload.openBalance = Math.max(0, Number(toEnglishDigits(openBalance)) || 0);
    } else {
      payload.quantity = parsedPacks;
      payload.openFirstPack = openFirstPack && parsedPacks >= 1 && parsedTpp > 1;
      payload.financeMode = financeMode;
      payload.paymentMethod = paymentMethod;
    }

    try {
      await onSubmit(payload);
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذر حفظ بيانات الصنف');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEdit ? 'تعديل بيانات الكاشف' : 'إضافة كاشف أو مستلزم للمخزون'}
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.62)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 120,
        padding: '14px',
      }}
    >
      <form
        dir="rtl"
        onSubmit={handleFormSubmit}
        style={{
          width: '660px',
          maxWidth: '96vw',
          maxHeight: '92vh',
          overflowY: 'auto',
          backgroundColor: 'var(--bg-card)',
          borderRadius: '14px',
          border: '1px solid var(--border-color)',
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          gap: '13px',
          boxShadow: '0 20px 50px rgba(0,0,0,0.3)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Package size={18} color="#0f766e" />
            <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 900, color: 'var(--text-main)' }}>
              {isEdit ? `تعديل الصنف: ${initialItem?.name}` : 'إضافة كاشف أو مستلزم للمخزون'}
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

        {errorMsg && (
          <div
            style={{
              padding: '8px 12px',
              borderRadius: '8px',
              backgroundColor: 'rgba(220, 38, 38, 0.1)',
              border: '1px solid rgba(220, 38, 38, 0.35)',
              color: '#dc2626',
              fontSize: '12.5px',
              fontWeight: 700,
            }}
          >
            {errorMsg}
          </div>
        )}

        {/* Basic info */}
        <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: '10px' }}>
          <div>
            <label htmlFor="inv-item-name" style={labelStyle}>اسم الكاشف / المادة *</label>
            <input
              id="inv-item-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="مثال: Glucose Reagent Kit أو أنبوب EDTA"
              style={inputStyle}
            />
          </div>
          <div>
            <label htmlFor="inv-item-category" style={labelStyle}>التصنيف</label>
            <select
              id="inv-item-category"
              value={category}
              onChange={(e) => handleCategoryChange(e.target.value as InventoryCategory)}
              style={inputStyle}
            >
              {Object.entries(CATEGORY_LABELS_AR).map(([k, lbl]) => (
                <option key={k} value={k}>{lbl}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Pack & Consumption model */}
        <div
          style={{
            padding: '12px',
            borderRadius: '10px',
            backgroundColor: 'rgba(15, 118, 110, 0.06)',
            border: '1px solid rgba(15, 118, 110, 0.25)',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          <div style={{ fontSize: '12px', fontWeight: 900, color: '#0f766e' }}>
            نظام العبوات والفحوصات (فصل المخزن المغلق عن الرصيد المفتوح)
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px' }}>
            <div>
              <label htmlFor="inv-unit" style={labelStyle}>وحدة العبوة المغلقة</label>
              <input
                id="inv-unit"
                type="text"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                placeholder="عبوة / علبة / قطعة"
                style={inputStyle}
              />
            </div>
            <div>
              <label htmlFor="inv-tests-per-pack" style={labelStyle}>عدد الفحوصات في العبوة</label>
              <input
                id="inv-tests-per-pack"
                type="text"
                dir="ltr"
                value={testsPerPack}
                onChange={(e) => setTestsPerPack(e.target.value)}
                placeholder="100"
                style={inputStyle}
              />
            </div>
            <div>
              <label htmlFor="inv-cons-unit" style={labelStyle}>وحدة الصرف لكل فحص</label>
              <input
                id="inv-cons-unit"
                type="text"
                value={consumptionUnit}
                onChange={(e) => setConsumptionUnit(e.target.value)}
                placeholder="فحص / مل / شريط / أنبوب"
                style={inputStyle}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px' }}>
            {!isEdit ? (
              <div>
                <label htmlFor="inv-qty" style={labelStyle}>عدد العبوات الافتتاحية</label>
                <input
                  id="inv-qty"
                  type="text"
                  dir="ltr"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  placeholder="3"
                  style={inputStyle}
                />
              </div>
            ) : (
              <div>
                <label htmlFor="inv-open-bal" style={labelStyle}>الرصيد المفتوح حالياً ({consumptionUnit})</label>
                <input
                  id="inv-open-bal"
                  type="text"
                  dir="ltr"
                  value={openBalance}
                  onChange={(e) => setOpenBalance(e.target.value)}
                  style={inputStyle}
                />
              </div>
            )}
            <div>
              <label htmlFor="inv-cost" style={labelStyle}>سعر العبوة ({currency})</label>
              <input
                id="inv-cost"
                type="text"
                dir="ltr"
                value={costPerUnit}
                onChange={(e) => setCostPerUnit(e.target.value)}
                placeholder="25000"
                style={inputStyle}
              />
            </div>
            <div>
              <label htmlFor="inv-reorder" style={labelStyle}>حد إعادة الطلب (عبوات)</label>
              <input
                id="inv-reorder"
                type="text"
                dir="ltr"
                value={reorderThreshold}
                onChange={(e) => setReorderThreshold(e.target.value)}
                placeholder="2"
                style={inputStyle}
              />
            </div>
          </div>

          <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', display: 'flex', gap: '14px', flexWrap: 'wrap' }}>
            <span>
              تكلفة الـ {consumptionUnit} الواحد:{' '}
              <strong style={{ color: '#0f766e' }}>
                {previewCostPerTest.toLocaleString('en-US')} {currency}
              </strong>
            </span>
            {!isEdit && (
              <span>
                إجمالي الرصيد المتاح:{' '}
                <strong style={{ color: 'var(--text-main)' }}>
                  {(parsedPacks * parsedTpp).toLocaleString('en-US')} {consumptionUnit}
                </strong>
              </span>
            )}
          </div>
        </div>

        {/* Lot, expiry, stability & storage */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px' }}>
          <div>
            <label htmlFor="inv-lot" style={labelStyle}>رقم التشغيلة (Lot)</label>
            <input
              id="inv-lot"
              type="text"
              dir="ltr"
              value={lotNumber}
              onChange={(e) => setLotNumber(e.target.value)}
              placeholder="مثال: LOT-2026A"
              style={inputStyle}
            />
          </div>
          <div>
            <label htmlFor="inv-expiry" style={labelStyle}>تاريخ الصلاحية</label>
            <input
              id="inv-expiry"
              type="date"
              value={expiryDate}
              onChange={(e) => setExpiryDate(e.target.value)}
              style={inputStyle}
            />
          </div>
          <div>
            <label htmlFor="inv-openvial" style={labelStyle}>ثبات بعد الفتح (أيام)</label>
            <input
              id="inv-openvial"
              type="text"
              dir="ltr"
              value={openVialDays}
              onChange={(e) => setOpenVialDays(e.target.value)}
              placeholder="مثال: 30"
              style={inputStyle}
            />
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '10px' }}>
          <div>
            <label htmlFor="inv-storage" style={labelStyle}>درجة الحفظ</label>
            <select
              id="inv-storage"
              value={storageCondition}
              onChange={(e) => setStorageCondition(e.target.value)}
              style={inputStyle}
            >
              <option value="2-8°C">ثلاجة (2-8°C)</option>
              <option value="15-25°C">غرفة (15-25°C)</option>
              <option value="-20°C">تجميد (-20°C)</option>
            </select>
          </div>
          <div>
            <label htmlFor="inv-alert-days" style={labelStyle}>تنبيه قبل الانتهاء (يوم)</label>
            <input
              id="inv-alert-days"
              type="text"
              dir="ltr"
              value={alertThresholdDays}
              onChange={(e) => setAlertThresholdDays(e.target.value)}
              style={inputStyle}
            />
          </div>
          <div>
            <label htmlFor="inv-supplier" style={labelStyle}>المورد / الشركة</label>
            <input
              id="inv-supplier"
              type="text"
              value={supplier}
              onChange={(e) => setSupplier(e.target.value)}
              placeholder="اختياري"
              style={inputStyle}
            />
          </div>
          <div>
            <label htmlFor="inv-code" style={labelStyle}>كود تحليل سريع (اختياري)</label>
            <input
              id="inv-code"
              type="text"
              dir="ltr"
              value={catalogCode}
              onChange={(e) => setCatalogCode(e.target.value)}
              placeholder="GLU / CBC"
              style={inputStyle}
            />
          </div>
        </div>

        {/* Operational preferences */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px 12px', borderRadius: '9px', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-input)' }}>
          {!isEdit && parsedPacks >= 1 && parsedTpp > 1 && (
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={openFirstPack}
                onChange={(e) => setOpenFirstPack(e.target.checked)}
              />
              <span>فتح العبوة الأولى فوراً وتجهيز ({parsedTpp} {consumptionUnit}) على الجهاز</span>
            </label>
          )}
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={autoOpenPack}
              onChange={(e) => setAutoOpenPack(e.target.checked)}
            />
            <span>فتح عبوة مغلقة تلقائياً عند نفاد المفتوح (افتراضياً: تنبيه لطيف للفني فقط مع استمرار العمل)</span>
          </label>
        </div>

        {/* Optional financial posting on initial stock creation */}
        {!isEdit && previewTotalCost > 0 && (
          <div style={{ padding: '10px 12px', borderRadius: '9px', border: '1px solid var(--border-color)', display: 'grid', gridTemplateColumns: financeMode === 'EXPENSE' ? '1.4fr 1fr' : '1fr', gap: '10px' }}>
            <div>
              <label htmlFor="inv-fin-mode" style={labelStyle}>
                الترحيل المالي للرصيد الافتتاحي ({previewTotalCost.toLocaleString('en-US')} {currency})
              </label>
              <select
                id="inv-fin-mode"
                value={financeMode}
                onChange={(e) => setFinanceMode(e.target.value as InventoryFinanceMode)}
                style={inputStyle}
              >
                <option value="NONE">مخزني فقط — بدون قيد مالي (افتراضي)</option>
                <option value="EXPENSE">ترحيل كمصروف كواشف في الصندوق</option>
                <option value="SUPPLIER_DEBT">تسجيل كذمة للمورد (شراء آجل)</option>
              </select>
            </div>
            {financeMode === 'EXPENSE' && (
              <div>
                <label htmlFor="inv-pay-method" style={labelStyle}>طريقة الدفع</label>
                <select
                  id="inv-pay-method"
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  style={inputStyle}
                >
                  <option value="نقداً">نقداً</option>
                  <option value="زين كاش">زين كاش</option>
                  <option value="تحويل">تحويل</option>
                  <option value="بطاقة">بطاقة</option>
                </select>
              </div>
            )}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '8px 18px',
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
            disabled={saving}
            style={{
              padding: '8px 22px',
              borderRadius: '8px',
              border: 'none',
              backgroundColor: '#0f766e',
              color: '#ffffff',
              fontWeight: 800,
              cursor: saving ? 'wait' : 'pointer',
            }}
          >
            {saving ? 'جاري الحفظ...' : isEdit ? 'حفظ التعديلات' : 'حفظ في المخزون'}
          </button>
        </div>
      </form>
    </div>
  );
}
