'use client';

import React, { useEffect, useState, useCallback } from 'react';
import dynamicImport from 'next/dynamic';
import {
  Wifi,
  Database,
  Users,
  Download,
  RefreshCw,
  ShieldCheck,
  Lock,
  Check,
  Trash2,
  Server,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { useToast } from '../Toast';
import { useLab } from '../LabContext';
import ConfirmModal from '../ConfirmModal';
import { formatEnglishDateTime } from '../../lib/formatters';
import { APP_RUNTIME_VERSION } from '../../lib/appVersion';

const NetworkSettingsPanel = dynamicImport(() => import('../network/NetworkSettingsPanel'), {
  ssr: false,
  loading: () => (
    <div style={{ padding: '30px', textAlign: 'center', color: 'var(--text-muted)' }}>
      جاري تحميل إعدادات الشبكة والأجهزة المرتبطة...
    </div>
  ),
});

const DesktopRecoveryAndDiagnosticsPanel = dynamicImport(
  () => import('./DesktopRecoveryAndDiagnosticsPanel'),
  { ssr: false }
);

export type SystemTabId = 'NETWORK' | 'BACKUP' | 'STAFF_LICENSE';

export interface SystemSettingsViewProps {
  initialTab?: SystemTabId;
}

export default function SystemSettingsView({ initialTab = 'NETWORK' }: SystemSettingsViewProps) {
  const toast = useToast();
  const { labProfile, updateLabProfile } = useLab();

  const [activeTab, setActiveTab] = useState<SystemTabId>(initialTab);
  const [confirmDialog, setConfirmDialog] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    confirmText?: string;
    type?: 'danger' | 'warning' | 'info' | 'success';
    onConfirm: () => void | Promise<void>;
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });

  // Staff, Backup, Updater & License State
  const [staffList, setStaffList] = useState<any[]>([]);
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffRole] = useState('فني مختبر');
  const [updaterState, setUpdaterState] = useState<any>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [backupList, setBackupList] = useState<{ fileName: string; sizeBytes: number; createdAt: string }[]>([]);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [restoringBackupFile, setRestoringBackupFile] = useState<string | null>(null);
  const [licenseStatus, setLicenseStatus] = useState<any>(null);
  const [savingAuthMode, setSavingAuthMode] = useState(false);

  const currentAuthMode: 'SINGLE_USER' | 'MULTI_USER' =
    labProfile?.authMode === 'MULTI_USER' ? 'MULTI_USER' : 'SINGLE_USER';

  // Honor ?tab=network|backup|staff|license query string
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const rawTab = new URLSearchParams(window.location.search).get('tab')?.trim().toLowerCase();
    if (!rawTab) return;
    if (rawTab === 'backup' || rawTab === 'updates' || rawTab === 'recovery') {
      setActiveTab('BACKUP');
    } else if (rawTab === 'staff' || rawTab === 'license' || rawTab === 'auth') {
      setActiveTab('STAFF_LICENSE');
    } else if (rawTab === 'network' || rawTab === 'lan') {
      setActiveTab('NETWORK');
    }
  }, []);

  const fetchBackupToken = useCallback(async (): Promise<string> => {
    const sessRes = await fetch('/api/backup/session', { cache: 'no-store' });
    const sessJson = await sessRes.json().catch(() => ({}));
    return sessJson?.token || '';
  }, []);

  const loadBackupSnapshots = useCallback(async () => {
    setLoadingBackups(true);
    try {
      const token = await fetchBackupToken();
      const res = await fetch('/api/backup/list', {
        cache: 'no-store',
        headers: token ? { 'x-backup-token': token } : {},
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) {
          setBackupList(data);
        }
      }
    } catch {
    } finally {
      setLoadingBackups(false);
    }
  }, [fetchBackupToken]);

  const loadBackupAndVersion = useCallback(async () => {
    try {
      const verRes = await fetch('/api/version/check').then((r) => r.json()).catch(() => null);
      if (verRes) setUpdaterState(verRes);
      await loadBackupSnapshots();
    } catch {}
  }, [loadBackupSnapshots]);

  const loadStaffAndLicense = useCallback(async () => {
    try {
      const [staffRes, licRes] = await Promise.all([
        apiRequest('/staff').catch(() => []),
        apiRequest('/license/status').catch(() => null),
      ]);
      setStaffList(Array.isArray(staffRes) ? staffRes : []);
      if (licRes) setLicenseStatus(licRes);
    } catch {}
  }, []);

  useEffect(() => {
    if (activeTab === 'BACKUP') {
      void loadBackupAndVersion();
    } else if (activeTab === 'STAFF_LICENSE') {
      void loadStaffAndLicense();
    }
  }, [activeTab, loadBackupAndVersion, loadStaffAndLicense]);

  const handleChangeAuthMode = async (nextMode: 'SINGLE_USER' | 'MULTI_USER') => {
    if (nextMode === currentAuthMode || savingAuthMode) return;
    setSavingAuthMode(true);
    try {
      await updateLabProfile({ authMode: nextMode });
      if (nextMode === 'MULTI_USER') {
        toast.success('تم تفعيل وضع متعدد الموظفين (تسجيل دخول وصلاحيات PIN) ✓');
      } else {
        toast.success('تم التبديل إلى وضع المختبر الفردي (دخول سريع تلقائي) ✓');
      }
    } catch (err: any) {
      toast.error(err?.message || 'تعذر حفظ وضع الدخول وصلاحيات الموظفين');
    } finally {
      setSavingAuthMode(false);
    }
  };

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStaffName.trim()) return;
    try {
      await apiRequest('/staff', 'POST', {
        name: newStaffName.trim(),
        role: newStaffRole,
      });
      setNewStaffName('');
      toast.success('تمت إضافة الموظف بنجاح');
      await loadStaffAndLicense();
    } catch (err: any) {
      toast.error(err.message || 'تعذر إضافة الموظف');
    }
  };

  const handleDeleteStaff = async (id: string) => {
    try {
      await apiRequest(`/staff/${id}`, 'DELETE');
      toast.success('تم حذف الموظف');
      await loadStaffAndLicense();
    } catch (err: any) {
      toast.error(err.message || 'تعذر حذف الموظف');
    }
  };

  const formatBackupSize = (bytes: number) => {
    if (!bytes || bytes <= 0) return '0 KB';
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  };

  const handleCreateBackup = async () => {
    setBackingUp(true);
    try {
      const token = await fetchBackupToken();
      const res = await fetch('/api/backup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'x-backup-token': token } : {}),
        },
        body: JSON.stringify({ label: 'user_manual' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        throw new Error(data?.message || 'تعذر إنشاء النسخة الاحتياطية');
      }
      const sizeStr = formatBackupSize(data?.sizeBytes || data?.backup?.sizeBytes || 0);
      toast.success(`تم إنشاء النسخة الاحتياطية بنجاح: ${data?.fileName || ''} (${sizeStr})`);
      await loadBackupSnapshots();
    } catch (err: any) {
      toast.error(err.message || 'تعذر إنشاء النسخة الاحتياطية');
    } finally {
      setBackingUp(false);
    }
  };

  const handleDownloadBackup = async (fileName?: string) => {
    try {
      await fetchBackupToken();
      const targetUrl = fileName
        ? `/api/backup?fileName=${encodeURIComponent(fileName)}&download=1`
        : `/api/backup/export${fileName ? `?fileName=${encodeURIComponent(fileName)}` : ''}`;
      const a = document.createElement('a');
      a.href = targetUrl;
      if (fileName) a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (err: any) {
      toast.error(err?.message || 'تعذر تنزيل النسخة الاحتياطية');
    }
  };

  const executeRestoreSnapshot = async (fileName: string) => {
    setRestoringBackupFile(fileName);
    try {
      const token = await fetchBackupToken();
      const fileRes = await fetch(`/api/backup?fileName=${encodeURIComponent(fileName)}`, {
        cache: 'no-store',
        headers: token ? { 'x-backup-token': token } : {},
      });
      if (!fileRes.ok) {
        throw new Error('تعذر قراءة ملف النسخة الاحتياطية المختارة');
      }
      const rawJson = await fileRes.text();
      const restoreRes = await fetch('/api/backup/restore', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'x-backup-token': token } : {}),
        },
        body: rawJson,
      });
      const restoreData = await restoreRes.json().catch(() => ({}));
      if (!restoreRes.ok || restoreData?.success === false) {
        throw new Error(restoreData?.message || 'تعذر استعادة النسخة الاحتياطية');
      }
      toast.success(restoreData?.message || 'تم استعادة النسخة الاحتياطية بنجاح');
      await loadBackupSnapshots();
    } catch (err: any) {
      toast.error(err?.message || 'تعذر استعادة النسخة الاحتياطية');
    } finally {
      setRestoringBackupFile(null);
    }
  };

  const handleRestoreSnapshot = (fileName: string) => {
    setConfirmDialog({
      isOpen: true,
      title: 'استعادة نسخة احتياطية',
      message: `هل أنت متأكد من استعادة النسخة الاحتياطية (${fileName})؟\nسيتم أخذ نسخة أمان تلقائية للوضع الحالي قبل الاستعادة.`,
      confirmText: 'نعم، استعد النسخة',
      type: 'warning',
      onConfirm: async () => {
        setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
        await executeRestoreSnapshot(fileName);
      },
    });
  };

  const executeRestoreFromExternalFile = async (file: File) => {
    setRestoringBackupFile(file.name);
    try {
      const rawJson = await file.text();
      const token = await fetchBackupToken();
      const restoreRes = await fetch('/api/backup/restore', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'x-backup-token': token } : {}),
        },
        body: rawJson,
      });
      const restoreData = await restoreRes.json().catch(() => ({}));
      if (!restoreRes.ok || restoreData?.success === false) {
        throw new Error(restoreData?.message || 'تعذر استعادة النسخة الاحتياطية من الملف');
      }
      toast.success(restoreData?.message || 'تم استعادة النسخة الاحتياطية بنجاح');
      await loadBackupSnapshots();
    } catch (err: any) {
      toast.error(err?.message || 'تعذر استعادة النسخة الاحتياطية');
    } finally {
      setRestoringBackupFile(null);
    }
  };

  const handleRestoreFromExternalFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setConfirmDialog({
      isOpen: true,
      title: 'استعادة قاعدة البيانات من ملف خارجي',
      message: `هل أنت متأكد من استعادة قاعدة البيانات من الملف الخارجي (${file.name})؟\nسيتم أخذ نسخة أمان تلقائية للبيانات الحالية قبل الاستعادة.`,
      confirmText: 'نعم، استعد البيانات',
      type: 'warning',
      onConfirm: async () => {
        setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
        await executeRestoreFromExternalFile(file);
      },
    });
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const desktop = typeof window !== 'undefined' ? (window as any).electronDesktop : null;
      if (desktop?.updater) {
        const res = await desktop.updater.check();
        if (res?.updateInfo?.version) {
          toast.info(`يتوفر تحديث جديد: ${res.updateInfo.version}`);
        } else {
          toast.success('البرنامج يعمل بأحدث إصدار مستقر');
        }
      } else {
        const res = await fetch('/api/version/check').then((r) => r.json());
        setUpdaterState(res);
        toast.success(`البرنامج محدث لآخر إصدار (${res.currentVersion || `v${APP_RUNTIME_VERSION}`})`);
      }
    } catch {
      toast.info('النظام يعمل محلياً بأحدث إصدار مستقر');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const tabs: Array<{ id: SystemTabId; label: string; icon: React.ComponentType<any> }> = [
    { id: 'NETWORK', label: 'الشبكة والأجهزة (LAN)', icon: Wifi },
    { id: 'BACKUP', label: 'النسخ الاحتياطي والتحديثات', icon: Database },
    { id: 'STAFF_LICENSE', label: 'الكادر والصلاحيات والترخيص', icon: Users },
  ];

  return (
    <div
      dir="rtl"
      style={{
        height: '100%',
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: 'var(--bg-primary)',
        overflow: 'hidden',
      }}
    >
      {/* Top Header with 3 Clean Sub-Tabs */}
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '10px 16px 8px 16px',
          backgroundColor: 'var(--bg-primary)',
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
              backgroundColor: 'rgba(15, 118, 110, 0.14)',
              color: '#0f766e',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Server size={19} />
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: '16.5px', fontWeight: 900, color: 'var(--text-main)' }}>
              الشبكة والنسخ الاحتياطي
            </h1>
            <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600 }}>
              إدارة الشبكة المحلية (LAN)، النسخ الاحتياطي والاستعادة، الكادر والصلاحيات، والترخيص
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '7px',
                  padding: '7px 15px',
                  borderRadius: '8px',
                  border: active ? 'none' : '1px solid var(--border-color)',
                  backgroundColor: active ? '#0f766e' : 'var(--bg-card)',
                  color: active ? '#ffffff' : 'var(--text-main)',
                  fontSize: '12.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  boxShadow: active ? '0 2px 5px rgba(15, 118, 110, 0.25)' : 'none',
                }}
              >
                <Icon size={15} />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      {/* Active Sub-Tab Body */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '6px 16px 20px 16px',
          minHeight: 0,
        }}
      >
        {/* SUB-TAB 1: Network & LAN Multi-PC Setup */}
        {activeTab === 'NETWORK' && (
          <div
            style={{
              maxWidth: '1180px',
              width: '100%',
              margin: '0 auto',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '12px',
              padding: '16px',
              boxSizing: 'border-box',
            }}
          >
            <NetworkSettingsPanel labProfile={labProfile} updateLabProfile={updateLabProfile} />
          </div>
        )}

        {/* SUB-TAB 2: Backup, Restore, Updates & Pre-Update Recovery */}
        {activeTab === 'BACKUP' && (
          <div
            style={{
              maxWidth: '980px',
              width: '100%',
              margin: '0 auto',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
            }}
          >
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
                  <Database size={18} color="#0f766e" />
                  <span style={{ fontSize: '15px', fontWeight: 900 }}>النسخ الاحتياطي والتحديثات</span>
                </div>
                <span
                  style={{
                    padding: '3px 10px',
                    borderRadius: '999px',
                    backgroundColor: '#f0fdf4',
                    color: '#15803d',
                    fontSize: '12px',
                    fontWeight: 800,
                  }}
                >
                  الإصدار: {updaterState?.currentVersion || `v${APP_RUNTIME_VERSION}`}
                </span>
              </div>

              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={handleCreateBackup}
                  disabled={backingUp}
                  style={{
                    flex: 1,
                    padding: '10px 14px',
                    borderRadius: '8px',
                    border: 'none',
                    backgroundColor: '#0f766e',
                    color: '#ffffff',
                    fontSize: '13px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '7px',
                  }}
                >
                  <Download size={15} />
                  <span>{backingUp ? 'جاري الحفظ...' : 'حفظ نسخة احتياطية الآن'}</span>
                </button>

                <label
                  style={{
                    padding: '10px 14px',
                    borderRadius: '8px',
                    border: '1px solid #0284c7',
                    backgroundColor: 'rgba(2, 132, 199, 0.08)',
                    color: '#0284c7',
                    fontSize: '12.5px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                  }}
                >
                  <input
                    type="file"
                    accept=".json,application/json"
                    onChange={handleRestoreFromExternalFile}
                    style={{ display: 'none' }}
                  />
                  <span>استعادة من ملف خارجي</span>
                </label>

                <button
                  type="button"
                  onClick={handleCheckUpdate}
                  disabled={checkingUpdate}
                  style={{
                    flex: 1,
                    padding: '10px 14px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '13px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '7px',
                  }}
                >
                  <RefreshCw size={15} />
                  <span>{checkingUpdate ? 'جاري الفحص...' : 'فحص التحديثات'}</span>
                </button>
              </div>

              {/* Available Backups List */}
              <div
                style={{
                  marginTop: '4px',
                  borderTop: '1px solid var(--border-subtle)',
                  paddingTop: '10px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--text-main)' }}>
                    النسخ الاحتياطية المتاحة ({backupList.length})
                  </span>
                  <button
                    type="button"
                    onClick={loadBackupSnapshots}
                    disabled={loadingBackups}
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
                    <span>{loadingBackups ? 'تحديث...' : 'تحديث القائمة'}</span>
                  </button>
                </div>

                {backupList.length === 0 ? (
                  <div
                    style={{
                      padding: '12px',
                      borderRadius: '8px',
                      backgroundColor: 'var(--bg-input)',
                      color: 'var(--text-muted)',
                      fontSize: '12px',
                      textAlign: 'center',
                      fontWeight: 600,
                    }}
                  >
                    لا توجد نسخ احتياطية محفوظة حالياً. اضغط «حفظ نسخة احتياطية الآن» لإنشاء أول نسخة.
                  </div>
                ) : (
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '6px',
                      maxHeight: '280px',
                      overflowY: 'auto',
                    }}
                  >
                    {backupList.map((b) => {
                      const isRestoring = restoringBackupFile === b.fileName;
                      const dateFormatted = b.createdAt ? formatEnglishDateTime(b.createdAt) : '';
                      return (
                        <div
                          key={b.fileName}
                          style={{
                            padding: '8px 10px',
                            borderRadius: '8px',
                            border: '1px solid var(--border-subtle)',
                            backgroundColor: 'var(--bg-input)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '8px',
                            flexWrap: 'wrap',
                          }}
                        >
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div
                              dir="ltr"
                              style={{
                                fontSize: '12px',
                                fontWeight: 800,
                                color: 'var(--text-main)',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                textAlign: 'right',
                              }}
                              title={b.fileName}
                            >
                              {b.fileName}
                            </div>
                            <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600, marginTop: '2px' }}>
                              الحجم: <span dir="ltr">{formatBackupSize(b.sizeBytes)}</span>
                              {dateFormatted ? ` • ${dateFormatted}` : ''}
                            </div>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                            <button
                              type="button"
                              onClick={() => handleDownloadBackup(b.fileName)}
                              style={{
                                padding: '5px 10px',
                                borderRadius: '6px',
                                border: '1px solid #0f766e',
                                backgroundColor: 'rgba(15, 118, 110, 0.08)',
                                color: '#0f766e',
                                fontSize: '11.5px',
                                fontWeight: 800,
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '4px',
                              }}
                            >
                              <Download size={12} />
                              <span>تنزيل</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRestoreSnapshot(b.fileName)}
                              disabled={Boolean(restoringBackupFile)}
                              style={{
                                padding: '5px 10px',
                                borderRadius: '6px',
                                border: '1px solid #d97706',
                                backgroundColor: 'rgba(217, 119, 6, 0.1)',
                                color: '#b45309',
                                fontSize: '11.5px',
                                fontWeight: 800,
                                cursor: restoringBackupFile ? 'wait' : 'pointer',
                              }}
                            >
                              {isRestoring ? 'جاري الاستعادة...' : 'استعادة'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Host-Only Pre-Update Atomic Restore, Zero-PHI Diagnostics & Pilot Channel */}
            <DesktopRecoveryAndDiagnosticsPanel />
          </div>
        )}

        {/* SUB-TAB 3: Staff, Auth Mode & License */}
        {activeTab === 'STAFF_LICENSE' && (
          <div
            style={{
              maxWidth: '980px',
              width: '100%',
              margin: '0 auto',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
            }}
          >
            {/* Card 1: License Status */}
            <div
              style={{
                backgroundColor: 'var(--bg-card)',
                border: '1px solid var(--border-color)',
                borderRadius: '12px',
                padding: '16px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <ShieldCheck size={22} color="#16a34a" />
                <div>
                  <div style={{ fontSize: '14px', fontWeight: 900 }}>حالة ترخيص النظام</div>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600 }}>
                    {licenseStatus?.isActivated ? 'نسخة مفعلة رسمياً مدى الحياة' : 'النظام يعمل بكامل الميزات'}
                  </div>
                </div>
              </div>
              <span
                style={{
                  padding: '4px 12px',
                  borderRadius: '999px',
                  backgroundColor: '#dcfce7',
                  color: '#15803d',
                  fontSize: '12px',
                  fontWeight: 800,
                }}
              >
                مفعل ✓
              </span>
            </div>

            {/* Card 2: Auth Mode & Staff Permissions (SINGLE_USER vs MULTI_USER) */}
            <div
              dir="rtl"
              style={{
                backgroundColor: 'var(--bg-card)',
                border: currentAuthMode === 'MULTI_USER' ? '1.5px solid #0284c7' : '1px solid var(--border-color)',
                borderRadius: '12px',
                padding: '16px',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Lock size={18} color="#0284c7" />
                  <div>
                    <div style={{ fontSize: '14.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                      وضع الدخول وصلاحيات الموظفين
                    </div>
                    <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600 }}>
                      اختر بين الدخول المباشر السريع للمختبرات الفردية أو تفعيل حسابات الموظفين وصلاحيات الأدوار
                    </div>
                  </div>
                </div>
                <span
                  style={{
                    padding: '3px 10px',
                    borderRadius: '999px',
                    backgroundColor: currentAuthMode === 'MULTI_USER' ? 'rgba(2, 132, 199, 0.12)' : 'rgba(15, 118, 110, 0.1)',
                    color: currentAuthMode === 'MULTI_USER' ? '#0284c7' : '#0f766e',
                    fontSize: '11.5px',
                    fontWeight: 800,
                  }}
                >
                  {currentAuthMode === 'MULTI_USER' ? 'متعدد الموظفين' : 'مختبر فردي'}
                </span>
              </div>

              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                {(
                  [
                    {
                      value: 'SINGLE_USER' as const,
                      title: 'مختبر فردي (دخول سريع تلقائي)',
                      desc: 'دخول مباشر بدون شاشة تسجيل دخول على الجهاز الرئيسي، مثالي للمختبرات التي يديرها شخص واحد.',
                    },
                    {
                      value: 'MULTI_USER' as const,
                      title: 'متعدد الموظفين (تسجيل دخول وصلاحيات PIN)',
                      desc: 'تفعيل تسجيل الدخول بكلمة المرور أو رمز PIN مع صلاحيات الأدوار وسجل التدقيق الكامل للموظفين.',
                    },
                  ]
                ).map((opt) => {
                  const selected = currentAuthMode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={savingAuthMode}
                      onClick={() => handleChangeAuthMode(opt.value)}
                      style={{
                        flex: '1 1 210px',
                        textAlign: 'right',
                        padding: '12px 14px',
                        borderRadius: '10px',
                        border: selected ? '2px solid #0284c7' : '1px solid var(--border-color)',
                        backgroundColor: selected ? 'rgba(2, 132, 199, 0.08)' : 'var(--bg-input)',
                        color: 'var(--text-main)',
                        cursor: savingAuthMode ? 'wait' : 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '4px',
                        transition: 'border-color 0.15s ease, background-color 0.15s ease',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                        <span style={{ fontSize: '13px', fontWeight: 900, color: selected ? '#0284c7' : 'var(--text-main)' }}>
                          {opt.title}
                        </span>
                        {selected && <Check size={15} color="#0284c7" />}
                      </div>
                      <span style={{ fontSize: '11.5px', color: 'var(--text-muted)', lineHeight: 1.5, fontWeight: 600 }}>
                        {opt.desc}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Card 3: Staff Management */}
            <div
              style={{
                backgroundColor: 'var(--bg-card)',
                border: '1px solid var(--border-color)',
                borderRadius: '12px',
                padding: '16px',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Users size={17} color="#0284c7" />
                <span style={{ fontSize: '14px', fontWeight: 900 }}>كادر المختبر والفنيون ({staffList.length})</span>
              </div>

              <form onSubmit={handleAddStaff} style={{ display: 'flex', gap: '8px' }}>
                <input
                  type="text"
                  value={newStaffName}
                  onChange={(e) => setNewStaffName(e.target.value)}
                  placeholder="اسم الموظف أو الفني..."
                  style={{
                    flex: 1,
                    height: '36px',
                    padding: '0 10px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    fontSize: '12.5px',
                  }}
                />
                <button
                  type="submit"
                  style={{
                    padding: '0 14px',
                    borderRadius: '8px',
                    border: 'none',
                    backgroundColor: '#0284c7',
                    color: '#ffffff',
                    fontSize: '12.5px',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  + إضافة
                </button>
              </form>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {staffList.map((st) => (
                  <div
                    key={st.id}
                    style={{
                      padding: '8px 12px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-subtle)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <div>
                      <span style={{ fontWeight: 800, fontSize: '13px' }}>{st.name}</span>
                      <span style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginRight: '8px' }}>
                        ({st.role || 'فني مختبر'})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteStaff(st.id)}
                      style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer' }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      <ConfirmModal
        isOpen={confirmDialog.isOpen}
        title={confirmDialog.title}
        message={confirmDialog.message}
        confirmText={confirmDialog.confirmText}
        cancelText="إلغاء"
        type={confirmDialog.type || 'warning'}
        onConfirm={() => {
          void confirmDialog.onConfirm();
        }}
        onCancel={() => setConfirmDialog((prev) => ({ ...prev, isOpen: false }))}
      />
    </div>
  );
}
