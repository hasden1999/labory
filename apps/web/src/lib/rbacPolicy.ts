import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import {
  getAuthModeSql,
  isInternalAuthorizedRequest,
  isRequestFromLoopback,
  requireRole,
  type RequireRoleOptions,
  type RequireRoleResult,
  type StaffRole,
} from './authSession';

export const ROLE_GROUPS = {
  OWNER_ONLY: ['OWNER'] as StaffRole[],
  OWNER_OR_PATHOLOGIST: ['OWNER', 'PATHOLOGIST'] as StaffRole[],
  OWNER_OR_ACCOUNTANT: ['OWNER', 'ACCOUNTANT'] as StaffRole[],
  CLINICAL_STAFF: ['OWNER', 'PATHOLOGIST', 'TECHNICIAN'] as StaffRole[],
  CLINICAL_AND_ACCOUNTANT: ['OWNER', 'PATHOLOGIST', 'TECHNICIAN', 'ACCOUNTANT'] as StaffRole[],
  FRONT_DESK_AND_CLINICAL: ['OWNER', 'PATHOLOGIST', 'TECHNICIAN', 'RECEPTION'] as StaffRole[],
  RECEPTION_OR_OWNER: ['OWNER', 'PATHOLOGIST', 'RECEPTION'] as StaffRole[],
  BILLING_STAFF: ['OWNER', 'ACCOUNTANT', 'RECEPTION', 'PATHOLOGIST'] as StaffRole[],
  PETTY_CASH_STAFF: ['OWNER', 'ACCOUNTANT', 'RECEPTION'] as StaffRole[],
  ALL_STAFF: ['OWNER', 'PATHOLOGIST', 'TECHNICIAN', 'RECEPTION', 'ACCOUNTANT'] as StaffRole[],
} as const;

export type ApiRbacRule =
  | {
      kind: 'PUBLIC_EXEMPT';
      reason: string;
    }
  | {
      kind: 'PROTECTED';
      allowedRoles: StaffRole[];
      sensitiveAdmin?: boolean;
      allowBridgeSecretLoopback?: boolean;
    };

export interface ApiRbacPolicyEntry {
  id: string;
  pattern: RegExp;
  methods: Partial<Record<'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', ApiRbacRule>>;
}

function protect(
  allowedRoles: readonly StaffRole[],
  options?: { sensitiveAdmin?: boolean; allowBridgeSecretLoopback?: boolean }
): ApiRbacRule {
  return {
    kind: 'PROTECTED',
    allowedRoles: [...allowedRoles],
    sensitiveAdmin: options?.sensitiveAdmin,
    allowBridgeSecretLoopback: options?.allowBridgeSecretLoopback,
  };
}

function publicExempt(reason: string): ApiRbacRule {
  return { kind: 'PUBLIC_EXEMPT', reason };
}

/**
 * Central Default-Deny RBAC Policy Matrix covering every API route in Labryo (AUD-02).
 *
 * Any `(pathname, method)` absent from this table resolves to `null` and is DENIED (HTTP 403).
 * NOTE: `/api/license/*` entries are listed as exempt without touching license route files (C7 exclusion).
 */
export const API_RBAC_POLICY_TABLE: ApiRbacPolicyEntry[] = [
  // ---- Public & Special-Auth Endpoints ----
  {
    id: '/api/public/branding',
    pattern: /^\/api\/public\/branding$/,
    methods: { GET: publicExempt('Unauthenticated login screen branding') },
  },
  {
    id: '/api/auth/login',
    pattern: /^\/api\/auth\/login$/,
    methods: { POST: publicExempt('Authentication entry point with SQLite lockout') },
  },
  {
    id: '/api/auth/logout',
    pattern: /^\/api\/auth\/logout$/,
    methods: { POST: publicExempt('Session revocation endpoint') },
  },
  {
    id: '/api/auth/me',
    pattern: /^\/api\/auth\/me$/,
    methods: { GET: publicExempt('Current session inspection') },
  },
  {
    id: '/api/verify/[id]',
    pattern: /^\/api\/verify\/[^/]+$/,
    methods: { GET: publicExempt('Public QR report verification lookup') },
  },
  {
    id: '/api/version/check',
    pattern: /^\/api\/version\/check$/,
    methods: { GET: publicExempt('App version handshake') },
  },
  {
    id: '/api/license/status',
    pattern: /^\/api\/license\/status$/,
    methods: { GET: publicExempt('Excluded per C7 licensing scope') },
  },
  {
    id: '/api/license/activate',
    pattern: /^\/api\/license\/activate$/,
    methods: { POST: publicExempt('Excluded per C7 licensing scope') },
  },
  {
    id: '/api/network/pair',
    pattern: /^\/api\/network\/pair$/,
    methods: { POST: publicExempt('LAN pairing handshake with 50-request cap') },
  },
  {
    id: '/api/network/shortcut',
    pattern: /^\/api\/network\/shortcut$/,
    methods: { GET: publicExempt('LAN desktop shortcut download') },
  },
  {
    id: '/api/network/status',
    pattern: /^\/api\/network\/status$/,
    methods: {
      GET: publicExempt('LAN discovery & connectivity probe'),
      POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
    },
  },
  {
    id: '/api/network/events',
    pattern: /^\/api\/network\/events$/,
    methods: {
      GET: protect(ROLE_GROUPS.ALL_STAFF),
    },
  },
  {
    id: '/api/network/devices',
    pattern: /^\/api\/network\/devices$/,
    methods: {
      GET: protect(ROLE_GROUPS.ALL_STAFF),
      POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
    },
  },
  {
    id: '/api/network/chat',
    pattern: /^\/api\/network\/chat$/,
    methods: {
      GET: protect(ROLE_GROUPS.ALL_STAFF),
      POST: protect(ROLE_GROUPS.ALL_STAFF),
    },
  },
  {
    id: '/api/network/diagnostics',
    pattern: /^\/api\/network\/diagnostics$/,
    methods: {
      GET: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
      POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
    },
  },
  {
    id: '/api/internal/shutdown',
    pattern: /^\/api\/internal\/shutdown$/,
    methods: { POST: publicExempt('Loopback + bridge-secret authenticated internal hook') },
  },
  {
    id: '/api/internal/diagnostics-meta',
    pattern: /^\/api\/internal\/diagnostics-meta$/,
    methods: { GET: publicExempt('Loopback + bridge-secret authenticated diagnostics hook') },
  },

  // ---- Audit Logs & Settings & Staff ----
  {
    id: '/api/audit-logs',
    pattern: /^\/api\/audit-logs$/,
    methods: { GET: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/settings',
    pattern: /^\/api\/settings$/,
    methods: {
      GET: protect(ROLE_GROUPS.ALL_STAFF),
      POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
      PUT: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
      PATCH: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
    },
  },
  {
    id: '/api/staff',
    pattern: /^\/api\/staff$/,
    methods: {
      GET: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
      POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
    },
  },
  {
    id: '/api/staff/[id]',
    pattern: /^\/api\/staff\/[^/]+$/,
    methods: {
      PATCH: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
      DELETE: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
    },
  },

  // ---- Backup Routes (OWNER + Loopback) ----
  {
    id: '/api/backup',
    pattern: /^\/api\/backup$/,
    methods: {
      GET: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
      POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
    },
  },
  {
    id: '/api/backup/export',
    pattern: /^\/api\/backup\/export$/,
    methods: {
      GET: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
      POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
    },
  },
  {
    id: '/api/backup/list',
    pattern: /^\/api\/backup\/list$/,
    methods: { GET: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/backup/restore',
    pattern: /^\/api\/backup\/restore$/,
    methods: { POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/backup/session',
    pattern: /^\/api\/backup\/session$/,
    methods: { GET: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/backup/snapshot',
    pattern: /^\/api\/backup\/snapshot$/,
    methods: { POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/backup/status',
    pattern: /^\/api\/backup\/status$/,
    methods: { GET: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },

  // ---- Smart Tiered Annual Archiving & Deleted Recycle Bin (OWNER-only management) ----
  {
    id: '/api/archive/status',
    pattern: /^\/api\/archive\/status$/,
    methods: { GET: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/archive/run',
    pattern: /^\/api\/archive\/run$/,
    methods: { POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/archive/deleted',
    pattern: /^\/api\/archive\/deleted$/,
    methods: { GET: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/archive/restore',
    pattern: /^\/api\/archive\/restore$/,
    methods: { POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },

  // ---- Patients ----
  {
    id: '/api/patients',
    pattern: /^\/api\/patients$/,
    methods: {
      GET: protect(ROLE_GROUPS.ALL_STAFF),
      POST: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL),
    },
  },
  {
    id: '/api/patients/search',
    pattern: /^\/api\/patients\/search$/,
    methods: { GET: protect(ROLE_GROUPS.ALL_STAFF) },
  },
  {
    id: '/api/patients/[id]',
    pattern: /^\/api\/patients\/[^/]+$/,
    methods: {
      GET: protect(ROLE_GROUPS.ALL_STAFF),
      PATCH: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL),
      PUT: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL),
      DELETE: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
    },
  },
  {
    id: '/api/patients/[id]/archived-samples',
    pattern: /^\/api\/patients\/[^/]+\/archived-samples$/,
    methods: { GET: protect(ROLE_GROUPS.ALL_STAFF) },
  },

  // ---- Samples, Results, Print, PDF, Images, Receipts, Barcodes & Tubes ----
  {
    id: '/api/samples',
    pattern: /^\/api\/samples$/,
    methods: {
      GET: protect(ROLE_GROUPS.ALL_STAFF),
      POST: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL),
    },
  },
  {
    id: '/api/samples/reviews',
    pattern: /^\/api\/samples\/reviews$/,
    methods: {
      GET: protect(ROLE_GROUPS.ALL_STAFF),
    },
  },
  {
    id: '/api/samples/[id]/review',
    pattern: /^\/api\/samples\/[^/]+\/review$/,
    methods: {
      GET: protect(ROLE_GROUPS.ALL_STAFF),
      POST: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL),
    },
  },
  {
    id: '/api/samples/[id]',
    pattern: /^\/api\/samples\/[^/]+$/,
    methods: {
      GET: protect(ROLE_GROUPS.ALL_STAFF),
      PATCH: protect(ROLE_GROUPS.ALL_STAFF),
      PUT: protect(ROLE_GROUPS.ALL_STAFF),
      DELETE: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
    },
  },
  {
    id: '/api/samples/[id]/results',
    pattern: /^\/api\/samples\/[^/]+\/results$/,
    methods: {
      PUT: protect(ROLE_GROUPS.CLINICAL_STAFF),
      POST: protect(ROLE_GROUPS.CLINICAL_STAFF),
      PATCH: protect(ROLE_GROUPS.CLINICAL_STAFF),
    },
  },
  {
    id: '/api/samples/[id]/status',
    pattern: /^\/api\/samples\/[^/]+\/status$/,
    methods: { PATCH: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL) },
  },
  {
    id: '/api/samples/[id]/tests',
    pattern: /^\/api\/samples\/[^/]+\/tests$/,
    methods: {
      POST: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL),
      PATCH: protect(ROLE_GROUPS.CLINICAL_STAFF),
      DELETE: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL),
    },
  },
  {
    id: '/api/samples/[id]/print',
    pattern: /^\/api\/samples\/[^/]+\/print$/,
    methods: { GET: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL) },
  },
  {
    id: '/api/samples/[id]/pdf',
    pattern: /^\/api\/samples\/[^/]+\/pdf$/,
    methods: { GET: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL) },
  },
  {
    id: '/api/samples/[id]/image',
    pattern: /^\/api\/samples\/[^/]+\/image$/,
    methods: { GET: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL) },
  },
  {
    id: '/api/samples/[id]/images',
    pattern: /^\/api\/samples\/[^/]+\/images$/,
    methods: { GET: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL) },
  },
  {
    id: '/api/samples/[id]/receipt',
    pattern: /^\/api\/samples\/[^/]+\/receipt$/,
    methods: { GET: protect(ROLE_GROUPS.ALL_STAFF) },
  },
  {
    id: '/api/samples/[id]/pos-receipt',
    pattern: /^\/api\/samples\/[^/]+\/pos-receipt$/,
    methods: { GET: protect(ROLE_GROUPS.ALL_STAFF) },
  },
  {
    id: '/api/samples/[id]/barcode',
    pattern: /^\/api\/samples\/[^/]+\/barcode$/,
    methods: { GET: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL) },
  },
  {
    id: '/api/samples/[id]/pay',
    pattern: /^\/api\/samples\/[^/]+\/pay$/,
    methods: {
      POST: protect(ROLE_GROUPS.BILLING_STAFF),
      PATCH: protect(ROLE_GROUPS.BILLING_STAFF),
    },
  },
  {
    id: '/api/samples/[id]/reject',
    pattern: /^\/api\/samples\/[^/]+\/reject$/,
    methods: { POST: protect(ROLE_GROUPS.CLINICAL_STAFF) },
  },
  {
    id: '/api/samples/[id]/amend',
    pattern: /^\/api\/samples\/[^/]+\/amend$/,
    methods: { POST: protect(ROLE_GROUPS.OWNER_OR_PATHOLOGIST) },
  },
  {
    id: '/api/samples/[id]/mark-printed',
    pattern: /^\/api\/samples\/[^/]+\/mark-printed$/,
    methods: { POST: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL) },
  },
  {
    id: '/api/samples/[id]/mark-delivered',
    pattern: /^\/api\/samples\/[^/]+\/mark-delivered$/,
    methods: { POST: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL) },
  },
  {
    id: '/api/samples/[id]/critical-call',
    pattern: /^\/api\/samples\/[^/]+\/critical-call$/,
    methods: { POST: protect(ROLE_GROUPS.CLINICAL_STAFF) },
  },
  {
    id: '/api/samples/[id]/tubes',
    pattern: /^\/api\/samples\/[^/]+\/tubes$/,
    methods: {
      GET: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL),
      POST: protect(ROLE_GROUPS.CLINICAL_STAFF),
    },
  },
  {
    id: '/api/barcode/test-label',
    pattern: /^\/api\/barcode\/test-label$/,
    methods: { GET: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL) },
  },
  {
    id: '/api/pos-receipt/test-print',
    pattern: /^\/api\/pos-receipt\/test-print$/,
    methods: { GET: protect(ROLE_GROUPS.ALL_STAFF) },
  },
  {
    id: '/api/tubes/lookup',
    pattern: /^\/api\/tubes\/lookup$/,
    methods: {
      GET: protect(ROLE_GROUPS.CLINICAL_STAFF),
      POST: protect(ROLE_GROUPS.CLINICAL_STAFF),
    },
  },
  {
    id: '/api/tubes/queue',
    pattern: /^\/api\/tubes\/queue$/,
    methods: { GET: protect(ROLE_GROUPS.CLINICAL_STAFF) },
  },
  {
    id: '/api/tubes/[tubeId]',
    pattern: /^\/api\/tubes\/[^/]+$/,
    methods: { PATCH: protect(ROLE_GROUPS.CLINICAL_STAFF) },
  },

  // ---- Catalog, Tests, Panels & Specialties ----
  {
    id: '/api/catalog/tests',
    pattern: /^\/api\/catalog\/tests$/,
    methods: { GET: protect(ROLE_GROUPS.ALL_STAFF) },
  },
  {
    id: '/api/tests',
    pattern: /^\/api\/tests$/,
    methods: {
      GET: protect(ROLE_GROUPS.ALL_STAFF),
      POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
    },
  },
  {
    id: '/api/tests/convert-currency',
    pattern: /^\/api\/tests\/convert-currency$/,
    methods: { POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/tests/duplicates',
    pattern: /^\/api\/tests\/duplicates$/,
    methods: { GET: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/tests/normalize-sections',
    pattern: /^\/api\/tests\/normalize-sections$/,
    methods: { POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/tests/refresh-ranges',
    pattern: /^\/api\/tests\/refresh-ranges$/,
    methods: { POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/tests/reset-prices',
    pattern: /^\/api\/tests\/reset-prices$/,
    methods: { POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/tests/panels',
    pattern: /^\/api\/tests\/panels$/,
    methods: {
      GET: protect(ROLE_GROUPS.ALL_STAFF),
      POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
    },
  },
  {
    id: '/api/tests/panels/[id]',
    pattern: /^\/api\/tests\/panels\/[^/]+$/,
    methods: {
      GET: protect(ROLE_GROUPS.ALL_STAFF),
      PATCH: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
      PUT: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
      DELETE: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
    },
  },
  {
    id: '/api/tests/[id]',
    pattern: /^\/api\/tests\/[^/]+$/,
    methods: {
      GET: protect(ROLE_GROUPS.ALL_STAFF),
      PATCH: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
      PUT: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
      DELETE: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
    },
  },
  {
    id: '/api/specialties',
    pattern: /^\/api\/specialties$/,
    methods: {
      GET: protect(ROLE_GROUPS.ALL_STAFF),
      POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
      PUT: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
      DELETE: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
    },
  },

  // ---- Devices & Analyzers ----
  {
    id: '/api/devices/ingest',
    pattern: /^\/api\/devices\/ingest$/,
    methods: { POST: publicExempt('Authenticated by device apiKey or loopback bridge secret') },
  },
  {
    id: '/api/devices/agent-code',
    pattern: /^\/api\/devices\/agent-code$/,
    methods: { GET: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/devices/presets',
    pattern: /^\/api\/devices\/presets$/,
    methods: { GET: protect(ROLE_GROUPS.CLINICAL_STAFF) },
  },
  {
    id: '/api/devices/raw-logs',
    pattern: /^\/api\/devices\/raw-logs$/,
    methods: { GET: protect(ROLE_GROUPS.CLINICAL_STAFF) },
  },
  {
    id: '/api/devices/incoming-results',
    pattern: /^\/api\/devices\/incoming-results$/,
    methods: {
      GET: protect(ROLE_GROUPS.CLINICAL_STAFF),
      PATCH: protect(ROLE_GROUPS.CLINICAL_STAFF),
      DELETE: protect(ROLE_GROUPS.CLINICAL_STAFF),
    },
  },
  {
    id: '/api/devices/incoming-results/[id]/apply',
    pattern: /^\/api\/devices\/incoming-results\/[^/]+\/apply$/,
    methods: { POST: protect(ROLE_GROUPS.CLINICAL_STAFF) },
  },
  {
    id: '/api/devices',
    pattern: /^\/api\/devices$/,
    methods: {
      GET: protect(ROLE_GROUPS.CLINICAL_STAFF, { allowBridgeSecretLoopback: true }),
      POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
    },
  },
  {
    id: '/api/devices/[id]',
    pattern: /^\/api\/devices\/[^/]+$/,
    methods: {
      GET: protect(ROLE_GROUPS.CLINICAL_STAFF),
      PUT: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
      DELETE: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
    },
  },
  {
    id: '/api/devices/[id]/mappings',
    pattern: /^\/api\/devices\/[^/]+\/mappings$/,
    methods: { POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/devices/[id]/mappings/[mapId]',
    pattern: /^\/api\/devices\/[^/]+\/mappings\/[^/]+$/,
    methods: { DELETE: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/devices/[id]/test-simulate',
    pattern: /^\/api\/devices\/[^/]+\/test-simulate$/,
    methods: { POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },

  // ---- Doctors & Commissions ----
  {
    id: '/api/doctors',
    pattern: /^\/api\/doctors$/,
    methods: {
      GET: protect(ROLE_GROUPS.ALL_STAFF),
      POST: protect(ROLE_GROUPS.RECEPTION_OR_OWNER),
    },
  },
  {
    id: '/api/doctors/commissions',
    pattern: /^\/api\/doctors\/commissions$/,
    methods: { GET: protect(ROLE_GROUPS.OWNER_OR_ACCOUNTANT) },
  },
  {
    id: '/api/doctors/[id]',
    pattern: /^\/api\/doctors\/[^/]+$/,
    methods: {
      GET: protect(ROLE_GROUPS.ALL_STAFF),
      PATCH: protect(ROLE_GROUPS.RECEPTION_OR_OWNER),
      DELETE: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
    },
  },
  {
    id: '/api/doctors/[id]/payouts',
    pattern: /^\/api\/doctors\/[^/]+\/payouts$/,
    methods: {
      POST: protect(ROLE_GROUPS.OWNER_OR_ACCOUNTANT),
      DELETE: protect(ROLE_GROUPS.OWNER_OR_ACCOUNTANT),
    },
  },
  {
    id: '/api/doctors/[id]/report',
    pattern: /^\/api\/doctors\/[^/]+\/report$/,
    methods: { GET: protect(ROLE_GROUPS.OWNER_OR_ACCOUNTANT) },
  },
  {
    id: '/api/doctors/[id]/whatsapp',
    pattern: /^\/api\/doctors\/[^/]+\/whatsapp$/,
    methods: { POST: protect(ROLE_GROUPS.OWNER_OR_ACCOUNTANT) },
  },

  // ---- Financials, Debts, Expenses, Shifts & Dashboard ----
  {
    id: '/api/financials/summary',
    pattern: /^\/api\/financials\/summary$/,
    methods: { GET: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/financials/test-profitability',
    pattern: /^\/api\/financials\/test-profitability$/,
    methods: { GET: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/financials/ledger',
    pattern: /^\/api\/financials\/ledger$/,
    methods: { GET: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/financials/debts',
    pattern: /^\/api\/financials\/debts$/,
    methods: { GET: protect(ROLE_GROUPS.BILLING_STAFF) },
  },
  {
    id: '/api/financials/expenses',
    pattern: /^\/api\/financials\/expenses$/,
    methods: {
      GET: protect(ROLE_GROUPS.PETTY_CASH_STAFF),
      POST: protect(ROLE_GROUPS.PETTY_CASH_STAFF),
    },
  },
  {
    id: '/api/financials/expenses/[id]',
    pattern: /^\/api\/financials\/expenses\/[^/]+$/,
    methods: { DELETE: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/financials/shifts/current',
    pattern: /^\/api\/financials\/shifts\/current$/,
    methods: { GET: protect(ROLE_GROUPS.BILLING_STAFF) },
  },
  {
    id: '/api/financials/shifts/history',
    pattern: /^\/api\/financials\/shifts\/history$/,
    methods: { GET: protect(ROLE_GROUPS.BILLING_STAFF) },
  },
  {
    id: '/api/financials/shifts/open',
    pattern: /^\/api\/financials\/shifts\/open$/,
    methods: { POST: protect(ROLE_GROUPS.PETTY_CASH_STAFF) },
  },
  {
    id: '/api/financials/shifts/close',
    pattern: /^\/api\/financials\/shifts\/close$/,
    methods: { POST: protect(ROLE_GROUPS.PETTY_CASH_STAFF) },
  },
  {
    id: '/api/expenses',
    pattern: /^\/api\/expenses$/,
    methods: {
      GET: protect(ROLE_GROUPS.PETTY_CASH_STAFF),
      POST: protect(ROLE_GROUPS.PETTY_CASH_STAFF),
    },
  },
  {
    id: '/api/expenses/[id]',
    pattern: /^\/api\/expenses\/[^/]+$/,
    methods: { DELETE: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/debts',
    pattern: /^\/api\/debts$/,
    methods: {
      GET: protect(ROLE_GROUPS.BILLING_STAFF),
      POST: protect(ROLE_GROUPS.PETTY_CASH_STAFF),
    },
  },
  {
    id: '/api/debts/[id]/statement',
    pattern: /^\/api\/debts\/[^/]+\/statement$/,
    methods: { GET: protect(ROLE_GROUPS.BILLING_STAFF) },
  },
  {
    id: '/api/debts/[id]/transaction',
    pattern: /^\/api\/debts\/[^/]+\/transaction$/,
    methods: { POST: protect(ROLE_GROUPS.PETTY_CASH_STAFF) },
  },
  {
    id: '/api/debts/[id]/settle-all',
    pattern: /^\/api\/debts\/[^/]+\/settle-all$/,
    methods: { POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/reports/dashboard',
    pattern: /^\/api\/reports\/dashboard$/,
    methods: { GET: protect(ROLE_GROUPS.OWNER_OR_ACCOUNTANT) },
  },

  // ---- Inventory ----
  {
    id: '/api/inventory',
    pattern: /^\/api\/inventory$/,
    methods: {
      GET: protect(ROLE_GROUPS.CLINICAL_AND_ACCOUNTANT),
      POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
    },
  },
  {
    id: '/api/inventory/alerts',
    pattern: /^\/api\/inventory\/alerts$/,
    methods: { GET: protect(ROLE_GROUPS.CLINICAL_AND_ACCOUNTANT) },
  },
  {
    id: '/api/inventory/lots',
    pattern: /^\/api\/inventory\/lots$/,
    methods: { GET: protect(ROLE_GROUPS.CLINICAL_AND_ACCOUNTANT) },
  },
  {
    id: '/api/inventory/lots/[lotId]/dispose',
    pattern: /^\/api\/inventory\/lots\/[^/]+\/dispose$/,
    methods: { POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/inventory/recipes',
    pattern: /^\/api\/inventory\/recipes$/,
    methods: {
      GET: protect(ROLE_GROUPS.CLINICAL_AND_ACCOUNTANT),
      POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
      DELETE: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
    },
  },
  {
    id: '/api/inventory/transactions',
    pattern: /^\/api\/inventory\/transactions$/,
    methods: { GET: protect(ROLE_GROUPS.CLINICAL_AND_ACCOUNTANT) },
  },
  {
    id: '/api/inventory/[id]',
    pattern: /^\/api\/inventory\/[^/]+$/,
    methods: {
      PATCH: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
      PUT: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
      DELETE: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }),
    },
  },
  {
    id: '/api/inventory/[id]/open',
    pattern: /^\/api\/inventory\/[^/]+\/open$/,
    methods: { POST: protect(ROLE_GROUPS.CLINICAL_STAFF) },
  },
  {
    id: '/api/inventory/[id]/dispense',
    pattern: /^\/api\/inventory\/[^/]+\/dispense$/,
    methods: { POST: protect(ROLE_GROUPS.CLINICAL_STAFF) },
  },
  {
    id: '/api/inventory/[id]/receive',
    pattern: /^\/api\/inventory\/[^/]+\/receive$/,
    methods: { POST: protect(ROLE_GROUPS.CLINICAL_STAFF) },
  },

  // ---- Templates ----
  {
    id: '/api/templates/blank/print',
    pattern: /^\/api\/templates\/blank\/print$/,
    methods: { GET: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL) },
  },
  {
    id: '/api/templates/preview',
    pattern: /^\/api\/templates\/preview$/,
    methods: {
      GET: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL),
      POST: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL),
    },
  },
  {
    id: '/api/templates/clinical',
    pattern: /^\/api\/templates\/clinical$/,
    methods: {
      GET: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL),
      POST: protect(ROLE_GROUPS.OWNER_OR_PATHOLOGIST),
      PUT: protect(ROLE_GROUPS.OWNER_OR_PATHOLOGIST),
    },
  },

  // ---- WhatsApp ----
  {
    id: '/api/whatsapp/status',
    pattern: /^\/api\/whatsapp\/status$/,
    methods: { GET: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL) },
  },
  {
    id: '/api/whatsapp/wake',
    pattern: /^\/api\/whatsapp\/wake$/,
    methods: { POST: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL) },
  },
  {
    id: '/api/whatsapp/connect',
    pattern: /^\/api\/whatsapp\/connect$/,
    methods: { POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/whatsapp/logout',
    pattern: /^\/api\/whatsapp\/logout$/,
    methods: { POST: protect(ROLE_GROUPS.OWNER_ONLY, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/whatsapp/outbox',
    pattern: /^\/api\/whatsapp\/outbox$/,
    methods: { GET: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL) },
  },
  {
    id: '/api/whatsapp/outbox/[id]/retry',
    pattern: /^\/api\/whatsapp\/outbox\/[^/]+\/retry$/,
    methods: {
      POST: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL),
      DELETE: protect(ROLE_GROUPS.OWNER_OR_PATHOLOGIST),
    },
  },
  {
    id: '/api/whatsapp/send-media',
    pattern: /^\/api\/whatsapp\/send-media$/,
    methods: { POST: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL) },
  },
  {
    id: '/api/whatsapp/send-result',
    pattern: /^\/api\/whatsapp\/send-result$/,
    methods: { POST: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL) },
  },
  {
    id: '/api/whatsapp/share-desktop',
    pattern: /^\/api\/whatsapp\/share-desktop$/,
    methods: { POST: protect(ROLE_GROUPS.FRONT_DESK_AND_CLINICAL, { sensitiveAdmin: true }) },
  },
  {
    id: '/api/whatsapp/diagnostic-log',
    pattern: /^\/api\/whatsapp\/diagnostic-log$/,
    methods: { POST: protect(ROLE_GROUPS.CLINICAL_STAFF) },
  },
];

function normalizeApiPath(rawPathname: string): string {
  const withoutQuery = String(rawPathname || '').split('?')[0].trim();
  if (!withoutQuery) return '/';
  const collapsed = withoutQuery.replace(/\/{2,}/g, '/');
  return collapsed.length > 1 && collapsed.endsWith('/') ? collapsed.slice(0, -1) : collapsed;
}

/**
 * Resolves the RBAC policy for a given API pathname and HTTP method.
 * Default-Deny: returns `null` if the route or method is not explicitly registered.
 */
export function resolveApiRbacPolicy(pathname: string, method: string): ApiRbacRule | null {
  const cleanPath = normalizeApiPath(pathname);
  const cleanMethod = String(method || 'GET').trim().toUpperCase() as
    | 'GET'
    | 'POST'
    | 'PUT'
    | 'PATCH'
    | 'DELETE';

  for (const entry of API_RBAC_POLICY_TABLE) {
    if (entry.pattern.test(cleanPath)) {
      const rule = entry.methods[cleanMethod];
      return rule ?? null;
    }
  }
  return null;
}

function hasValidLoopbackBridgeSecret(request: Request): boolean {
  if (!isRequestFromLoopback(request)) return false;
  const provided = (request.headers.get('x-labryo-bridge-secret') || '').trim();
  if (!provided) return false;
  const candidates = [
    (process.env.LABRYO_DEVICE_SECRET || '').trim(),
    (process.env.LABRYO_BRIDGE_SECRET || '').trim(),
  ].filter(Boolean);
  if (candidates.length === 0) return false;
  const a = Buffer.from(provided, 'utf8');
  for (const expected of candidates) {
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || a.length === 0) continue;
    try {
      if (crypto.timingSafeEqual(a, b)) return true;
    } catch {
      // ignore comparison error and check remaining candidates
    }
  }
  return false;
}

export interface EnforceApiRbacOptions {
  /** Explicit route path override (useful when Request URL is synthetic or relative in unit tests). */
  routePath?: string;
  /** Explicit HTTP method override. */
  method?: string;
  /** Optional stricter role override for conditional operations (e.g. forceOverwrite, VERIFIED). */
  allowedRoles?: StaffRole[];
  sensitiveAdmin?: boolean;
  allowViewerDevice?: boolean;
}

/**
 * Enforces the Central Default-Deny RBAC Policy on an API route handler (AUD-02).
 *
 * - Unknown / unlisted routes return HTTP 403 (`FORBIDDEN_UNLISTED_ROUTE`).
 * - Protected routes delegate to `requireRole(...)` with the central role matrix.
 * - Preserves `SINGLE_USER` verified loopback compatibility and in-process internal renderer calls.
 */
export async function enforceApiRbac(
  request: Request,
  options?: EnforceApiRbacOptions
): Promise<RequireRoleResult> {
  if (isInternalAuthorizedRequest(request)) {
    return requireRole(request);
  }

  let pathname = options?.routePath || '';
  if (!pathname) {
    try {
      pathname = new URL(request.url, 'http://127.0.0.1').pathname;
    } catch {
      pathname = '/';
    }
  }
  const method = (options?.method || request.method || 'GET').toUpperCase();
  const rule = resolveApiRbacPolicy(pathname, method);

  // Default-Deny for any unlisted route or unsupported method
  if (!rule) {
    return {
      ok: false,
      status: 403,
      response: NextResponse.json(
        {
          success: false,
          error: 'FORBIDDEN_UNLISTED_ROUTE',
          message: 'تم رفض الوصول: هذا المسار غير مصرح به ضمن سياسة الصلاحيات.',
        },
        { status: 403 }
      ),
    };
  }

  if (rule.kind === 'PUBLIC_EXEMPT') {
    return {
      ok: true,
      user: {
        id: 'public_exempt',
        name: 'عام',
        username: 'public',
        role: 'RECEPTION',
        sessionId: 'public_exempt',
        isAdmin: false,
        virtual: true,
      },
      authMode: 'SINGLE_USER',
      via: 'LOOPBACK_SINGLE_USER',
    };
  }

  if (rule.allowBridgeSecretLoopback && hasValidLoopbackBridgeSecret(request)) {
    return {
      ok: true,
      user: {
        id: 'device_bridge',
        name: 'جسر الأجهزة المحلي',
        username: 'device_bridge',
        role: 'OWNER',
        sessionId: 'device_bridge',
        isAdmin: true,
        virtual: true,
      },
      authMode: 'MULTI_USER',
      via: 'LOOPBACK_SINGLE_USER',
    };
  }

  const effectiveRoles = options?.allowedRoles ?? rule.allowedRoles;
  const isSensitive = options?.sensitiveAdmin ?? rule.sensitiveAdmin;
  const allowViewer = options?.allowViewerDevice;
  const reqOpts: RequireRoleOptions | undefined =
    isSensitive || allowViewer
      ? {
          ...(isSensitive ? { sensitiveAdmin: true } : {}),
          ...(allowViewer ? { allowViewerDevice: true } : {}),
        }
      : undefined;

  return requireRole(request, effectiveRoles, reqOpts);
}

/**
 * Helper for legacy zero-arg `GET(request?: Request)` handlers so direct unit-test
 * calls without a Request remain compatible ONLY in non-production SINGLE_USER mode
 * without trusted proxy, while 100% of HTTP requests enforce full RBAC.
 */
export async function enforceOptionalRequestApiRbac(
  request: Request | undefined,
  options: EnforceApiRbacOptions
): Promise<RequireRoleResult> {
  if (request) {
    return enforceApiRbac(request, options);
  }
  const allowNoReq =
    process.env.NODE_ENV !== 'production' &&
    process.env.LABRYO_TRUSTED_PROXY_ACTIVE !== '1' &&
    (await getAuthModeSql()) === 'SINGLE_USER';
  if (allowNoReq) {
    return {
      ok: true,
      user: {
        id: 'single_operator',
        name: 'المدير العام',
        username: 'owner',
        role: 'OWNER',
        sessionId: 'local_single_user',
        isAdmin: true,
        virtual: true,
      },
      authMode: 'SINGLE_USER',
      via: 'LOOPBACK_SINGLE_USER',
    };
  }
  return {
    ok: false,
    status: 401,
    response: NextResponse.json(
      { success: false, error: 'UNAUTHENTICATED', message: 'يرجى تسجيل الدخول للمتابعة' },
      { status: 401 }
    ),
  };
}
