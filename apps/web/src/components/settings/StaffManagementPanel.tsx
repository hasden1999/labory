'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Users,
  UserPlus,
  ShieldCheck,
  KeyRound,
  Lock,
  Copy,
  Check,
  Eye,
  EyeOff,
  Edit3,
  Trash2,
  Power,
  RefreshCw,
  Search,
  Sparkles,
  ClipboardList,
  LogIn,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  X,
  Phone,
} from 'lucide-react';
import { apiRequest, setAuthToken } from '../../lib/api';
import { AdminUser, setAdminAuth } from '../../lib/adminAuth';
import { formatEnglishDate } from '../../lib/formatters';
import {
  STAFF_ROLE_LIST,
  STAFF_ROLE_META,
  ROLE_PERMISSION_MATRIX,
  StaffMemberDto,
  StaffRole,
  canDeactivateOrDemoteStaff,
  evaluateMultiUserReadiness,
  formatCredentialsHandoverText,
  generateQuickPin,
  generateStaffUsername,
  generateStrongPassword,
  getStaffRoleMeta,
  normalizeRoleClient,
} from '../../lib/staffRoles';
import { useToast } from '../Toast';
import ConfirmModal from '../ConfirmModal';

export interface StaffManagementPanelProps {
  staffList: StaffMemberDto[];
  loadingStaff?: boolean;
  currentAuthMode: 'SINGLE_USER' | 'MULTI_USER';
  currentUser: AdminUser | null;
  labName?: string;
  onRefreshStaff: () => Promise<void>;
  /**
   * Incremented by parent when user clicks MULTI_USER while no active OWNER exists yet.
   */
  ownerSetupRequestNonce?: number;
  /**
   * Called after first-time OWNER creation + real session login when the user chose to enable MULTI_USER.
   */
  onEnableMultiUserAfterOwnerSetup?: () => Promise<void>;
}

interface CredentialsHandover {
  name: string;
  role: StaffRole;
  username: string;
  password?: string;
  pin?: string;
  reasonLabel: string;
}

export default function StaffManagementPanel({
  staffList,
  loadingStaff = false,
  currentAuthMode,
  currentUser,
  labName,
  onRefreshStaff,
  ownerSetupRequestNonce = 0,
  onEnableMultiUserAfterOwnerSetup,
}: StaffManagementPanelProps) {
  const toast = useToast();

  // Directory filters
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | StaffRole>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [showMatrix, setShowMatrix] = useState(false);

  // One-time handover banner after creating account or resetting credentials
  const [handover, setHandover] = useState<CredentialsHandover | null>(null);
  const [copiedHandover, setCopiedHandover] = useState(false);

  // Create / Owner-Bootstrap Modal state
  const [createModalMode, setCreateModalMode] = useState<null | 'STAFF' | 'OWNER_BOOTSTRAP'>(null);
  const [enableMultiUserAfterCreate, setEnableMultiUserAfterCreate] = useState(false);
  const [formName, setFormName] = useState('');
  const [formRole, setFormRole] = useState<StaffRole>('TECHNICIAN');
  const [formUsername, setFormUsername] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formPin, setFormPin] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [showCreatePwd, setShowCreatePwd] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Edit profile/role modal
  const [editingStaff, setEditingStaff] = useState<StaffMemberDto | null>(null);
  const [editName, setEditName] = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [editRole, setEditRole] = useState<StaffRole>('TECHNICIAN');
  const [editPhone, setEditPhone] = useState('');

  // Credentials (password + PIN) modal
  const [credStaff, setCredStaff] = useState<StaffMemberDto | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [resetPin, setResetPin] = useState('');
  const [clearPinChecked, setClearPinChecked] = useState(false);
  const [showResetPwd, setShowResetPwd] = useState(true);

  // Confirmation modal
  const [confirmState, setConfirmState] = useState<{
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

  const existingUsernames = useMemo(() => staffList.map((s) => s.username), [staffList]);

  const readiness = useMemo(
    () =>
      evaluateMultiUserReadiness(staffList, {
        authenticated: Boolean(currentUser),
        user: currentUser,
      }),
    [staffList, currentUser]
  );

  const stats = useMemo(() => {
    const total = staffList.length;
    const active = staffList.filter((s) => s.active !== false).length;
    const inactive = total - active;
    const owners = staffList.filter(
      (s) => s.active !== false && normalizeRoleClient(s.role) === 'OWNER'
    ).length;
    const withPin = staffList.filter((s) => s.active !== false && Boolean(s.hasPin)).length;
    return { total, active, inactive, owners, withPin };
  }, [staffList]);

  const filteredStaff = useMemo(() => {
    const q = search.trim().toLowerCase();
    return staffList.filter((st) => {
      const normalizedRole = normalizeRoleClient(st.role);
      if (roleFilter !== 'ALL' && normalizedRole !== roleFilter) return false;
      if (statusFilter === 'ACTIVE' && st.active === false) return false;
      if (statusFilter === 'INACTIVE' && st.active !== false) return false;
      if (!q) return true;
      return (
        String(st.name || '').toLowerCase().includes(q) ||
        String(st.username || '').toLowerCase().includes(q) ||
        String(st.phone || '').toLowerCase().includes(q)
      );
    });
  }, [staffList, search, roleFilter, statusFilter]);

  const openOwnerBootstrapModal = (autoEnableMultiUser: boolean) => {
    setFormName('مدير المختبر');
    setFormRole('OWNER');
    setFormUsername(generateStaffUsername('admin', 'OWNER', existingUsernames));
    setFormPassword(generateStrongPassword(10));
    setFormPin(generateQuickPin(4));
    setFormPhone('');
    setShowCreatePwd(true);
    setEnableMultiUserAfterCreate(autoEnableMultiUser);
    setCreateModalMode('OWNER_BOOTSTRAP');
  };

  const openCreateStaffModal = (defaultRole: StaffRole = 'TECHNICIAN') => {
    setFormName('');
    setFormRole(defaultRole);
    setFormUsername('');
    setFormPassword(generateStrongPassword(10));
    setFormPin(generateQuickPin(4));
    setFormPhone('');
    setShowCreatePwd(true);
    setEnableMultiUserAfterCreate(false);
    setCreateModalMode('STAFF');
  };

  // Triggered from parent SystemSettingsView when user clicks MULTI_USER before having an OWNER
  useEffect(() => {
    if (ownerSetupRequestNonce > 0) {
      openOwnerBootstrapModal(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerSetupRequestNonce]);

  const handleAutoGenerateUsername = () => {
    const generated = generateStaffUsername(formName || formRole, formRole, existingUsernames);
    setFormUsername(generated);
  };

  const handleSubmitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = formName.trim();
    const cleanUsername = formUsername.trim();
    const cleanPassword = formPassword;
    const cleanPin = formPin.trim();
    const targetRole: StaffRole = createModalMode === 'OWNER_BOOTSTRAP' ? 'OWNER' : formRole;

    if (!cleanName) {
      toast.warning('يرجى إدخال الاسم الكامل للموظف');
      return;
    }
    if (!cleanUsername || cleanUsername.length < 3) {
      toast.warning('يرجى إدخال اسم مستخدم مكوّن من 3 أحرف على الأقل');
      return;
    }
    if (cleanPassword.length < (targetRole === 'OWNER' ? 6 : 4)) {
      toast.warning(
        targetRole === 'OWNER'
          ? 'كلمة مرور المدير يجب أن تكون 6 أحرف على الأقل'
          : 'كلمة المرور يجب أن تكون 4 أحرف على الأقل'
      );
      return;
    }
    if (cleanPin && !/^\d{4,6}$/.test(cleanPin)) {
      toast.warning('رمز الدخول السريع (PIN) يجب أن يتكون من 4 إلى 6 أرقام فقط');
      return;
    }

    setSubmitting(true);
    try {
      const created = await apiRequest<StaffMemberDto>('/staff', 'POST', {
        name: cleanName,
        username: cleanUsername,
        password: cleanPassword,
        pin: cleanPin || undefined,
        role: targetRole,
        phone: formPhone.trim() || undefined,
      });

      const finalUsername = created?.username || cleanUsername;
      const isBootstrap = createModalMode === 'OWNER_BOOTSTRAP';

      // When registering the first OWNER (or bootstrapping before MULTI_USER), immediately log into
      // a real server-backed HttpOnly session so the manager NEVER gets locked out!
      if (isBootstrap) {
        try {
          const loginRes = await apiRequest('/auth/login', 'POST', {
            username: finalUsername,
            password: cleanPassword,
          });
          if (loginRes?.authenticated && loginRes?.user) {
            setAuthToken();
            setAdminAuth('', loginRes.user);
          }
        } catch (loginErr: any) {
          toast.warning(
            loginErr?.message || 'تم إنشاء حساب المدير ولكن تعذر تسجيل الدخول التلقائي؛ يرجى الدخول من /login'
          );
        }
      }

      setHandover({
        name: cleanName,
        role: targetRole,
        username: finalUsername,
        password: cleanPassword,
        pin: cleanPin || undefined,
        reasonLabel: isBootstrap
          ? 'تم تسجيل حساب المدير العام بنجاح — احفظ هذه البيانات في مكان آمن'
          : 'تم توليد حساب الموظف بنجاح — انسخ هذه البيانات وسلّمها للموظف',
      });
      setCopiedHandover(false);
      setCreateModalMode(null);

      await onRefreshStaff();

      if (isBootstrap && enableMultiUserAfterCreate && onEnableMultiUserAfterOwnerSetup) {
        await onEnableMultiUserAfterOwnerSetup();
      } else {
        toast.success(
          isBootstrap
            ? `تم إنشاء حساب المدير (${finalUsername}) وتسجيل دخولك بنجاح ✓`
            : `تم إنشاء حساب ${cleanName} (${getStaffRoleMeta(targetRole).labelAr}) بنجاح ✓`
        );
      }
    } catch (err: any) {
      toast.error(err?.message || 'تعذر إنشاء الحساب');
    } finally {
      setSubmitting(false);
    }
  };

  const openEditModal = (st: StaffMemberDto) => {
    setEditingStaff(st);
    setEditName(st.name);
    setEditUsername(st.username);
    setEditRole(normalizeRoleClient(st.role));
    setEditPhone(st.phone || '');
  };

  const handleSubmitEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStaff) return;
    const cleanName = editName.trim();
    const cleanUsername = editUsername.trim();
    if (!cleanName || !cleanUsername) {
      toast.warning('الاسم واسم المستخدم مطلوبان');
      return;
    }

    const prevRole = normalizeRoleClient(editingStaff.role);
    if (prevRole === 'OWNER' && editRole !== 'OWNER') {
      const guard = canDeactivateOrDemoteStaff(
        editingStaff,
        staffList,
        currentUser?.virtual ? null : currentUser?.id,
        'DEMOTE'
      );
      if (!guard.allowed) {
        toast.error(guard.reason || 'لا يمكن تخفيض صلاحية آخر مدير نشط');
        return;
      }
    }

    setSubmitting(true);
    try {
      await apiRequest(`/staff/${editingStaff.id}`, 'PATCH', {
        name: cleanName,
        username: cleanUsername,
        role: editRole,
        phone: editPhone.trim() || null,
      });
      toast.success(
        prevRole !== editRole
          ? `تم تحديث بيانات وصلاحية ${cleanName} وإبطال جلساته السابقة ✓`
          : `تم تحديث بيانات ${cleanName} بنجاح ✓`
      );
      setEditingStaff(null);
      await onRefreshStaff();
    } catch (err: any) {
      toast.error(err?.message || 'تعذر تحديث بيانات الموظف');
    } finally {
      setSubmitting(false);
    }
  };

  const openCredentialsModal = (st: StaffMemberDto) => {
    setCredStaff(st);
    setResetPassword('');
    setResetPin('');
    setClearPinChecked(false);
    setShowResetPwd(true);
  };

  const handleSubmitCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!credStaff) return;

    const cleanPwd = resetPassword;
    const cleanPin = resetPin.trim();
    const payload: Record<string, any> = {};

    if (cleanPwd.length > 0) {
      const minLen = normalizeRoleClient(credStaff.role) === 'OWNER' ? 6 : 4;
      if (cleanPwd.length < minLen) {
        toast.warning(`كلمة المرور يجب أن تكون ${minLen} أحرف على الأقل`);
        return;
      }
      payload.password = cleanPwd;
    }

    if (clearPinChecked) {
      payload.pin = null;
    } else if (cleanPin.length > 0) {
      if (!/^\d{4,6}$/.test(cleanPin)) {
        toast.warning('رمز الدخول السريع (PIN) يجب أن يتكون من 4 إلى 6 أرقام');
        return;
      }
      payload.pin = cleanPin;
    }

    if (Object.keys(payload).length === 0) {
      toast.warning('يرجى إدخال كلمة مرور جديدة أو رمز PIN جديد أو اختيار إزالة PIN');
      return;
    }

    setSubmitting(true);
    try {
      await apiRequest(`/staff/${credStaff.id}`, 'PATCH', payload);
      setHandover({
        name: credStaff.name,
        role: normalizeRoleClient(credStaff.role),
        username: credStaff.username,
        password: payload.password || undefined,
        pin: typeof payload.pin === 'string' ? payload.pin : undefined,
        reasonLabel: 'تم تحديث بيانات الدخول وإبطال جميع الجلسات النشطة لهذا الحساب',
      });
      setCopiedHandover(false);
      toast.success(`تم تحديث بيانات الدخول لـ ${credStaff.name} بنجاح ✓`);
      setCredStaff(null);
      await onRefreshStaff();
    } catch (err: any) {
      toast.error(err?.message || 'تعذر تحديث بيانات الدخول');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async (st: StaffMemberDto) => {
    const nextActive = st.active === false;
    if (!nextActive) {
      const guard = canDeactivateOrDemoteStaff(
        st,
        staffList,
        currentUser?.virtual ? null : currentUser?.id,
        'DEACTIVATE'
      );
      if (!guard.allowed) {
        toast.error(guard.reason || 'لا يمكن تعطيل هذا الحساب');
        return;
      }
    }

    try {
      await apiRequest(`/staff/${st.id}`, 'PATCH', { active: nextActive });
      toast.success(
        nextActive
          ? `تم إعادة تفعيل حساب ${st.name} ✓`
          : `تم تعطيل حساب ${st.name} وإنهاء جميع جلساته فوراً`
      );
      await onRefreshStaff();
    } catch (err: any) {
      toast.error(err?.message || 'تعذر تغيير حالة الحساب');
    }
  };

  const handleRequestDeleteStaff = (st: StaffMemberDto) => {
    const guard = canDeactivateOrDemoteStaff(
      st,
      staffList,
      currentUser?.virtual ? null : currentUser?.id,
      'DELETE'
    );
    if (!guard.allowed) {
      toast.error(guard.reason || 'لا يمكن حذف هذا الحساب');
      return;
    }

    setConfirmState({
      isOpen: true,
      title: 'أرشفة وتعطيل حساب الموظف',
      message: `هل أنت متأكد من تعطيل وأرشفة حساب «${st.name}» (${st.username})؟\nسيتم إنهاء جميع جلساته وإلغاء رمز PIN فوراً، مع الاحتفاظ بسجلاته في سجل التدقيق وإمكانية استعادته من سلة المحذوفات.`,
      confirmText: 'نعم، تعطيل وأرشفة',
      type: 'danger',
      onConfirm: async () => {
        setConfirmState((prev) => ({ ...prev, isOpen: false }));
        try {
          await apiRequest(`/staff/${st.id}`, 'DELETE');
          toast.success(`تم أرشفة وتعطيل حساب ${st.name}`);
          await onRefreshStaff();
        } catch (err: any) {
          toast.error(err?.message || 'تعذر حذف الموظف');
        }
      },
    });
  };

  const handleCopyHandover = async () => {
    if (!handover) return;
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const text = formatCredentialsHandoverText({
      labName,
      name: handover.name,
      role: handover.role,
      username: handover.username,
      password: handover.password,
      pin: handover.pin,
      loginUrl: origin ? `${origin}/login` : '/login',
    });
    try {
      await navigator.clipboard.writeText(text);
      setCopiedHandover(true);
      toast.success('تم نسخ بيانات الدخول إلى الحافظة ✓');
      setTimeout(() => setCopiedHandover(false), 3000);
    } catch {
      toast.error('تعذر النسخ التلقائي؛ يمكنك تحديد النص ونسخه يدوياً');
    }
  };

  const selectedCreateRoleMeta = getStaffRoleMeta(
    createModalMode === 'OWNER_BOOTSTRAP' ? 'OWNER' : formRole
  );

  return (
    <div dir="rtl" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      {/* 1. Admin Registration Readiness Banner */}
      {!readiness.hasActiveOwner ? (
        <div
          style={{
            backgroundColor: 'rgba(217, 119, 6, 0.1)',
            border: '1.5px solid rgba(217, 119, 6, 0.45)',
            borderRadius: '12px',
            padding: '14px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '12px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', flex: '1 1 320px' }}>
            <ShieldAlert size={20} color="#d97706" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <div style={{ fontSize: '13.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                الخطوة الأولى: لم يتم تسجيل حساب مدير عام (OWNER) بعد
              </div>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '3px', lineHeight: 1.55 }}>
                قبل تفعيل وضع «متعدد الموظفين»، أنشئ حسابك كمدير للمختبر (اسم مستخدم + كلمة مرور + رمز PIN اختياري) حتى تتمكن من تسجيل الدخول والتحكم بكافة حسابات الموظفين وصلاحياتهم بأمان.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => openOwnerBootstrapModal(false)}
            style={{
              padding: '9px 16px',
              borderRadius: '9px',
              border: 'none',
              background: 'linear-gradient(135deg, #d97706 0%, #b45309 100%)',
              color: '#ffffff',
              fontSize: '12.5px',
              fontWeight: 900,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '7px',
              boxShadow: '0 4px 12px rgba(217, 119, 6, 0.25)',
            }}
          >
            <ShieldCheck size={16} />
            <span>تسجيل حساب المدير العام الآن</span>
          </button>
        </div>
      ) : (
        <div
          style={{
            backgroundColor: 'rgba(15, 118, 110, 0.08)',
            border: '1px solid rgba(15, 118, 110, 0.3)',
            borderRadius: '12px',
            padding: '12px 14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '10px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '9px', flexWrap: 'wrap' }}>
            <ShieldCheck size={18} color="#0f766e" />
            <div style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--text-main)' }}>
              حسابات الإدارة النشطة ({readiness.activeOwners.length}):{' '}
              <span dir="ltr" style={{ fontFamily: 'monospace', fontWeight: 900, color: '#0f766e' }}>
                {readiness.activeOwners.map((o) => o.username).join(', ')}
              </span>
              {currentAuthMode === 'SINGLE_USER' && (
                <span style={{ color: 'var(--text-muted)', fontWeight: 600, marginRight: '8px' }}>
                  • يمكنك الآن تفعيل وضع «متعدد الموظفين» من البطاقة أعلاه
                </span>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <Link
              href="/login"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '5px 10px',
                borderRadius: '7px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-main)',
                fontSize: '11.5px',
                fontWeight: 800,
                textDecoration: 'none',
              }}
            >
              <LogIn size={13} color="#0284c7" />
              <span>شاشة تسجيل الدخول</span>
            </Link>
            <Link
              href="/audit-logs"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '5px 10px',
                borderRadius: '7px',
                border: '1px solid rgba(15, 118, 110, 0.35)',
                backgroundColor: 'rgba(15, 118, 110, 0.1)',
                color: '#0f766e',
                fontSize: '11.5px',
                fontWeight: 800,
                textDecoration: 'none',
              }}
            >
              <ClipboardList size={13} />
              <span>سجل التدقيق والرقابة</span>
            </Link>
          </div>
        </div>
      )}

      {/* 2. One-Time Credentials Handover Card */}
      {handover && (
        <div
          role="status"
          style={{
            backgroundColor: 'rgba(2, 132, 199, 0.08)',
            border: '1.5px solid #0284c7',
            borderRadius: '12px',
            padding: '14px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <KeyRound size={18} color="#0284c7" />
              <div>
                <div style={{ fontSize: '13.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                  بطاقة بيانات الدخول الجاهزة للتسليم ({handover.name})
                </div>
                <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600 }}>
                  {handover.reasonLabel} — لن تُعرض كلمة المرور أو رمز PIN مجدداً بعد إغلاق هذه البطاقة (تُشفَّر بـ scrypt).
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setHandover(null)}
              aria-label="إغلاق بطاقة البيانات"
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--text-muted)',
                cursor: 'pointer',
                padding: '4px',
              }}
            >
              <X size={16} />
            </button>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
              gap: '8px',
            }}
          >
            <div
              style={{
                padding: '8px 10px',
                borderRadius: '8px',
                backgroundColor: 'var(--bg-card)',
                border: '1px solid var(--border-color)',
              }}
            >
              <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 700 }}>اسم المستخدم</div>
              <div dir="ltr" style={{ fontSize: '13.5px', fontWeight: 900, fontFamily: 'monospace', textAlign: 'right' }}>
                {handover.username}
              </div>
            </div>

            {handover.password && (
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: '8px',
                  backgroundColor: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                }}
              >
                <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 700 }}>كلمة المرور</div>
                <div dir="ltr" style={{ fontSize: '13.5px', fontWeight: 900, fontFamily: 'monospace', textAlign: 'right', color: '#0284c7' }}>
                  {handover.password}
                </div>
              </div>
            )}

            {handover.pin && (
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: '8px',
                  backgroundColor: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                }}
              >
                <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 700 }}>رمز PIN السريع</div>
                <div dir="ltr" style={{ fontSize: '14px', fontWeight: 900, fontFamily: 'monospace', textAlign: 'right', color: '#0f766e' }}>
                  {handover.pin}
                </div>
              </div>
            )}

            <div
              style={{
                padding: '8px 10px',
                borderRadius: '8px',
                backgroundColor: 'var(--bg-card)',
                border: '1px solid var(--border-color)',
              }}
            >
              <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 700 }}>الدور والصلاحية</div>
              <div style={{ fontSize: '12.5px', fontWeight: 900 }}>
                {getStaffRoleMeta(handover.role).labelAr}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button
              type="button"
              onClick={handleCopyHandover}
              style={{
                padding: '7px 14px',
                borderRadius: '8px',
                border: 'none',
                backgroundColor: '#0284c7',
                color: '#ffffff',
                fontSize: '12px',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              {copiedHandover ? <Check size={14} /> : <Copy size={14} />}
              <span>{copiedHandover ? 'تم النسخ ✓' : 'نسخ بيانات الدخول لتسليمها'}</span>
            </button>
          </div>
        </div>
      )}

      {/* 3. Main Staff Directory & Management Card */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '12px',
          padding: '16px',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
        }}
      >
        {/* Header & Primary Action */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '10px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Users size={18} color="#0284c7" />
            <div>
              <div style={{ fontSize: '14.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                إدارة حسابات الموظفين والإدارة ({stats.total})
              </div>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600 }}>
                توليد حسابات جديدة، تعيين الأدوار والصلاحيات، إدارة كلمات المرور ورموز PIN، والتعطيل الفوري
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => void onRefreshStaff()}
              disabled={loadingStaff}
              title="تحديث القائمة"
              style={{
                padding: '8px 11px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-main)',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <RefreshCw size={13} className={loadingStaff ? 'animate-spin' : ''} />
              <span>تحديث</span>
            </button>

            <button
              type="button"
              onClick={() => openCreateStaffModal(readiness.hasActiveOwner ? 'TECHNICIAN' : 'OWNER')}
              style={{
                padding: '8px 15px',
                borderRadius: '8px',
                border: 'none',
                backgroundColor: '#0f766e',
                color: '#ffffff',
                fontSize: '12.5px',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                boxShadow: '0 2px 8px rgba(15, 118, 110, 0.25)',
              }}
            >
              <UserPlus size={15} />
              <span>+ إضافة / توليد حساب موظف</span>
            </button>
          </div>
        </div>

        {/* Summary Counters */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
            gap: '8px',
          }}
        >
          {[
            { label: 'المدراء (OWNER)', value: stats.owners, color: '#b45309' },
            { label: 'حسابات نشطة', value: stats.active, color: '#0f766e' },
            { label: 'مفعل لديهم PIN', value: stats.withPin, color: '#0284c7' },
            { label: 'حسابات معطّلة', value: stats.inactive, color: '#dc2626' },
          ].map((stat) => (
            <div
              key={stat.label}
              style={{
                padding: '8px 10px',
                borderRadius: '8px',
                backgroundColor: 'var(--bg-input)',
                border: '1px solid var(--border-subtle)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)' }}>
                {stat.label}
              </span>
              <span style={{ fontSize: '15px', fontWeight: 900, color: stat.color }}>
                {stat.value}
              </span>
            </div>
          ))}
        </div>

        {/* Search & Filter Row */}
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ position: 'relative', flex: '1 1 220px' }}>
            <Search
              size={14}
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
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث بالاسم، اسم المستخدم، أو الهاتف..."
              style={{
                width: '100%',
                height: '35px',
                padding: '0 32px 0 10px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-main)',
                fontSize: '12px',
                boxSizing: 'border-box',
              }}
            />
          </div>

          <select
            aria-label="تصفية حسب الدور"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as 'ALL' | StaffRole)}
            style={{
              height: '35px',
              padding: '0 10px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-input)',
              color: 'var(--text-main)',
              fontSize: '12px',
              fontWeight: 700,
            }}
          >
            <option value="ALL">جميع الأدوار</option>
            {STAFF_ROLE_LIST.map((r) => (
              <option key={r} value={r}>
                {STAFF_ROLE_META[r].labelAr}
              </option>
            ))}
          </select>

          <select
            aria-label="تصفية حسب الحالة"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')}
            style={{
              height: '35px',
              padding: '0 10px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-input)',
              color: 'var(--text-main)',
              fontSize: '12px',
              fontWeight: 700,
            }}
          >
            <option value="ALL">الكل (نشط ومعطّل)</option>
            <option value="ACTIVE">النشطون فقط</option>
            <option value="INACTIVE">المعطّلون فقط</option>
          </select>
        </div>

        {/* Staff List */}
        {filteredStaff.length === 0 ? (
          <div
            style={{
              padding: '22px 14px',
              borderRadius: '10px',
              backgroundColor: 'var(--bg-input)',
              border: '1px dashed var(--border-color)',
              textAlign: 'center',
              color: 'var(--text-muted)',
              fontSize: '12.5px',
              fontWeight: 600,
            }}
          >
            {staffList.length === 0
              ? 'لا توجد حسابات موظفين مسجلة بعد. ابدأ بـ «تسجيل حساب المدير العام» ثم أضف حسابات موظفي المختبر.'
              : 'لا توجد نتائج مطابقة لخيارات البحث والتصفية.'}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {filteredStaff.map((st) => {
              const roleMeta = getStaffRoleMeta(st.role);
              const isCurrentSessionUser = Boolean(
                currentUser && !currentUser.virtual && currentUser.id === st.id
              );
              const isActive = st.active !== false;

              return (
                <div
                  key={st.id}
                  style={{
                    padding: '11px 13px',
                    borderRadius: '10px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: isActive ? 'var(--bg-input)' : 'rgba(239, 68, 68, 0.04)',
                    opacity: isActive ? 1 : 0.72,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '10px',
                  }}
                >
                  {/* Staff identity */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '210px', flex: '1 1 260px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '7px', flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 900, fontSize: '13.5px', color: 'var(--text-main)' }}>
                        {st.name}
                      </span>
                      <span
                        style={{
                          padding: '2px 8px',
                          borderRadius: '999px',
                          fontSize: '11px',
                          fontWeight: 800,
                          backgroundColor: roleMeta.badgeBg,
                          color: roleMeta.badgeColor,
                          border: `1px solid ${roleMeta.badgeBorder}`,
                        }}
                      >
                        {roleMeta.labelAr}
                      </span>
                      <span
                        style={{
                          padding: '2px 7px',
                          borderRadius: '999px',
                          fontSize: '10.5px',
                          fontWeight: 800,
                          backgroundColor: isActive ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
                          color: isActive ? '#059669' : '#dc2626',
                        }}
                      >
                        {isActive ? 'نشط' : 'معطّل'}
                      </span>
                      {isCurrentSessionUser && (
                        <span
                          style={{
                            padding: '2px 7px',
                            borderRadius: '999px',
                            fontSize: '10px',
                            fontWeight: 800,
                            backgroundColor: 'rgba(2, 132, 199, 0.14)',
                            color: '#0284c7',
                          }}
                        >
                          حسابك الحالي
                        </span>
                      )}
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '10px',
                        flexWrap: 'wrap',
                        fontSize: '11.5px',
                        color: 'var(--text-muted)',
                      }}
                    >
                      <span>
                        المستخدم:{' '}
                        <code dir="ltr" style={{ fontFamily: 'monospace', fontWeight: 800, color: 'var(--text-main)' }}>
                          {st.username}
                        </code>
                      </span>
                      <span
                        style={{
                          color: st.hasPin ? '#0f766e' : 'var(--text-muted)',
                          fontWeight: st.hasPin ? 800 : 600,
                        }}
                      >
                        {st.hasPin ? '• PIN مفعل ✓' : '• بدون PIN'}
                      </span>
                      {st.phone && (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                          <Phone size={11} />
                          <span dir="ltr">{st.phone}</span>
                        </span>
                      )}
                      {st.createdAt && (
                        <span>• أضيف: {formatEnglishDate(st.createdAt)}</span>
                      )}
                    </div>
                  </div>

                  {/* Action Controls */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => openEditModal(st)}
                      title="تعديل البيانات والدور"
                      style={{
                        padding: '5px 9px',
                        borderRadius: '7px',
                        border: '1px solid var(--border-color)',
                        backgroundColor: 'var(--bg-card)',
                        color: 'var(--text-main)',
                        fontSize: '11.5px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      <Edit3 size={12} />
                      <span>الدور والبيانات</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openCredentialsModal(st)}
                      title="تغيير كلمة المرور أو رمز PIN"
                      style={{
                        padding: '5px 9px',
                        borderRadius: '7px',
                        border: '1px solid rgba(2, 132, 199, 0.35)',
                        backgroundColor: 'rgba(2, 132, 199, 0.08)',
                        color: '#0284c7',
                        fontSize: '11.5px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      <KeyRound size={12} />
                      <span>كلمة المرور / PIN</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleToggleActive(st)}
                      title={isActive ? 'تعطيل الحساب مؤقتاً' : 'إعادة تفعيل الحساب'}
                      style={{
                        padding: '5px 9px',
                        borderRadius: '7px',
                        border: isActive
                          ? '1px solid rgba(217, 119, 6, 0.35)'
                          : '1px solid rgba(16, 185, 129, 0.35)',
                        backgroundColor: isActive
                          ? 'rgba(217, 119, 6, 0.08)'
                          : 'rgba(16, 185, 129, 0.1)',
                        color: isActive ? '#b45309' : '#059669',
                        fontSize: '11.5px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      <Power size={12} />
                      <span>{isActive ? 'تعطيل' : 'تفعيل'}</span>
                    </button>

                    {isActive && (
                      <button
                        type="button"
                        onClick={() => handleRequestDeleteStaff(st)}
                        title="أرشفة وتعطيل الحساب"
                        aria-label={`أرشفة حساب ${st.name}`}
                        style={{
                          padding: '5px 7px',
                          borderRadius: '7px',
                          border: '1px solid rgba(239, 68, 68, 0.3)',
                          backgroundColor: 'rgba(239, 68, 68, 0.08)',
                          color: '#dc2626',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 4. Collapsible Role Permissions Matrix */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '12px',
          overflow: 'hidden',
        }}
      >
        <button
          type="button"
          onClick={() => setShowMatrix((prev) => !prev)}
          style={{
            width: '100%',
            padding: '12px 16px',
            border: 'none',
            backgroundColor: 'transparent',
            color: 'var(--text-main)',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '13px',
            fontWeight: 900,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <Lock size={15} color="#0f766e" />
            <span>دليل مصفوفة الصلاحيات للأدوار الخمسة (RBAC)</span>
          </span>
          {showMatrix ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {showMatrix && (
          <div style={{ padding: '0 14px 14px 14px', overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)' }}>
                  <th style={{ textAlign: 'right', padding: '8px', fontWeight: 800 }}>الصلاحية / القسم</th>
                  {STAFF_ROLE_LIST.map((r) => (
                    <th key={r} style={{ textAlign: 'center', padding: '8px', fontWeight: 800 }}>
                      {STAFF_ROLE_META[r].labelAr}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ROLE_PERMISSION_MATRIX.map((row) => (
                  <tr key={row.labelAr} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <td style={{ padding: '7px 8px', fontWeight: 700, color: 'var(--text-main)' }}>
                      {row.labelAr}
                    </td>
                    {STAFF_ROLE_LIST.map((r) => {
                      const level = row.roles[r];
                      const style =
                        level === 'FULL'
                          ? { bg: 'rgba(16, 185, 129, 0.14)', color: '#059669', text: 'كامل ✓' }
                          : level === 'READ'
                          ? { bg: 'rgba(2, 132, 199, 0.12)', color: '#0284c7', text: 'عرض' }
                          : { bg: 'rgba(148, 163, 184, 0.12)', color: 'var(--text-muted)', text: '—' };
                      return (
                        <td key={r} style={{ textAlign: 'center', padding: '7px 6px' }}>
                          <span
                            style={{
                              padding: '2px 7px',
                              borderRadius: '999px',
                              backgroundColor: style.bg,
                              color: style.color,
                              fontWeight: 800,
                              fontSize: '10.5px',
                            }}
                          >
                            {style.text}
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* MODAL 1: Create Staff / Register First-Time Admin (OWNER) */}
      {createModalMode && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submitting) setCreateModalMode(null);
          }}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(2, 6, 23, 0.65)',
            backdropFilter: 'blur(4px)',
            zIndex: 1000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '520px',
              maxHeight: '92vh',
              overflowY: 'auto',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '14px',
              padding: '20px',
              boxShadow: '0 24px 60px rgba(0, 0, 0, 0.35)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                {createModalMode === 'OWNER_BOOTSTRAP' ? (
                  <ShieldCheck size={20} color="#d97706" />
                ) : (
                  <UserPlus size={20} color="#0f766e" />
                )}
                <h3 style={{ margin: 0, fontSize: '15.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                  {createModalMode === 'OWNER_BOOTSTRAP'
                    ? 'تسجيل حساب المدير العام (OWNER)'
                    : 'إضافة وتوليد حساب موظف جديد'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => !submitting && setCreateModalMode(null)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>

            {createModalMode === 'OWNER_BOOTSTRAP' && (
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: '9px',
                  backgroundColor: 'rgba(15, 118, 110, 0.08)',
                  border: '1px solid rgba(15, 118, 110, 0.28)',
                  fontSize: '12px',
                  color: 'var(--text-main)',
                  marginBottom: '14px',
                  lineHeight: 1.55,
                }}
              >
                سيتم إنشاء حسابك بصلاحية <strong>مدير المختبر (OWNER)</strong> وتسجيل دخولك تلقائياً بجلسة آمنة
                {enableMultiUserAfterCreate
                  ? ' ثم تفعيل وضع تعدد الموظفين مباشرة دون إغلاق النظام.'
                  : ' لتتمكن بعدها من تفعيل وضع تعدد الموظفين وإضافة باقي الكادر.'}
              </div>
            )}

            <form onSubmit={handleSubmitCreate} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
                  الاسم الكامل *
                </label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder={createModalMode === 'OWNER_BOOTSTRAP' ? 'مثال: د. أحمد علي' : 'مثال: علي حسن - فني مختبر'}
                  style={{
                    width: '100%',
                    height: '38px',
                    padding: '0 10px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '13px',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              {createModalMode !== 'OWNER_BOOTSTRAP' && (
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
                    الدور والصلاحية *
                  </label>
                  <select
                    value={formRole}
                    onChange={(e) => setFormRole(e.target.value as StaffRole)}
                    style={{
                      width: '100%',
                      height: '38px',
                      padding: '0 10px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '13px',
                      fontWeight: 700,
                      boxSizing: 'border-box',
                    }}
                  >
                    {STAFF_ROLE_LIST.map((r) => (
                      <option key={r} value={r}>
                        {STAFF_ROLE_META[r].labelAr} ({r})
                      </option>
                    ))}
                  </select>
                  <div
                    style={{
                      marginTop: '6px',
                      padding: '8px 10px',
                      borderRadius: '8px',
                      backgroundColor: 'var(--bg-input)',
                      border: '1px solid var(--border-subtle)',
                      fontSize: '11.5px',
                      color: 'var(--text-muted)',
                      lineHeight: 1.5,
                    }}
                  >
                    <strong style={{ color: 'var(--text-main)' }}>صلاحيات هذا الدور:</strong>{' '}
                    {selectedCreateRoleMeta.shortDescAr}
                  </div>
                </div>
              )}

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                  <label style={{ fontSize: '12px', fontWeight: 800 }}>اسم المستخدم للدخول (Username) *</label>
                  <button
                    type="button"
                    onClick={handleAutoGenerateUsername}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: '#0284c7',
                      fontSize: '11.5px',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                  >
                    <Sparkles size={12} />
                    <span>توليد تلقائي</span>
                  </button>
                </div>
                <input
                  type="text"
                  dir="ltr"
                  required
                  value={formUsername}
                  onChange={(e) => setFormUsername(e.target.value)}
                  placeholder="مثال: tech_ali"
                  style={{
                    width: '100%',
                    height: '38px',
                    padding: '0 10px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '13px',
                    fontFamily: 'monospace',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                  <label style={{ fontSize: '12px', fontWeight: 800 }}>كلمة المرور *</label>
                  <button
                    type="button"
                    onClick={() => {
                      setFormPassword(generateStrongPassword(10));
                      setShowCreatePwd(true);
                    }}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: '#0284c7',
                      fontSize: '11.5px',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                  >
                    <Sparkles size={12} />
                    <span>توليد كلمة مرور قوية</span>
                  </button>
                </div>
                <div style={{ position: 'relative' }}>
                  <input
                    type={showCreatePwd ? 'text' : 'password'}
                    dir="ltr"
                    required
                    value={formPassword}
                    onChange={(e) => setFormPassword(e.target.value)}
                    placeholder="كلمة مرور الحساب..."
                    style={{
                      width: '100%',
                      height: '38px',
                      padding: '0 10px 0 36px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '13px',
                      fontFamily: 'monospace',
                      boxSizing: 'border-box',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowCreatePwd((p) => !p)}
                    aria-label={showCreatePwd ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                    style={{
                      position: 'absolute',
                      left: '8px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'none',
                      border: 'none',
                      color: 'var(--text-muted)',
                      cursor: 'pointer',
                    }}
                  >
                    {showCreatePwd ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                    <label style={{ fontSize: '12px', fontWeight: 800 }}>رمز PIN السريع (اختياري)</label>
                    <button
                      type="button"
                      onClick={() => setFormPin(generateQuickPin(4))}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: '#0f766e',
                        fontSize: '11px',
                        fontWeight: 800,
                        cursor: 'pointer',
                      }}
                    >
                      توليد PIN
                    </button>
                  </div>
                  <input
                    type="text"
                    dir="ltr"
                    inputMode="numeric"
                    maxLength={6}
                    value={formPin}
                    onChange={(e) => setFormPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="4–6 أرقام (مثال: 4829)"
                    style={{
                      width: '100%',
                      height: '38px',
                      padding: '0 10px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '13px',
                      fontFamily: 'monospace',
                      boxSizing: 'border-box',
                    }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
                    رقم الهاتف (اختياري)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    placeholder="07XXXXXXXXX"
                    style={{
                      width: '100%',
                      height: '38px',
                      padding: '0 10px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '13px',
                      boxSizing: 'border-box',
                    }}
                  />
                </div>
              </div>

              {createModalMode === 'OWNER_BOOTSTRAP' && currentAuthMode === 'SINGLE_USER' && (
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    fontSize: '12px',
                    fontWeight: 700,
                    color: 'var(--text-main)',
                    cursor: 'pointer',
                    padding: '6px 8px',
                    borderRadius: '8px',
                    backgroundColor: 'var(--bg-input)',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={enableMultiUserAfterCreate}
                    onChange={(e) => setEnableMultiUserAfterCreate(e.target.checked)}
                  />
                  <span>تفعيل وضع «متعدد الموظفين» مباشرة بعد إنشاء حساب المدير</span>
                </label>
              )}

              <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
                <button
                  type="submit"
                  disabled={submitting}
                  style={{
                    flex: 1,
                    height: '40px',
                    borderRadius: '9px',
                    border: 'none',
                    backgroundColor: createModalMode === 'OWNER_BOOTSTRAP' ? '#d97706' : '#0f766e',
                    color: '#ffffff',
                    fontSize: '13px',
                    fontWeight: 900,
                    cursor: submitting ? 'wait' : 'pointer',
                  }}
                >
                  {submitting
                    ? 'جاري الحفظ...'
                    : createModalMode === 'OWNER_BOOTSTRAP'
                    ? enableMultiUserAfterCreate
                      ? 'إنشاء حساب المدير وتفعيل نظام الموظفين'
                      : 'إنشاء حساب المدير وتسجيل الدخول'
                    : 'حفظ وتوليد الحساب'}
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setCreateModalMode(null)}
                  style={{
                    padding: '0 16px',
                    height: '40px',
                    borderRadius: '9px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: Edit Staff Profile & Role */}
      {editingStaff && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submitting) setEditingStaff(null);
          }}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(2, 6, 23, 0.65)',
            backdropFilter: 'blur(4px)',
            zIndex: 1000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '460px',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '14px',
              padding: '20px',
              boxShadow: '0 24px 60px rgba(0, 0, 0, 0.35)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 900 }}>
                تعديل بيانات وصلاحية: {editingStaff.name}
              </h3>
              <button
                type="button"
                onClick={() => !submitting && setEditingStaff(null)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSubmitEdit} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
                  الاسم الكامل
                </label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  style={{
                    width: '100%',
                    height: '38px',
                    padding: '0 10px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '13px',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
                  اسم المستخدم
                </label>
                <input
                  type="text"
                  dir="ltr"
                  required
                  value={editUsername}
                  onChange={(e) => setEditUsername(e.target.value)}
                  style={{
                    width: '100%',
                    height: '38px',
                    padding: '0 10px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '13px',
                    fontFamily: 'monospace',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
                  الدور والصلاحية
                </label>
                <select
                  value={editRole}
                  onChange={(e) => setEditRole(e.target.value as StaffRole)}
                  style={{
                    width: '100%',
                    height: '38px',
                    padding: '0 10px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '13px',
                    fontWeight: 700,
                    boxSizing: 'border-box',
                  }}
                >
                  {STAFF_ROLE_LIST.map((r) => (
                    <option key={r} value={r}>
                      {STAFF_ROLE_META[r].labelAr} ({r})
                    </option>
                  ))}
                </select>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
                  ملاحظة: تغيير الدور يؤدي تلقائياً إلى إنهاء جلسات الموظف الحالية ليُعيد الدخول بصلاحياته الجديدة.
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
                  رقم الهاتف
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  placeholder="07XXXXXXXXX"
                  style={{
                    width: '100%',
                    height: '38px',
                    padding: '0 10px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '13px',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
                <button
                  type="submit"
                  disabled={submitting}
                  style={{
                    flex: 1,
                    height: '38px',
                    borderRadius: '8px',
                    border: 'none',
                    backgroundColor: '#0f766e',
                    color: '#ffffff',
                    fontSize: '13px',
                    fontWeight: 800,
                    cursor: submitting ? 'wait' : 'pointer',
                  }}
                >
                  {submitting ? 'جاري الحفظ...' : 'حفظ التعديلات'}
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setEditingStaff(null)}
                  style={{
                    padding: '0 14px',
                    height: '38px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: Reset Password & PIN */}
      {credStaff && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submitting) setCredStaff(null);
          }}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(2, 6, 23, 0.65)',
            backdropFilter: 'blur(4px)',
            zIndex: 1000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '460px',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '14px',
              padding: '20px',
              boxShadow: '0 24px 60px rgba(0, 0, 0, 0.35)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <KeyRound size={18} color="#0284c7" />
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 900 }}>
                  كلمة المرور ورمز PIN — {credStaff.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => !submitting && setCredStaff(null)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>

            <div
              style={{
                padding: '8px 10px',
                borderRadius: '8px',
                backgroundColor: 'rgba(217, 119, 6, 0.08)',
                border: '1px solid rgba(217, 119, 6, 0.25)',
                fontSize: '11.5px',
                color: 'var(--text-muted)',
                marginBottom: '12px',
              }}
            >
              تعديل كلمة المرور أو رمز PIN يُلغي جميع الجلسات النشطة لهذا الحساب فوراً على جميع الأجهزة المتصلة بالشبكة.
            </div>

            <form onSubmit={handleSubmitCredentials} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                  <label style={{ fontSize: '12px', fontWeight: 800 }}>كلمة مرور جديدة (اتركه فارغاً للإبقاء)</label>
                  <button
                    type="button"
                    onClick={() => {
                      setResetPassword(generateStrongPassword(10));
                      setShowResetPwd(true);
                    }}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: '#0284c7',
                      fontSize: '11.5px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    توليد تلقائي
                  </button>
                </div>
                <div style={{ position: 'relative' }}>
                  <input
                    type={showResetPwd ? 'text' : 'password'}
                    dir="ltr"
                    value={resetPassword}
                    onChange={(e) => setResetPassword(e.target.value)}
                    placeholder="أدخل كلمة مرور جديدة..."
                    style={{
                      width: '100%',
                      height: '38px',
                      padding: '0 10px 0 36px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '13px',
                      fontFamily: 'monospace',
                      boxSizing: 'border-box',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowResetPwd((p) => !p)}
                    style={{
                      position: 'absolute',
                      left: '8px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'none',
                      border: 'none',
                      color: 'var(--text-muted)',
                      cursor: 'pointer',
                    }}
                  >
                    {showResetPwd ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                  <label style={{ fontSize: '12px', fontWeight: 800 }}>رمز PIN جديد (4–6 أرقام)</label>
                  <button
                    type="button"
                    disabled={clearPinChecked}
                    onClick={() => setResetPin(generateQuickPin(4))}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: '#0f766e',
                      fontSize: '11.5px',
                      fontWeight: 800,
                      cursor: clearPinChecked ? 'not-allowed' : 'pointer',
                    }}
                  >
                    توليد PIN
                  </button>
                </div>
                <input
                  type="text"
                  dir="ltr"
                  inputMode="numeric"
                  maxLength={6}
                  disabled={clearPinChecked}
                  value={resetPin}
                  onChange={(e) => setResetPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="اتركه فارغاً للإبقاء على PIN الحالي"
                  style={{
                    width: '100%',
                    height: '38px',
                    padding: '0 10px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '13px',
                    fontFamily: 'monospace',
                    boxSizing: 'border-box',
                    opacity: clearPinChecked ? 0.5 : 1,
                  }}
                />
                {credStaff.hasPin && (
                  <label
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      marginTop: '6px',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      color: '#dc2626',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={clearPinChecked}
                      onChange={(e) => {
                        setClearPinChecked(e.target.checked);
                        if (e.target.checked) setResetPin('');
                      }}
                    />
                    <span>إلغاء الدخول السريع برمز PIN لهذا الموظف</span>
                  </label>
                )}
              </div>

              <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
                <button
                  type="submit"
                  disabled={submitting}
                  style={{
                    flex: 1,
                    height: '38px',
                    borderRadius: '8px',
                    border: 'none',
                    backgroundColor: '#0284c7',
                    color: '#ffffff',
                    fontSize: '13px',
                    fontWeight: 800,
                    cursor: submitting ? 'wait' : 'pointer',
                  }}
                >
                  {submitting ? 'جاري التحديث...' : 'حفظ وتحديث بيانات الدخول'}
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setCredStaff(null)}
                  style={{
                    padding: '0 14px',
                    height: '38px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={confirmState.isOpen}
        title={confirmState.title}
        message={confirmState.message}
        confirmText={confirmState.confirmText}
        cancelText="إلغاء"
        type={confirmState.type || 'warning'}
        onConfirm={() => {
          void confirmState.onConfirm();
        }}
        onCancel={() => setConfirmState((prev) => ({ ...prev, isOpen: false }))}
      />
    </div>
  );
}
