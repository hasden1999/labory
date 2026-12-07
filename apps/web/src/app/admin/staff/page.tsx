'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../../lib/api';
import { useLab } from '../../../components/LabContext';
import { useAdmin } from '../../../components/admin/AdminGuard';
import { useToast } from '../../../components/Toast';
import { notifyAuthStateChanged } from '../../../lib/adminAuth';
import { StaffMemberDto } from '../../../lib/staffRoles';
import StaffManagementPanel from '../../../components/settings/StaffManagementPanel';

export default function AdminStaffPage() {
  const toast = useToast();
  const { labProfile, updateLabProfile } = useLab();
  const { adminUser } = useAdmin();
  const [staffList, setStaffList] = useState<StaffMemberDto[]>([]);
  const [loading, setLoading] = useState(true);

  const currentAuthMode: 'SINGLE_USER' | 'MULTI_USER' =
    labProfile?.authMode === 'MULTI_USER' ? 'MULTI_USER' : 'SINGLE_USER';

  const loadStaff = useCallback(async () => {
    try {
      setLoading(true);
      const res = await apiRequest<StaffMemberDto[]>('/staff', 'GET', undefined, {
        forceRevalidate: true,
      });
      setStaffList(Array.isArray(res) ? res : []);
    } catch (err: any) {
      toast.error(err?.message || 'فشل جلب قائمة الموظفين');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadStaff();
  }, [loadStaff]);

  const enableMultiUser = useCallback(async () => {
    await updateLabProfile({ authMode: 'MULTI_USER' });
    notifyAuthStateChanged(adminUser);
    toast.success('تم تفعيل وضع متعدد الموظفين (تسجيل دخول وصلاحيات PIN) ✓');
  }, [updateLabProfile, adminUser, toast]);

  return (
    <div
      data-theme="dark"
      dir="rtl"
      style={{
        maxWidth: '1220px',
        margin: '0 auto',
        display: 'flex',
        flexDirection: 'column',
        gap: '16px',
      }}
    >
      <StaffManagementPanel
        staffList={staffList}
        loadingStaff={loading}
        currentAuthMode={currentAuthMode}
        currentUser={adminUser}
        labName={labProfile?.labName}
        onRefreshStaff={loadStaff}
        onEnableMultiUserAfterOwnerSetup={enableMultiUser}
      />
    </div>
  );
}
