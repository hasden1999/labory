/**
 * Unit & Contract Verification Suite for Staff & Admin Roles Management UX:
 * - 5-role RBAC metadata, aliases & route-access filtering
 * - Arabic/English username, strong password & quick PIN generators
 * - Anti-lockout readiness & last-OWNER mutation guards
 * - UI wiring across SystemSettingsView, StaffManagementPanel, AppShell, ReceptionSidebar, LabContext & AdminGuard
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  STAFF_ROLE_LIST,
  STAFF_ROLE_META,
  ROLE_PERMISSION_MATRIX,
  canDeactivateOrDemoteStaff,
  canRoleAccessRoute,
  evaluateMultiUserReadiness,
  formatCredentialsHandoverText,
  generateQuickPin,
  generateStaffUsername,
  generateStrongPassword,
  normalizeRoleClient,
  type StaffMemberDto,
} from '../../apps/web/src/lib/staffRoles';

const ROOT = path.resolve(__dirname, '../..');
const readSrc = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

console.log('🧪 Running Staff & Admin Roles Management Verification Suite...');

// 1. Role normalization & metadata completeness
assert.deepEqual(STAFF_ROLE_LIST, ['OWNER', 'PATHOLOGIST', 'TECHNICIAN', 'RECEPTION', 'ACCOUNTANT']);
assert.equal(normalizeRoleClient('ADMIN'), 'OWNER');
assert.equal(normalizeRoleClient('manager'), 'OWNER');
assert.equal(normalizeRoleClient('doctor'), 'PATHOLOGIST');
assert.equal(normalizeRoleClient('tech'), 'TECHNICIAN');
assert.equal(normalizeRoleClient('front_desk'), 'RECEPTION');
assert.equal(normalizeRoleClient('cashier'), 'ACCOUNTANT');
for (const role of STAFF_ROLE_LIST) {
  const meta = STAFF_ROLE_META[role];
  assert.ok(meta.labelAr.length > 0, `Missing Arabic label for ${role}`);
  assert.ok(meta.allowedRoutes.length > 0, `Missing allowedRoutes for ${role}`);
}
assert.ok(ROLE_PERMISSION_MATRIX.length >= 8, 'Role permission matrix must document core capabilities');

// 2. Route-access alignment with RBAC policy
assert.equal(canRoleAccessRoute('OWNER', '/system'), true);
assert.equal(canRoleAccessRoute('OWNER', '/audit-logs'), true);
assert.equal(canRoleAccessRoute('TECHNICIAN', '/results'), true);
assert.equal(canRoleAccessRoute('TECHNICIAN', '/devices'), true);
assert.equal(canRoleAccessRoute('TECHNICIAN', '/phlebotomy'), true);
assert.equal(canRoleAccessRoute('TECHNICIAN', '/system'), false);
assert.equal(canRoleAccessRoute('TECHNICIAN', '/audit-logs'), false);
assert.equal(canRoleAccessRoute('TECHNICIAN', '/financials'), false);
assert.equal(canRoleAccessRoute('RECEPTION', '/'), true);
assert.equal(canRoleAccessRoute('RECEPTION', '/patients'), true);
assert.equal(canRoleAccessRoute('RECEPTION', '/whatsapp'), true);
assert.equal(canRoleAccessRoute('RECEPTION', '/devices'), false);
assert.equal(canRoleAccessRoute('RECEPTION', '/system'), false);
assert.equal(canRoleAccessRoute('ACCOUNTANT', '/financials'), true);
assert.equal(canRoleAccessRoute('ACCOUNTANT', '/patients'), true);
assert.equal(canRoleAccessRoute('ACCOUNTANT', '/devices'), false);
assert.equal(canRoleAccessRoute('ACCOUNTANT', '/system'), false);

// 3. Credential generators (username, strong password, quick PIN)
const u1 = generateStaffUsername('علي حسن', 'TECHNICIAN', []);
assert.ok(/^[a-z0-9_]{3,26}$/.test(u1), `Expected ASCII slug username, got: ${u1}`);
assert.ok(u1.startsWith('tech_'), `Expected tech_ prefix, got: ${u1}`);
const u2 = generateStaffUsername('علي حسن', 'TECHNICIAN', [u1]);
assert.notEqual(u2, u1, 'Generator must avoid colliding with existing usernames');

const ownerUser = generateStaffUsername('admin', 'OWNER', []);
assert.equal(ownerUser, 'admin');
const ownerUser2 = generateStaffUsername('admin', 'OWNER', ['admin']);
assert.equal(ownerUser2, 'admin2');

for (let i = 0; i < 20; i += 1) {
  const pwd = generateStrongPassword(10);
  assert.equal(pwd.length, 10);
  assert.ok(/[A-Z]/.test(pwd), 'Password must contain uppercase');
  assert.ok(/[a-z]/.test(pwd), 'Password must contain lowercase');
  assert.ok(/[2-9]/.test(pwd), 'Password must contain digits');
  assert.ok(/[@#$%&*!]/.test(pwd), 'Password must contain symbol');
  assert.ok(!/[0O1lI]/.test(pwd), 'Password must avoid visually ambiguous chars');

  const pin = generateQuickPin(4);
  assert.ok(/^\d{4}$/.test(pin), `PIN must be 4 digits, got: ${pin}`);
  assert.ok(!/^(\d)\1+$/.test(pin), `PIN must not be repeated digit: ${pin}`);
}

// 4. Anti-lockout readiness & last-OWNER protection
const techOnly: StaffMemberDto[] = [
  { id: 's-tech', name: 'علي', username: 'tech_ali', role: 'TECHNICIAN', active: true, createdAt: '' },
];
const noOwnerReadiness = evaluateMultiUserReadiness(techOnly, {
  authenticated: true,
  user: { id: 'single_operator', role: 'OWNER', virtual: true },
});
assert.equal(noOwnerReadiness.hasActiveOwner, false);
assert.equal(noOwnerReadiness.canEnableDirectly, false);

const oneOwnerList: StaffMemberDto[] = [
  { id: 's-owner-1', name: 'د. أحمد', username: 'admin', role: 'OWNER', active: true, createdAt: '' },
  ...techOnly,
];
const virtualSessionReadiness = evaluateMultiUserReadiness(oneOwnerList, {
  authenticated: true,
  user: { id: 'single_operator', role: 'OWNER', virtual: true },
});
assert.equal(virtualSessionReadiness.hasActiveOwner, true);
assert.equal(virtualSessionReadiness.isRealOwnerSession, false);
assert.equal(virtualSessionReadiness.canEnableDirectly, false);

const realSessionReadiness = evaluateMultiUserReadiness(oneOwnerList, {
  authenticated: true,
  user: { id: 's-owner-1', role: 'OWNER', virtual: false },
});
assert.equal(realSessionReadiness.hasActiveOwner, true);
assert.equal(realSessionReadiness.isRealOwnerSession, true);
assert.equal(realSessionReadiness.canEnableDirectly, true);

// Cannot disable/demote/delete last active OWNER
assert.equal(
  canDeactivateOrDemoteStaff(oneOwnerList[0], oneOwnerList, null, 'DEACTIVATE').allowed,
  false
);
assert.equal(
  canDeactivateOrDemoteStaff(oneOwnerList[0], oneOwnerList, null, 'DEMOTE').allowed,
  false
);
assert.equal(
  canDeactivateOrDemoteStaff(oneOwnerList[0], oneOwnerList, null, 'DELETE').allowed,
  false
);

// Can deactivate/demote secondary OWNER when 2+ active OWNERs exist, except self
const twoOwnersList: StaffMemberDto[] = [
  ...oneOwnerList,
  { id: 's-owner-2', name: 'د. سارة', username: 'admin2', role: 'OWNER', active: true, createdAt: '' },
];
assert.equal(
  canDeactivateOrDemoteStaff(twoOwnersList[2], twoOwnersList, 's-owner-1', 'DEACTIVATE').allowed,
  true
);
assert.equal(
  canDeactivateOrDemoteStaff(twoOwnersList[0], twoOwnersList, 's-owner-1', 'DEACTIVATE').allowed,
  false,
  'Must block deactivating own currently logged-in account'
);

// 5. Handover text formatting
const handoverText = formatCredentialsHandoverText({
  labName: 'مختبر النور',
  name: 'سارة الاستقبال',
  role: 'RECEPTION',
  username: 'rec_sara',
  password: 'Pass@2026',
  pin: '4829',
  loginUrl: 'http://192.168.1.10:8080/login',
});
assert.ok(handoverText.includes('مختبر النور'));
assert.ok(handoverText.includes('rec_sara'));
assert.ok(handoverText.includes('Pass@2026'));
assert.ok(handoverText.includes('4829'));

// 6. UI wiring & security contract verification
const sysViewSrc = readSrc('apps/web/src/components/settings/SystemSettingsView.tsx');
const staffPanelSrc = readSrc('apps/web/src/components/settings/StaffManagementPanel.tsx');
const appShellSrc = readSrc('apps/web/src/components/AppShell.tsx');
const sidebarSrc = readSrc('apps/web/src/widgets/unified-workspace/ui/ReceptionSidebar.tsx');
const labCtxSrc = readSrc('apps/web/src/components/LabContext.tsx');
const adminGuardSrc = readSrc('apps/web/src/components/admin/AdminGuard.tsx');
const adminStaffSrc = readSrc('apps/web/src/app/admin/staff/page.tsx');

assert.ok(sysViewSrc.includes('StaffManagementPanel'), 'SystemSettingsView must mount StaffManagementPanel');
assert.ok(sysViewSrc.includes('evaluateMultiUserReadiness'), 'SystemSettingsView must guard MULTI_USER activation against lockout');
assert.ok(sysViewSrc.includes('ownerSetupRequestNonce'), 'SystemSettingsView must trigger OWNER bootstrap when no OWNER exists');
assert.ok(staffPanelSrc.includes("'/auth/login'"), 'StaffManagementPanel must auto-login newly bootstrapped OWNER');
assert.ok(staffPanelSrc.includes('generateStrongPassword') && staffPanelSrc.includes('generateQuickPin'), 'StaffManagementPanel must provide password & PIN generation');
assert.ok(appShellSrc.includes("res.authMode === 'MULTI_USER' && !res.authenticated") && appShellSrc.includes("router.replace('/login')"), 'AppShell must enforce login redirect in MULTI_USER mode');
assert.ok(sidebarSrc.includes('canRoleAccessRoute'), 'ReceptionSidebar must filter navigation links by role in MULTI_USER mode');
assert.ok(labCtxSrc.includes("'labryo:auth-changed'"), 'LabContext must re-sync settings after auth state changes');
assert.ok(adminGuardSrc.includes('verifyAdminSession'), 'AdminGuard must verify server-side HttpOnly session');
assert.ok(adminStaffSrc.includes('StaffManagementPanel'), '/admin/staff must reuse unified StaffManagementPanel');

console.log('✅ Staff & Admin Roles Management Verification Suite PASSED (6/6)!');
