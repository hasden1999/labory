'use client';

import React, { useMemo, useState } from 'react';
import { FlaskConical, Link2, Plus, Search, Trash2 } from 'lucide-react';
import { toEnglishDigits } from '../../../lib/formatters';
import {
  CATEGORY_LABELS_AR,
  type CatalogTestLite,
  type InventoryItemRecord,
  type TestReagentRecipeItem,
} from '../model/types';

export interface RecipesManagerTabProps {
  items: InventoryItemRecord[];
  tests: CatalogTestLite[];
  recipes: TestReagentRecipeItem[];
  currency: string;
  onSaveRecipe: (payload: {
    testId: string;
    inventoryItemId: string;
    quantityPerTest: number;
    notes?: string;
    syncCostEstimate?: boolean;
  }) => Promise<void>;
  onDeleteRecipe: (recipeId: string) => Promise<void>;
}

export default function RecipesManagerTab({
  items,
  tests,
  recipes,
  currency,
  onSaveRecipe,
  onDeleteRecipe,
}: RecipesManagerTabProps) {
  const [testSearch, setTestSearch] = useState('');
  const [selectedTestId, setSelectedTestId] = useState<string>('');
  const [selectedItemId, setSelectedItemId] = useState<string>('');
  const [qtyPerTest, setQtyPerTest] = useState('1');
  const [syncCostEstimate, setSyncCostEstimate] = useState(true);
  const [saving, setSaving] = useState(false);

  const recipesByTestId = useMemo(() => {
    const map = new Map<string, TestReagentRecipeItem[]>();
    for (const r of recipes) {
      const arr = map.get(r.testId) || [];
      arr.push(r);
      map.set(r.testId, arr);
    }
    return map;
  }, [recipes]);

  const filteredTests = useMemo(() => {
    const q = testSearch.trim().toLowerCase();
    const list = q
      ? tests.filter(
          (t) =>
            t.name.toLowerCase().includes(q) ||
            (t.code || '').toLowerCase().includes(q) ||
            (t.arabicName || '').toLowerCase().includes(q) ||
            (t.category || '').toLowerCase().includes(q)
        )
      : tests;
    return [...list].sort((a, b) => {
      const aCount = recipesByTestId.get(a.id)?.length || 0;
      const bCount = recipesByTestId.get(b.id)?.length || 0;
      if (aCount !== bCount) return bCount - aCount;
      return a.name.localeCompare(b.name, 'en');
    });
  }, [tests, testSearch, recipesByTestId]);

  const activeTest = useMemo(
    () => tests.find((t) => t.id === selectedTestId) || filteredTests[0] || null,
    [tests, selectedTestId, filteredTests]
  );

  const activeTestRecipes = useMemo(
    () => (activeTest ? recipesByTestId.get(activeTest.id) || [] : []),
    [activeTest, recipesByTestId]
  );

  const totalRecipeCost = useMemo(
    () =>
      Math.round(
        activeTestRecipes.reduce((acc, r) => acc + Number(r.lineCost || 0), 0) * 100
      ) / 100,
    [activeTestRecipes]
  );

  const selectedItemObj = useMemo(
    () => items.find((i) => i.id === selectedItemId) || null,
    [items, selectedItemId]
  );

  const handleAddLine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTest || !selectedItemId) return;
    const qty = Number(toEnglishDigits(qtyPerTest));
    if (!Number.isFinite(qty) || qty <= 0) return;
    setSaving(true);
    try {
      await onSaveRecipe({
        testId: activeTest.id,
        inventoryItemId: selectedItemId,
        quantityPerTest: qty,
        syncCostEstimate,
      });
      setSelectedItemId('');
      setQtyPerTest('1');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      dir="rtl"
      style={{
        flex: 1,
        minHeight: 0,
        display: 'grid',
        gridTemplateColumns: '340px 1fr',
        gap: '12px',
        overflow: 'hidden',
      }}
    >
      {/* Right Column: Searchable Catalog Tests */}
      <section
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '12px',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          minHeight: 0,
        }}
      >
        <div style={{ padding: '12px', borderBottom: '1px solid var(--border-subtle)' }}>
          <div style={{ fontSize: '13.5px', fontWeight: 900, marginBottom: '8px', color: 'var(--text-main)' }}>
            اختر التحليل ({tests.length}) — المربوطة أولاً
          </div>
          <div style={{ position: 'relative' }}>
            <Search
              size={14}
              color="var(--text-muted)"
              style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
            />
            <input
              type="text"
              aria-label="بحث في قائمة التحاليل"
              value={testSearch}
              onChange={(e) => setTestSearch(e.target.value)}
              placeholder="بحث باسم أو كود التحليل (مثل GLU أو CBC)..."
              style={{
                width: '100%',
                height: '34px',
                padding: '0 10px 0 30px',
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

        <div style={{ flex: 1, overflowY: 'auto', padding: '6px' }}>
          {filteredTests.slice(0, 150).map((t) => {
            const count = recipesByTestId.get(t.id)?.length || 0;
            const isSelected = activeTest?.id === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSelectedTestId(t.id)}
                style={{
                  width: '100%',
                  textAlign: 'right',
                  padding: '9px 10px',
                  borderRadius: '8px',
                  marginBottom: '4px',
                  border: isSelected ? '1.5px solid #0f766e' : '1px solid transparent',
                  backgroundColor: isSelected ? 'rgba(15, 118, 110, 0.1)' : 'transparent',
                  color: 'var(--text-main)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                }}
              >
                <div style={{ minWidth: 0, overflow: 'hidden' }}>
                  <div
                    style={{
                      fontSize: '12.5px',
                      fontWeight: 800,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {t.name}
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>
                    {t.code ? `#${t.code} • ` : ''}
                    {Number(t.price || 0).toLocaleString('en-US')} {currency}
                  </div>
                </div>
                {count > 0 && (
                  <span
                    style={{
                      padding: '2px 8px',
                      borderRadius: '999px',
                      backgroundColor: '#dcfce7',
                      color: '#15803d',
                      fontSize: '11px',
                      fontWeight: 800,
                      flexShrink: 0,
                    }}
                  >
                    {count} كاشف
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* Left Column: Recipe Editor for Active Test */}
      <section
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '12px',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          minHeight: 0,
          padding: '16px',
          gap: '14px',
        }}
      >
        {!activeTest ? (
          <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
            اختر تحليلاً من القائمة لربطه بالكواشف والمستهلكات
          </div>
        ) : (
          <>
            {/* Active Test Header & Profitability Preview */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '10px',
                paddingBottom: '12px',
                borderBottom: '1px solid var(--border-subtle)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div
                  style={{
                    width: '38px',
                    height: '38px',
                    borderRadius: '10px',
                    backgroundColor: 'rgba(15, 118, 110, 0.12)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#0f766e',
                  }}
                >
                  <FlaskConical size={20} />
                </div>
                <div>
                  <div style={{ fontSize: '15.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                    وصفة صرف التحليل: {activeTest.name} {activeTest.code ? `(${activeTest.code})` : ''}
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600 }}>
                    تُخصم هذه المواد تلقائياً وبشكل دقيق مرة واحدة عند اعتماد نتيجة هذا التحليل.
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <div style={{ padding: '6px 12px', borderRadius: '8px', backgroundColor: 'var(--bg-input)', border: '1px solid var(--border-color)', fontSize: '12px' }}>
                  سعر الفحص: <strong>{Number(activeTest.price || 0).toLocaleString('en-US')} {currency}</strong>
                </div>
                <div style={{ padding: '6px 12px', borderRadius: '8px', backgroundColor: 'rgba(217, 119, 6, 0.08)', border: '1px solid rgba(217, 119, 6, 0.3)', fontSize: '12px', color: '#b45309' }}>
                  تكلفة الكواشف: <strong>{totalRecipeCost.toLocaleString('en-US')} {currency}</strong>
                </div>
                <div style={{ padding: '6px 12px', borderRadius: '8px', backgroundColor: 'rgba(22, 163, 74, 0.08)', border: '1px solid rgba(22, 163, 74, 0.3)', fontSize: '12px', color: '#15803d' }}>
                  صافي الربح التقديري:{' '}
                  <strong>
                    {Math.max(0, Number(activeTest.price || 0) - totalRecipeCost).toLocaleString('en-US')} {currency}
                  </strong>
                </div>
              </div>
            </div>

            {/* Add Ingredient Form */}
            <form
              onSubmit={handleAddLine}
              style={{
                display: 'grid',
                gridTemplateColumns: '1.8fr 140px auto',
                gap: '10px',
                alignItems: 'end',
                padding: '12px',
                borderRadius: '10px',
                backgroundColor: 'var(--bg-input)',
                border: '1px solid var(--border-color)',
              }}
            >
              <div>
                <label htmlFor="recipe-item-select" style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
                  اختر الكاشف أو المستلزم المراد إضافته للوصفة
                </label>
                <select
                  id="recipe-item-select"
                  value={selectedItemId}
                  onChange={(e) => setSelectedItemId(e.target.value)}
                  style={{
                    width: '100%',
                    height: '36px',
                    padding: '0 10px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-card)',
                    color: 'var(--text-main)',
                    fontSize: '12.5px',
                    fontWeight: 700,
                  }}
                >
                  <option value="">-- اختر من المخزون --</option>
                  {items.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.name} ({CATEGORY_LABELS_AR[it.category] || it.category}) — تكلفة {it.consumptionUnit}:{' '}
                      {it.costPerTest.toLocaleString('en-US')} {currency}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="recipe-qty" style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
                  الكمية لكل فحص {selectedItemObj ? `(${selectedItemObj.consumptionUnit})` : ''}
                </label>
                <input
                  id="recipe-qty"
                  type="text"
                  dir="ltr"
                  value={qtyPerTest}
                  onChange={(e) => setQtyPerTest(e.target.value)}
                  style={{
                    width: '100%',
                    height: '36px',
                    padding: '0 10px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-card)',
                    color: 'var(--text-main)',
                    fontWeight: 800,
                    boxSizing: 'border-box',
                  }}
                />
              </div>
              <button
                type="submit"
                disabled={saving || !selectedItemId}
                style={{
                  height: '36px',
                  padding: '0 16px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#0f766e',
                  color: '#ffffff',
                  fontSize: '12.5px',
                  fontWeight: 800,
                  cursor: saving || !selectedItemId ? 'not-allowed' : 'pointer',
                  opacity: !selectedItemId ? 0.5 : 1,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <Plus size={15} />
                <span>إضافة للوصفة</span>
              </button>
              <label
                style={{
                  gridColumn: '1 / -1',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '7px',
                  fontSize: '12px',
                  fontWeight: 700,
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={syncCostEstimate}
                  onChange={(e) => setSyncCostEstimate(e.target.checked)}
                />
                <span>تحديث «التكلفة التقديرية» للتحليل في الكتالوج وتقارير الربحية تلقائياً</span>
              </label>
            </form>

            {/* Current Recipe Lines */}
            <div style={{ flex: 1, overflowY: 'auto' }}>
              {activeTestRecipes.length === 0 ? (
                <div
                  style={{
                    padding: '36px 20px',
                    textAlign: 'center',
                    color: 'var(--text-muted)',
                    fontSize: '13px',
                    border: '1px dashed var(--border-color)',
                    borderRadius: '10px',
                  }}
                >
                  <Link2 size={24} style={{ opacity: 0.4, marginBottom: '6px' }} />
                  <div>لم يتم ربط أي كاشف أو مستلزم بهذا التحليل بعد.</div>
                  <div style={{ fontSize: '11.5px', marginTop: '4px' }}>
                    يمكنك ربط أكثر من مادة لنفس التحليل (مثلاً: كاشف رئيسي + أنبوب سحب + كونترول).
                  </div>
                </div>
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)', fontSize: '12px' }}>
                      <th style={{ textAlign: 'right', padding: '9px 8px' }}>الكاشف / المستلزم</th>
                      <th style={{ textAlign: 'center', padding: '9px 8px' }}>الاستهلاك لكل فحص</th>
                      <th style={{ textAlign: 'center', padding: '9px 8px' }}>الرصيد الحالي</th>
                      <th style={{ textAlign: 'center', padding: '9px 8px' }}>التكلفة للفحص</th>
                      <th style={{ textAlign: 'center', padding: '9px 8px' }}>إزالة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeTestRecipes.map((rec) => (
                      <tr key={rec.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                        <td style={{ padding: '10px 8px', fontWeight: 800 }}>
                          {rec.inventoryItem?.name || rec.inventoryItemId}
                          <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>
                            {CATEGORY_LABELS_AR[rec.inventoryItem?.category || 'REAGENT'] || rec.inventoryItem?.category}
                          </div>
                        </td>
                        <td style={{ padding: '10px 8px', textAlign: 'center', fontWeight: 800, color: '#0f766e' }}>
                          {rec.quantityPerTest} {rec.inventoryItem?.consumptionUnit || 'فحص'}
                        </td>
                        <td style={{ padding: '10px 8px', textAlign: 'center', fontSize: '12px', color: 'var(--text-muted)' }}>
                          {rec.inventoryItem?.quantity ?? 0} {rec.inventoryItem?.unit || 'عبوة'} مغلقة
                          {(rec.inventoryItem?.testsPerPack || 1) > 1 && (
                            <> • {rec.inventoryItem?.openBalance ?? 0} مفتوح</>
                          )}
                        </td>
                        <td style={{ padding: '10px 8px', textAlign: 'center', fontWeight: 800 }}>
                          {Number(rec.lineCost || 0).toLocaleString('en-US')} {currency}
                        </td>
                        <td style={{ padding: '10px 8px', textAlign: 'center' }}>
                          <button
                            type="button"
                            onClick={() => void onDeleteRecipe(rec.id)}
                            title="إزالة من الوصفة"
                            aria-label="إزالة من الوصفة"
                            style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer' }}
                          >
                            <Trash2 size={15} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
