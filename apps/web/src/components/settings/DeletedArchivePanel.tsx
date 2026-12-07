'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ArchiveRestore, RefreshCw, Trash2 } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { formatEnglishDateTime } from '../../lib/formatters';
import { useToast } from '../Toast';

type ArchiveCategory = 'PATIENTS' | 'SAMPLES' | 'DOCTORS' | 'INVENTORY' | 'STAFF' | 'DEVICES';

interface DeletedArchivePayload {
  counts: {
    patients: number;
    samples: number;
    inventory: number;
    doctors: number;
    staff: number;
    devices: number;
    total: number;
  };
  items: {
    patients: Array<{
      id: string;
      name: string;
      phone: string | null;
      gender: string;
      age: number | null;
      sampleCount: number;
      deletedAt: string | null;
    }>;
    samples: Array<{
      id: string;
      sampleNumber: number;
      patientId: string;
      patientName: string;
      patientIsDeleted: boolean;
      status: string;
      priceTotal: number;
      paidAmount: number;
      deletedAt: string | null;
    }>;
    inventory: Array<{
      id: string;
      name: string;
      category: string | null;
      quantity: number;
      unit: string;
      lotCount: number;
      transactionCount: number;
    }>;
    doctors: Array<{
      id: string;
      name: string;
      specialty: string | null;
      phone: string | null;
      commissionPercent: number;
      sampleCount: number;
    }>;
    staff: Array<{
      id: string;
      name: string;
      username: string;
      role: string;
      phone: string | null;
    }>;
    devices: Array<{
      id: string;
      name: string;
      brand: string;
      model: string;
      protocol: string;
      mappingCount: number;
    }>;
  };
}

export default function DeletedArchivePanel() {
  const { showToast } = useToast();
  const [data, setData] = useState<DeletedArchivePayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [activeCat, setActiveCat] = useState<ArchiveCategory>('SAMPLES');
  const [restoringKey, setRestoringKey] = useState<string | null>(null);

  const loadArchive = useCallback(async () => {
    setLoading(true);
    setForbidden(false);
    try {
      const json = await apiRequest<DeletedArchivePayload>('/archive/deleted', 'GET', undefined, {
        forceRevalidate: true,
      });
      setData(json);
    } catch (err: any) {
      const status = Number(err?.status || err?.statusCode || 0);
      if (status === 401 || status === 403) {
        setForbidden(true);
        return;
      }
      showToast(err?.message || 'تعذر تحميل سلة المحذوفات', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadArchive();
  }, [loadArchive]);

  const handleRestore = async (
    entityType: 'PATIENT' | 'SAMPLE' | 'INVENTORY' | 'DOCTOR' | 'STAFF' | 'DEVICE',
    id: string,
    label: string
  ) => {
    const key = `${entityType}:${id}`;
    setRestoringKey(key);
    try {
      const json = await apiRequest<{ restored?: boolean; message?: string }>(
        '/archive/restore',
        'POST',
        { entityType, id, restoreSamples: true }
      );
      showToast(json?.message || `تمت استعادة ${label} بنجاح`, 'success');
      await loadArchive();
    } catch (err: any) {
      showToast(err?.message || 'فشل الاستعادة من سلة المحذوفات', 'error');
    } finally {
      setRestoringKey(null);
    }
  };

  if (forbidden) {
    return null;
  }

  const counts = data?.counts || {
    patients: 0,
    samples: 0,
    inventory: 0,
    doctors: 0,
    staff: 0,
    devices: 0,
    total: 0,
  };

  const tabs: Array<{ id: ArchiveCategory; label: string; count: number }> = [
    { id: 'SAMPLES', label: 'العينات', count: counts.samples },
    { id: 'PATIENTS', label: 'المرضى', count: counts.patients },
    { id: 'DOCTORS', label: 'الأطباء', count: counts.doctors },
    { id: 'INVENTORY', label: 'المخزون', count: counts.inventory },
    { id: 'STAFF', label: 'الموظفون', count: counts.staff },
    { id: 'DEVICES', label: 'الأجهزة', count: counts.devices },
  ];

  const renderRow = (
    key: string,
    title: string,
    subtitle: string,
    entityType: 'PATIENT' | 'SAMPLE' | 'INVENTORY' | 'DOCTOR' | 'STAFF' | 'DEVICE',
    id: string
  ) => {
    const isBusy = restoringKey === `${entityType}:${id}`;
    return (
      <div
        key={key}
        style={{
          padding: '9px 12px',
          borderRadius: '8px',
          border: '1px solid var(--border-subtle)',
          backgroundColor: 'var(--bg-input)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--text-main)' }}>
            {title}
          </div>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600, marginTop: '2px' }}>
            {subtitle}
          </div>
        </div>
        <button
          type="button"
          onClick={() => handleRestore(entityType, id, title)}
          disabled={Boolean(restoringKey)}
          style={{
            padding: '5px 11px',
            borderRadius: '6px',
            border: '1px solid #0f766e',
            backgroundColor: 'rgba(15, 118, 110, 0.1)',
            color: '#0f766e',
            fontSize: '11.5px',
            fontWeight: 800,
            cursor: restoringKey ? 'wait' : 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '5px',
            flexShrink: 0,
          }}
        >
          <ArchiveRestore size={13} />
          <span>{isBusy ? 'جاري الاستعادة...' : 'استعادة'}</span>
        </button>
      </div>
    );
  };

  return (
    <div
      style={{
        backgroundColor: 'var(--bg-card)',
        border: '1px solid var(--border-color)',
        borderRadius: '12px',
        padding: '18px',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Trash2 size={17} color="#b45309" />
          <span style={{ fontSize: '14.5px', fontWeight: 900 }}>
            سلة المحذوفات والاستعادة الفورية ({counts.total})
          </span>
        </div>
        <button
          type="button"
          onClick={loadArchive}
          disabled={loading}
          style={{
            background: 'none',
            border: 'none',
            color: '#0f766e',
            fontSize: '11.5px',
            fontWeight: 800,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
          }}
        >
          <RefreshCw size={12} />
          <span>{loading ? 'تحديث...' : 'تحديث السلة'}</span>
        </button>
      </div>

      <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600 }}>
        جميع السجلات المحذوفة أو المعطّلة محفوظة بأمان دون مسح متسلسل، ويمكن للمالك استعادتها ذرياً مع إعادة توازن الملخصات المالية وسجل التدقيق تلقائياً.
      </div>

      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
        {tabs.map((tab) => {
          const active = activeCat === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveCat(tab.id)}
              style={{
                padding: '5px 10px',
                borderRadius: '7px',
                border: active ? '1px solid #0f766e' : '1px solid var(--border-subtle)',
                backgroundColor: active ? 'rgba(15, 118, 110, 0.12)' : 'var(--bg-input)',
                color: active ? '#0f766e' : 'var(--text-main)',
                fontSize: '11.5px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              {tab.label} ({tab.count})
            </button>
          );
        })}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '260px', overflowY: 'auto' }}>
        {activeCat === 'SAMPLES' &&
          ((data?.items.samples || []).length === 0 ? (
            <div style={{ padding: '12px', textAlign: 'center', fontSize: '12px', color: 'var(--text-muted)' }}>
              لا توجد عينات محذوفة حالياً.
            </div>
          ) : (
            data!.items.samples.map((s) =>
              renderRow(
                `smp-${s.id}`,
                `عينة #${s.sampleNumber} — ${s.patientName || 'مراجع'}`,
                `المبلغ: ${s.priceTotal.toLocaleString('en-US')} • المدفوع: ${s.paidAmount.toLocaleString('en-US')}${s.deletedAt ? ` • حُذفت: ${formatEnglishDateTime(s.deletedAt)}` : ''}`,
                'SAMPLE',
                s.id
              )
            )
          ))}

        {activeCat === 'PATIENTS' &&
          ((data?.items.patients || []).length === 0 ? (
            <div style={{ padding: '12px', textAlign: 'center', fontSize: '12px', color: 'var(--text-muted)' }}>
              لا توجد ملفات مرضى محذوفة حالياً.
            </div>
          ) : (
            data!.items.patients.map((p) =>
              renderRow(
                `pat-${p.id}`,
                `${p.name}${p.phone ? ` (${p.phone})` : ''}`,
                `العينات المرتبطة: ${p.sampleCount}${p.deletedAt ? ` • حُذف: ${formatEnglishDateTime(p.deletedAt)}` : ''}`,
                'PATIENT',
                p.id
              )
            )
          ))}

        {activeCat === 'DOCTORS' &&
          ((data?.items.doctors || []).length === 0 ? (
            <div style={{ padding: '12px', textAlign: 'center', fontSize: '12px', color: 'var(--text-muted)' }}>
              لا يوجد أطباء معطّلون حالياً.
            </div>
          ) : (
            data!.items.doctors.map((d) =>
              renderRow(
                `doc-${d.id}`,
                d.name,
                `${d.specialty || 'طبيب محيل'} • النسبة: ${d.commissionPercent}% • الإحالات المحفوظة: ${d.sampleCount}`,
                'DOCTOR',
                d.id
              )
            )
          ))}

        {activeCat === 'INVENTORY' &&
          ((data?.items.inventory || []).length === 0 ? (
            <div style={{ padding: '12px', textAlign: 'center', fontSize: '12px', color: 'var(--text-muted)' }}>
              لا توجد أصناف مخزنية معطّلة حالياً.
            </div>
          ) : (
            data!.items.inventory.map((it) =>
              renderRow(
                `inv-${it.id}`,
                it.name,
                `الرصيد: ${it.quantity} ${it.unit} • الدفعات المحفوظة: ${it.lotCount} • الحركات: ${it.transactionCount}`,
                'INVENTORY',
                it.id
              )
            )
          ))}

        {activeCat === 'STAFF' &&
          ((data?.items.staff || []).length === 0 ? (
            <div style={{ padding: '12px', textAlign: 'center', fontSize: '12px', color: 'var(--text-muted)' }}>
              لا توجد حسابات موظفين معطّلة حالياً.
            </div>
          ) : (
            data!.items.staff.map((st) =>
              renderRow(
                `stf-${st.id}`,
                `${st.name} (@${st.username})`,
                `الصلاحية: ${st.role}${st.phone ? ` • ${st.phone}` : ''}`,
                'STAFF',
                st.id
              )
            )
          ))}

        {activeCat === 'DEVICES' &&
          ((data?.items.devices || []).length === 0 ? (
            <div style={{ padding: '12px', textAlign: 'center', fontSize: '12px', color: 'var(--text-muted)' }}>
              لا توجد أجهزة مختبر معطّلة حالياً.
            </div>
          ) : (
            data!.items.devices.map((dev) =>
              renderRow(
                `dev-${dev.id}`,
                `${dev.name} (${dev.brand} ${dev.model})`,
                `البروتوكول: ${dev.protocol} • خرائط الربط المحفوظة: ${dev.mappingCount}`,
                'DEVICE',
                dev.id
              )
            )
          ))}
      </div>
    </div>
  );
}
