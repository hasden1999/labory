/**
 * Isolated Role-Based Training & Onboarding Progress Helpers
 *
 * STRICT ISOLATION GUARANTEES:
 * - Uses ONLY in-memory synthetic data (zero real patient reads, zero DB writes).
 * - Never generates real sample IDs, debts, inventory deductions, doctor commissions,
 *   WhatsApp dispatches, or analyzer commands.
 * - Preview-only reports & receipts carry an explicit "تدريب" watermark.
 * - Local progress keys contain NO PII/PHI (lab hash + user ID/single + version only).
 * - Never grants any permission beyond the user's actual RBAC role.
 */

import type { StaffRole } from './staffRoles';

export const TRAINING_VERSION = 'v2';

export type TrainingProgressStatus = 'pending' | 'later' | 'skipped' | 'completed';

export interface TrainingProgressRecord {
  status: TrainingProgressStatus;
  completedStepIds: string[];
  updatedAt: number;
}

export interface RoleTrainingStep {
  id: string;
  role: StaffRole;
  titleAr: string;
  instructionAr: string;
  passCriterionAr: string;
  interactiveType: 'design_preview_restore' | 'receipt_net_check' | 'arrows_review' | 'multirange_review' | 'balance_check';
}

export interface SyntheticTrainingVisit {
  isTraining: true;
  patientName: string;
  age: number;
  gender: 'MALE';
  sampleCode: string;
  tests: Array<{
    code: string;
    name: string;
    section: 'Hormones' | 'Renal Function' | 'Electrolytes';
    value: string;
    unit: string;
    refRange: string;
    direction: 'HIGH' | 'LOW' | 'NORMAL';
    price: number;
  }>;
  grossTotal: number;
  discount: number;
  netTotal: number;
  paidAmount: number;
  remainingDebt: number;
}

export const SYNTHETIC_TRAINING_VISIT: SyntheticTrainingVisit = {
  isTraining: true,
  patientName: 'مريض تدريبي افتراضي (تدريب)',
  age: 35,
  gender: 'MALE',
  sampleCode: 'TRAIN-000',
  tests: [
    {
      code: 'TSH',
      name: 'Thyroid Stimulating Hormone (TSH)',
      section: 'Hormones',
      value: '6.8',
      unit: 'uIU/mL',
      refRange: '0.27 - 4.20',
      direction: 'HIGH',
      price: 12000,
    },
    {
      code: 'CREAT',
      name: 'Serum Creatinine',
      section: 'Renal Function',
      value: '0.95',
      unit: 'mg/dL',
      refRange: '0.70 - 1.20',
      direction: 'NORMAL',
      price: 8000,
    },
    {
      code: 'K',
      name: 'Serum Potassium (K+)',
      section: 'Electrolytes',
      value: '3.1',
      unit: 'mmol/L',
      refRange: '3.5 - 5.1',
      direction: 'LOW',
      price: 10000,
    },
  ],
  grossTotal: 30000,
  discount: 2000,
  netTotal: 28000,
  paidAmount: 15000,
  remainingDebt: 13000,
};

function simpleDeterministicHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/**
 * Builds a PII-free localStorage key scoped to lab + user + training version.
 * Supports multiple user accounts on the same device as well as SINGLE_USER mode.
 */
export function buildTrainingStorageKey(opts: {
  labIdentifier?: string | null;
  userId?: string | null;
  authMode?: 'SINGLE_USER' | 'MULTI_USER' | string;
}): string {
  const labHash = simpleDeterministicHash(String(opts.labIdentifier || 'local-lab').trim().toLowerCase());
  const userScope =
    opts.authMode === 'MULTI_USER' && opts.userId
      ? `u_${simpleDeterministicHash(String(opts.userId))}`
      : 'single_device';
  return `labryo_training_${TRAINING_VERSION}_${labHash}_${userScope}`;
}

export function normalizeTrainingRole(rawRole?: string | null): StaffRole {
  const up = String(rawRole || '').trim().toUpperCase();
  if (up === 'OWNER' || up === 'PATHOLOGIST' || up === 'TECHNICIAN' || up === 'RECEPTION' || up === 'ACCOUNTANT') {
    return up;
  }
  return 'OWNER';
}

export function getTrainingStepsForRole(rawRole?: string | null): RoleTrainingStep[] {
  const role = normalizeTrainingRole(rawRole);
  switch (role) {
    case 'OWNER':
      return [
        {
          id: 'owner-design-draft',
          role: 'OWNER',
          titleAr: 'معاينة تصميم في المسودة واستعادة المعتمد',
          instructionAr:
            'جرّب التبديل بين الطباعة الملوّنة و«أسود مع أسهم» في المعاينة التدريبية، ثم استعد التصميم المعتمد دون تعديل إعدادات المختبر.',
          passCriterionAr: 'معاينة تغيير التصميم في المسودة ثم استعادة المعتمد بنجاح.',
          interactiveType: 'design_preview_restore',
        },
        {
          id: 'owner-receipt-net',
          role: 'OWNER',
          titleAr: 'مراجعة وصل الضمان (تفصيلي والمجموع فقط)',
          instructionAr:
            'تحقق من أن الوصل المختصر يُظهر صافي الزيارة بعد الخصم فقط (28,000 د.ع) دون عرض تفاصيل الفحوصات.',
          passCriterionAr: 'تطابق الصافي (28,000 د.ع) في الوضعين.',
          interactiveType: 'receipt_net_check',
        },
      ];
    case 'RECEPTION':
      return [
        {
          id: 'reception-sections-visit',
          role: 'RECEPTION',
          titleAr: 'اختيار فحوصات من الأقسام الجديدة وحساب الصافي',
          instructionAr:
            'راجع الفحوصات المختارة في المثال التدريبي (Hormones، Renal Function، Electrolytes) وتحقق من صافي الزيارة بعد الخصم في الوصل.',
          passCriterionAr: 'التحقق من أن صافي الزيارة هو 28,000 د.ع بعد خصم 2,000 د.ع.',
          interactiveType: 'receipt_net_check',
        },
      ];
    case 'TECHNICIAN':
      return [
        {
          id: 'tech-arrows-review',
          role: 'TECHNICIAN',
          titleAr: 'مراجعة النتائج والوحدات واتجاه الأسهم',
          instructionAr:
            'راجع مثال تقرير «أسود مع أسهم»: قيمة TSH المرتفعة تحمل السهم ↑، وقيمة K+ المنخفضة تحمل السهم ↓، والكرياتينين الطبيعي بلا سهم.',
          passCriterionAr: 'التحقق الصحيح من اتجاه الأسهم (↑ للارتفاع و↓ للانخفاض).',
          interactiveType: 'arrows_review',
        },
      ];
    case 'PATHOLOGIST':
      return [
        {
          id: 'pathologist-multirange',
          role: 'PATHOLOGIST',
          titleAr: 'مراجعة تقرير سريري متعدد المديات',
          instructionAr:
            'راجع التقرير التدريبي الموحّد عبر أقسام Hormones وRenal Function وElectrolytes وتأكد من وضوح المديات المرجعية والحالات غير الطبيعية.',
          passCriterionAr: 'إتمام قراءة ومراجعة التقرير التدريبي متعدد المديات.',
          interactiveType: 'multirange_review',
        },
      ];
    case 'ACCOUNTANT':
      return [
        {
          id: 'accountant-net-vs-balance',
          role: 'ACCOUNTANT',
          titleAr: 'تمييز صافي الزيارة عن المدفوع والرصيد المتبقي',
          instructionAr:
            'في الزيارة التدريبية: الإجمالي 30,000 د.ع، الخصم 2,000 د.ع، الصافي 28,000 د.ع، المدفوع 15,000 د.ع، والباقي 13,000 د.ع. لاحظ أن الوصل يعتمد الصافي (28,000 د.ع).',
          passCriterionAr: 'التمييز الصحيح بين صافي الزيارة (28,000) والباقي (13,000).',
          interactiveType: 'balance_check',
        },
      ];
  }
}

function escapeTrainingHtml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generates an isolated in-memory preview HTML with a clear "تدريب" watermark.
 * Zero network calls, zero DB writes, preview-only (no real print action).
 */
export function buildIsolatedTrainingPreviewHtml(
  kind: 'report' | 'receipt',
  options?: { bwArrows?: boolean; receiptMode?: 'DETAILED' | 'TOTAL_ONLY' }
): string {
  const v = SYNTHETIC_TRAINING_VISIT;
  const bw = Boolean(options?.bwArrows);
  const receiptMode = options?.receiptMode === 'TOTAL_ONLY' ? 'TOTAL_ONLY' : 'DETAILED';

  if (kind === 'receipt') {
    return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>
      body{font-family:Segoe UI,Tahoma,sans-serif;margin:0;padding:16px;background:#fff;color:#0f172a;position:relative;}
      .wm{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;font-size:42px;font-weight:900;color:rgba(220,38,38,0.14);transform:rotate(-24deg);pointer-events:none;z-index:10;}
      .box{border:1.5px solid #0f172a;border-radius:8px;padding:12px;position:relative;z-index:2;}
      table{width:100%;border-collapse:collapse;margin:10px 0;font-size:12px;}
      th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:right;}
      th{background:#f1f5f9;}
      .net{display:inline-block;padding:4px 12px;border-radius:999px;background:#e2e8f0;font-weight:900;font-size:13px;}
    </style></head><body>
      <div class="wm">تدريب — معاينة فقط</div>
      <div class="box">
        <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #0f172a;padding-bottom:6px;margin-bottom:10px;">
          <strong>وصل استلام تدريبي (${receiptMode === 'TOTAL_ONLY' ? 'المجموع فقط' : 'تفصيلي'})</strong>
          <span style="font-size:11px;color:#b45309;font-weight:800;">بيانات افتراضية — لا تُحفظ</span>
        </div>
        <div style="font-size:12px;margin-bottom:8px;">المريض: <strong>${escapeTrainingHtml(v.patientName)}</strong> | الرمز: <code>${v.sampleCode}</code></div>
        ${receiptMode === 'DETAILED' ? `
          <table>
            <thead><tr><th>الفحص</th><th>السعر</th></tr></thead>
            <tbody>
              ${v.tests.map((t) => `<tr><td dir="ltr">${escapeTrainingHtml(t.name)}</td><td>${t.price.toLocaleString('en-US')} د.ع</td></tr>`).join('')}
            </tbody>
          </table>
          <div style="font-size:12px;">المجموع الكلي: <strong>${v.grossTotal.toLocaleString('en-US')} د.ع</strong> | الخصم: <strong>${v.discount.toLocaleString('en-US')} د.ع</strong></div>
        ` : `<div style="padding:10px;border:1px solid #0f172a;border-radius:6px;margin:8px 0;font-size:12px;">أجور الفحوصات المختبرية (صافي الكلفة بعد الخصم)</div>`}
        <div style="margin-top:8px;">المجموع الصافي: <span class="net">${v.netTotal.toLocaleString('en-US')} د.ع</span></div>
      </div>
    </body></html>`;
  }

  return `<!DOCTYPE html><html lang="en" dir="ltr"><head><meta charset="utf-8"><style>
    body{font-family:Segoe UI,Tahoma,sans-serif;margin:0;padding:16px;background:#fff;color:#000;position:relative;}
    .wm{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;font-size:42px;font-weight:900;color:rgba(220,38,38,0.14);transform:rotate(-24deg);pointer-events:none;z-index:10;}
    .card{border:1.5px solid ${bw ? '#000' : '#1e3a8a'};border-radius:8px;padding:12px;position:relative;z-index:2;}
    table{width:100%;border-collapse:collapse;font-size:12px;margin-top:8px;}
    th,td{border-bottom:1px solid ${bw ? '#000' : '#cbd5e1'};padding:6px 8px;text-align:left;}
    th{background:${bw ? '#fff' : '#1e3a8a'};color:${bw ? '#000' : '#fff'};border-top:1.5px solid ${bw ? '#000' : '#1e3a8a'};border-bottom:1.5px solid ${bw ? '#000' : '#1e3a8a'};}
    .sec td{font-weight:900;background:${bw ? '#fff' : '#f1f5f9'};color:${bw ? '#000' : '#1e3a8a'};border-top:1.5px solid ${bw ? '#000' : '#cbd5e1'};}
  </style></head><body>
    <div class="wm">تدريب — معاينة فقط</div>
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid ${bw ? '#000' : '#1e3a8a'};padding-bottom:6px;">
        <strong>Training Clinical Report (${bw ? 'Black & White + Arrows' : 'Color'})</strong>
        <span style="font-size:11px;font-weight:800;">${v.sampleCode}</span>
      </div>
      <table>
        <thead><tr><th>Investigation</th><th>Result</th><th>Unit</th><th>Reference Range</th></tr></thead>
        <tbody>
          ${v.tests.map((t) => {
            const arrow = t.direction === 'HIGH' ? ' ↑' : t.direction === 'LOW' ? ' ↓' : '';
            const col = bw ? '#000' : t.direction === 'HIGH' ? '#dc2626' : t.direction === 'LOW' ? '#2563eb' : '#0f172a';
            const wt = t.direction !== 'NORMAL' ? 900 : 600;
            return `<tr class="sec"><td colspan="4">${escapeTrainingHtml(t.section)}</td></tr>
              <tr>
                <td>${escapeTrainingHtml(t.name)}</td>
                <td style="color:${col};font-weight:${wt};">${escapeTrainingHtml(t.value)}${arrow}</td>
                <td>${escapeTrainingHtml(t.unit)}</td>
                <td>${escapeTrainingHtml(t.refRange)}</td>
              </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>
  </body></html>`;
}

export interface OnboardingChecklistItem {
  id: 'identity' | 'contact' | 'form' | 'prices' | 'test_print';
  labelAr: string;
  done: boolean;
  href: string;
}

export function evaluateOnboardingChecklist(
  labProfile: Record<string, any> | null | undefined,
  confirmedIds: string[] = []
): OnboardingChecklistItem[] {
  const confirmed = new Set(confirmedIds);
  const p = labProfile || {};
  return [
    {
      id: 'identity',
      labelAr: 'هوية المختبر والمسؤول',
      done: Boolean(String(p.labName || '').trim()) || confirmed.has('identity'),
      href: '/settings',
    },
    {
      id: 'contact',
      labelAr: 'بيانات التواصل والعملة',
      done: Boolean(String(p.phone || '').trim() || String(p.address || '').trim()) || confirmed.has('contact'),
      href: '/settings',
    },
    {
      id: 'form',
      labelAr: 'اختيار تصميم الفورمة والورقة',
      done: Boolean(p.isConfigured && (p.headerStyle || p.reportTemplate)) || confirmed.has('form'),
      href: '/settings',
    },
    {
      id: 'prices',
      labelAr: 'مراجعة أسعار الدليل',
      done: confirmed.has('prices'),
      href: '/catalog',
    },
    {
      id: 'test_print',
      labelAr: 'تجربة طباعة أو معاينة تقرير',
      done: confirmed.has('test_print'),
      href: '/settings',
    },
  ];
}
