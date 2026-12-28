'use client';

import React, { useState, useEffect } from 'react';
import {
  Wifi,
  Server,
  Smartphone,
  Laptop,
  CheckCircle2,
  AlertCircle,
  Copy,
  RefreshCw,
  Trash2,
  ShieldAlert,
  ShieldCheck,
  Zap,
  Activity,
  Radio,
  ExternalLink,
  Power,
  Clock,
  Send,
  UserCheck,
  UserX,
  XCircle,
} from 'lucide-react';
import { useToast } from '../Toast';
import { useConfirmDialog } from '../common/ConfirmModal';
import { formatEnglishTime } from '../../lib/formatters';
import {
  DEFAULT_PAIRED_DEVICE_ROLE,
  SELECTABLE_PAIRED_DEVICE_ROLES,
  getPairedDeviceRoleMeta,
  normalizePairedDeviceRole,
  type PairedDeviceRole,
} from '../../lib/lanDeviceRoles';

interface NetworkSettingsPanelProps {
  labProfile: any;
  updateLabProfile: (updates: any) => Promise<any>;
}

export default function NetworkSettingsPanel({
  labProfile,
  updateLabProfile,
}: NetworkSettingsPanelProps) {
  const toast = useToast();
  const { confirm, confirmModal } = useConfirmDialog();
  const [subTab, setSubTab] = useState<'STATUS' | 'PAIR' | 'DEVICES' | 'DIAG'>('STATUS');
  const [loading, setLoading] = useState(false);
  const [serverInfo, setServerInfo] = useState<any>(null);
  const [pairedDevices, setPairedDevices] = useState<any[]>([]);
  const [pendingRequests, setPendingRequests] = useState<any[]>([]);
  const [diagnostics, setDiagnostics] = useState<any>(null);
  const [copied, setCopied] = useState(false);
  const [pingLatency, setPingLatency] = useState<number | null>(null);
  const [pinging, setPinging] = useState(false);
  const [testingBroadcast, setTestingBroadcast] = useState(false);

  // Settings state preserved
  const [serverBaseUrl, setServerBaseUrl] = useState<string>(labProfile?.serverBaseUrl || '');
  const [whatsappAutoSendEnabled, setWhatsappAutoSendEnabled] = useState<boolean>(Boolean(labProfile?.whatsappAutoSendEnabled));
  const [autoUpdateEnabled, setAutoUpdateEnabled] = useState<boolean>(labProfile?.autoUpdateEnabled !== false);
  const [defaultLanDeviceRole, setDefaultLanDeviceRole] = useState<PairedDeviceRole>(() =>
    normalizePairedDeviceRole(labProfile?.defaultLanDeviceRole, DEFAULT_PAIRED_DEVICE_ROLE)
  );
  const [savingDefaultRole, setSavingDefaultRole] = useState(false);
  const [pendingRoleChoices, setPendingRoleChoices] = useState<Record<string, PairedDeviceRole>>({});
  const [updatingDeviceRoleId, setUpdatingDeviceRoleId] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [desktopAutostart, setDesktopAutostart] = useState<{
    available: boolean;
    enabled: boolean;
    mode: string;
    loading: boolean;
  }>({ available: false, enabled: false, mode: '', loading: false });
  const [thinClientInfo, setThinClientInfo] = useState<{
    available: boolean;
    onlineAvailable?: boolean;
    localAvailable?: boolean;
    modern: {
      fileName: string;
      sizeMb: string;
      version: string;
      downloadUrl: string;
      onlineDownloadUrl?: string | null;
      localDownloadUrl?: string | null;
    } | null;
    win7: {
      fileName: string;
      sizeMb: string;
      version: string;
      downloadUrl: string;
      onlineDownloadUrl?: string | null;
      localDownloadUrl?: string | null;
    } | null;
  } | null>(null);
  const [firewallStatus, setFirewallStatus] = useState<{
    rulesPresent: boolean;
    hasThirdPartyFirewall: boolean;
    thirdPartyFirewalls: Array<{ name: string; vendor: string; hintAr: string }>;
    repairing: boolean;
  } | null>(null);

  const fetchDesktopAutostartStatus = async () => {
    if (typeof window === 'undefined') return;
    const bridge = (window as any).electronDesktop?.autostart;
    if (!bridge || typeof bridge.getStatus !== 'function') {
      setDesktopAutostart((prev) => ({ ...prev, available: false }));
      return;
    }
    try {
      const res = await bridge.getStatus();
      if (res && res.success) {
        setDesktopAutostart({
          available: !res.isLanClientMode,
          enabled: Boolean(res.enabled),
          mode: String(res.mode || ''),
          loading: false,
        });
      }
    } catch {}
  };

  const fetchStatus = async () => {
    try {
      const res = await fetch('/api/network/status');
      const data = await res.json();
      if (data.success) {
        setServerInfo(data);
      }
    } catch (e) {}
  };

  const fetchDevices = async () => {
    try {
      const res = await fetch('/api/network/devices');
      const data = await res.json();
      if (data.success) {
        setPairedDevices(data.paired || []);
        setPendingRequests(data.pending || []);
      }
    } catch (e) {}
  };

  const fetchDiagnostics = async () => {
    try {
      const fwBridge = typeof window !== 'undefined' ? (window as any).electronDesktop?.firewall : null;
      if (fwBridge && typeof fwBridge.getStatus === 'function') {
        fwBridge
          .getStatus()
          .then((fw: any) => {
            if (fw && fw.success) {
              setFirewallStatus((prev) => ({
                rulesPresent: Boolean(fw.rulesPresent),
                hasThirdPartyFirewall: Boolean(fw.hasThirdPartyFirewall),
                thirdPartyFirewalls: Array.isArray(fw.thirdPartyFirewalls) ? fw.thirdPartyFirewalls : [],
                repairing: Boolean(prev?.repairing),
              }));
            }
          })
          .catch(() => {});
      }

      const res = await fetch('/api/network/diagnostics');
      const data = await res.json();
      if (data.success) {
        setDiagnostics(data);
        if (data.firewall) {
          setFirewallStatus((prev) => ({
            rulesPresent: Boolean(data.firewall.rulesPresent),
            hasThirdPartyFirewall: Boolean(data.firewall.hasThirdPartyFirewall),
            thirdPartyFirewalls: Array.isArray(data.firewall.thirdPartyFirewalls)
              ? data.firewall.thirdPartyFirewalls
              : [],
            repairing: Boolean(prev?.repairing),
          }));
        }
      }
    } catch (e) {}
  };

  useEffect(() => {
    fetchStatus();
    fetchDevices();
    fetchDiagnostics();
    fetchDesktopAutostartStatus();
    fetch('/api/network/shortcut?format=thin_client_status', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && d.success) {
          setThinClientInfo({
            available: Boolean(d.available),
            onlineAvailable: Boolean(d.onlineAvailable),
            localAvailable: Boolean(d.localAvailable),
            modern: d.modern || null,
            win7: d.win7 || null,
          });
        }
      })
      .catch(() => {});

    const interval = setInterval(() => {
      fetchStatus();
      fetchDevices();
      if (subTab === 'DIAG') fetchDiagnostics();
    }, 4000);

    return () => clearInterval(interval);
  }, [subTab]);

  useEffect(() => {
    setDefaultLanDeviceRole(
      normalizePairedDeviceRole(labProfile?.defaultLanDeviceRole, DEFAULT_PAIRED_DEVICE_ROLE)
    );
  }, [labProfile?.defaultLanDeviceRole]);

  // Decoupled from web-only server releases: safe verified Thin Client fallback before live API hydrates
  const fallbackThinClientVersion = '2.5.6';

  const downloadThinClientInstaller = (variant: 'modern' | 'win7' = 'modern') => {
    const fallbackUrl =
      variant === 'win7'
        ? `https://github.com/hasden1999/lab-releases/releases/download/v${fallbackThinClientVersion}/Labryo.LIMS.Client.Win7-x64.Setup.${fallbackThinClientVersion}.exe`
        : `https://github.com/hasden1999/lab-releases/releases/download/v${fallbackThinClientVersion}/Labryo.LIMS.Client.Setup.${fallbackThinClientVersion}.exe`;
    const fallbackName =
      variant === 'win7'
        ? `Labryo.LIMS.Client.Win7-x64.Setup.${fallbackThinClientVersion}.exe`
        : `Labryo.LIMS.Client.Setup.${fallbackThinClientVersion}.exe`;
    const target = variant === 'win7' ? thinClientInfo?.win7 : thinClientInfo?.modern;
    const href = target?.onlineDownloadUrl || target?.downloadUrl || fallbackUrl;
    const fileName = target?.fileName || fallbackName;
    const isExternalHttpUrl =
      /^https?:\/\//i.test(href) &&
      (typeof window === 'undefined' || !href.startsWith(window.location.origin));
    const desktopBridge = typeof window !== 'undefined' ? (window as any).electronDesktop : null;

    if (isExternalHttpUrl && desktopBridge && typeof desktopBridge.openExternal === 'function') {
      desktopBridge.openExternal(href);
    } else {
      const a = document.createElement('a');
      a.href = href;
      if (isExternalHttpUrl) {
        a.target = '_blank';
      }
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
    toast.success(
      `جاري فتح رابط تحميل تطبيق العميل النحيف الرسمي في المتصفح (${fileName})! شغّله على أي حاسبة فرعية للعمل بدون متصفح ومع طباعة باركود صامتة واكتشاف تلقائي للشبكة.`,
      'تطبيق الحواسيب الفرعية (Thin Client)'
    );
  };

  const downloadFirewallFixTool = async () => {
    const fwBridge = typeof window !== 'undefined' ? (window as any).electronDesktop?.firewall : null;
    if (fwBridge && typeof fwBridge.repairNow === 'function') {
      setFirewallStatus((prev) => (prev ? { ...prev, repairing: true } : { rulesPresent: false, hasThirdPartyFirewall: false, thirdPartyFirewalls: [], repairing: true }));
      try {
        const res = await fwBridge.repairNow();
        if (res && res.success) {
          setFirewallStatus({
            rulesPresent: Boolean(res.rulesPresent),
            hasThirdPartyFirewall: Boolean(res.hasThirdPartyFirewall),
            thirdPartyFirewalls: Array.isArray(res.thirdPartyFirewalls) ? res.thirdPartyFirewalls : [],
            repairing: false,
          });
          toast.success(
            res.message || 'تم فتح منافذ الشبكة المحلية ودعم تعدد الراوترات تلقائياً بنجاح!',
            'جدار الحماية للشبكة'
          );
          fetchDiagnostics();
          return;
        }
      } catch {}
      setFirewallStatus((prev) => (prev ? { ...prev, repairing: false } : null));
    }

    const a = document.createElement('a');
    a.href = '/api/network/shortcut?format=firewall_fix';
    a.download = 'Labryo_Fix_LAN_Firewall.cmd';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    toast.info(
      'تم تحميل أداة إصلاح جدار الحماية! شغّلها على الحاسبة الرئيسية لفتح منافذ الشبكة المحلية ودعم تعدد الراوترات بأمان.',
      'إصلاح جدار الحماية'
    );
  };

  const handleSelectPreferredIp = async (ip: string | null) => {
    try {
      const res = await fetch('/api/network/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set_preferred_ip', ip }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message || 'تم تحديث كرت الشبكة المفضّل', 'شبكة المختبر');
        await fetchStatus();
      } else {
        toast.error(data.error || 'تعذر تغيير كرت الشبكة', 'تنبيه');
      }
    } catch {
      toast.error('تعذر تحديث كرت الشبكة', 'خطأ');
    }
  };

  const copyLanUrl = (url: string) => {
    navigator.clipboard.writeText(url);
    setCopied(true);
    toast.success('تم نسخ الرابط إلى الحافظة', 'تم النسخ');
    setTimeout(() => setCopied(false), 2000);
  };

  const handleToggleStartup = async () => {
    // AUD-63: Manage real Windows auto-start via Electron Desktop IPC (Task Scheduler / Login Item), never broken .url shortcuts
    const bridge = typeof window !== 'undefined' ? (window as any).electronDesktop?.autostart : null;
    if (!bridge || typeof bridge.setEnabled !== 'function') {
      toast.info(
        'يُضبط التشغيل التلقائي من نافذة تطبيق لابريو على الحاسوب الرئيسي أو عبر أيقونة شريط النظام.',
        'التشغيل التلقائي'
      );
      return;
    }
    setDesktopAutostart((prev) => ({ ...prev, loading: true }));
    try {
      const nextEnabled = !desktopAutostart.enabled;
      const res = await bridge.setEnabled(nextEnabled);
      if (res?.success) {
        setDesktopAutostart({
          available: !res.isLanClientMode,
          enabled: Boolean(res.enabled),
          mode: String(res.mode || ''),
          loading: false,
        });
        toast.success(
          res.message || (res.enabled ? 'تم تفعيل التشغيل التلقائي مع بدء الويندوز' : 'تم إيقاف التشغيل التلقائي'),
          'التشغيل التلقائي'
        );
      } else {
        setDesktopAutostart((prev) => ({ ...prev, loading: false }));
        toast.error(res?.error || 'تعذر تغيير إعداد التشغيل التلقائي', 'خطأ');
      }
    } catch {
      setDesktopAutostart((prev) => ({ ...prev, loading: false }));
      toast.error('تعذر تغيير إعداد التشغيل التلقائي', 'خطأ');
    }
  };

  const handleChangeDefaultLanDeviceRole = async (nextRole: PairedDeviceRole) => {
    const normalized = normalizePairedDeviceRole(nextRole, DEFAULT_PAIRED_DEVICE_ROLE);
    setDefaultLanDeviceRole(normalized);
    setSavingDefaultRole(true);
    try {
      await updateLabProfile({ defaultLanDeviceRole: normalized });
      const meta = getPairedDeviceRoleMeta(normalized);
      toast.success(
        `تم ضبط الصلاحية الافتراضية للأجهزة الفرعية الجديدة على: ${meta.labelAr}`,
        'صلاحيات الأجهزة الفرعية'
      );
    } catch (e: any) {
      toast.error(e?.message || 'تعذر حفظ الصلاحية الافتراضية للأجهزة الفرعية', 'خطأ');
    } finally {
      setSavingDefaultRole(false);
    }
  };

  const handleApprovePairing = async (requestId: string, role?: PairedDeviceRole) => {
    const effectiveRole = normalizePairedDeviceRole(
      role ?? pendingRoleChoices[requestId] ?? defaultLanDeviceRole,
      defaultLanDeviceRole
    );
    try {
      const res = await fetch('/api/network/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve', requestId, role: effectiveRole }),
      });
      const data = await res.json();
      if (data.success) {
        const meta = getPairedDeviceRoleMeta(data.device?.role || effectiveRole);
        toast.success(
          `تم قبول اقتران الجهاز "${data.device.name}" بصلاحية (${meta.shortLabelAr}) بنجاح`,
          'تم الاقتران'
        );
        setPendingRoleChoices((prev) => {
          const next = { ...prev };
          delete next[requestId];
          return next;
        });
        fetchDevices();
      } else {
        toast.error(data.error || 'تعذر اعتماد الجهاز', 'خطأ');
      }
    } catch {
      toast.error('حدث خطأ أثناء اعتماد الجهاز', 'خطأ');
    }
  };

  const handleChangeDeviceRole = async (
    deviceId: string,
    deviceName: string,
    nextRole: PairedDeviceRole
  ) => {
    setUpdatingDeviceRoleId(deviceId);
    try {
      const res = await fetch('/api/network/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set_role', deviceId, role: nextRole }),
      });
      const data = await res.json();
      if (data.success) {
        const meta = getPairedDeviceRoleMeta(data.device?.role || nextRole);
        toast.success(
          `تم تحديث صلاحية الجهاز "${deviceName}" إلى (${meta.shortLabelAr}) فوراً`,
          'صلاحيات الأجهزة'
        );
        fetchDevices();
      } else {
        toast.error(data.error || 'تعذر تحديث صلاحية الجهاز', 'خطأ');
      }
    } catch {
      toast.error('حدث خطأ أثناء تحديث صلاحية الجهاز', 'خطأ');
    } finally {
      setUpdatingDeviceRoleId(null);
    }
  };

  const handleRejectPairing = async (requestId: string) => {
    try {
      const res = await fetch('/api/network/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reject', requestId }),
      });
      const data = await res.json();
      if (data.success) {
        toast.info('تم رفض طلب الاقتران', 'تم الرفض');
        fetchDevices();
      }
    } catch {}
  };

  const handleRevokeDevice = async (deviceId: string, name: string) => {
    const confirmed = await confirm({
      title: 'إلغاء اقتران الجهاز',
      message: `هل أنت متأكد من حذف وإلغاء اقتران الجهاز "${name}"؟ سيفقد حق الوصول فوراً.`,
      confirmText: 'نعم، إلغاء الاقتران',
      cancelText: 'إلغاء',
      variant: 'danger',
    });
    if (!confirmed) {
      return;
    }
    try {
      const res = await fetch('/api/network/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'revoke', deviceId }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success(`تم حذف الجهاز "${name}" بنجاح`, 'تم الحذف');
        fetchDevices();
      }
    } catch {}
  };

  const handleToggleBlock = async (deviceId: string, isBlocked: boolean) => {
    try {
      const res = await fetch('/api/network/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: isBlocked ? 'unblock' : 'block', deviceId }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success(isBlocked ? 'تم فك حظر الجهاز' : 'تم حظر الجهاز', 'إدارة الأجهزة');
        fetchDevices();
      }
    } catch {}
  };

  const handleTestPing = async () => {
    try {
      setPinging(true);
      const t0 = performance.now();
      const res = await fetch('/api/network/diagnostics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ping' }),
      });
      const t1 = performance.now();
      await res.json();
      setPingLatency(Math.round(t1 - t0));
      toast.success(`زمن الاستجابة: ${Math.round(t1 - t0)}ms`, 'اختبار السرعة');
    } catch {
      setPingLatency(-1);
      toast.error('فشل قياس زمن الاستجابة', 'خطأ');
    } finally {
      setPinging(false);
    }
  };

  const handleTestBroadcast = async () => {
    try {
      setTestingBroadcast(true);
      const res = await fetch('/api/network/diagnostics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'test_broadcast', message: 'بث تجريبي لفحص تزامن الأجهزة' }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success(`تم بث الحدث اللحظي #${data.event.eventId} لجميع الأجهزة المتصلة`, 'بث تجريبي');
        fetchDiagnostics();
      }
    } catch {
      toast.error('تعذر إرسال البث التجريبي', 'خطأ');
    } finally {
      setTestingBroadcast(false);
    }
  };

  const handleSaveNetworkSettings = async () => {
    try {
      setSavingSettings(true);
      await updateLabProfile({
        serverBaseUrl,
        whatsappAutoSendEnabled,
        autoUpdateEnabled,
      });
      toast.success('تم حفظ إعدادات الشبكة بنجاح!', 'تم الحفظ');
    } catch (e: any) {
      toast.error(e?.message || 'فشل حفظ الإعدادات', 'خطأ');
    } finally {
      setSavingSettings(false);
    }
  };

  const formatUptime = (seconds: number) => {
    if (!seconds || seconds <= 0) return '0 دقيقة';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    if (h > 0) return `${h} ساعة و ${m} دقيقة`;
    if (m > 0) return `${m} دقيقة و ${s} ثانية`;
    return `${s} ثانية`;
  };

  const lanUrl = serverInfo?.lanUrl || 'http://127.0.0.1:8080';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }} dir="rtl">
      {/* 4 Tabs Navigation Bar */}
      <div
        style={{
          display: 'flex',
          gap: '8px',
          background: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '12px',
          padding: '6px',
        }}
      >
        <button
          type="button"
          onClick={() => setSubTab('STATUS')}
          style={{
            flex: 1,
            padding: '10px 14px',
            borderRadius: '8px',
            border: 'none',
            fontSize: '13px',
            fontWeight: 800,
            cursor: 'pointer',
            background: subTab === 'STATUS' ? 'rgba(6, 182, 212, 0.15)' : 'transparent',
            color: subTab === 'STATUS' ? 'var(--accent-cyan)' : 'var(--text-muted)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            transition: 'all 0.15s',
          }}
        >
          <Server size={16} />
          <span>1. حالة السيرفر المركزي</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('PAIR')}
          style={{
            flex: 1,
            padding: '10px 14px',
            borderRadius: '8px',
            border: 'none',
            fontSize: '13px',
            fontWeight: 800,
            cursor: 'pointer',
            background: subTab === 'PAIR' ? 'rgba(6, 182, 212, 0.15)' : 'transparent',
            color: subTab === 'PAIR' ? 'var(--accent-cyan)' : 'var(--text-muted)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            position: 'relative',
            transition: 'all 0.15s',
          }}
        >
          <Smartphone size={16} />
          <span>2. ربط جهاز جديد</span>
          {pendingRequests.length > 0 && (
            <span
              style={{
                background: '#ef4444',
                color: '#fff',
                fontSize: '11px',
                fontWeight: 900,
                borderRadius: '10px',
                padding: '1px 6px',
              }}
            >
              {pendingRequests.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setSubTab('DEVICES')}
          style={{
            flex: 1,
            padding: '10px 14px',
            borderRadius: '8px',
            border: 'none',
            fontSize: '13px',
            fontWeight: 800,
            cursor: 'pointer',
            background: subTab === 'DEVICES' ? 'rgba(6, 182, 212, 0.15)' : 'transparent',
            color: subTab === 'DEVICES' ? 'var(--accent-cyan)' : 'var(--text-muted)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            transition: 'all 0.15s',
          }}
        >
          <Laptop size={16} />
          <span>3. الأجهزة المتصلة ({pairedDevices.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('DIAG')}
          style={{
            flex: 1,
            padding: '10px 14px',
            borderRadius: '8px',
            border: 'none',
            fontSize: '13px',
            fontWeight: 800,
            cursor: 'pointer',
            background: subTab === 'DIAG' ? 'rgba(6, 182, 212, 0.15)' : 'transparent',
            color: subTab === 'DIAG' ? 'var(--accent-cyan)' : 'var(--text-muted)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            transition: 'all 0.15s',
          }}
        >
          <Activity size={16} />
          <span>4. التشخيص والسرعة</span>
        </button>
      </div>

      {/* ============================================================ */}
      {/* TAB 1: SERVER STATUS */}
      {/* ============================================================ */}
      {subTab === 'STATUS' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          {/* Static IP Warning Alert */}
          {firewallStatus && !firewallStatus.rulesPresent && serverInfo?.isWindows && (
            <div
              style={{
                background: 'rgba(239, 68, 68, 0.09)',
                border: '1px solid rgba(239, 68, 68, 0.35)',
                borderRadius: '12px',
                padding: '15px 16px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '12px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', flex: 1, minWidth: '240px' }}>
                <ShieldAlert size={21} color="#f87171" style={{ flexShrink: 0, marginTop: '2px' }} />
                <div style={{ fontSize: '12.5px', color: 'var(--text-main)', lineHeight: '1.6' }}>
                  <strong style={{ color: '#f87171', display: 'block', fontSize: '13.5px' }}>
                    قواعد الشبكة متعددة الراوترات غير مفعّلة بعد في جدار حماية ويندوز
                  </strong>
                  لتجنب حجب الأجهزة المتصلة عبر راوتر ثانٍ أو مقوّي إشارة (أو عند تشغيل نسخة Portable)، اضغط الزر المقابل لتفعيلها تلقائياً بضغطة واحدة.
                </div>
              </div>
              <button
                type="button"
                disabled={firewallStatus.repairing}
                onClick={downloadFirewallFixTool}
                style={{
                  background: '#ef4444',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '8px',
                  padding: '8px 14px',
                  fontSize: '12px',
                  fontWeight: 800,
                  cursor: firewallStatus.repairing ? 'wait' : 'pointer',
                }}
              >
                {firewallStatus.repairing ? 'جاري التفعيل...' : 'تفعيل قواعد الشبكة الآن'}
              </button>
            </div>
          )}

          {firewallStatus?.hasThirdPartyFirewall && (
            <div
              style={{
                background: 'rgba(56, 189, 248, 0.08)',
                border: '1px solid rgba(56, 189, 248, 0.32)',
                borderRadius: '12px',
                padding: '15px 16px',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}
            >
              {firewallStatus.thirdPartyFirewalls.map((fw) => (
                <div key={fw.name} style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                  <ShieldCheck size={20} color="#38bdf8" style={{ flexShrink: 0, marginTop: '2px' }} />
                  <div style={{ fontSize: '12.5px', color: 'var(--text-main)', lineHeight: '1.65' }}>
                    <strong style={{ color: '#38bdf8', display: 'block', fontSize: '13.5px' }}>
                      تم رصد جدار حماية خارجي نشط على السيرفر: {fw.name}
                    </strong>
                    <span>{fw.hintAr}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div
            style={{
              background: 'rgba(245, 158, 11, 0.08)',
              border: '1px solid rgba(245, 158, 11, 0.3)',
              borderRadius: '12px',
              padding: '16px',
              display: 'flex',
              alignItems: 'flex-start',
              gap: '12px',
            }}
          >
            <AlertCircle size={22} color="#f59e0b" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div style={{ fontSize: '12.5px', color: 'var(--text-main)', lineHeight: '1.6' }}>
              <strong style={{ color: '#f59e0b', display: 'block', fontSize: '13.5px', marginBottom: '2px' }}>
                تنبيه هام: حجز وتثبيت عنوان IP السيرفر المركزي
              </strong>
              لضمان ثبات اتصال باقي الأجهزة وعدم تغير الرابط عند انقطاع الكهرباء أو إعادة تشغيل الراوتر، يُرجى حجز عنوان IP ثابت لهذا الجهاز (عبر ميزة Static IP / DHCP Reservation في صفحة الراوتر).
            </div>
          </div>

          {/* Quick Metrics Cards */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>عنوان السيرفر المحلي (LAN IP)</div>
              <div style={{ fontSize: '18px', fontWeight: 900, color: 'var(--accent-cyan)', fontFamily: 'monospace', direction: 'ltr', marginTop: '4px' }}>
                {serverInfo?.ip || '127.0.0.1'}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginTop: '4px' }}>المنفذ: {serverInfo?.port || 8080}</div>
            </div>

            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>الأجهزة المتصلة حالياً</div>
              <div style={{ fontSize: '20px', fontWeight: 900, color: '#10b981', marginTop: '4px' }}>
                {serverInfo?.connectedCount || 0} جهاز
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginTop: '4px' }}>
                المقترنة: {serverInfo?.pairedCount || 0} | قنوات البث الحية: {serverInfo?.activeSSECount || 0}
              </div>
            </div>

            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>مدة تشغيل الخادم (Uptime)</div>
              <div style={{ fontSize: '16px', fontWeight: 900, color: 'var(--text-main)', marginTop: '4px' }}>
                {formatUptime(serverInfo?.uptimeSeconds)}
              </div>
              <div style={{ fontSize: '11px', color: '#10b981', marginTop: '4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                <CheckCircle2 size={13} />
                <span>مصدر الحقيقة النشط</span>
              </div>
            </div>

            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>التشغيل التلقائي مع الويندوز</div>
              <div
                style={{
                  fontSize: '14px',
                  fontWeight: 800,
                  color: desktopAutostart.available
                    ? desktopAutostart.enabled
                      ? '#10b981'
                      : 'var(--text-muted)'
                    : 'var(--text-muted)',
                  marginTop: '4px',
                }}
              >
                {desktopAutostart.available
                  ? desktopAutostart.enabled
                    ? 'مفعّل (يعمل تلقائياً بعد الكهرباء)'
                    : 'معطل'
                  : 'يُدار من تطبيق السيرفر الرئيسي'}
              </div>
              {desktopAutostart.available ? (
                <button
                  type="button"
                  disabled={desktopAutostart.loading}
                  onClick={handleToggleStartup}
                  style={{
                    background: 'transparent',
                    border: '1px solid var(--border-color)',
                    borderRadius: '6px',
                    padding: '3px 8px',
                    fontSize: '11px',
                    color: 'var(--accent-cyan)',
                    fontWeight: 700,
                    cursor: desktopAutostart.loading ? 'wait' : 'pointer',
                    marginTop: '6px',
                  }}
                >
                  {desktopAutostart.enabled ? 'إلغاء التفعيل' : 'تفعيل مع بدء التشغيل'}
                </button>
              ) : (
                <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', marginTop: '6px' }}>
                  افتح الإعدادات على الحاسوب الرئيسي أو من أيقونة شريط النظام
                </div>
              )}
            </div>
          </div>

          {/* Connect Gateway URL Card */}
          <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '20px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--accent-cyan)', fontWeight: 800, fontSize: '15px' }}>
                <Radio size={20} />
                <span>رابط صفحة ربط وتثبيت التطبيق على الأجهزة الأخرى (/connect)</span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <a
                  href="/connect"
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    background: 'rgba(6, 182, 212, 0.15)',
                    color: 'var(--accent-cyan)',
                    padding: '6px 12px',
                    borderRadius: '6px',
                    fontSize: '12px',
                    fontWeight: 800,
                    textDecoration: 'none',
                  }}
                >
                  <span>معاينة الصفحة</span>
                  <ExternalLink size={13} />
                </a>
                <button
                  type="button"
                  onClick={() => downloadThinClientInstaller('modern')}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    background: 'linear-gradient(135deg, #059669 0%, #10b981 100%)',
                    color: '#fff',
                    border: 'none',
                    padding: '6px 14px',
                    borderRadius: '6px',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  <Laptop size={14} />
                  <span>
                    تحميل تطبيق الأجهزة الفرعية Win 10/11 (من الإنترنت)
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => downloadThinClientInstaller('win7')}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    background: 'rgba(56, 189, 248, 0.14)',
                    color: 'var(--accent-cyan)',
                    border: '1px solid rgba(56, 189, 248, 0.35)',
                    padding: '6px 12px',
                    borderRadius: '6px',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  <Laptop size={14} />
                  <span>نسخة Win 7/8</span>
                </button>
                {serverInfo?.isWindows && (
                  <button
                    type="button"
                    onClick={downloadFirewallFixTool}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      background: 'rgba(245, 158, 11, 0.14)',
                      color: '#f59e0b',
                      border: '1px solid rgba(245, 158, 11, 0.35)',
                      padding: '6px 12px',
                      borderRadius: '6px',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    <ShieldCheck size={14} />
                    <span>إصلاح جدار الحماية للشبكة (للسيرفر)</span>
                  </button>
                )}
              </div>
            </div>

            <p style={{ fontSize: '12.5px', color: 'var(--text-muted)', lineHeight: '1.6', marginBottom: '14px' }}>
              افتح هذا الرابط على أي حاسبة أو جهاز لوحي أو هاتف في نفس شبكة الواي فاي المحلية (يعمل بدون إنترنت)، وسيحصل الجهاز على كود اقتران وتظهر أزرار تثبيت الأيقونة الرسمية مباشرة:
            </p>

            <div
              style={{
                background: 'var(--bg-card-subtle)',
                border: '1px solid var(--border-color)',
                borderRadius: '8px',
                padding: '10px 14px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
                flexWrap: 'wrap',
              }}
            >
              <span style={{ fontFamily: 'monospace', fontSize: '14px', color: 'var(--accent-cyan)', direction: 'ltr' }}>
                {lanUrl}/connect
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => copyLanUrl(`${lanUrl}/connect`)}
                  style={{
                    background: copied ? '#10b981' : 'var(--bg-card)',
                    color: copied ? '#fff' : 'var(--text-main)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '6px',
                    padding: '5px 12px',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                >
                  {copied ? <CheckCircle2 size={13} /> : <Copy size={13} />}
                  <span>{copied ? 'تم النسخ' : 'نسخ الرابط'}</span>
                </button>
              </div>
            </div>

            {Array.isArray(serverInfo?.interfaces) && serverInfo.interfaces.length > 1 && (
              <div
                style={{
                  marginTop: '14px',
                  padding: '12px 14px',
                  borderRadius: '10px',
                  background: 'rgba(2, 132, 199, 0.06)',
                  border: '1px solid rgba(56, 189, 248, 0.25)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' }}>
                  <div style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--text-main)' }}>
                    كروت الشبكة المكتشفة على السيرفر (لا يؤثر الاختيار على كيبل أجهزة التحليل الطبية):
                  </div>
                  {serverInfo?.preferredIp && (
                    <button
                      type="button"
                      onClick={() => handleSelectPreferredIp(null)}
                      style={{
                        background: 'transparent',
                        border: '1px solid var(--border-color)',
                        borderRadius: '6px',
                        padding: '3px 9px',
                        fontSize: '11px',
                        fontWeight: 700,
                        color: 'var(--accent-cyan)',
                        cursor: 'pointer',
                      }}
                    >
                      إعادة للاختيار التلقائي
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {serverInfo.interfaces.map((nic: any) => {
                    const isActive = nic.address === serverInfo.ip;
                    return (
                      <button
                        key={`${nic.name}-${nic.address}`}
                        type="button"
                        onClick={() => handleSelectPreferredIp(nic.address)}
                        style={{
                          background: isActive ? 'rgba(16, 185, 129, 0.14)' : 'var(--bg-card)',
                          border: isActive ? '1px solid rgba(16, 185, 129, 0.5)' : '1px solid var(--border-color)',
                          borderRadius: '8px',
                          padding: '7px 11px',
                          cursor: 'pointer',
                          textAlign: 'right',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '2px',
                        }}
                      >
                        <span style={{ fontSize: '12px', fontWeight: 800, color: isActive ? '#10b981' : 'var(--text-main)', fontFamily: 'monospace', direction: 'ltr' }}>
                          {nic.address} {isActive ? '✓' : ''}
                        </span>
                        <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                          {nic.name} — {nic.hasDefaultGateway ? 'شبكة المختبر / الراوتر' : 'بدون بوابة (كيبل جهاز غالباً)'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Default Secondary Devices Permission Policy Card */}
          <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '18px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#059669', fontWeight: 800, fontSize: '15px' }}>
                <ShieldCheck size={20} />
                <span>الصلاحية الافتراضية للأجهزة الفرعية عند الربط</span>
              </div>
              <span
                style={{
                  fontSize: '11.5px',
                  fontWeight: 800,
                  padding: '3px 10px',
                  borderRadius: '999px',
                  background: getPairedDeviceRoleMeta(defaultLanDeviceRole).badgeBg,
                  color: getPairedDeviceRoleMeta(defaultLanDeviceRole).badgeColor,
                  border: `1px solid ${getPairedDeviceRoleMeta(defaultLanDeviceRole).badgeBorder}`,
                }}
              >
                {getPairedDeviceRoleMeta(defaultLanDeviceRole).shortLabelAr}
              </span>
            </div>

            <p style={{ margin: '0 0 12px 0', fontSize: '12.5px', color: 'var(--text-muted)', lineHeight: '1.65' }}>
              بشكل افتراضي عند تثبيت البرنامج، تُمنح أي حاسبة فرعية يتم ربطها بالشبكة المحلية <strong>كامل الصلاحيات</strong> (مطابقة للحاسبة الرئيسية) ما لم يحدد صاحب المختبر صلاحية مقيّدة لها هنا أو من تبويب «الأجهزة المتصلة».
            </p>

            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <label
                htmlFor="default-lan-device-role"
                style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--text-main)' }}
              >
                صلاحية الأجهزة الجديدة افتراضياً:
              </label>
              <select
                id="default-lan-device-role"
                value={defaultLanDeviceRole}
                disabled={savingDefaultRole}
                onChange={(e) => handleChangeDefaultLanDeviceRole(e.target.value as PairedDeviceRole)}
                className="input-control"
                style={{
                  minWidth: '280px',
                  padding: '7px 12px',
                  fontSize: '12.5px',
                  fontWeight: 700,
                  borderRadius: '8px',
                }}
              >
                {SELECTABLE_PAIRED_DEVICE_ROLES.map((r) => {
                  const meta = getPairedDeviceRoleMeta(r);
                  return (
                    <option key={r} value={r}>
                      {meta.labelAr}
                    </option>
                  );
                })}
              </select>
            </div>

            <div style={{ fontSize: '11.5px', color: 'var(--text-dim)', marginTop: '10px', lineHeight: '1.6' }}>
              {getPairedDeviceRoleMeta(defaultLanDeviceRole).descriptionAr}
            </div>
          </div>

          {/* Desktop & External Portal Settings */}
          <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '18px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--accent-emerald)', fontWeight: 800, fontSize: '15px', marginBottom: '12px' }}>
              <Zap size={20} />
              <span>خيارات البوابة الخارجية والإرسال التلقائي</span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '16px' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '13px', fontWeight: 700, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={whatsappAutoSendEnabled}
                  onChange={(e) => setWhatsappAutoSendEnabled(e.target.checked)}
                />
                تفعيل الإرسال التلقائي لرسائل الواتساب للمرضى فور اكتمال النتيجة
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '13px', fontWeight: 700, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={autoUpdateEnabled}
                  onChange={(e) => setAutoUpdateEnabled(e.target.checked)}
                />
                الكشف التلقائي عن تحديثات النظام الجديدة
              </label>
            </div>

            <div>
              <label className="input-label" style={{ fontWeight: 700, marginBottom: '6px', display: 'block' }}>
                رابط الخادم العام / دومين المختبر الخارجي (Server Base URL):
              </label>
              <input
                type="text"
                className="input-control"
                placeholder="مثال: https://results.mylab.com أو اتركه فارغاً للاعتماد المحلي"
                value={serverBaseUrl}
                onChange={(e) => setServerBaseUrl(e.target.value)}
                style={{ fontFamily: 'monospace', direction: 'ltr', textAlign: 'left', width: '100%', padding: '9px 12px' }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '14px' }}>
              <button
                type="button"
                onClick={handleSaveNetworkSettings}
                disabled={savingSettings}
                className="btn-primary"
                style={{ padding: '8px 18px', fontSize: '12.5px' }}
              >
                {savingSettings ? 'جاري الحفظ...' : 'حفظ الإعدادات'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB 2: PAIR DEVICE */}
      {/* ============================================================ */}
      {subTab === 'PAIR' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {/* Pending Requests Section */}
          <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '20px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--accent-cyan)', fontWeight: 800, fontSize: '15px' }}>
                <ShieldCheck size={20} />
                <span>طلبات الاقتران المعلقة بانتظار موافقة المدير ({pendingRequests.length})</span>
              </div>
              <button
                type="button"
                onClick={fetchDevices}
                style={{
                  background: 'transparent',
                  border: '1px solid var(--border-color)',
                  borderRadius: '6px',
                  padding: '4px 10px',
                  fontSize: '12px',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                <RefreshCw size={12} />
                <span>تحديث</span>
              </button>
            </div>

            {pendingRequests.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)', fontSize: '13px' }}>
                لا توجد طلبات اقتران معلقة حالياً. عند فتح صفحة <code>/connect</code> من جهاز جديد، سيظهر طلبه ورمزه هنا مباشرة.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {pendingRequests.map((req) => (
                  <div
                    key={req.requestId}
                    style={{
                      background: 'rgba(6, 182, 212, 0.05)',
                      border: '1px solid rgba(6, 182, 212, 0.25)',
                      borderRadius: '10px',
                      padding: '14px 16px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: '12px',
                    }}
                  >
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <strong style={{ fontSize: '14px', color: 'var(--text-main)' }}>{req.name}</strong>
                        <span style={{ fontSize: '11px', background: 'var(--bg-card)', border: '1px solid var(--border-color)', padding: '2px 8px', borderRadius: '12px', color: 'var(--text-muted)' }}>
                          {req.platform}
                        </span>
                        <span style={{ fontFamily: 'monospace', fontSize: '12px', color: 'var(--text-muted)' }}>
                          ({req.ip})
                        </span>
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginTop: '4px' }}>
                        الطلب مرسل منذ {Math.round((Date.now() - req.requestedAt) / 1000)} ثانية
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                      <div style={{ textAlign: 'center' }}>
                        <span style={{ fontSize: '10.5px', color: 'var(--text-muted)', display: 'block' }}>كود الاقتران المطلوب</span>
                        <span style={{ fontFamily: 'monospace', fontSize: '20px', fontWeight: 900, color: 'var(--accent-cyan)', letterSpacing: '2px' }}>
                          {req.code}
                        </span>
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                        <label
                          htmlFor={`pair-role-${req.requestId}`}
                          style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 700 }}
                        >
                          صلاحية الجهاز
                        </label>
                        <select
                          id={`pair-role-${req.requestId}`}
                          value={pendingRoleChoices[req.requestId] || defaultLanDeviceRole}
                          onChange={(e) =>
                            setPendingRoleChoices((prev) => ({
                              ...prev,
                              [req.requestId]: e.target.value as PairedDeviceRole,
                            }))
                          }
                          className="input-control"
                          style={{
                            padding: '5px 10px',
                            fontSize: '12px',
                            fontWeight: 700,
                            borderRadius: '6px',
                            minWidth: '185px',
                          }}
                        >
                          {SELECTABLE_PAIRED_DEVICE_ROLES.map((r) => (
                            <option key={r} value={r}>
                              {getPairedDeviceRoleMeta(r).labelAr}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div style={{ display: 'flex', gap: '6px' }}>
                        <button
                          type="button"
                          onClick={() =>
                            handleApprovePairing(
                              req.requestId,
                              pendingRoleChoices[req.requestId] || defaultLanDeviceRole
                            )
                          }
                          style={{
                            background: '#10b981',
                            color: '#fff',
                            border: 'none',
                            borderRadius: '6px',
                            padding: '7px 14px',
                            fontSize: '12.5px',
                            fontWeight: 800,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          <UserCheck size={14} />
                          <span>قبول واعتماد</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRejectPairing(req.requestId)}
                          style={{
                            background: 'rgba(239, 68, 68, 0.15)',
                            color: '#f87171',
                            border: '1px solid rgba(239, 68, 68, 0.3)',
                            borderRadius: '6px',
                            padding: '7px 12px',
                            fontSize: '12.5px',
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          <UserX size={14} />
                          <span>رفض</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* QR Code & Link Card */}
          <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '20px', display: 'flex', alignItems: 'center', gap: '24px', flexWrap: 'wrap' }}>
            <div style={{ background: '#fff', padding: '10px', borderRadius: '12px', flexShrink: 0, boxShadow: '0 4px 14px rgba(0,0,0,0.2)' }}>
              {serverInfo?.qrDataUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={serverInfo.qrDataUrl} alt="QR Code" style={{ width: '160px', height: '160px', display: 'block' }} />
              ) : (
                <div style={{ width: '160px', height: '160px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#000' }}>
                  جاري التوليد...
                </div>
              )}
            </div>

            <div style={{ flex: 1, minWidth: '240px' }}>
              <h3 style={{ margin: '0 0 6px 0', fontSize: '16px', fontWeight: 800, color: 'var(--text-main)' }}>
                امسح الرمز أو افتح الرابط من الجهاز الآخر
              </h3>
              <p style={{ margin: '0 0 14px 0', fontSize: '12.5px', color: 'var(--text-muted)', lineHeight: '1.6' }}>
                قم بتوجيه كاميرا الهاتف أو جهاز الاستقبال لمسح رمز الاستجابة السريعة QR للوصول مباشرة إلى صفحة ربط وتثبيت النظام.
              </p>

              <div
                style={{
                  background: 'var(--bg-card-subtle)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  padding: '8px 12px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '10px',
                }}
              >
                <span style={{ fontFamily: 'monospace', fontSize: '13px', color: 'var(--accent-cyan)', direction: 'ltr' }}>
                  {lanUrl}/connect
                </span>
                <button
                  type="button"
                  onClick={() => copyLanUrl(`${lanUrl}/connect`)}
                  style={{
                    background: copied ? '#10b981' : 'var(--bg-card)',
                    color: copied ? '#fff' : 'var(--text-main)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '6px',
                    padding: '4px 10px',
                    fontSize: '11px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {copied ? 'تم النسخ' : 'نسخ'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB 3: CONNECTED DEVICES */}
      {/* ============================================================ */}
      {subTab === 'DEVICES' && (
        <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: 'var(--text-main)' }}>
                قائمة الأجهزة المقترنة والمعتمدة ({pairedDevices.length})
              </h3>
              <p style={{ margin: '2px 0 0 0', fontSize: '12px', color: 'var(--text-muted)' }}>
                الأجهزة المصرح لها بالدخول والتفاعل ونقل البيانات مع السيرفر المركزي
              </p>
            </div>

            <button
              type="button"
              onClick={fetchDevices}
              style={{
                background: 'transparent',
                border: '1px solid var(--border-color)',
                borderRadius: '6px',
                padding: '6px 12px',
                fontSize: '12px',
                color: 'var(--text-muted)',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              <RefreshCw size={13} />
              <span>تحديث القائمة</span>
            </button>
          </div>

          {pairedDevices.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)', fontSize: '13px' }}>
              لا توجد أجهزة مقترنة حتى الآن. استخدم تبويب "ربط جهاز جديد" لربط أجهزة الشبكة.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {pairedDevices.map((dev) => {
                const isOnline = !dev.isBlocked && Date.now() - dev.lastSeenAt < 60000;
                return (
                  <div
                    key={dev.id}
                    style={{
                      background: 'var(--bg-card-subtle)',
                      border: '1px solid var(--border-color)',
                      borderRadius: '10px',
                      padding: '14px 18px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: '12px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                      <div
                        style={{
                          width: '40px',
                          height: '40px',
                          borderRadius: '10px',
                          background: isOnline ? 'rgba(16, 185, 129, 0.15)' : 'rgba(148, 163, 184, 0.1)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          color: isOnline ? '#10b981' : 'var(--text-muted)',
                        }}
                      >
                        {dev.platform === 'windows' ? <Laptop size={20} /> : <Smartphone size={20} />}
                      </div>

                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <strong style={{ fontSize: '14px', color: 'var(--text-main)' }}>{dev.name}</strong>
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 800,
                              padding: '2px 8px',
                              borderRadius: '12px',
                              background: isOnline ? 'rgba(16, 185, 129, 0.15)' : 'rgba(148, 163, 184, 0.15)',
                              color: isOnline ? '#10b981' : 'var(--text-muted)',
                            }}
                          >
                            {isOnline ? 'متصل الآن' : 'غير متصل'}
                          </span>
                          {dev.isBlocked && (
                            <span style={{ fontSize: '11px', fontWeight: 800, padding: '2px 8px', borderRadius: '12px', background: 'rgba(239, 68, 68, 0.15)', color: '#f87171' }}>
                              محظور
                            </span>
                          )}
                        </div>

                        <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '3px', display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
                          <span>الآي بي: <span style={{ fontFamily: 'monospace' }}>{dev.ip}</span></span>
                          <span>المنصة: {dev.platform}</span>
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 800,
                              padding: '1px 8px',
                              borderRadius: '999px',
                              background: getPairedDeviceRoleMeta(dev.role).badgeBg,
                              color: getPairedDeviceRoleMeta(dev.role).badgeColor,
                              border: `1px solid ${getPairedDeviceRoleMeta(dev.role).badgeBorder}`,
                            }}
                          >
                            {getPairedDeviceRoleMeta(dev.role).shortLabelAr}
                          </span>
                          {dev.latencyMs && <span>الاستجابة: {dev.latencyMs}ms</span>}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                      <select
                        aria-label={`صلاحية الجهاز ${dev.name}`}
                        value={normalizePairedDeviceRole(dev.role, 'OPERATOR')}
                        disabled={updatingDeviceRoleId === dev.id}
                        onChange={(e) =>
                          handleChangeDeviceRole(dev.id, dev.name, e.target.value as PairedDeviceRole)
                        }
                        className="input-control"
                        style={{
                          padding: '5px 10px',
                          fontSize: '12px',
                          fontWeight: 700,
                          borderRadius: '6px',
                          minWidth: '175px',
                        }}
                      >
                        {dev.role === 'OPERATOR' && (
                          <option value="OPERATOR">{getPairedDeviceRoleMeta('OPERATOR').labelAr}</option>
                        )}
                        {SELECTABLE_PAIRED_DEVICE_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {getPairedDeviceRoleMeta(r).labelAr}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => handleToggleBlock(dev.id, dev.isBlocked)}
                        style={{
                          background: 'transparent',
                          border: '1px solid var(--border-color)',
                          borderRadius: '6px',
                          padding: '6px 12px',
                          fontSize: '12px',
                          color: dev.isBlocked ? '#10b981' : '#f59e0b',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        {dev.isBlocked ? 'إلغاء الحظر' : 'حظر مؤقت'}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleRevokeDevice(dev.id, dev.name)}
                        style={{
                          background: 'rgba(239, 68, 68, 0.1)',
                          border: '1px solid rgba(239, 68, 68, 0.25)',
                          borderRadius: '6px',
                          padding: '6px 12px',
                          fontSize: '12px',
                          color: '#f87171',
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        <Trash2 size={13} />
                        <span>إلغاء وحذف</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB 4: DIAGNOSTICS */}
      {/* ============================================================ */}
      {subTab === 'DIAG' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          {/* Action buttons */}
          <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '18px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
            <div>
              <h4 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: 'var(--text-main)' }}>
                أدوات فحص واختبار الشبكة
              </h4>
              <p style={{ margin: '2px 0 0 0', fontSize: '12px', color: 'var(--text-muted)' }}>
                قياس زمن الاستجابة واختبار كفاءة محرك البث اللحظي (SSE)
              </p>
            </div>

            <div style={{ display: 'flex', gap: '10px' }}>
              <button
                type="button"
                onClick={handleTestPing}
                disabled={pinging}
                style={{
                  background: 'var(--bg-card-subtle)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  padding: '8px 14px',
                  fontSize: '12.5px',
                  fontWeight: 700,
                  color: 'var(--text-main)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <RefreshCw size={13} className={pinging ? 'animate-spin' : ''} />
                <span>قياس الـ Latency {pingLatency !== null ? `(${pingLatency}ms)` : ''}</span>
              </button>

              <button
                type="button"
                onClick={handleTestBroadcast}
                disabled={testingBroadcast}
                style={{
                  background: 'linear-gradient(135deg, #0284c7 0%, #06b6d4 100%)',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '8px',
                  padding: '8px 16px',
                  fontSize: '12.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  boxShadow: '0 4px 12px rgba(6, 182, 212, 0.25)',
                }}
              >
                <Send size={13} />
                <span>إرسال حدث بث تجريبي</span>
              </button>
            </div>
          </div>

          {/* Event Log Table */}
          <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '18px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
              <h4 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: 'var(--text-main)' }}>
                سجل أحداث الاتصال والاقتران المباشر (Connection Event Log)
              </h4>
              <button
                type="button"
                onClick={fetchDiagnostics}
                style={{ background: 'transparent', border: 'none', color: 'var(--accent-cyan)', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
              >
                تحديث السجل
              </button>
            </div>

            <div
              style={{
                maxHeight: '360px',
                overflowY: 'auto',
                border: '1px solid var(--border-color)',
                borderRadius: '8px',
                background: 'var(--bg-card-subtle)',
              }}
            >
              {!diagnostics?.logs || diagnostics.logs.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '24px', color: 'var(--text-muted)', fontSize: '12.5px' }}>
                  لا توجد أحداث مسجلة بعد.
                </div>
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                  <thead>
                    <tr style={{ background: 'var(--bg-card)', borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)', textAlign: 'right' }}>
                      <th style={{ padding: '8px 12px' }}>الوقت</th>
                      <th style={{ padding: '8px 12px' }}>المستوى</th>
                      <th style={{ padding: '8px 12px' }}>التصنيف</th>
                      <th style={{ padding: '8px 12px' }}>الحدث</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diagnostics.logs.map((log: any) => (
                      <tr key={log.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                        <td style={{ padding: '7px 12px', color: 'var(--text-dim)', fontFamily: 'monospace' }}>
                          {formatEnglishTime(log.timestamp, true)}
                        </td>
                        <td style={{ padding: '7px 12px' }}>
                          <span
                            style={{
                              fontSize: '10px',
                              fontWeight: 800,
                              padding: '2px 6px',
                              borderRadius: '4px',
                              background:
                                log.level === 'ERROR'
                                  ? 'rgba(239, 68, 68, 0.15)'
                                  : log.level === 'WARN'
                                  ? 'rgba(245, 158, 11, 0.15)'
                                  : 'rgba(6, 182, 212, 0.15)',
                              color:
                                log.level === 'ERROR'
                                  ? '#f87171'
                                  : log.level === 'WARN'
                                  ? '#f59e0b'
                                  : 'var(--accent-cyan)',
                            }}
                          >
                            {log.level}
                          </span>
                        </td>
                        <td style={{ padding: '7px 12px', fontWeight: 700, color: 'var(--text-muted)' }}>
                          {log.category}
                        </td>
                        <td style={{ padding: '7px 12px', color: 'var(--text-main)' }}>
                          {log.message}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {confirmModal}
    </div>
  );
}
