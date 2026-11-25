'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { apiRequest } from '../../lib/api';
import { useToast } from '../Toast';
import { formatEnglishDate, toEnglishDigits } from '../../lib/formatters';
import {
  Inbox,
  Link2,
  Terminal,
  RefreshCw,
  Search,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Trash2,
  Plus,
  ChevronDown,
  ChevronUp,
  Copy,
  Activity,
  Database,
  ShieldAlert,
  Clock,
  Check,
  X,
} from 'lucide-react';

export type DeviceWorkbenchTabId = 'INBOX' | 'MAPPINGS' | 'LOGS';

export interface DeviceWorkbenchTabsProps {
  activeTab: DeviceWorkbenchTabId;
  devices: any[];
  serverIp: string;
  listenerPort: number;
  onDevicesChanged?: () => Promise<void> | void;
  onPendingCountChange?: (count: number) => void;
}

interface InboxGroup {
  id: string;
  itemIds: string[];
  deviceId: string;
  deviceName: string;
  protocol: string;
  sampleNumber: number | null;
  sampleBarcode: string | null;
  patientName: string | null;
  status: string;
  receivedAt: string | null;
  matchedSampleId: string | null;
  matchedSampleNumber: number | null;
  hasConflict: boolean;
  conflictNote: string | null;
  hasHistograms: boolean;
  items: Array<{
    id: string;
    testCode: string;
    testName?: string;
    resultValue: string;
    unit?: string | null;
    flags?: string | null;
    isAbnormal?: boolean;
    isCritical?: boolean;
  }>;
}

interface SamplePickerOption {
  id: string;
  sampleNumber: number;
  status: string;
  patientName: string;
  createdAt?: string;
}

function formatDateTimeCompact(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const datePart = formatEnglishDate(iso);
  const timePart = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return `${datePart} ${timePart}`;
}

function getSampleStatusBadge(status: string): { label: string; bg: string; color: string; border: string } {
  const s = String(status || '').toUpperCase();
  if (s === 'VERIFIED') return { label: 'معتمد (VERIFIED)', bg: '#fef2f2', color: '#b91c1c', border: '#fecaca' };
  if (s === 'DELIVERED') return { label: 'مسلّم (DELIVERED)', bg: '#fef2f2', color: '#991b1b', border: '#fca5a5' };
  if (s === 'READY') return { label: 'جاهز (READY)', bg: '#ecfdf5', color: '#047857', border: '#a7f3d0' };
  if (s === 'IN_PROGRESS') return { label: 'قيد العمل', bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' };
  return { label: 'مستلم', bg: '#f8fafc', color: '#475569', border: '#cbd5e1' };
}

function getRawLogStatusBadge(status: string): { label: string; bg: string; color: string; border: string } {
  const s = String(status || '').toUpperCase();
  if (s === 'APPLIED' || s === 'PROCESSED') {
    return { label: 'تمت المعالجة', bg: '#ecfdf5', color: '#047857', border: '#a7f3d0' };
  }
  if (s === 'PENDING') {
    return { label: 'قيد الانتظار', bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' };
  }
  if (s === 'UNMATCHED_SAMPLE' || s === 'UNMATCHED') {
    return { label: 'عينة غير مطابقة', bg: '#fffbeb', color: '#b45309', border: '#fde68a' };
  }
  if (s === 'ERROR') {
    return { label: 'خطأ', bg: '#fef2f2', color: '#b91c1c', border: '#fecaca' };
  }
  if (s === 'DUPLICATE') {
    return { label: 'مكرر (تجاهل)', bg: '#f1f5f9', color: '#475569', border: '#cbd5e1' };
  }
  return { label: s || '—', bg: '#f8fafc', color: '#475569', border: '#cbd5e1' };
}

export default function DeviceWorkbenchTabs({
  activeTab,
  devices,
  serverIp,
  listenerPort,
  onDevicesChanged,
  onPendingCountChange,
}: DeviceWorkbenchTabsProps) {
  const toast = useToast();

  // =========================================================================
  // TAB 1: INCOMING INBOX STATE
  // =========================================================================
  const [inboxGroups, setInboxGroups] = useState<InboxGroup[]>([]);
  const [inboxStatusFilter, setInboxStatusFilter] = useState<'PENDING' | 'ALL' | 'APPLIED' | 'IGNORED'>('PENDING');
  const [inboxDeviceFilter, setInboxDeviceFilter] = useState<string>('');
  const [inboxLoading, setInboxLoading] = useState(false);
  const [expandedBadgeGroups, setExpandedBadgeGroups] = useState<Record<string, boolean>>({});
  const [selectedSamplesByGroup, setSelectedSamplesByGroup] = useState<Record<string, SamplePickerOption | null>>({});
  const [sampleSearchByGroup, setSampleSearchByGroup] = useState<Record<string, string>>({});
  const [openPickerGroupId, setOpenPickerGroupId] = useState<string | null>(null);
  const [samplePickerOptions, setSamplePickerOptions] = useState<SamplePickerOption[]>([]);
  const [samplePickerLoading, setSamplePickerLoading] = useState(false);
  const [applyingGroupId, setApplyingGroupId] = useState<string | null>(null);
  const [dismissingGroupId, setDismissingGroupId] = useState<string | null>(null);
  const [lockConfirmModal, setLockConfirmModal] = useState<{
    group: InboxGroup;
    sample: SamplePickerOption;
    warning: string;
  } | null>(null);
  const sampleSearchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadInbox = useCallback(async () => {
    setInboxLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('status', inboxStatusFilter);
      params.set('limit', '120');
      if (inboxDeviceFilter) params.set('deviceId', inboxDeviceFilter);
      const data = await apiRequest<any>(`/devices/incoming-results?${params.toString()}`);
      const groups: InboxGroup[] = Array.isArray(data?.groups) ? data.groups : [];
      setInboxGroups(groups);
      if (onPendingCountChange) {
        const badgeCount =
          typeof data?.pendingGroupsCount === 'number' && inboxStatusFilter === 'PENDING'
            ? data.pendingGroupsCount
            : typeof data?.pendingCount === 'number'
            ? data.pendingCount
            : 0;
        onPendingCountChange(badgeCount);
      }
    } catch (err: any) {
      toast.error(err?.message || 'تعذر تحميل صندوق النتائج غير المطابقة');
    } finally {
      setInboxLoading(false);
    }
  }, [inboxStatusFilter, inboxDeviceFilter, onPendingCountChange, toast]);

  useEffect(() => {
    if (activeTab === 'INBOX') {
      loadInbox();
    }
  }, [activeTab, loadInbox]);

  const fetchSamplesForPicker = useCallback(async (queryText: string) => {
    setSamplePickerLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('limit', '10');
      params.set('includeDeltaCheck', 'false');
      const cleaned = toEnglishDigits(queryText).trim();
      if (cleaned) params.set('search', cleaned);
      const res = await apiRequest<any>(`/samples?${params.toString()}`);
      const rawList = Array.isArray(res) ? res : Array.isArray(res?.samples) ? res.samples : [];
      const mapped: SamplePickerOption[] = rawList.map((s: any) => ({
        id: String(s.id),
        sampleNumber: Number(s.sampleNumber || 0),
        status: String(s.status || 'RECEIVED'),
        patientName: String(s.patient?.name || s.patientName || 'مريض غير محدد'),
        createdAt: s.createdAt,
      }));
      setSamplePickerOptions(mapped);
    } catch {
      setSamplePickerOptions([]);
    } finally {
      setSamplePickerLoading(false);
    }
  }, []);

  const handleSampleSearchChange = (groupId: string, value: string) => {
    setSampleSearchByGroup((prev) => ({ ...prev, [groupId]: value }));
    setOpenPickerGroupId(groupId);
    if (sampleSearchTimerRef.current) clearTimeout(sampleSearchTimerRef.current);
    sampleSearchTimerRef.current = setTimeout(() => {
      fetchSamplesForPicker(value);
    }, 220);
  };

  useEffect(() => {
    return () => {
      if (sampleSearchTimerRef.current) clearTimeout(sampleSearchTimerRef.current);
    };
  }, []);

  const executeApplyGroup = async (
    group: InboxGroup,
    sample: SamplePickerOption,
    forceOverwrite = false
  ) => {
    setApplyingGroupId(group.id);
    try {
      const res = await apiRequest<any>(`/devices/incoming-results/${group.id}/apply`, 'POST', {
        sampleId: sample.id,
        sampleNumber: sample.sampleNumber,
        applyBatch: true,
        forceOverwrite,
      });
      if (res?.warning) {
        toast.warning(res.warning, 'تنبيه تحديث عينة');
      } else {
        toast.success(
          res?.message || `تم ربط وتنزيل النتائج للعينة #${sample.sampleNumber} بنجاح`,
          'تم الربط'
        );
      }
      setLockConfirmModal(null);
      setSelectedSamplesByGroup((prev) => ({ ...prev, [group.id]: null }));
      await loadInbox();
    } catch (err: any) {
      if (err?.locked || err?.status === 409) {
        setLockConfirmModal({
          group,
          sample,
          warning:
            err?.warning ||
            err?.message ||
            'العينة معتمدة أو مسلّمة مسبقاً (VERIFIED/DELIVERED) — هل تؤكد كفني تجاوز القفل وتنزيل نتائج الجهاز عليها؟',
        });
      } else {
        toast.error(err?.message || 'فشل ربط وتنزيل النتائج على العينة المختارة');
      }
    } finally {
      setApplyingGroupId(null);
    }
  };

  const handleDismissGroup = async (group: InboxGroup) => {
    setDismissingGroupId(group.id);
    try {
      await apiRequest('/devices/incoming-results', 'PATCH', {
        id: group.id,
        action: 'DISMISS',
        dismissBatch: true,
      });
      toast.info('تم تجاهل الحزمة وإخفاؤها من صندوق الانتظار');
      await loadInbox();
    } catch (err: any) {
      toast.error(err?.message || 'فشل تجاهل النتيجة');
    } finally {
      setDismissingGroupId(null);
    }
  };

  // =========================================================================
  // TAB 2: CODE MAPPINGS EDITOR STATE
  // =========================================================================
  const [selectedMappingDeviceId, setSelectedMappingDeviceId] = useState<string>('');
  const [catalogTests, setCatalogTests] = useState<any[]>([]);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [mappingSearch, setMappingSearch] = useState('');
  const [newDeviceCode, setNewDeviceCode] = useState('');
  const [newDeviceTestName, setNewDeviceTestName] = useState('');
  const [newCatalogQuery, setNewCatalogQuery] = useState('');
  const [newCatalogId, setNewCatalogId] = useState('');
  const [newMultiplier, setNewMultiplier] = useState('1');
  const [newUnit, setNewUnit] = useState('');
  const [savingMapping, setSavingMapping] = useState(false);
  const [deletingMappingId, setDeletingMappingId] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedMappingDeviceId && devices.length > 0) {
      setSelectedMappingDeviceId(devices[0].id);
    } else if (
      selectedMappingDeviceId &&
      devices.length > 0 &&
      !devices.some((d) => d.id === selectedMappingDeviceId)
    ) {
      setSelectedMappingDeviceId(devices[0].id);
    }
  }, [devices, selectedMappingDeviceId]);

  useEffect(() => {
    if (activeTab !== 'MAPPINGS' || catalogLoaded) return;
    let cancelled = false;
    apiRequest<any>('/tests')
      .then((res) => {
        if (cancelled) return;
        const list = Array.isArray(res) ? res : Array.isArray(res?.tests) ? res.tests : [];
        setCatalogTests(list);
        setCatalogLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setCatalogLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, catalogLoaded]);

  const selectedDeviceObj = useMemo(
    () => devices.find((d) => d.id === selectedMappingDeviceId) || null,
    [devices, selectedMappingDeviceId]
  );

  const filteredDeviceMappings = useMemo(() => {
    const list: any[] = Array.isArray(selectedDeviceObj?.mappings) ? selectedDeviceObj.mappings : [];
    const q = mappingSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (m) =>
        String(m.deviceTestCode || '').toLowerCase().includes(q) ||
        String(m.deviceTestName || '').toLowerCase().includes(q) ||
        String(m.testCatalogCode || '').toLowerCase().includes(q) ||
        String(m.testCatalogName || '').toLowerCase().includes(q)
    );
  }, [selectedDeviceObj, mappingSearch]);

  const filteredCatalogChoices = useMemo(() => {
    const q = newCatalogQuery.trim().toLowerCase();
    const list = catalogTests || [];
    if (!q) return list.slice(0, 80);
    return list
      .filter(
        (t) =>
          String(t.code || '').toLowerCase().includes(q) ||
          String(t.name || '').toLowerCase().includes(q) ||
          String(t.arabicName || '').toLowerCase().includes(q)
      )
      .slice(0, 80);
  }, [catalogTests, newCatalogQuery]);

  const handleAddMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMappingDeviceId) {
      toast.warning('يرجى اختيار جهاز طبي أولاً');
      return;
    }
    const cleanCode = newDeviceCode.trim();
    if (!cleanCode || !newCatalogId) {
      toast.warning('يرجى إدخال كود الجهاز واختيار الفحص المقابل من الكتالوج');
      return;
    }
    const multNum = Number(toEnglishDigits(newMultiplier)) || 1;
    setSavingMapping(true);
    try {
      await apiRequest(`/devices/${selectedMappingDeviceId}/mappings`, 'POST', {
        deviceTestCode: cleanCode,
        deviceTestName: newDeviceTestName.trim() || cleanCode,
        testCatalogId: newCatalogId,
        unit: newUnit.trim() || undefined,
        multiplier: multNum > 0 ? multNum : 1,
      });
      toast.success(`تم حفظ مطابقة الكود (${cleanCode}) بنجاح`);
      setNewDeviceCode('');
      setNewDeviceTestName('');
      setNewUnit('');
      setNewMultiplier('1');
      if (onDevicesChanged) await onDevicesChanged();
    } catch (err: any) {
      toast.error(err?.message || 'فشل حفظ مطابقة الكود');
    } finally {
      setSavingMapping(false);
    }
  };

  const handleDeleteMapping = async (mappingId: string) => {
    if (!selectedMappingDeviceId) return;
    setDeletingMappingId(mappingId);
    try {
      await apiRequest(`/devices/${selectedMappingDeviceId}/mappings/${mappingId}`, 'DELETE');
      toast.success('تم حذف المطابقة بنجاح');
      if (onDevicesChanged) await onDevicesChanged();
    } catch (err: any) {
      toast.error(err?.message || 'فشل حذف المطابقة');
    } finally {
      setDeletingMappingId(null);
    }
  };

  // =========================================================================
  // TAB 3: BRIDGE RAW LOGS STATE
  // =========================================================================
  const [rawLogs, setRawLogs] = useState<any[]>([]);
  const [rawLogCounts, setRawLogCounts] = useState({
    total: 0,
    processed: 0,
    pending: 0,
    unmatched: 0,
    error: 0,
  });
  const [spoolCount, setSpoolCount] = useState(0);
  const [bridgeStatus, setBridgeStatus] = useState<{
    online: boolean;
    lastPollAt: string | null;
    listenerPort: number;
  }>({ online: false, lastPollAt: null, listenerPort });
  const [logStatusFilter, setLogStatusFilter] = useState<
    'ALL' | 'PROCESSED' | 'PENDING' | 'UNMATCHED_SAMPLE' | 'ERROR'
  >('ALL');
  const [logDeviceFilter, setLogDeviceFilter] = useState('');
  const [logsLoading, setLogsLoading] = useState(false);
  const [autoRefreshLogs, setAutoRefreshLogs] = useState(true);
  const [expandedLogIds, setExpandedLogIds] = useState<Record<string, boolean>>({});

  const loadRawLogs = useCallback(async () => {
    setLogsLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('status', logStatusFilter);
      params.set('limit', '80');
      if (logDeviceFilter) params.set('deviceId', logDeviceFilter);
      const data = await apiRequest<any>(`/devices/raw-logs?${params.toString()}`);
      setRawLogs(Array.isArray(data?.logs) ? data.logs : []);
      if (data?.counts) setRawLogCounts(data.counts);
      setSpoolCount(Number(data?.spoolCount || 0));
      if (data?.bridgeStatus) setBridgeStatus(data.bridgeStatus);
    } catch (err: any) {
      toast.error(err?.message || 'تعذر تحميل سجل الجسر الحي');
    } finally {
      setLogsLoading(false);
    }
  }, [logStatusFilter, logDeviceFilter, toast]);

  useEffect(() => {
    if (activeTab !== 'LOGS') return;
    loadRawLogs();
  }, [activeTab, loadRawLogs]);

  useEffect(() => {
    if (activeTab !== 'LOGS' || !autoRefreshLogs) return;
    const timer = setInterval(() => {
      loadRawLogs();
    }, 10000);
    return () => clearInterval(timer);
  }, [activeTab, autoRefreshLogs, loadRawLogs]);

  const handleCopyRawPayload = async (payload: string) => {
    try {
      await navigator.clipboard.writeText(payload || '');
      toast.success('تم نسخ الحزمة الخام إلى الحافظة');
    } catch {
      toast.warning('تعذر النسخ التلقائي — يمكنك التحديد والنسخ يدوياً');
    }
  };

  // =========================================================================
  // RENDER ACTIVE TAB
  // =========================================================================
  if (activeTab === 'INBOX') {
    return (
      <section
        dir="rtl"
        style={{
          flex: 1,
          minHeight: 0,
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '12px',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: 'var(--shadow-card)',
        }}
      >
        {/* Inbox Toolbar */}
        <div
          style={{
            padding: '12px 16px',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '10px',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <Inbox size={17} color="#0284c7" />
            <span style={{ fontSize: '14.5px', fontWeight: 900, color: 'var(--text-main)' }}>
              صندوق النتائج غير المطابقة والانتظار
            </span>
            {[
              { id: 'PENDING', label: 'بانتظار الربط' },
              { id: 'ALL', label: 'الكل' },
              { id: 'APPLIED', label: 'تم تنزيلها' },
              { id: 'IGNORED', label: 'المتجاهلة' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setInboxStatusFilter(f.id as any)}
                style={{
                  padding: '5px 12px',
                  borderRadius: '999px',
                  fontSize: '12px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  border:
                    inboxStatusFilter === f.id
                      ? '1.5px solid #0284c7'
                      : '1px solid var(--border-color)',
                  backgroundColor:
                    inboxStatusFilter === f.id ? 'rgba(2, 132, 199, 0.12)' : 'var(--bg-input)',
                  color: inboxStatusFilter === f.id ? '#0284c7' : 'var(--text-muted)',
                }}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <select
              value={inboxDeviceFilter}
              onChange={(e) => setInboxDeviceFilter(e.target.value)}
              style={{
                height: '34px',
                padding: '0 10px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-main)',
                fontSize: '12px',
                fontWeight: 700,
              }}
            >
              <option value="">جميع الأجهزة</option>
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={loadInbox}
              disabled={inboxLoading}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                height: '34px',
                padding: '0 12px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-main)',
                fontSize: '12px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              <RefreshCw size={14} className={inboxLoading ? 'animate-spin' : ''} />
              <span>تحديث</span>
            </button>
          </div>
        </div>

        {/* Inbox Table */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '10px 14px' }}>
          {inboxLoading && inboxGroups.length === 0 ? (
            <div style={{ padding: '48px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
              جاري تحميل صندوق النتائج الواردة...
            </div>
          ) : inboxGroups.length === 0 ? (
            <div
              style={{
                padding: '56px 20px',
                textAlign: 'center',
                color: 'var(--text-muted)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <CheckCircle2 size={36} color="#10b981" />
              <div style={{ fontSize: '14.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                لا توجد نتائج معلّقة غير مطابقة حالياً
              </div>
              <div style={{ fontSize: '12.5px' }}>
                جميع حزم الأجهزة المستلمة تمت مطابقتها أو معالجتها بنجاح.
              </div>
            </div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
              <thead>
                <tr
                  style={{
                    borderBottom: '1px solid var(--border-color)',
                    color: 'var(--text-muted)',
                    fontSize: '11.5px',
                  }}
                >
                  <th style={{ textAlign: 'right', padding: '9px 8px', fontWeight: 800 }}>الجهاز / البروتوكول</th>
                  <th style={{ textAlign: 'right', padding: '9px 8px', fontWeight: 800 }}>رقم العينة الخام والوقت</th>
                  <th style={{ textAlign: 'right', padding: '9px 8px', fontWeight: 800 }}>الفحوصات المستخرجة</th>
                  <th style={{ textAlign: 'right', padding: '9px 8px', fontWeight: 800, minWidth: '250px' }}>
                    اختيار العينة للربط
                  </th>
                  <th style={{ textAlign: 'center', padding: '9px 8px', fontWeight: 800, width: '210px' }}>
                    الإجراءات
                  </th>
                </tr>
              </thead>
              <tbody>
                {inboxGroups.map((group) => {
                  const isPending = group.status === 'PENDING';
                  const isExpanded = Boolean(expandedBadgeGroups[group.id]);
                  const visibleItems = isExpanded ? group.items : group.items.slice(0, 6);
                  const hiddenCount = Math.max(0, group.items.length - visibleItems.length);
                  const selectedSample = selectedSamplesByGroup[group.id] || null;
                  const searchQuery = sampleSearchByGroup[group.id] || '';
                  const isPickerOpen = openPickerGroupId === group.id;

                  return (
                    <tr
                      key={group.id}
                      style={{
                        borderBottom: '1px solid var(--border-subtle)',
                        verticalAlign: 'top',
                      }}
                    >
                      {/* Analyzer Info */}
                      <td style={{ padding: '10px 8px' }}>
                        <div style={{ fontWeight: 900, color: 'var(--text-main)' }}>
                          {group.deviceName || 'جهاز تحليل'}
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '4px' }}>
                          <span
                            dir="ltr"
                            style={{
                              fontSize: '10.5px',
                              fontWeight: 800,
                              padding: '1px 7px',
                              borderRadius: '4px',
                              backgroundColor: 'var(--bg-input)',
                              border: '1px solid var(--border-color)',
                              color: 'var(--text-muted)',
                            }}
                          >
                            {group.protocol || 'HL7_V2'}
                          </span>
                          {group.hasHistograms && (
                            <span
                              style={{
                                fontSize: '10.5px',
                                fontWeight: 800,
                                padding: '1px 7px',
                                borderRadius: '4px',
                                backgroundColor: '#ecfdf5',
                                border: '1px solid #a7f3d0',
                                color: '#047857',
                              }}
                            >
                              📈 منحنيات CBC
                            </span>
                          )}
                          {group.hasConflict && (
                            <span
                              style={{
                                fontSize: '10.5px',
                                fontWeight: 800,
                                padding: '1px 7px',
                                borderRadius: '4px',
                                backgroundColor: '#fef2f2',
                                border: '1px solid #fecaca',
                                color: '#b91c1c',
                              }}
                            >
                              🔒 تعارض نتيجة معتمدة
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Raw Sample ID & Timestamp */}
                      <td style={{ padding: '10px 8px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span
                            dir="ltr"
                            style={{
                              fontWeight: 900,
                              fontSize: '13px',
                              color: '#0284c7',
                              fontFamily: 'Consolas, monospace',
                            }}
                          >
                            {group.sampleBarcode || (group.sampleNumber != null ? `#${group.sampleNumber}` : 'بدون رقم')}
                          </span>
                        </div>
                        {group.patientName && (
                          <div style={{ fontSize: '11.5px', color: 'var(--text-main)', fontWeight: 700, marginTop: '2px' }}>
                            {group.patientName}
                          </div>
                        )}
                        <div
                          dir="ltr"
                          style={{
                            fontSize: '10.5px',
                            color: 'var(--text-muted)',
                            marginTop: '3px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          <Clock size={11} />
                          <span>{formatDateTimeCompact(group.receivedAt)}</span>
                        </div>
                      </td>

                      {/* Parsed Test Badges */}
                      <td style={{ padding: '10px 8px', maxWidth: '340px' }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px' }}>
                          {visibleItems.map((item) => {
                            const isCrit = Boolean(item.isCritical);
                            const isAbn = Boolean(item.isAbnormal);
                            return (
                              <span
                                key={item.id}
                                dir="ltr"
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  padding: '2px 7px',
                                  borderRadius: '6px',
                                  fontSize: '11px',
                                  fontWeight: 800,
                                  backgroundColor: isCrit
                                    ? '#fee2e2'
                                    : isAbn
                                    ? '#fffbeb'
                                    : 'var(--bg-input)',
                                  border: isCrit
                                    ? '1px solid #f87171'
                                    : isAbn
                                    ? '1px solid #fcd34d'
                                    : '1px solid var(--border-color)',
                                  color: isCrit ? '#b91c1c' : isAbn ? '#b45309' : 'var(--text-main)',
                                }}
                              >
                                <span style={{ opacity: 0.78 }}>{item.testCode}:</span>
                                <strong>{item.resultValue}</strong>
                                {item.unit ? <span style={{ fontSize: '9.5px', opacity: 0.7 }}>{item.unit}</span> : null}
                              </span>
                            );
                          })}
                          {hiddenCount > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedBadgeGroups((prev) => ({ ...prev, [group.id]: true }))
                              }
                              style={{
                                padding: '2px 8px',
                                borderRadius: '6px',
                                fontSize: '11px',
                                fontWeight: 800,
                                border: '1px dashed #0284c7',
                                backgroundColor: 'rgba(2, 132, 199, 0.08)',
                                color: '#0284c7',
                                cursor: 'pointer',
                              }}
                            >
                              +{hiddenCount} فحص آخر
                            </button>
                          )}
                          {isExpanded && group.items.length > 6 && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedBadgeGroups((prev) => ({ ...prev, [group.id]: false }))
                              }
                              style={{
                                padding: '2px 8px',
                                borderRadius: '6px',
                                fontSize: '11px',
                                fontWeight: 700,
                                border: '1px solid var(--border-color)',
                                backgroundColor: 'var(--bg-input)',
                                color: 'var(--text-muted)',
                                cursor: 'pointer',
                              }}
                            >
                              طيّ
                            </button>
                          )}
                        </div>
                      </td>

                      {/* Inline Patient / Sample Picker */}
                      <td style={{ padding: '10px 8px' }}>
                        {isPending ? (
                          <div style={{ position: 'relative' }}>
                            {selectedSample ? (
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: '6px',
                                  padding: '6px 10px',
                                  borderRadius: '8px',
                                  border: '1.5px solid #0284c7',
                                  backgroundColor: 'rgba(2, 132, 199, 0.08)',
                                }}
                              >
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ fontSize: '12px', fontWeight: 900, color: 'var(--text-main)' }}>
                                    <span dir="ltr">#{selectedSample.sampleNumber}</span> — {selectedSample.patientName}
                                  </div>
                                  <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 700 }}>
                                    {getSampleStatusBadge(selectedSample.status).label}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSelectedSamplesByGroup((prev) => ({ ...prev, [group.id]: null }))
                                  }
                                  title="تغيير العينة"
                                  style={{
                                    background: 'none',
                                    border: 'none',
                                    color: 'var(--text-muted)',
                                    cursor: 'pointer',
                                    padding: '2px',
                                  }}
                                >
                                  <X size={14} />
                                </button>
                              </div>
                            ) : (
                              <>
                                <div style={{ position: 'relative' }}>
                                  <Search
                                    size={14}
                                    color="var(--text-muted)"
                                    style={{
                                      position: 'absolute',
                                      left: '9px',
                                      top: '50%',
                                      transform: 'translateY(-50%)',
                                    }}
                                  />
                                  <input
                                    type="text"
                                    value={searchQuery}
                                    onFocus={() => {
                                      setOpenPickerGroupId(group.id);
                                      fetchSamplesForPicker(searchQuery);
                                    }}
                                    onChange={(e) => handleSampleSearchChange(group.id, e.target.value)}
                                    placeholder="ابحث باسم المريض أو رقم العينة..."
                                    style={{
                                      width: '100%',
                                      height: '34px',
                                      padding: '0 10px 0 28px',
                                      borderRadius: '8px',
                                      border: '1px solid var(--border-color)',
                                      backgroundColor: 'var(--bg-input)',
                                      color: 'var(--text-main)',
                                      fontSize: '12px',
                                      fontWeight: 700,
                                      outline: 'none',
                                      boxSizing: 'border-box',
                                    }}
                                  />
                                </div>

                                {isPickerOpen && (
                                  <div
                                    style={{
                                      position: 'absolute',
                                      top: '38px',
                                      right: 0,
                                      left: 0,
                                      zIndex: 40,
                                      backgroundColor: 'var(--bg-card)',
                                      border: '1px solid var(--border-color)',
                                      borderRadius: '9px',
                                      boxShadow: '0 10px 28px rgba(15, 23, 42, 0.2)',
                                      maxHeight: '220px',
                                      overflowY: 'auto',
                                    }}
                                  >
                                    <div
                                      style={{
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        padding: '5px 10px',
                                        borderBottom: '1px solid var(--border-subtle)',
                                        fontSize: '10.5px',
                                        color: 'var(--text-muted)',
                                        fontWeight: 700,
                                      }}
                                    >
                                      <span>{samplePickerLoading ? 'جاري البحث...' : 'اختر العينة المستهدفة'}</span>
                                      <button
                                        type="button"
                                        onClick={() => setOpenPickerGroupId(null)}
                                        style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
                                      >
                                        <X size={13} />
                                      </button>
                                    </div>
                                    {samplePickerOptions.length === 0 ? (
                                      <div style={{ padding: '12px', textAlign: 'center', fontSize: '11.5px', color: 'var(--text-muted)' }}>
                                        لا توجد عينات مطابقة للبحث
                                      </div>
                                    ) : (
                                      samplePickerOptions.map((opt) => {
                                        const stBadge = getSampleStatusBadge(opt.status);
                                        return (
                                          <button
                                            key={opt.id}
                                            type="button"
                                            onClick={() => {
                                              setSelectedSamplesByGroup((prev) => ({ ...prev, [group.id]: opt }));
                                              setOpenPickerGroupId(null);
                                            }}
                                            style={{
                                              width: '100%',
                                              textAlign: 'right',
                                              padding: '7px 10px',
                                              border: 'none',
                                              borderBottom: '1px solid var(--border-subtle)',
                                              backgroundColor: 'transparent',
                                              cursor: 'pointer',
                                              display: 'flex',
                                              alignItems: 'center',
                                              justifyContent: 'space-between',
                                              gap: '8px',
                                            }}
                                          >
                                            <div style={{ minWidth: 0 }}>
                                              <div style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-main)' }}>
                                                <span dir="ltr" style={{ color: '#0284c7' }}>#{opt.sampleNumber}</span>{' '}
                                                {opt.patientName}
                                              </div>
                                            </div>
                                            <span
                                              style={{
                                                fontSize: '10px',
                                                fontWeight: 800,
                                                padding: '1px 6px',
                                                borderRadius: '4px',
                                                backgroundColor: stBadge.bg,
                                                color: stBadge.color,
                                                border: `1px solid ${stBadge.border}`,
                                                whiteSpace: 'nowrap',
                                              }}
                                            >
                                              {stBadge.label}
                                            </span>
                                          </button>
                                        );
                                      })
                                    )}
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        ) : (
                          <div style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-muted)' }}>
                            {group.status === 'APPLIED' ? (
                              <span style={{ color: '#047857' }}>
                                ✓ مطبّقة على عينة{' '}
                                <strong dir="ltr">#{group.matchedSampleNumber || '—'}</strong>
                              </span>
                            ) : (
                              <span>تم التجاهل</span>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Actions */}
                      <td style={{ padding: '10px 8px', textAlign: 'center' }}>
                        {isPending ? (
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                            <button
                              type="button"
                              disabled={!selectedSample || applyingGroupId === group.id}
                              onClick={() => selectedSample && executeApplyGroup(group, selectedSample, false)}
                              style={{
                                padding: '6px 10px',
                                borderRadius: '7px',
                                border: 'none',
                                backgroundColor: selectedSample ? '#0f766e' : '#94a3b8',
                                color: '#ffffff',
                                fontSize: '11.5px',
                                fontWeight: 800,
                                cursor: selectedSample ? 'pointer' : 'not-allowed',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              <Check size={13} />
                              <span>
                                {applyingGroupId === group.id ? 'جاري التنزيل...' : 'ربط وتنزيل النتائج'}
                              </span>
                            </button>

                            <button
                              type="button"
                              disabled={dismissingGroupId === group.id}
                              onClick={() => handleDismissGroup(group)}
                              title="تجاهل هذه الحزمة"
                              style={{
                                padding: '6px 9px',
                                borderRadius: '7px',
                                border: '1px solid #fecaca',
                                backgroundColor: '#fef2f2',
                                color: '#dc2626',
                                fontSize: '11.5px',
                                fontWeight: 800,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                              }}
                            >
                              <XCircle size={13} />
                              <span>تجاهل</span>
                            </button>
                          </div>
                        ) : (
                          <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Verified / Delivered Overwrite Confirmation Dialog */}
        {lockConfirmModal && (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              backgroundColor: 'rgba(15, 23, 42, 0.65)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 130,
              padding: '16px',
            }}
          >
            <div
              dir="rtl"
              style={{
                width: '460px',
                maxWidth: '95vw',
                backgroundColor: 'var(--bg-card)',
                border: '2px solid #dc2626',
                borderRadius: '14px',
                padding: '20px',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#dc2626' }}>
                <ShieldAlert size={22} />
                <h3 style={{ margin: 0, fontSize: '15.5px', fontWeight: 900 }}>
                  تنبيه حماية النتائج المعتمدة / المسلّمة
                </h3>
              </div>
              <p style={{ margin: 0, fontSize: '13px', lineHeight: 1.7, color: 'var(--text-main)' }}>
                {lockConfirmModal.warning}
              </p>
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: '8px',
                  backgroundColor: '#fef2f2',
                  border: '1px solid #fecaca',
                  fontSize: '12px',
                  fontWeight: 800,
                  color: '#991b1b',
                }}
              >
                العينة المستهدفة: <span dir="ltr">#{lockConfirmModal.sample.sampleNumber}</span> —{' '}
                {lockConfirmModal.sample.patientName} ({lockConfirmModal.sample.status})
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
                <button
                  type="button"
                  onClick={() => setLockConfirmModal(null)}
                  style={{
                    padding: '8px 16px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={applyingGroupId === lockConfirmModal.group.id}
                  onClick={() =>
                    executeApplyGroup(lockConfirmModal.group, lockConfirmModal.sample, true)
                  }
                  style={{
                    padding: '8px 18px',
                    borderRadius: '8px',
                    border: 'none',
                    backgroundColor: '#dc2626',
                    color: '#ffffff',
                    fontWeight: 900,
                    cursor: 'pointer',
                  }}
                >
                  تأكيد الفني وتحديث النتائج
                </button>
              </div>
            </div>
          </div>
        )}
      </section>
    );
  }

  // =========================================================================
  // TAB 2: CODE MAPPINGS EDITOR
  // =========================================================================
  if (activeTab === 'MAPPINGS') {
    return (
      <section
        dir="rtl"
        style={{
          flex: 1,
          minHeight: 0,
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '12px',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: 'var(--shadow-card)',
        }}
      >
        {/* Header & Device Selector */}
        <div
          style={{
            padding: '12px 16px',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '10px',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <Link2 size={17} color="#0f766e" />
            <span style={{ fontSize: '14.5px', fontWeight: 900, color: 'var(--text-main)' }}>
              مطابقة أكواد الفحوصات (Device Code ⇄ TestCatalog)
            </span>
            <select
              value={selectedMappingDeviceId}
              onChange={(e) => setSelectedMappingDeviceId(e.target.value)}
              style={{
                height: '36px',
                minWidth: '240px',
                padding: '0 12px',
                borderRadius: '8px',
                border: '1.5px solid #0f766e',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-main)',
                fontSize: '13px',
                fontWeight: 800,
              }}
            >
              {devices.length === 0 ? (
                <option value="">لا توجد أجهزة مسجلة</option>
              ) : (
                devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.mappings?.length || 0} مطابقة)
                  </option>
                ))
              )}
            </select>
          </div>

          <div style={{ position: 'relative', width: '240px' }}>
            <Search
              size={14}
              color="var(--text-muted)"
              style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
            />
            <input
              type="text"
              value={mappingSearch}
              onChange={(e) => setMappingSearch(e.target.value)}
              placeholder="تصفية المطابقات الحالية..."
              style={{
                width: '100%',
                height: '34px',
                padding: '0 10px 0 28px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-main)',
                fontSize: '12px',
                fontWeight: 700,
                outline: 'none',
                boxSizing: 'border-box',
              }}
            />
          </div>
        </div>

        {/* Add Mapping Form */}
        <form
          onSubmit={handleAddMapping}
          style={{
            padding: '12px 16px',
            borderBottom: '1px solid var(--border-subtle)',
            backgroundColor: 'var(--bg-primary)',
            display: 'grid',
            gridTemplateColumns: '150px 160px 1fr 110px 100px auto',
            gap: '8px',
            alignItems: 'end',
            flexShrink: 0,
          }}
        >
          <div>
            <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: 'var(--text-muted)', marginBottom: '4px' }}>
              كود الجهاز (Device Code)
            </label>
            <input
              type="text"
              dir="ltr"
              value={newDeviceCode}
              onChange={(e) => setNewDeviceCode(e.target.value)}
              placeholder="مثال: GLU / WBC"
              style={{
                width: '100%',
                height: '36px',
                padding: '0 10px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-main)',
                fontSize: '12.5px',
                fontWeight: 800,
                boxSizing: 'border-box',
              }}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: 'var(--text-muted)', marginBottom: '4px' }}>
              الاسم بالجهاز (اختياري)
            </label>
            <input
              type="text"
              value={newDeviceTestName}
              onChange={(e) => setNewDeviceTestName(e.target.value)}
              placeholder="Glucose"
              style={{
                width: '100%',
                height: '36px',
                padding: '0 10px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-main)',
                fontSize: '12px',
                fontWeight: 700,
                boxSizing: 'border-box',
              }}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: 'var(--text-muted)', marginBottom: '4px' }}>
              الفحص المقابل في الكتالوج (TestCatalog)
            </label>
            <div style={{ display: 'flex', gap: '6px' }}>
              <input
                type="text"
                value={newCatalogQuery}
                onChange={(e) => setNewCatalogQuery(e.target.value)}
                placeholder="بحث بالكتالوج..."
                style={{
                  width: '140px',
                  height: '36px',
                  padding: '0 8px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-card)',
                  color: 'var(--text-main)',
                  fontSize: '12px',
                  boxSizing: 'border-box',
                }}
              />
              <select
                value={newCatalogId}
                onChange={(e) => setNewCatalogId(e.target.value)}
                style={{
                  flex: 1,
                  height: '36px',
                  padding: '0 8px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-card)',
                  color: 'var(--text-main)',
                  fontSize: '12px',
                  fontWeight: 700,
                }}
              >
                <option value="">-- اختر التحليل من الكتالوج --</option>
                {filteredCatalogChoices.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.code} — {t.name} {t.unit ? `(${t.unit})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: 'var(--text-muted)', marginBottom: '4px' }}>
              الوحدة
            </label>
            <input
              type="text"
              dir="ltr"
              value={newUnit}
              onChange={(e) => setNewUnit(e.target.value)}
              placeholder="mg/dL"
              style={{
                width: '100%',
                height: '36px',
                padding: '0 8px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-main)',
                fontSize: '12px',
                boxSizing: 'border-box',
              }}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: 'var(--text-muted)', marginBottom: '4px' }}>
              المعامل (×)
            </label>
            <input
              type="text"
              dir="ltr"
              value={newMultiplier}
              onChange={(e) => setNewMultiplier(e.target.value)}
              placeholder="1"
              style={{
                width: '100%',
                height: '36px',
                padding: '0 8px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-main)',
                fontSize: '12.5px',
                fontWeight: 800,
                textAlign: 'center',
                boxSizing: 'border-box',
              }}
            />
          </div>

          <button
            type="submit"
            disabled={savingMapping || !selectedMappingDeviceId}
            style={{
              height: '36px',
              padding: '0 16px',
              borderRadius: '8px',
              border: 'none',
              backgroundColor: '#0f766e',
              color: '#ffffff',
              fontSize: '12.5px',
              fontWeight: 800,
              cursor: savingMapping ? 'wait' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              whiteSpace: 'nowrap',
            }}
          >
            <Plus size={15} />
            <span>{savingMapping ? 'جاري الحفظ...' : 'إضافة مطابقة'}</span>
          </button>
        </form>

        {/* Current Mappings Table */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '0 16px 12px 16px' }}>
          {!selectedDeviceObj ? (
            <div style={{ padding: '48px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
              يرجى إضافة جهاز طبي أولاً لإدارة مطابقة أكواد الفحوصات.
            </div>
          ) : filteredDeviceMappings.length === 0 ? (
            <div style={{ padding: '48px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
              لا توجد مطابقات أكواد مسجلة لهذا الجهاز بعد. استخدم النموذج أعلاه لإضافة مطابقة جديدة.
            </div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
              <thead>
                <tr
                  style={{
                    borderBottom: '1px solid var(--border-color)',
                    color: 'var(--text-muted)',
                    fontSize: '11.5px',
                  }}
                >
                  <th style={{ textAlign: 'right', padding: '10px 8px', fontWeight: 800 }}>كود الجهاز</th>
                  <th style={{ textAlign: 'right', padding: '10px 8px', fontWeight: 800 }}>اسم الفحص في الجهاز</th>
                  <th style={{ textAlign: 'right', padding: '10px 8px', fontWeight: 800 }}>التحليل المقابل بالكتالوج</th>
                  <th style={{ textAlign: 'center', padding: '10px 8px', fontWeight: 800 }}>الوحدة</th>
                  <th style={{ textAlign: 'center', padding: '10px 8px', fontWeight: 800 }}>المعامل (Multiplier)</th>
                  <th style={{ textAlign: 'center', padding: '10px 8px', fontWeight: 800, width: '90px' }}>حذف</th>
                </tr>
              </thead>
              <tbody>
                {filteredDeviceMappings.map((m: any) => (
                  <tr key={m.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <td style={{ padding: '9px 8px' }}>
                      <span
                        dir="ltr"
                        style={{
                          padding: '2px 8px',
                          borderRadius: '6px',
                          backgroundColor: '#eff6ff',
                          border: '1px solid #bfdbfe',
                          color: '#1d4ed8',
                          fontWeight: 900,
                          fontFamily: 'Consolas, monospace',
                          fontSize: '12px',
                        }}
                      >
                        {m.deviceTestCode}
                      </span>
                    </td>
                    <td style={{ padding: '9px 8px', fontWeight: 700, color: 'var(--text-main)' }}>
                      {m.deviceTestName || m.deviceTestCode}
                    </td>
                    <td style={{ padding: '9px 8px' }}>
                      <strong style={{ color: 'var(--text-main)' }}>
                        {m.testCatalogName || m.testCatalogId}
                      </strong>
                      {m.testCatalogCode && (
                        <span
                          dir="ltr"
                          style={{
                            marginRight: '6px',
                            fontSize: '11px',
                            color: '#0f766e',
                            fontWeight: 800,
                          }}
                        >
                          [{m.testCatalogCode}]
                        </span>
                      )}
                    </td>
                    <td style={{ padding: '9px 8px', textAlign: 'center', color: 'var(--text-muted)', fontWeight: 700 }} dir="ltr">
                      {m.unit || '—'}
                    </td>
                    <td style={{ padding: '9px 8px', textAlign: 'center', fontWeight: 900 }} dir="ltr">
                      <span
                        style={{
                          padding: '2px 8px',
                          borderRadius: '999px',
                          backgroundColor: Number(m.multiplier) === 1 ? 'var(--bg-input)' : '#fef3c7',
                          color: Number(m.multiplier) === 1 ? 'var(--text-muted)' : '#b45309',
                          fontSize: '11.5px',
                        }}
                      >
                        ×{Number(m.multiplier ?? 1)}
                      </span>
                    </td>
                    <td style={{ padding: '9px 8px', textAlign: 'center' }}>
                      <button
                        type="button"
                        disabled={deletingMappingId === m.id}
                        onClick={() => handleDeleteMapping(m.id)}
                        title="حذف المطابقة"
                        style={{
                          background: 'none',
                          border: 'none',
                          color: '#ef4444',
                          cursor: 'pointer',
                          padding: '4px',
                        }}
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
      </section>
    );
  }

  // =========================================================================
  // TAB 3: LIVE BRIDGE RAW LOGS
  // =========================================================================
  return (
    <section
      dir="rtl"
      style={{
        flex: 1,
        minHeight: 0,
        backgroundColor: 'var(--bg-card)',
        border: '1px solid var(--border-color)',
        borderRadius: '12px',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        boxShadow: 'var(--shadow-card)',
      }}
    >
      {/* Bridge Status + Spool Strip */}
      <div
        style={{
          padding: '10px 16px',
          borderBottom: '1px solid var(--border-subtle)',
          backgroundColor: 'var(--bg-primary)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '10px',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '7px',
              padding: '5px 12px',
              borderRadius: '8px',
              border: bridgeStatus.online ? '1px solid #86efac' : '1px solid #fcd34d',
              backgroundColor: bridgeStatus.online ? '#ecfdf5' : '#fffbeb',
              color: bridgeStatus.online ? '#15803d' : '#b45309',
              fontSize: '12px',
              fontWeight: 800,
            }}
          >
            <Activity size={14} />
            <span>{bridgeStatus.online ? 'جسر الأجهزة نشط ومتصل' : 'جسر الأجهزة بوضع الاستعداد'}</span>
            <span dir="ltr" style={{ opacity: 0.85, fontFamily: 'Consolas, monospace' }}>
              ({serverIp}:{bridgeStatus.listenerPort || listenerPort})
            </span>
          </div>

          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '7px',
              padding: '5px 12px',
              borderRadius: '8px',
              border: spoolCount > 0 ? '1px solid #f59e0b' : '1px solid var(--border-color)',
              backgroundColor: spoolCount > 0 ? '#fffbeb' : 'var(--bg-card)',
              color: spoolCount > 0 ? '#b45309' : 'var(--text-main)',
              fontSize: '12px',
              fontWeight: 800,
            }}
          >
            <Database size={14} color={spoolCount > 0 ? '#d97706' : '#0f766e'} />
            <span>طابور التخزين المحلي (Spool):</span>
            <strong dir="ltr">{spoolCount}</strong>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '12px',
              fontWeight: 700,
              color: 'var(--text-main)',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={autoRefreshLogs}
              onChange={(e) => setAutoRefreshLogs(e.target.checked)}
            />
            <span>تحديث تلقائي (10 ثوانٍ)</span>
          </label>

          <button
            type="button"
            onClick={loadRawLogs}
            disabled={logsLoading}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              height: '32px',
              padding: '0 12px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-main)',
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            <RefreshCw size={13} className={logsLoading ? 'animate-spin' : ''} />
            <span>تحديث السجل</span>
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div
        style={{
          padding: '10px 16px',
          borderBottom: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '8px',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          <Terminal size={16} color="#0284c7" />
          {[
            { id: 'ALL', label: `الكل (${rawLogCounts.total})` },
            { id: 'PROCESSED', label: `تمت المعالجة (${rawLogCounts.processed})` },
            { id: 'PENDING', label: `قيد الانتظار (${rawLogCounts.pending})` },
            { id: 'UNMATCHED_SAMPLE', label: `غير مطابق (${rawLogCounts.unmatched})` },
            { id: 'ERROR', label: `أخطاء (${rawLogCounts.error})` },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setLogStatusFilter(f.id as any)}
              style={{
                padding: '4px 11px',
                borderRadius: '999px',
                fontSize: '11.5px',
                fontWeight: 800,
                cursor: 'pointer',
                border:
                  logStatusFilter === f.id ? '1.5px solid #0284c7' : '1px solid var(--border-color)',
                backgroundColor:
                  logStatusFilter === f.id ? 'rgba(2, 132, 199, 0.12)' : 'var(--bg-input)',
                color: logStatusFilter === f.id ? '#0284c7' : 'var(--text-muted)',
              }}
            >
              {f.label}
            </button>
          ))}
        </div>

        <select
          value={logDeviceFilter}
          onChange={(e) => setLogDeviceFilter(e.target.value)}
          style={{
            height: '32px',
            padding: '0 10px',
            borderRadius: '8px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-input)',
            color: 'var(--text-main)',
            fontSize: '12px',
            fontWeight: 700,
          }}
        >
          <option value="">جميع الأجهزة</option>
          {devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </div>

      {/* Raw Logs List */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '10px 16px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {logsLoading && rawLogs.length === 0 ? (
          <div style={{ padding: '48px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
            جاري تحميل سجل الجسر والرسائل الخام...
          </div>
        ) : rawLogs.length === 0 ? (
          <div style={{ padding: '48px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
            لا توجد سجلات اتصال مطابقة للفلاتر المختارة بعد.
          </div>
        ) : (
          rawLogs.map((log) => {
            const st = getRawLogStatusBadge(log.status);
            const isExpanded = Boolean(expandedLogIds[log.id]);
            const hasPayload = Boolean(log.rawPayload && String(log.rawPayload).trim());

            return (
              <div
                key={log.id}
                style={{
                  border: '1px solid var(--border-color)',
                  borderRadius: '10px',
                  backgroundColor: 'var(--bg-card)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    padding: '10px 12px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', minWidth: 0 }}>
                    <span
                      style={{
                        padding: '2px 9px',
                        borderRadius: '999px',
                        fontSize: '11px',
                        fontWeight: 800,
                        backgroundColor: st.bg,
                        color: st.color,
                        border: `1px solid ${st.border}`,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {st.label}
                    </span>
                    <strong style={{ fontSize: '12.5px', color: 'var(--text-main)' }}>
                      {log.deviceName || log.deviceId}
                    </strong>
                    <span
                      dir="ltr"
                      style={{
                        fontSize: '10.5px',
                        fontWeight: 800,
                        padding: '1px 6px',
                        borderRadius: '4px',
                        backgroundColor: 'var(--bg-input)',
                        color: 'var(--text-muted)',
                      }}
                    >
                      {log.protocol || 'ASTM/HL7'}
                    </span>
                    {Number(log.parsedCount || 0) > 0 && (
                      <span style={{ fontSize: '11px', fontWeight: 800, color: '#0f766e' }}>
                        ({log.parsedCount} فحص)
                      </span>
                    )}
                    <span style={{ fontSize: '12px', color: 'var(--text-main)' }}>{log.message}</span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <span dir="ltr" style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>
                      {formatDateTimeCompact(log.createdAt)}
                    </span>
                    {hasPayload && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedLogIds((prev) => ({ ...prev, [log.id]: !prev[log.id] }))
                        }
                        style={{
                          padding: '4px 10px',
                          borderRadius: '6px',
                          border: '1px solid var(--border-color)',
                          backgroundColor: 'var(--bg-input)',
                          color: 'var(--text-main)',
                          fontSize: '11px',
                          fontWeight: 800,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                        <span>{isExpanded ? 'إخفاء الحزمة' : 'عرض الخام'}</span>
                      </button>
                    )}
                  </div>
                </div>

                {log.error && (
                  <div
                    style={{
                      padding: '6px 12px',
                      backgroundColor: '#fef2f2',
                      borderTop: '1px solid #fecaca',
                      color: '#b91c1c',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                  >
                    <AlertTriangle size={13} />
                    <span>{log.error}</span>
                  </div>
                )}

                {isExpanded && hasPayload && (
                  <div
                    style={{
                      borderTop: '1px solid var(--border-subtle)',
                      backgroundColor: '#0f172a',
                      color: '#e2e8f0',
                      padding: '10px 12px',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        marginBottom: '6px',
                      }}
                    >
                      <span dir="ltr" style={{ fontSize: '10.5px', fontWeight: 700, color: '#94a3b8' }}>
                        RAW {log.protocol || 'ANALYZER'} PAYLOAD ({String(log.rawPayload).length} bytes)
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyRawPayload(String(log.rawPayload))}
                        style={{
                          padding: '3px 8px',
                          borderRadius: '5px',
                          border: '1px solid #334155',
                          backgroundColor: '#1e293b',
                          color: '#e2e8f0',
                          fontSize: '11px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        <Copy size={12} />
                        <span>نسخ</span>
                      </button>
                    </div>
                    <pre
                      dir="ltr"
                      style={{
                        margin: 0,
                        maxHeight: '220px',
                        overflow: 'auto',
                        fontSize: '11px',
                        lineHeight: 1.5,
                        fontFamily: 'Consolas, "Courier New", monospace',
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-all',
                      }}
                    >
                      {String(log.rawPayload)}
                    </pre>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
