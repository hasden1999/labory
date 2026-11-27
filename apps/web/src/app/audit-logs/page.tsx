'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ClipboardList,
  Search,
  RefreshCw,
  ShieldAlert,
  ChevronRight,
  ChevronLeft,
  Filter,
  User,
  Clock,
  Globe,
  X,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { fetchCurrentAuthSession } from '../../lib/adminAuth';
import { formatEnglishDateTime } from '../../lib/formatters';

interface AuditLogRecord {
  id: string;
  action: string;
  entity: string;
  entityId: string;
  details: string | null;
  userId: string | null;
  userName: string | null;
  ipAddress: string | null;
  createdAt: string;
}

const PAGE_LIMIT = 50;

const ACTION_OPTIONS = [
  { value: 'ALL', label: 'كافة الإجراءات' },
  { value: 'LOGIN', label: 'تسجيل دخول (LOGIN)' },
  { value: 'LOGIN_FAILED', label: 'محاولة دخول فاشلة (LOGIN_FAILED)' },
  { value: 'LOGOUT', label: 'تسجيل خروج (LOGOUT)' },
  { value: 'CREATE', label: 'إنشاء (CREATE)' },
  { value: 'UPDATE', label: 'تعديل (UPDATE)' },
  { value: 'DELETE', label: 'حذف (DELETE)' },
  { value: 'STATUS_CHANGE', label: 'تغيير حالة (STATUS_CHANGE)' },
  { value: 'PAYMENT', label: 'دفعة مالية (PAYMENT)' },
  { value: 'RESTORE', label: 'استعادة (RESTORE)' },
];

const ENTITY_OPTIONS = [
  { value: 'ALL', label: 'كافة الأقسام' },
  { value: 'AUTH', label: 'المصادقة والجلسات (AUTH)' },
  { value: 'STAFF', label: 'الموظفون (STAFF)' },
  { value: 'PATIENT', label: 'المرضى (PATIENT)' },
  { value: 'SAMPLE', label: 'العينات (SAMPLE)' },
  { value: 'RESULT', label: 'النتائج (RESULT)' },
  { value: 'SETTINGS', label: 'الإعدادات (SETTINGS)' },
  { value: 'FINANCIAL', label: 'المالية (FINANCIAL)' },
  { value: 'DEBT', label: 'الديون (DEBT)' },
  { value: 'INVENTORY', label: 'المخزون (INVENTORY)' },
  { value: 'DEVICE', label: 'الأجهزة (DEVICE)' },
  { value: 'BACKUP', label: 'النسخ الاحتياطي (BACKUP)' },
];

function getActionStyle(action: string): { bg: string; color: string; border: string } {
  const upper = (action || '').toUpperCase();
  if (upper === 'LOGIN_FAILED' || upper.includes('DELETE') || upper.includes('REVOKE')) {
    return {
      bg: 'rgba(239, 68, 68, 0.14)',
      color: '#ef4444',
      border: 'rgba(239, 68, 68, 0.3)',
    };
  }
  if (upper === 'LOGIN' || upper === 'LOGOUT') {
    return {
      bg: 'rgba(16, 185, 129, 0.14)',
      color: '#10b981',
      border: 'rgba(16, 185, 129, 0.3)',
    };
  }
  if (upper.includes('CREATE')) {
    return {
      bg: 'rgba(13, 148, 136, 0.14)',
      color: '#0d9488',
      border: 'rgba(13, 148, 136, 0.3)',
    };
  }
  if (upper.includes('UPDATE') || upper.includes('STATUS') || upper.includes('PAYMENT')) {
    return {
      bg: 'rgba(59, 130, 246, 0.14)',
      color: '#3b82f6',
      border: 'rgba(59, 130, 246, 0.3)',
    };
  }
  return {
    bg: 'var(--bg-input)',
    color: 'var(--text-muted)',
    border: 'var(--border-color)',
  };
}

interface AuditLogsViewSnapshot {
  authMode: 'SINGLE_USER' | 'MULTI_USER';
  isOwnerAllowed: boolean;
  logs: AuditLogRecord[];
  total: number;
}

let _auditLogsViewSnapshot: AuditLogsViewSnapshot | null = null;

export default function AuditLogsPage() {
  const [authChecked, setAuthChecked] = useState(() => _auditLogsViewSnapshot !== null);
  const [isOwnerAllowed, setIsOwnerAllowed] = useState(() => _auditLogsViewSnapshot?.isOwnerAllowed ?? true);
  const [authMode, setAuthMode] = useState<'SINGLE_USER' | 'MULTI_USER'>(
    () => _auditLogsViewSnapshot?.authMode ?? 'SINGLE_USER'
  );

  const [logs, setLogs] = useState<AuditLogRecord[]>(() => _auditLogsViewSnapshot?.logs ?? []);
  const [total, setTotal] = useState(() => _auditLogsViewSnapshot?.total ?? 0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(() => _auditLogsViewSnapshot === null);
  const [error, setError] = useState<string | null>(null);

  const [actionFilter, setActionFilter] = useState('ALL');
  const [entityFilter, setEntityFilter] = useState('ALL');
  const [searchInput, setSearchInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');

  useEffect(() => {
    let active = true;
    fetchCurrentAuthSession()
      .then((res) => {
        if (!active) return;
        setAuthMode(res.authMode);
        if (res.authMode === 'MULTI_USER') {
          setIsOwnerAllowed(Boolean(res.authenticated && res.user?.role === 'OWNER'));
        } else {
          setIsOwnerAllowed(true);
        }
      })
      .finally(() => {
        if (active) setAuthChecked(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const loadLogs = useCallback(async (silent = false) => {
    if (!authChecked || !isOwnerAllowed) return;
    if (!silent) setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set('limit', String(PAGE_LIMIT));
      params.set('offset', String((page - 1) * PAGE_LIMIT));
      if (actionFilter !== 'ALL') params.set('action', actionFilter);
      if (entityFilter !== 'ALL') params.set('entity', entityFilter);
      if (appliedQuery.trim()) params.set('query', appliedQuery.trim());

      const res = await apiRequest<{
        logs?: AuditLogRecord[];
        total?: number;
      }>(`/audit-logs?${params.toString()}`, 'GET');

      const nextLogs = Array.isArray(res?.logs) ? res.logs : [];
      const nextTotal = typeof res?.total === 'number' ? res.total : 0;
      setLogs(nextLogs);
      setTotal(nextTotal);
      if (page === 1 && actionFilter === 'ALL' && entityFilter === 'ALL' && !appliedQuery.trim()) {
        _auditLogsViewSnapshot = {
          authMode,
          isOwnerAllowed,
          logs: nextLogs,
          total: nextTotal,
        };
      }
    } catch (err: any) {
      if (!silent) setError(err?.message || 'تعذر تحميل سجل التدقيق');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [authChecked, isOwnerAllowed, authMode, page, actionFilter, entityFilter, appliedQuery]);

  useEffect(() => {
    const isInitialDefaultWithSnap =
      _auditLogsViewSnapshot !== null &&
      page === 1 &&
      actionFilter === 'ALL' &&
      entityFilter === 'ALL' &&
      !appliedQuery.trim();
    void loadLogs(isInitialDefaultWithSnap);
  }, [loadLogs, page, actionFilter, entityFilter, appliedQuery]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_LIMIT));

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setAppliedQuery(searchInput.trim());
  };

  const handleResetFilters = () => {
    setActionFilter('ALL');
    setEntityFilter('ALL');
    setSearchInput('');
    setAppliedQuery('');
    setPage(1);
  };

  if (authChecked && !isOwnerAllowed) {
    return (
      <div
        dir="rtl"
        style={{
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px',
          backgroundColor: 'var(--bg-primary)',
        }}
      >
        <div
          style={{
            maxWidth: '440px',
            width: '100%',
            padding: '28px 24px',
            borderRadius: '16px',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '12px',
          }}
        >
          <div
            style={{
              width: '54px',
              height: '54px',
              borderRadius: '14px',
              backgroundColor: 'rgba(239, 68, 68, 0.14)',
              color: '#ef4444',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <ShieldAlert size={28} />
          </div>
          <h1 style={{ margin: 0, fontSize: '18px', fontWeight: 900, color: 'var(--text-main)' }}>
            وصول مخصص لمدير المختبر فقط
          </h1>
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-muted)', lineHeight: 1.6 }}>
            عرض سجل التدقيق والعمليات الحساسة متاح فقط لحساب مدير المختبر (OWNER) في وضع تعدد الموظفين.
          </p>
          <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
            <Link href="/login" className="btn-primary" style={{ textDecoration: 'none', padding: '8px 16px', fontSize: '12.5px' }}>
              تسجيل الدخول كمدير
            </Link>
            <Link href="/" className="btn-secondary" style={{ textDecoration: 'none', padding: '8px 16px', fontSize: '12.5px' }}>
              العودة للرئيسية
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      dir="rtl"
      style={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: 'var(--bg-primary)',
        color: 'var(--text-main)',
        overflow: 'hidden',
      }}
    >
      {/* Top Header */}
      <div
        style={{
          padding: '16px 20px',
          borderBottom: '1px solid var(--border-color)',
          backgroundColor: 'var(--bg-card)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div
            style={{
              width: '40px',
              height: '40px',
              borderRadius: '11px',
              background: 'linear-gradient(135deg, #0f766e 0%, #0d9488 100%)',
              color: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <ClipboardList size={20} />
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: '17px', fontWeight: 900, color: 'var(--text-main)' }}>
              سجل التدقيق والرقابة (Audit Logs)
            </h1>
            <p style={{ margin: '2px 0 0 0', fontSize: '12px', color: 'var(--text-muted)' }}>
              متابعة عمليات تسجيل الدخول وتعديلات الموظفين والنتائج والإعدادات — وضع التشغيل:{' '}
              <strong>{authMode === 'MULTI_USER' ? 'متعدد الموظفين' : 'مختبر فردي'}</strong>
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span
            style={{
              fontSize: '12px',
              color: 'var(--text-muted)',
              padding: '6px 10px',
              borderRadius: '8px',
              backgroundColor: 'var(--bg-input)',
              border: '1px solid var(--border-color)',
              fontWeight: 700,
            }}
          >
            إجمالي السجلات: <strong style={{ color: 'var(--accent-cyan)' }}>{total}</strong>
          </span>

          <button
            type="button"
            onClick={() => void loadLogs()}
            disabled={loading}
            className="btn-secondary"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '7px 12px',
              fontSize: '12px',
              fontWeight: 700,
            }}
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            <span>تحديث</span>
          </button>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div
        style={{
          padding: '12px 20px',
          borderBottom: '1px solid var(--border-subtle)',
          backgroundColor: 'var(--bg-card)',
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          flexWrap: 'wrap',
          flexShrink: 0,
        }}
      >
        <form
          onSubmit={handleSearchSubmit}
          style={{ flex: '1 1 260px', display: 'flex', alignItems: 'center', gap: '6px' }}
        >
          <div style={{ position: 'relative', flex: 1 }}>
            <Search
              size={15}
              style={{
                position: 'absolute',
                right: '10px',
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-muted)',
              }}
            />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="ابحث في التفاصيل، اسم الموظف، أو معرّف السجل..."
              className="input-control"
              style={{ paddingRight: '32px', minHeight: '36px', fontSize: '12.5px' }}
            />
          </div>
          <button
            type="submit"
            className="btn-primary"
            style={{ minHeight: '36px', padding: '0 14px', fontSize: '12px', fontWeight: 800 }}
          >
            بحث
          </button>
        </form>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <Filter size={14} color="var(--text-muted)" />
          <select
            aria-label="تصفية حسب الإجراء"
            value={actionFilter}
            onChange={(e) => {
              setActionFilter(e.target.value);
              setPage(1);
            }}
            className="input-control"
            style={{ width: 'auto', minHeight: '36px', fontSize: '12px', padding: '6px 10px' }}
          >
            {ACTION_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            aria-label="تصفية حسب القسم"
            value={entityFilter}
            onChange={(e) => {
              setEntityFilter(e.target.value);
              setPage(1);
            }}
            className="input-control"
            style={{ width: 'auto', minHeight: '36px', fontSize: '12px', padding: '6px 10px' }}
          >
            {ENTITY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          {(actionFilter !== 'ALL' || entityFilter !== 'ALL' || appliedQuery) && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="btn-secondary"
              style={{
                minHeight: '36px',
                padding: '0 10px',
                fontSize: '11.5px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              <X size={13} />
              <span>مسح الفلاتر</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Scrollable Table */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '14px 20px' }}>
        {error && (
          <div
            style={{
              marginBottom: '12px',
              padding: '10px 14px',
              borderRadius: '10px',
              backgroundColor: 'rgba(239, 68, 68, 0.12)',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              color: '#ef4444',
              fontSize: '12.5px',
              fontWeight: 700,
            }}
          >
            {error}
          </div>
        )}

        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '12px',
            overflow: 'hidden',
          }}
        >
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
              <thead>
                <tr
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderBottom: '1px solid var(--border-color)',
                    color: 'var(--text-muted)',
                  }}
                >
                  <th style={{ textAlign: 'right', padding: '11px 14px', fontWeight: 800, whiteSpace: 'nowrap' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <Clock size={13} /> التوقيت
                    </span>
                  </th>
                  <th style={{ textAlign: 'right', padding: '11px 14px', fontWeight: 800, whiteSpace: 'nowrap' }}>
                    الإجراء
                  </th>
                  <th style={{ textAlign: 'right', padding: '11px 14px', fontWeight: 800, whiteSpace: 'nowrap' }}>
                    القسم
                  </th>
                  <th style={{ textAlign: 'right', padding: '11px 14px', fontWeight: 800 }}>
                    التفاصيل
                  </th>
                  <th style={{ textAlign: 'right', padding: '11px 14px', fontWeight: 800, whiteSpace: 'nowrap' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <User size={13} /> المستخدم
                    </span>
                  </th>
                  <th style={{ textAlign: 'right', padding: '11px 14px', fontWeight: 800, whiteSpace: 'nowrap' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <Globe size={13} /> العنوان (IP)
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {logs.length > 0 ? (
                  logs.map((log) => {
                    const badge = getActionStyle(log.action);
                    return (
                      <tr
                        key={log.id}
                        style={{
                          borderBottom: '1px solid var(--border-subtle)',
                        }}
                      >
                        <td
                          style={{
                            padding: '10px 14px',
                            color: 'var(--text-muted)',
                            fontFamily: 'monospace',
                            fontSize: '11.5px',
                            whiteSpace: 'nowrap',
                            direction: 'ltr',
                            textAlign: 'right',
                          }}
                        >
                          {formatEnglishDateTime(log.createdAt)}
                        </td>
                        <td style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>
                          <span
                            style={{
                              display: 'inline-block',
                              padding: '3px 8px',
                              borderRadius: '6px',
                              fontSize: '11px',
                              fontWeight: 800,
                              backgroundColor: badge.bg,
                              color: badge.color,
                              border: `1px solid ${badge.border}`,
                            }}
                          >
                            {log.action}
                          </span>
                        </td>
                        <td style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>
                          <div style={{ fontWeight: 800, color: 'var(--text-main)' }}>{log.entity}</div>
                          {log.entityId && (
                            <div
                              style={{
                                fontSize: '10.5px',
                                color: 'var(--text-muted)',
                                fontFamily: 'monospace',
                                maxWidth: '140px',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                              }}
                              title={log.entityId}
                            >
                              {log.entityId}
                            </div>
                          )}
                        </td>
                        <td
                          style={{
                            padding: '10px 14px',
                            color: 'var(--text-main)',
                            lineHeight: 1.5,
                            maxWidth: '460px',
                            wordBreak: 'break-word',
                          }}
                        >
                          {log.details || '—'}
                        </td>
                        <td style={{ padding: '10px 14px', fontWeight: 700, color: 'var(--text-main)', whiteSpace: 'nowrap' }}>
                          {log.userName || 'النظام'}
                        </td>
                        <td
                          style={{
                            padding: '10px 14px',
                            color: 'var(--text-muted)',
                            fontFamily: 'monospace',
                            fontSize: '11.5px',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {log.ipAddress || '127.0.0.1'}
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td
                      colSpan={6}
                      style={{
                        padding: '44px 16px',
                        textAlign: 'center',
                        color: 'var(--text-muted)',
                        fontSize: '13px',
                      }}
                    >
                      {loading ? 'جاري تحميل سجلات التدقيق...' : 'لا توجد سجلات تدقيق مطابقة للمعايير المختارة'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Pagination Footer */}
      <div
        style={{
          padding: '10px 20px',
          borderTop: '1px solid var(--border-color)',
          backgroundColor: 'var(--bg-card)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexShrink: 0,
        }}
      >
        <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600 }}>
          الصفحة <strong style={{ color: 'var(--text-main)' }}>{page}</strong> من{' '}
          <strong style={{ color: 'var(--text-main)' }}>{totalPages}</strong> (عرض {logs.length} من {total})
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            type="button"
            disabled={page <= 1 || loading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="btn-secondary"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '6px 12px',
              fontSize: '12px',
              fontWeight: 700,
              opacity: page <= 1 || loading ? 0.5 : 1,
            }}
          >
            <ChevronRight size={14} />
            <span>السابق</span>
          </button>
          <button
            type="button"
            disabled={page >= totalPages || loading}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="btn-secondary"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '6px 12px',
              fontSize: '12px',
              fontWeight: 700,
              opacity: page >= totalPages || loading ? 0.5 : 1,
            }}
          >
            <span>التالي</span>
            <ChevronLeft size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}
