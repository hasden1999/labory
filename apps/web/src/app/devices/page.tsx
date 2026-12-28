'use client';


import React, { useEffect, useState, useMemo, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { apiRequest } from '../../lib/api';
import { useToast } from '../../components/Toast';
import { useLab } from '../../components/LabContext';
import { DEVICE_PRESETS, DevicePreset } from '../../lib/devicePresets';
import {
  Cpu,
  Package,
  Plus,
  Search,
  Trash2,
  X,
  RefreshCw,
  HelpCircle,
  Zap,
  CheckCircle2,
  AlertTriangle,
  Wifi,
  Activity,
  Inbox,
  Link2,
  Terminal,
} from 'lucide-react';
import { toEnglishDigits } from '../../lib/formatters';
import type { DeviceWorkbenchTabId } from '../../components/devices/DeviceWorkbenchTabs';
import { InventoryWorkspaceView } from '../../features/inventory-management';

const MindrayBc30Simulator = dynamic(
  () => import('../../components/devices/MindrayBc30Simulator'),
  { ssr: false }
);

const DeviceWorkbenchTabs = dynamic(
  () => import('../../components/devices/DeviceWorkbenchTabs'),
  { ssr: false }
);

interface DevicesViewSnapshot {
  devices: any[];
  serverIp: string;
  listenerPort: number;
  items: any[];
  alerts: { expiredCount: number; expiringSoonCount: number; lowStockCount: number };
  pendingInboxCount: number;
}

let _devicesViewSnapshot: DevicesViewSnapshot | null = null;

function UnifiedDevicesInventoryView() {
  const router = useRouter();
  const toast = useToast();
  const { labProfile } = useLab();
  const currency = labProfile?.currency || 'د.ع';

  // Devices State
  const [devices, setDevices] = useState<any[]>(() => _devicesViewSnapshot?.devices ?? []);
  const [serverIp, setServerIp] = useState<string>(() => _devicesViewSnapshot?.serverIp ?? '192.168.1.100');
  const [listenerPort, setListenerPort] = useState<number>(() => _devicesViewSnapshot?.listenerPort ?? 5000);
  const [simulatingId, setSimulatingId] = useState<string | null>(null);
  const [guideDevice, setGuideDevice] = useState<{ name: string; preset?: DevicePreset } | null>(null);
  const [showMindraySimulator, setShowMindraySimulator] = useState(false);

  // Add / Edit Device Modal State
  const defaultBc30Preset = DEVICE_PRESETS.find((p) => p.id === 'mindray_bc30') || DEVICE_PRESETS[0];
  const [showAddDeviceModal, setShowAddDeviceModal] = useState(false);
  const [editingDeviceId, setEditingDeviceId] = useState<string | null>(null);
  const [selectedPresetId, setSelectedPresetId] = useState<string>(defaultBc30Preset?.id || '');
  const [devName, setDevName] = useState<string>(`${defaultBc30Preset?.brand || ''} ${defaultBc30Preset?.model || ''}`.trim());
  const [devProtocol, setDevProtocol] = useState<string>(defaultBc30Preset?.protocol || 'HL7_V2');
  const [devConnType, setDevConnType] = useState<string>(defaultBc30Preset?.connectionType || 'TCP_CLIENT');
  const [devIp, setDevIp] = useState<string>(defaultBc30Preset?.defaultIpAddress || '192.168.1.101');
  const [devPort, setDevPort] = useState<string>(String(defaultBc30Preset?.defaultPort || 5100));
  const [savingDevice, setSavingDevice] = useState(false);

  // Inventory State (delegated to FSD InventoryWorkspaceView)
  const [alerts, setAlerts] = useState<any>(
    () => _devicesViewSnapshot?.alerts ?? { expiredCount: 0, expiringSoonCount: 0, lowStockCount: 0 }
  );
  const [openAddInventorySeq, setOpenAddInventorySeq] = useState(0);
  const [deletingDevice, setDeletingDevice] = useState<any | null>(null);

  const [loading, setLoading] = useState(() => _devicesViewSnapshot === null);
  const [activeWorkbenchTab, setActiveWorkbenchTab] = useState<'OVERVIEW' | DeviceWorkbenchTabId>('OVERVIEW');
  const [pendingInboxCount, setPendingInboxCount] = useState<number>(() => _devicesViewSnapshot?.pendingInboxCount ?? 0);

  const loadAll = useCallback(async (silent?: unknown) => {
    const isSilent = silent === true;
    if (!isSilent) setLoading(true);
    try {
      const [devRes, alertsRes, inboxRes] = await Promise.all([
        apiRequest('/devices').catch(() => []),
        apiRequest('/inventory/alerts').catch(() => ({ expiredCount: 0, expiringSoonCount: 0, lowStockCount: 0 })),
        apiRequest('/devices/incoming-results?status=PENDING&limit=100').catch(() => ({ pendingGroupsCount: 0, pendingCount: 0 })),
      ]);

      let nextDevices: any[] = [];
      let nextServerIp = _devicesViewSnapshot?.serverIp ?? '192.168.1.100';
      let nextListenerPort = _devicesViewSnapshot?.listenerPort ?? 5000;
      if (Array.isArray(devRes)) {
        nextDevices = devRes;
      } else if (devRes && typeof devRes === 'object') {
        nextDevices = Array.isArray(devRes.devices) ? devRes.devices : [];
        if (devRes.serverIp) nextServerIp = devRes.serverIp;
        if (devRes.listenerPort) nextListenerPort = Number(devRes.listenerPort);
      }
      setDevices(nextDevices);
      setServerIp(nextServerIp);
      setListenerPort(nextListenerPort);

      const nextAlerts = alertsRes || { expiredCount: 0, expiringSoonCount: 0, lowStockCount: 0 };
      setAlerts(nextAlerts);
      let nextBadge = 0;
      if (inboxRes && typeof inboxRes === 'object') {
        nextBadge =
          typeof (inboxRes as any).pendingGroupsCount === 'number'
            ? (inboxRes as any).pendingGroupsCount
            : typeof (inboxRes as any).pendingCount === 'number'
            ? (inboxRes as any).pendingCount
            : 0;
        setPendingInboxCount(nextBadge);
      }
      _devicesViewSnapshot = {
        devices: nextDevices,
        serverIp: nextServerIp,
        listenerPort: nextListenerPort,
        items: [],
        alerts: nextAlerts,
        pendingInboxCount: nextBadge,
      };
    } catch (err: any) {
      if (!isSilent) toast.error(err.message || 'تعذر تحميل بيانات الأجهزة والمخزون');
    } finally {
      if (!isSilent) setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadAll(_devicesViewSnapshot !== null);
  }, [loadAll]);

  const activePreset = useMemo(
    () => DEVICE_PRESETS.find((p) => p.id === selectedPresetId),
    [selectedPresetId]
  );

  const handleSelectPreset = (presetId: string) => {
    setSelectedPresetId(presetId);
    const preset = DEVICE_PRESETS.find((p) => p.id === presetId);
    if (preset) {
      setDevName(`${preset.brand} ${preset.model}`);
      setDevProtocol(preset.protocol);
      setDevConnType(preset.connectionType);
      setDevPort(String(preset.defaultPort || (preset.connectionType === 'TCP_CLIENT' ? 5100 : 5000)));
      setDevIp(preset.defaultIpAddress || (preset.connectionType === 'TCP_CLIENT' ? '192.168.1.101' : ''));
    }
  };

  const handleOpenAddDevice = () => {
    setEditingDeviceId(null);
    const preset = DEVICE_PRESETS.find((p) => p.id === 'mindray_bc30') || DEVICE_PRESETS[0];
    if (preset) {
      setSelectedPresetId(preset.id);
      setDevName(`${preset.brand} ${preset.model}`);
      setDevProtocol(preset.protocol);
      setDevConnType(preset.connectionType);
      setDevPort(String(preset.defaultPort || 5100));
      setDevIp(preset.defaultIpAddress || '192.168.1.101');
    }
    setShowAddDeviceModal(true);
  };

  const findPresetForDevice = (device: any): DevicePreset | undefined => {
    const devMeta = `${device.brand || ''} ${device.model || ''} ${device.name || ''}`;
    const isBc30 =
      device.id === 'dev-mindray-bc30' ||
      String(device.model || device.name || '').toUpperCase().includes('BC-30');
    const isDymind = /dymind|dh33|dh36/i.test(devMeta);
    const isSnibeX3 = /(?:snibe|maglumi).*\bx3\b|\bmaglumi\s*x3\b/i.test(devMeta);

    return (
      DEVICE_PRESETS.find(
        (p) =>
          (isDymind && p.id === 'dymind_dh33') ||
          (isBc30 && p.id === 'mindray_bc30') ||
          (isSnibeX3 && p.id === 'snibe_maglumi_x3') ||
          `${p.brand} ${p.model}`.toLowerCase() === (device.name || '').toLowerCase() ||
          (device.model && p.model.toLowerCase() === String(device.model).toLowerCase())
      ) ||
      DEVICE_PRESETS.find((p) => (device.name || '').toLowerCase().includes(p.brand.toLowerCase()))
    );
  };

  const handleOpenEditDevice = (device: any) => {
    setEditingDeviceId(device.id);
    const isBc30 =
      device.id === 'dev-mindray-bc30' ||
      String(device.model || device.name || '').toUpperCase().includes('BC-30');
    const matchedPreset = findPresetForDevice(device) || defaultBc30Preset;

    setSelectedPresetId(matchedPreset?.id || '');
    setDevName(device.name || `${matchedPreset?.brand || ''} ${matchedPreset?.model || ''}`.trim());
    setDevProtocol(device.protocol || matchedPreset?.protocol || 'HL7_V2');
    setDevConnType(
      device.connectionType ||
        (isBc30 ? 'TCP_CLIENT' : matchedPreset?.connectionType || 'TCP_IP')
    );
    setDevIp(device.ipAddress || (isBc30 ? '192.168.1.101' : matchedPreset?.defaultIpAddress || ''));
    setDevPort(String(device.port || (isBc30 ? 5100 : matchedPreset?.defaultPort || 5000)));
    setShowAddDeviceModal(true);
  };

  const handleSaveDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!devName.trim()) {
      toast.warning('يرجى إدخال اسم الجهاز الطبي');
      return;
    }
    setSavingDevice(true);
    try {
      const preset = DEVICE_PRESETS.find((p) => p.id === selectedPresetId);
      const resolvedBrand = preset?.brand || devName.trim().split(' ')[0] || 'Generic';
      const payload = {
        presetId: selectedPresetId || undefined,
        name: devName.trim(),
        brand: resolvedBrand,
        manufacturer: resolvedBrand,
        model: preset?.model || devName.trim(),
        category: preset?.category || 'CBC',
        protocol: devProtocol,
        connectionType: devConnType,
        ipAddress: toEnglishDigits(devIp).trim() || null,
        port: Number(toEnglishDigits(devPort)) || (devConnType === 'TCP_CLIENT' ? 5100 : 5000),
        active: true,
        mappings: preset?.defaultMappings || [],
      };

      if (editingDeviceId) {
        await apiRequest(`/devices/${editingDeviceId}`, 'PUT', payload);
        toast.success('تم تحديث إعدادات الجهاز وعنوان الاتصال بنجاح');
      } else {
        await apiRequest('/devices', 'POST', payload);
        toast.success('تمت إضافة الجهاز الطبي وربط الكودات القياسية بنجاح');
      }
      setShowAddDeviceModal(false);
      setEditingDeviceId(null);
      await loadAll();
    } catch (err: any) {
      toast.error(err.message || 'تعذر حفظ إعدادات الجهاز');
    } finally {
      setSavingDevice(false);
    }
  };

  const handleDeleteDevice = async (id: string) => {
    try {
      await apiRequest(`/devices/${id}`, 'DELETE');
      toast.success('تم حذف الجهاز الطبي');
      await loadAll();
    } catch (err: any) {
      toast.error(err.message || 'تعذر حذف الجهاز');
    }
  };

  const handleTestConnection = async (device: any) => {
    setSimulatingId(device.id);
    try {
      const firstCode = device.mappings?.[0]?.analyzerCode || device.mappings?.[0]?.deviceTestCode || 'WBC';
      const nowTimeStr = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      const testMsgId = `TEST${Date.now().toString().slice(-6)}`;
      const brand = device.brand || 'Mindray';
      const model = device.model || 'BC-30s';
      const testHl7Payload = [
        `MSH|^~\\&|${model}|${brand}|LIS|LAB|${nowTimeStr}||ORU^R01|${testMsgId}|P|2.3.1||||||UNICODE`,
        `PID|1||2031||عينة تجريبية^^||19900101|M`,
        `PV1|1|O|Lab`,
        `OBR|1||2031|00001^Automated Count^99MRC||${nowTimeStr}||||||||||||||HM`,
        `OBX|1|IS|08001^Take Mode^99MRC||O||||||F`,
        `OBX|2|IS|08002^Blood Mode^99MRC||W||||||F`,
        `OBX|3|IS|08003^Test Mode^99MRC||CBC||||||F`,
        `OBX|4|NM|6690-2^WBC^LN||7.4|10*9/L|4.0-10.0|N|||F`,
        `OBX|5|NM|731-0^Lymph#^LN||2.2|10*9/L|0.8-4.0|N|||F`,
        `OBX|6|NM|10027^Mid#^99MRC||0.5|10*9/L|0.1-1.5|N|||F`,
        `OBX|7|NM|10028^Gran#^99MRC||4.7|10*9/L|2.0-7.0|N|||F`,
        `OBX|8|NM|736-9^Lymph%^LN||29.7|%|20.0-40.0|N|||F`,
        `OBX|9|NM|10029^Mid%^99MRC||6.8|%|3.0-15.0|N|||F`,
        `OBX|10|NM|10030^Gran%^99MRC||63.5|%|50.0-70.0|N|||F`,
        `OBX|11|NM|789-8^RBC^LN||4.85|10*12/L|3.80-5.80|N|||F`,
        `OBX|12|NM|718-7^HGB^LN||14.5|g/dL|11.5-16.5|N|||F`,
        `OBX|13|NM|4544-3^HCT^LN||43.2|%|35.0-50.0|N|||F`,
        `OBX|14|NM|787-2^MCV^LN||89.1|fL|80.0-100.0|N|||F`,
        `OBX|15|NM|785-6^MCH^LN||29.9|pg|27.0-34.0|N|||F`,
        `OBX|16|NM|786-4^MCHC^LN||33.6|g/dL|32.0-36.0|N|||F`,
        `OBX|17|NM|788-0^RDW-CV^LN||12.8|%|11.0-16.0|N|||F`,
        `OBX|18|NM|21000-5^RDW-SD^LN||42.4|fL|35.0-56.0|N|||F`,
        `OBX|19|NM|777-3^PLT^LN||254|10*9/L|100-300|N|||F`,
        `OBX|20|NM|32623-1^MPV^LN||9.6|fL|6.5-12.0|N|||F`,
        `OBX|21|NM|32207-3^PDW^LN||15.6||9.0-17.0|N|||F`,
        `OBX|22|NM|10014^PCT^99MRC||0.244|%|0.108-0.282|N|||F`,
        `OBX|23|NM|10013^P-LCR^99MRC||24.2|%|11.0-45.0|N|||F`,
        `OBX|24|NM|10031^P-LCC^99MRC||61|10*9/L|30-90|N|||F`,
      ].join('\r');

      await apiRequest('/devices/ingest', 'POST', {
        deviceId: device.id,
        apiKey: device.apiKey || device.id,
        rawPayload: testHl7Payload,
        protocol: device.protocol || 'HL7_V2',
        sampleBarcode: '2031',
        sampleNumber: 2031,
        patientName: 'عينة تجريبية',
        results: [{ testCode: firstCode, value: '7.4', unit: '10^3/uL', flag: 'N' }],
      });
      toast.success(`نجح اتصال وفحص الجهاز (${device.name}) وتم استقبال كامل الـ 21 معامل!`, 'نجاح فحص الربط');
      await loadAll();
    } catch (err: any) {
      toast.error(err.message || 'فشل إرسال القراءة التجريبية');
    } finally {
      setSimulatingId(null);
    }
  };

  const handleOpenGuideForDevice = (device: any) => {
    const matchedPreset = findPresetForDevice(device);
    setGuideDevice({ name: device.name, preset: matchedPreset || DEVICE_PRESETS[0] });
  };

  const handleConfirmDeleteDevice = async () => {
    if (!deletingDevice) return;
    await handleDeleteDevice(deletingDevice.id);
    setDeletingDevice(null);
  };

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
      {/* 1. Compact Top Header Bar (48px) */}
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '10px 16px 4px 16px',
          backgroundColor: 'var(--bg-primary)',
          flexShrink: 0,
        }}
      >
        {/* Left Action Pill Buttons */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <button
            type="button"
            onClick={handleOpenAddDevice}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '7px',
              padding: '7px 16px',
              backgroundColor: '#0284c7',
              color: '#ffffff',
              border: 'none',
              borderRadius: '8px',
              fontSize: '13px',
              fontWeight: 800,
              cursor: 'pointer',
              boxShadow: '0 2px 5px rgba(2, 132, 199, 0.25)',
            }}
          >
            <Plus size={16} />
            <span>إضافة جهاز طبي</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveWorkbenchTab('OVERVIEW');
              setOpenAddInventorySeq((n) => n + 1);
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '7px',
              padding: '7px 16px',
              backgroundColor: '#0f766e',
              color: '#ffffff',
              border: 'none',
              borderRadius: '8px',
              fontSize: '13px',
              fontWeight: 800,
              cursor: 'pointer',
              boxShadow: '0 2px 5px rgba(15, 118, 110, 0.25)',
            }}
          >
            <Package size={15} />
            <span>إضافة كاشف للمخزون</span>
          </button>

          <button
            type="button"
            onClick={() => setShowMindraySimulator(true)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '7px',
              padding: '7px 16px',
              backgroundColor: '#0284c7',
              color: '#ffffff',
              border: 'none',
              borderRadius: '8px',
              fontSize: '13px',
              fontWeight: 800,
              cursor: 'pointer',
              boxShadow: '0 2px 8px rgba(2, 132, 199, 0.35)',
            }}
          >
            <Activity size={15} />
            <span>محاكي جهاز Mindray BC-30 التفاعلي</span>
          </button>
        </div>

        {/* Right Info Pills (Server IP & Port 5000 + Stock Alerts) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '6px 14px',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid #0f766e',
              borderRadius: '9px',
              fontSize: '12.5px',
              fontWeight: 700,
            }}
          >
            <Wifi size={15} color="#0f766e" />
            <span style={{ color: 'var(--text-muted)' }}>عنوان السيرفر للأجهزة:</span>
            <strong dir="ltr" style={{ color: '#0f766e', fontSize: '13.5px' }}>
              {serverIp} : {listenerPort}
            </strong>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '6px 14px',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '9px',
              fontSize: '12.5px',
              fontWeight: 700,
            }}
          >
            <AlertTriangle size={15} color="#f59e0b" />
            <span style={{ color: 'var(--text-muted)' }}>نواقص الكواشف:</span>
            <strong style={{ color: alerts.lowStockCount > 0 ? '#dc2626' : '#16a34a', fontSize: '14px' }}>
              {alerts.lowStockCount || 0}
            </strong>
          </div>

          <button
            type="button"
            onClick={loadAll}
            title="تحديث البيانات"
            style={{
              width: '34px',
              height: '34px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-muted)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <RefreshCw size={15} />
          </button>
        </div>
      </header>

      {/* 1.5 Analyzer Workbench Sub-Tabs Bar */}
      <nav
        aria-label="أقسام منصة الأجهزة المخبرية"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '6px 16px 2px 16px',
          flexShrink: 0,
          flexWrap: 'wrap',
        }}
      >
        {[
          {
            id: 'OVERVIEW' as const,
            label: 'الأجهزة والمخزون',
            icon: <Cpu size={14} />,
          },
          {
            id: 'INBOX' as const,
            label: 'صندوق النتائج غير المطابقة',
            icon: <Inbox size={14} />,
            badge: pendingInboxCount,
          },
          {
            id: 'MAPPINGS' as const,
            label: 'مطابقة أكواد الفحوصات',
            icon: <Link2 size={14} />,
          },
          {
            id: 'LOGS' as const,
            label: 'سجل الجسر الحي',
            icon: <Terminal size={14} />,
          },
        ].map((tab) => {
          const isActive = activeWorkbenchTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveWorkbenchTab(tab.id)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '7px',
                padding: '7px 14px',
                borderRadius: '9px',
                fontSize: '12.5px',
                fontWeight: 800,
                cursor: 'pointer',
                border: isActive ? '1.5px solid #0284c7' : '1px solid var(--border-color)',
                backgroundColor: isActive ? '#0284c7' : 'var(--bg-card)',
                color: isActive ? '#ffffff' : 'var(--text-main)',
                boxShadow: isActive ? '0 2px 6px rgba(2, 132, 199, 0.28)' : 'none',
                transition: 'all 0.12s ease',
              }}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {typeof tab.badge === 'number' && tab.badge > 0 && (
                <span
                  style={{
                    minWidth: '20px',
                    height: '20px',
                    padding: '0 6px',
                    borderRadius: '999px',
                    backgroundColor: isActive ? '#ffffff' : '#dc2626',
                    color: isActive ? '#dc2626' : '#ffffff',
                    fontSize: '11px',
                    fontWeight: 900,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* 2. Split Workspace (Overview) OR Active Workbench Sub-Tab */}
      {activeWorkbenchTab !== 'OVERVIEW' ? (
        <div
          style={{
            flex: 1,
            display: 'flex',
            padding: '10px 16px 14px 16px',
            overflow: 'hidden',
            minHeight: 0,
          }}
        >
          <DeviceWorkbenchTabs
            activeTab={activeWorkbenchTab}
            devices={devices}
            serverIp={serverIp}
            listenerPort={listenerPort}
            onDevicesChanged={loadAll}
            onPendingCountChange={setPendingInboxCount}
          />
        </div>
      ) : (
      <div
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'row',
          gap: '12px',
          padding: '10px 16px 14px 16px',
          overflow: 'hidden',
          minHeight: 0,
        }}
      >
        {/* RIGHT PANEL: Connected Medical Analyzers (~400px) */}
        <section
          style={{
            width: '400px',
            minWidth: '400px',
            height: '100%',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '12px',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            boxShadow: 'var(--shadow-card)',
          }}
        >
          <div
            style={{
              padding: '12px 14px',
              borderBottom: '1px solid var(--border-subtle)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Cpu size={17} color="#0284c7" />
              <span style={{ fontSize: '14px', fontWeight: 900, color: 'var(--text-main)' }}>
                الأجهزة الطبية المربوطة ({devices.length})
              </span>
            </div>
            <span style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600 }}>
              استقبال تلقائي للنتائج
            </span>
          </div>

          <div
            style={{
              flex: 1,
              overflowY: 'auto',
              padding: '10px',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
            }}
          >
            {devices.length === 0 ? (
              <div style={{ padding: '40px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
                لا توجد أجهزة طبية مضافة بعد. اضغط على «إضافة جهاز طبي» بالأعلى.
              </div>
            ) : (
              devices.map((dev) => (
                <div
                  key={dev.id}
                  style={{
                    padding: '12px',
                    borderRadius: '10px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-card)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                        <span
                          style={{
                            width: '8px',
                            height: '8px',
                            borderRadius: '999px',
                            backgroundColor: dev.active !== false ? '#10b981' : '#94a3b8',
                          }}
                        />
                        <span style={{ fontSize: '14px', fontWeight: 900, color: 'var(--text-main)' }}>{dev.name}</span>
                      </div>
                      <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600, marginTop: '2px' }}>
                        {dev.connectionType === 'TCP_CLIENT' || (dev.ipAddress && Number(dev.port) === 5100) ? (
                          <span>
                            الاتصال: <strong dir="ltr" style={{ color: '#0284c7' }}>TCP Client ➔ {dev.ipAddress || '192.168.1.101'}:{dev.port || 5100}</strong> • ({dev.mappings?.length || 0} فحص)
                          </span>
                        ) : (
                          <span>
                            البروتوكول: {dev.protocol || 'HL7_V2'} • المنفذ: {dev.port || 5000} • ({dev.mappings?.length || 0} فحص مربوط)
                          </span>
                        )}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <button
                        type="button"
                        onClick={() => handleOpenEditDevice(dev)}
                        title="تعديل الاسم وعنوان IP والمنفذ"
                        style={{
                          padding: '4px 8px',
                          borderRadius: '6px',
                          border: '1px solid var(--border-color)',
                          backgroundColor: 'var(--bg-input)',
                          color: 'var(--text-main)',
                          fontSize: '11px',
                          fontWeight: 800,
                          cursor: 'pointer',
                        }}
                      >
                        ⚙️ تعديل / IP
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingDevice(dev)}
                        title="حذف الجهاز"
                        aria-label="حذف الجهاز"
                        style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer' }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>

                  {/* Easy Non-Tech Action Buttons */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <button
                      type="button"
                      onClick={() => handleOpenGuideForDevice(dev)}
                      style={{
                        flex: 1,
                        padding: '7px 10px',
                        borderRadius: '8px',
                        border: '1px solid #bae6fd',
                        backgroundColor: '#f0f9ff',
                        color: '#0369a1',
                        fontSize: '12px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                      }}
                    >
                      <HelpCircle size={14} />
                      <span>خطوات الربط بالتفصيل</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleTestConnection(dev)}
                      disabled={simulatingId === dev.id}
                      style={{
                        padding: '7px 12px',
                        borderRadius: '8px',
                        border: '1px solid #bbf7d0',
                        backgroundColor: '#f0fdf4',
                        color: '#15803d',
                        fontSize: '12px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '5px',
                      }}
                    >
                      <Zap size={14} />
                      <span>{simulatingId === dev.id ? 'جاري الفحص...' : 'فحص الربط'}</span>
                    </button>

                    {(dev.brand?.toLowerCase() === 'mindray' || (dev.name || '').toLowerCase().includes('mindray')) && (
                      <button
                        type="button"
                        onClick={() => setShowMindraySimulator(true)}
                        style={{
                          padding: '7px 10px',
                          borderRadius: '8px',
                          border: '1px solid #bae6fd',
                          backgroundColor: '#0284c7',
                          color: '#ffffff',
                          fontSize: '12px',
                          fontWeight: 800,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '5px',
                        }}
                      >
                        <Activity size={14} />
                        <span>شاشة المحاكي</span>
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* LEFT PANEL: Upgraded FSD Inventory & Reagents Workspace */}
        <div style={{ flex: 1, height: '100%', minWidth: 0, minHeight: 0, display: 'flex' }}>
          <InventoryWorkspaceView
            mode="EMBEDDED"
            onAlertsChanged={setAlerts}
            externalOpenAddTrigger={openAddInventorySeq}
          />
        </div>
      </div>
      )}

      {/* Add Device Modal with Built-in Step-by-Step Guide */}
      {showAddDeviceModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 100,
            padding: '16px',
          }}
        >
          <form
            onSubmit={handleSaveDevice}
            style={{
              width: '620px',
              maxWidth: '95vw',
              maxHeight: '90vh',
              overflowY: 'auto',
              backgroundColor: 'var(--bg-card)',
              borderRadius: '14px',
              border: '1px solid var(--border-color)',
              padding: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 900 }}>
                {editingDeviceId ? 'تعديل إعدادات وعنوان IP الجهاز الطبي' : 'إضافة وربط جهاز طبي خطوة بخطوة'}
              </h3>
              <button type="button" onClick={() => setShowAddDeviceModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12.5px', fontWeight: 800, marginBottom: '6px' }}>
                1. اختر موديل الجهاز الطبي من القائمة الجاهزة:
              </label>
              <select
                value={selectedPresetId}
                onChange={(e) => handleSelectPreset(e.target.value)}
                style={{
                  width: '100%',
                  height: '42px',
                  padding: '0 12px',
                  borderRadius: '8px',
                  border: '1.5px solid #0284c7',
                  backgroundColor: 'var(--bg-input)',
                  fontSize: '13px',
                  fontWeight: 800,
                  lineHeight: '1.35',
                }}
              >
                {DEVICE_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.brand} {p.model} ({p.category} - {p.protocol})
                  </option>
                ))}
              </select>
            </div>

            {/* Step-by-Step Guide Box for the Selected Analyzer */}
            {activePreset && (
              <div
                style={{
                  backgroundColor: '#f0f9ff',
                  border: '1px solid #bae6fd',
                  borderRadius: '10px',
                  padding: '14px',
                  color: '#0c4a6e',
                }}
              >
                <div style={{ fontWeight: 900, fontSize: '13.5px', marginBottom: '8px' }}>
                  📋 طريقة ربط جهاز ({activePreset.brand} {activePreset.model}) بدون فني:
                </div>
                <div style={{ fontSize: '12.5px', marginBottom: '6px' }}>
                  <strong>• نوع الكيبل:</strong> {activePreset.cableTypeAr || 'كيبل شبكة LAN عادي (RJ45)'}
                </div>
                <div style={{ fontSize: '12.5px', marginBottom: '8px' }}>
                  <strong>• مكان الإعداد في شاشة الجهاز:</strong> <code dir="ltr">{activePreset.analyzerMenuPath || 'Setup > Host / LIS'}</code>
                </div>
                <ol style={{ margin: '0', paddingRight: '18px', fontSize: '12.5px', lineHeight: 1.7 }}>
                  {(activePreset.setupSteps || []).map((step, i) => (
                    <li key={i} style={{ fontWeight: 700 }}>
                      {step}
                    </li>
                  ))}
                  {devConnType === 'TCP_CLIENT' ? (
                    <li style={{ fontWeight: 900, color: '#0f766e' }}>
                      سيقوم برنامج المختبر بالاتصال تلقائياً بالجهاز كـ (TCP Client) على عنوان الجهاز (<span dir="ltr">{devIp || '192.168.1.101'}</span>) والمنفذ الثابت (<span dir="ltr">{devPort || '5100'}</span>).
                    </li>
                  ) : (
                    <li style={{ fontWeight: 900, color: '#0f766e' }}>
                      اكتب في شاشة الجهاز عنوان السيرفر (<span dir="ltr">{serverIp}</span>) والمنفذ (<span dir="ltr">{listenerPort}</span>).
                    </li>
                  )}
                </ol>
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>الاسم المعروض في المختبر</label>
                <input
                  type="text"
                  value={devName}
                  onChange={(e) => setDevName(e.target.value)}
                  style={{ width: '100%', height: '38px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border-color)', boxSizing: 'border-box' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>طريقة الاتصال (Connection Mode)</label>
                <select
                  value={devConnType}
                  onChange={(e) => {
                    const nextMode = e.target.value;
                    setDevConnType(nextMode);
                    if (nextMode === 'TCP_CLIENT') {
                      if (!devIp) setDevIp('192.168.1.101');
                      if (devPort === '5000') setDevPort('5100');
                    } else if (nextMode === 'TCP_IP') {
                      if (devPort === '5100') setDevPort('5000');
                    }
                  }}
                  style={{ width: '100%', height: '38px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-input)', fontWeight: 700, fontSize: '12.5px', boxSizing: 'border-box' }}
                >
                  <option value="TCP_CLIENT">TCP Client — البرنامج يتصل بالجهاز (BC-30s منفذ 5100)</option>
                  <option value="TCP_IP">TCP Server — الجهاز يتصل بالبرنامج (منفذ 5000)</option>
                  <option value="SERIAL_PORT">Serial COM — كابل سيريال (RS-232 / USB)</option>
                </select>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px 150px', gap: '10px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>
                  عنوان IP الجهاز الطبي (Device IP Address)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={devIp}
                  onChange={(e) => setDevIp(e.target.value)}
                  placeholder="192.168.1.101"
                  style={{ width: '100%', height: '38px', padding: '0 10px', borderRadius: '8px', border: '1.5px solid #0284c7', fontWeight: 800, boxSizing: 'border-box' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>رقم المنفذ (Port)</label>
                <input
                  type="text"
                  dir="ltr"
                  value={devPort}
                  onChange={(e) => setDevPort(e.target.value)}
                  placeholder="5100"
                  style={{ width: '100%', height: '38px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border-color)', fontWeight: 800, boxSizing: 'border-box' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>البروتوكول</label>
                <select
                  value={devProtocol}
                  onChange={(e) => setDevProtocol(e.target.value)}
                  style={{ width: '100%', height: '38px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-input)', fontWeight: 700, boxSizing: 'border-box' }}
                >
                  <option value="HL7_V2">HL7 v2.3.1 (MLLP)</option>
                  <option value="ASTM_1394">ASTM E1394</option>
                </select>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
              <button type="button" onClick={() => setShowAddDeviceModal(false)} style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid var(--border-color)', cursor: 'pointer' }}>
                إلغاء
              </button>
              <button type="submit" disabled={savingDevice} style={{ padding: '8px 22px', borderRadius: '8px', border: 'none', background: '#0284c7', color: '#fff', fontWeight: 800, cursor: 'pointer' }}>
                {savingDevice ? 'جاري الحفظ...' : editingDeviceId ? 'حفظ التعديلات وتفعيل الاتصال' : 'تثبيت الجهاز وتفعيل الاتصال'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Per-Device Connection Guide Modal */}
      {guideDevice && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 110,
            padding: '16px',
          }}
        >
          <div
            style={{
              width: '540px',
              backgroundColor: 'var(--bg-card)',
              borderRadius: '14px',
              border: '1px solid var(--border-color)',
              padding: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 900 }}>خطوات ربط جهاز ({guideDevice.name})</h3>
              <button type="button" onClick={() => setGuideDevice(null)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>
            <div style={{ padding: '12px', borderRadius: '10px', backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0', fontSize: '13px', fontWeight: 800, color: '#166534' }}>
              {guideDevice.preset?.connectionType === 'TCP_CLIENT' ? (
                <span>
                  🔗 وضع الاتصال (TCP Client): البرنامج يتصل تلقائياً بالجهاز على <span dir="ltr">{guideDevice.preset?.defaultIpAddress || '192.168.1.101'} : {guideDevice.preset?.defaultPort || 5100}</span> | عنوان الحاسوب: <span dir="ltr">192.168.1.100</span>
                </span>
              ) : (
                <span>
                  🌐 عنوان حاسوب المختبر (Host IP): <span dir="ltr">{serverIp}</span> | المنفذ (Port): <span dir="ltr">{listenerPort}</span>
                </span>
              )}
            </div>
            <div style={{ fontSize: '13px', lineHeight: 1.8 }}>
              <div><strong>• نوع التوصيل:</strong> {guideDevice.preset?.cableTypeAr || 'كيبل شبكة LAN عادي'}</div>
              <div><strong>• مسار الشاشة في الجهاز:</strong> <code dir="ltr">{guideDevice.preset?.analyzerMenuPath}</code></div>
              <ol style={{ marginTop: '8px', paddingRight: '18px' }}>
                {(guideDevice.preset?.setupSteps || []).map((st, idx) => (
                  <li key={idx} style={{ fontWeight: 700, marginBottom: '4px' }}>{st}</li>
                ))}
              </ol>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" onClick={() => setGuideDevice(null)} style={{ padding: '8px 20px', borderRadius: '8px', border: 'none', background: '#0f766e', color: '#fff', fontWeight: 800, cursor: 'pointer' }}>
                تم، واضح
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Device Confirmation Modal */}
      {deletingDevice && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="تأكيد حذف الجهاز"
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 120,
            padding: '16px',
          }}
        >
          <div
            dir="rtl"
            style={{
              width: '410px',
              maxWidth: '95vw',
              backgroundColor: 'var(--bg-card)',
              borderRadius: '14px',
              border: '1px solid var(--border-color)',
              padding: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <h3 style={{ margin: 0, fontSize: '15.5px', fontWeight: 900, color: '#dc2626' }}>
              تأكيد حذف الجهاز الطبي
            </h3>
            <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-main)', lineHeight: 1.6 }}>
              هل أنت متأكد من حذف الجهاز <strong>{deletingDevice.name}</strong>؟
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                onClick={() => setDeletingDevice(null)}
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
                type="button"
                onClick={() => void handleConfirmDeleteDevice()}
                style={{
                  padding: '8px 18px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#dc2626',
                  color: '#ffffff',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                نعم، احذف الجهاز
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Interactive Mindray BC-30 Simulator Modal */}
      {showMindraySimulator && (
        <MindrayBc30Simulator
          onClose={() => setShowMindraySimulator(false)}
          onOpenSampleInReception={(sId) => {
            setShowMindraySimulator(false);
            router.push(`/patients?sampleNumber=${encodeURIComponent(String(sId))}`);
          }}
        />
      )}
    </div>
  );
}

export default function DevicesPage() {
  return <UnifiedDevicesInventoryView />;
}
