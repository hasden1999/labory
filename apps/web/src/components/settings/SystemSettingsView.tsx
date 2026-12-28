'use client';

import React, { useEffect, useState, useCallback } from 'react';
import dynamicImport from 'next/dynamic';
import Link from 'next/link';
import {
  Wifi,
  Database,
  Users,
  Download,
  RefreshCw,
  ShieldCheck,
  ShieldAlert,
  Lock,
  Check,
  Server,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { AdminUser, fetchCurrentAuthSession, notifyAuthStateChanged } from '../../lib/adminAuth';
import { StaffMemberDto, evaluateMultiUserReadiness } from '../../lib/staffRoles';
import { useToast } from '../Toast';
import { useLab } from '../LabContext';
import ConfirmModal from '../ConfirmModal';
import { formatEnglishDateTime } from '../../lib/formatters';
import { APP_RUNTIME_VERSION } from '../../lib/appVersion';
import StaffManagementPanel from './StaffManagementPanel';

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

const DeletedArchivePanel = dynamicImport(
  () => import('./DeletedArchivePanel'),
  { ssr: false }
);

const AnnualArchivePanel = dynamicImport(
  () => import('./AnnualArchivePanel'),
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

  // Staff, Auth Session, Backup, Updater & License State
  const [staffList, setStaffList] = useState<StaffMemberDto[]>([]);
  const [loadingStaff, setLoadingStaff] = useState(false);
  const [ownerSetupRequestNonce, setOwnerSetupRequestNonce] = useState(0);
  const [authChecked, setAuthChecked] = useState(false);
  const [sessionAuthMode, setSessionAuthMode] = useState<'SINGLE_USER' | 'MULTI_USER'>('SINGLE_USER');
  const [currentUser, setCurrentUser] = useState<AdminUser | null>(null);
  const [updaterState, setUpdaterState] = useState<any>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [backupList, setBackupList] = useState<{ fileName: string; sizeBytes: number; createdAt: string; encrypted?: boolean; format?: string }[]>([]);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [restoringBackupFile, setRestoringBackupFile] = useState<string | null>(null);
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [secondaryBackupDir, setSecondaryBackupDir] = useState('');
  const [savingSecondaryDir, setSavingSecondaryDir] = useState(false);
  const [backupHealth, setBackupHealth] = useState<{
    overdue48h?: boolean;
    warningMessage?: string | null;
    lastSuccessAt?: string | null;
    diskLevel?: string;
    diskMessage?: string | null;
  } | null>(null);
  const [licenseStatus, setLicenseStatus] = useState<any>(null);
  const [savingAuthMode, setSavingAuthMode] = useState(false);

  const currentAuthMode: 'SINGLE_USER' | 'MULTI_USER' =
    labProfile?.authMode === 'MULTI_USER' ? 'MULTI_USER' : 'SINGLE_USER';

  useEffect(() => {
    if (typeof (labProfile as any)?.secondaryBackupDir === 'string') {
      setSecondaryBackupDir((labProfile as any).secondaryBackupDir);
    }
  }, [labProfile]);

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
      const headers: Record<string, string> = token ? { 'x-backup-token': token } : {};
      const [res, statusRes] = await Promise.all([
        fetch('/api/backup/list', { cache: 'no-store', headers }),
        fetch('/api/backup/status', { cache: 'no-store', headers }).catch(() => null),
      ]);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) {
          setBackupList(data);
        }
      }
      if (statusRes && statusRes.ok) {
        const st = await statusRes.json().catch(() => null);
        if (st) {
          setBackupHealth({
            overdue48h: Boolean(st.autoBackup?.overdue48h),
            warningMessage: st.autoBackup?.warningMessage || null,
            lastSuccessAt: st.autoBackup?.lastSuccessAt || null,
            diskLevel: st.disk?.level || 'OK',
            diskMessage: st.disk?.message || null,
          });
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
    setLoadingStaff(true);
    try {
      const [staffRes, licRes, meRes] = await Promise.all([
        apiRequest('/staff', 'GET', undefined, { forceRevalidate: true }).catch(() => []),
        apiRequest('/license/status').catch(() => null),
        fetchCurrentAuthSession().catch(() => null),
      ]);
      setStaffList(Array.isArray(staffRes) ? staffRes : []);
      if (licRes) setLicenseStatus(licRes);
      if (meRes) {
        setSessionAuthMode(meRes.authMode);
        setCurrentUser(meRes.authenticated ? meRes.user : null);
        setAuthChecked(true);
      }
    } catch {}
    finally {
      setLoadingStaff(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const syncAuth = () => {
      void fetchCurrentAuthSession().then((res) => {
        if (!active) return;
        setSessionAuthMode(res.authMode);
        setCurrentUser(res.authenticated ? res.user : null);
        setAuthChecked(true);
      });
    };
    syncAuth();
    window.addEventListener('labryo:auth-changed', syncAuth);
    return () => {
      active = false;
      window.removeEventListener('labryo:auth-changed', syncAuth);
    };
  }, []);

  useEffect(() => {
    if (activeTab === 'BACKUP') {
      void loadBackupAndVersion();
    } else if (activeTab === 'STAFF_LICENSE') {
      void loadStaffAndLicense();
    }
  }, [activeTab, loadBackupAndVersion, loadStaffAndLicense]);

  const applyAuthMode = useCallback(
    async (nextMode: 'SINGLE_USER' | 'MULTI_USER') => {
      setSavingAuthMode(true);
      try {
        await updateLabProfile({ authMode: nextMode });
        notifyAuthStateChanged(currentUser);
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
    },
    [updateLabProfile, currentUser, toast]
  );

  const handleChangeAuthMode = async (nextMode: 'SINGLE_USER' | 'MULTI_USER') => {
    if (nextMode === currentAuthMode || savingAuthMode) return;

    if (nextMode === 'MULTI_USER') {
      let latestStaff = staffList;
      try {
        const fetched = await apiRequest('/staff', 'GET', undefined, { forceRevalidate: true });
        if (Array.isArray(fetched)) {
          latestStaff = fetched;
          setStaffList(fetched);
        }
      } catch {}

      const me = await fetchCurrentAuthSession().catch(() => null);
      const readiness = evaluateMultiUserReadiness(latestStaff, me);

      if (!readiness.hasActiveOwner) {
        toast.info('يرجى تسجيل حساب المدير العام (OWNER) أولاً قبل تفعيل وضع تعدد الموظفين');
        setOwnerSetupRequestNonce((n) => n + 1);
        return;
      }

      if (!readiness.isRealOwnerSession) {
        const ownerNames = readiness.activeOwners.map((o) => o.username).join('، ');
        setConfirmDialog({
          isOpen: true,
          title: 'تأكيد تفعيل وضع متعدد الموظفين',
          message:
            `سيتم تفعيل نظام تسجيل الدخول وصلاحيات الموظفين الآن.\n` +
            `حساب المدير العام المسجّل هو: (${ownerNames}).\n` +
            `تأكد من معرفتك لكلمة مرور هذا الحساب لأنه سيُطلب منك تسجيل الدخول فور التفعيل.`,
          confirmText: 'نعم، فعّل متعدد الموظفين',
          type: 'warning',
          onConfirm: async () => {
            setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
            await applyAuthMode('MULTI_USER');
          },
        });
        return;
      }
    }

    await applyAuthMode(nextMode);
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
      const cleanPass = backupPassphrase.trim() || undefined;
      const res = await fetch('/api/backup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'x-backup-token': token } : {}),
          ...(cleanPass ? { 'x-backup-passphrase': cleanPass } : {}),
        },
        body: JSON.stringify({
          label: 'user_manual',
          encrypt: true,
          ...(secondaryBackupDir.trim() ? { secondaryBackupDir: secondaryBackupDir.trim() } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        throw new Error(data?.message || 'تعذر إنشاء النسخة الاحتياطية');
      }
      const sizeStr = formatBackupSize(data?.sizeBytes || data?.backup?.sizeBytes || 0);
      toast.success(`تم إنشاء النسخة الاحتياطية المشفّرة بنجاح: ${data?.fileName || ''} (${sizeStr})`);
      await loadBackupSnapshots();
    } catch (err: any) {
      toast.error(err.message || 'تعذر إنشاء النسخة الاحتياطية');
    } finally {
      setBackingUp(false);
    }
  };

  const handleSaveSecondaryBackupDir = async () => {
    setSavingSecondaryDir(true);
    try {
      await updateLabProfile({ secondaryBackupDir: secondaryBackupDir.trim() } as any);
      toast.success(
        secondaryBackupDir.trim()
          ? 'تم حفظ مسار النسخ الاحتياطي الثانوي بنجاح ✓'
          : 'تم مسح مسار النسخ الاحتياطي الثانوي'
      );
    } catch (err: any) {
      toast.error(err?.message || 'تعذر حفظ مسار النسخ الاحتياطي الثانوي');
    } finally {
      setSavingSecondaryDir(false);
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
      const cleanPass = backupPassphrase.trim() || undefined;
      const restoreRes = await fetch('/api/backup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'x-backup-token': token } : {}),
          ...(cleanPass ? { 'x-backup-passphrase': cleanPass } : {}),
        },
        body: JSON.stringify({ action: 'restore', fileName }),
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

  const executeRestoreFromExternalFile = async (file: File, passphrase?: string) => {
    setRestoringBackupFile(file.name);
    try {
      const token = await fetchBackupToken();
      const isLabbak = file.name.toLowerCase().endsWith('.labbak');
      const cleanPass = (passphrase ?? backupPassphrase).trim() || undefined;
      let restoreRes: Response;

      if (isLabbak) {
        // Batch 4 (AUD-14): Stream binary .labbak via multipart/form-data without corrupting via file.text()
        const formData = new FormData();
        formData.append('file', file);
        if (cleanPass) {
          formData.append('passphrase', cleanPass);
        }
        restoreRes = await fetch('/api/backup/restore', {
          method: 'POST',
          headers: {
            ...(token ? { 'x-backup-token': token } : {}),
            ...(cleanPass ? { 'x-backup-passphrase': cleanPass } : {}),
          },
          body: formData,
        });
      } else {
        const rawJson = await file.text();
        restoreRes = await fetch('/api/backup/restore', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { 'x-backup-token': token } : {}),
            ...(cleanPass ? { 'x-backup-passphrase': cleanPass } : {}),
          },
          body: rawJson,
        });
      }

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

    const isLegacyJson = file.name.toLowerCase().endsWith('.json');
    setConfirmDialog({
      isOpen: true,
      title: 'استعادة قاعدة البيانات من ملف خارجي',
      message:
        `هل أنت متأكد من استعادة قاعدة البيانات من الملف الخارجي (${file.name})؟\n` +
        (isLegacyJson
          ? 'تنبيه: ملف JSON هو صيغة استيراد جزئية قديمة (للاستعادة الكاملة يُنصح باستخدام ملف .labbak المشفّر).\n'
          : '') +
        'سيتم أخذ نسخة أمان تلقائية للبيانات الحالية قبل الاستعادة.',
      confirmText: 'نعم، استعد البيانات',
      type: 'warning',
      onConfirm: async () => {
        setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
        await executeRestoreFromExternalFile(file, backupPassphrase);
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

  const isRestrictedLanDevice =
    sessionAuthMode === 'SINGLE_USER' &&
    Boolean(currentUser?.deviceRole) &&
    currentUser?.role !== 'OWNER';
  const isOwnerAllowed =
    (sessionAuthMode !== 'MULTI_USER' && !isRestrictedLanDevice) ||
    currentUser?.role === 'OWNER';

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
            maxWidth: '460px',
            width: '100%',
            padding: '24px',
            borderRadius: '14px',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '10px',
          }}
        >
          <ShieldAlert size={36} color="#ef4444" />
          <h1 style={{ margin: 0, fontSize: '17px', fontWeight: 900, color: 'var(--text-main)' }}>
            صلاحية مقيدة — مخصص لمدير المختبر فقط
          </h1>
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-muted)', lineHeight: 1.6 }}>
            إعدادات الشبكة، النسخ الاحتياطي، وإدارة حسابات الموظفين متاحة فقط لحساب مدير المختبر (OWNER) في وضع تعدد الموظفين.
          </p>
          <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
            <Link href="/" className="btn-secondary" style={{ textDecoration: 'none', padding: '8px 16px' }}>
              العودة للرئيسية
            </Link>
            <Link href="/login" className="btn-primary" style={{ textDecoration: 'none', padding: '8px 16px' }}>
              دخول بحساب المدير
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
                    accept=".labbak,.json,application/octet-stream,application/json"
                    onChange={handleRestoreFromExternalFile}
                    style={{ display: 'none' }}
                  />
                  <span>استعادة (.labbak / .json)</span>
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

              {/* Backup Health Alert (>48h overdue or Low Disk) + Optional Passphrase & Secondary Destination */}
              {backupHealth?.warningMessage && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid rgba(220, 38, 38, 0.35)',
                    backgroundColor: 'rgba(220, 38, 38, 0.08)',
                    color: '#b91c1c',
                    fontSize: '12px',
                    fontWeight: 700,
                  }}
                >
                  ⚠️ {backupHealth.warningMessage}
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '8px' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <label style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)' }}>
                    كلمة مرور تشفير/استعادة خارجية (اختيارية لملفات .labbak)
                  </label>
                  <input
                    type="password"
                    value={backupPassphrase}
                    onChange={(e) => setBackupPassphrase(e.target.value)}
                    placeholder="اتركه فارغاً لاستخدام مفتاح المختبر التلقائي"
                    style={{
                      padding: '7px 10px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '12px',
                    }}
                  />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <label style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)' }}>
                    مجلد نسخ احتياطي ثانوي (قرص D: أو فلاش USB — اختياري)
                  </label>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <input
                      type="text"
                      dir="ltr"
                      value={secondaryBackupDir}
                      onChange={(e) => setSecondaryBackupDir(e.target.value)}
                      placeholder="D:\Labryo_Backups"
                      style={{
                        flex: 1,
                        padding: '7px 10px',
                        borderRadius: '8px',
                        border: '1px solid var(--border-color)',
                        backgroundColor: 'var(--bg-input)',
                        color: 'var(--text-main)',
                        fontSize: '12px',
                      }}
                    />
                    <button
                      type="button"
                      onClick={handleSaveSecondaryBackupDir}
                      disabled={savingSecondaryDir}
                      style={{
                        padding: '7px 12px',
                        borderRadius: '8px',
                        border: '1px solid var(--border-color)',
                        backgroundColor: 'var(--bg-card)',
                        color: '#0f766e',
                        fontSize: '12px',
                        fontWeight: 800,
                        cursor: 'pointer',
                      }}
                    >
                      {savingSecondaryDir ? '...' : 'حفظ'}
                    </button>
                  </div>
                </div>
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

            {/* OWNER-Only Smart Tiered Annual Archiving (archive_YYYY.db) */}
            <AnnualArchivePanel />

            {/* OWNER-Only Deleted Archive / Soft-Disabled Recycle Bin & Atomic Restore (AUD-62) */}
            <DeletedArchivePanel />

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

            {/* Card 2.5: Post-Print Clinical Report Lock Toggle */}
            <div
              dir="rtl"
              style={{
                backgroundColor: 'var(--bg-card)',
                border:
                  labProfile?.lockReportsAfterPrint === true
                    ? '1.5px solid #d97706'
                    : '1px solid var(--border-color)',
                borderRadius: '12px',
                padding: '16px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ flex: '1 1 320px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Lock size={17} color={labProfile?.lockReportsAfterPrint === true ? '#d97706' : '#64748b'} />
                  <div style={{ fontSize: '14.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                    قفل التقارير تلقائياً بعد الطباعة (حماية ISO 15189)
                  </div>
                </div>
                <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600, marginTop: '4px', lineHeight: 1.6 }}>
                  {labProfile?.lockReportsAfterPrint === true
                    ? 'مفعّل: تُقفل النتائج المطبوعة ضد التعديل العشوائي، مع السماح للمدير/الوضع الفردي بإضافة فحوصات إلحاقية (Add-On) أو إجراء «تعديل رسمي» مع ذكر السبب.'
                    : 'معطّل: تبقى التقارير قابلة للتعديل وإضافة الفحوصات مباشرة حتى بعد الطباعة دون الحاجة لسبب تعديل رسمي.'}
                </div>
              </div>
              <button
                type="button"
                disabled={!isOwnerAllowed}
                onClick={async () => {
                  const nextLock = labProfile?.lockReportsAfterPrint !== true;
                  try {
                    await updateLabProfile({ lockReportsAfterPrint: nextLock });
                    toast.success(
                      nextLock
                        ? 'تم تفعيل قفل التقارير التلقائي بعد الطباعة.'
                        : 'تم إيقاف القفل التلقائي بعد الطباعة — يمكن التعديل وإضافة الفحوصات بحرية.'
                    );
                  } catch (err: any) {
                    toast.error(err?.message || 'تعذر حفظ إعداد قفل التقارير');
                  }
                }}
                style={{
                  padding: '9px 18px',
                  borderRadius: '10px',
                  border: 'none',
                  backgroundColor: labProfile?.lockReportsAfterPrint === true ? '#d97706' : '#475569',
                  color: '#ffffff',
                  fontSize: '12.5px',
                  fontWeight: 800,
                  cursor: isOwnerAllowed ? 'pointer' : 'not-allowed',
                  opacity: isOwnerAllowed ? 1 : 0.6,
                  whiteSpace: 'nowrap',
                }}
              >
                {labProfile?.lockReportsAfterPrint === true ? '🔒 مفعل (اضغط للتعطيل)' : '🔓 معطّل (اضغط للتفعيل)'}
              </button>
            </div>

            {/* Card 3: Full Staff, Roles, Credentials & Owner Setup Panel */}
            <StaffManagementPanel
              staffList={staffList}
              loadingStaff={loadingStaff}
              currentAuthMode={currentAuthMode}
              currentUser={currentUser}
              labName={labProfile?.labName}
              onRefreshStaff={loadStaffAndLicense}
              ownerSetupRequestNonce={ownerSetupRequestNonce}
              onEnableMultiUserAfterOwnerSetup={() => applyAuthMode('MULTI_USER')}
            />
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
