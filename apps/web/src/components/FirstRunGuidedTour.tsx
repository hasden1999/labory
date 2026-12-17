'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname } from 'next/navigation';
import {
  UserPlus,
  FlaskConical,
  FileCheck2,
  Cpu,
  ShieldCheck,
  X,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Sparkles,
} from 'lucide-react';
import { useLab } from './LabContext';
import { STAFF_ROLE_META, type StaffRole } from '../lib/staffRoles';
import {
  buildIsolatedTrainingPreviewHtml,
  buildTrainingStorageKey,
  evaluateOnboardingChecklist,
  getTrainingStepsForRole,
  normalizeTrainingRole,
  SYNTHETIC_TRAINING_VISIT,
  type TrainingProgressStatus,
} from '../lib/isolatedTraining';

export const GUIDED_TOUR_STORAGE_KEY = 'labryo_guided_tour_v1_done';
export const GUIDED_TOUR_EVENT_NAME = 'labryo:start-guided-tour';

export interface GuidedTourStep {
  id: string;
  title: string;
  description: string;
  tip: string;
  selector: string;
  badge: string;
  icon: React.ComponentType<any>;
}

export const GUIDED_TOUR_STEPS: GuidedTourStep[] = [
  {
    id: 'patient-intake',
    title: 'استقبال المريض السريع',
    badge: 'الخطوة ١ — الاستقبال',
    description:
      'أدخل اسم المريض (مع البحث التلقائي ومنع تكرار الملفات)، العمر الذكي بالسنوات والأشهر والأيام، الجنس لضبط المديات المرجعية تلقائياً، والطبيب المحيل.',
    tip: 'اكتب الاسم مباشرة بالعربية أو الإنجليزية وسيعرض النظام أي ملفات سابقة للمريض لتوفير الوقت.',
    selector: '.workspace-panel-patient',
    icon: UserPlus,
  },
  {
    id: 'catalog-cart',
    title: 'اختيار التحاليل والباقات',
    badge: 'الخطوة ٢ — التحاليل والتسعير',
    description:
      'ابحث بسرعة باسم التحليل أو اختصاره (مثل CBC أو FBS أو TSH)، أضف الباقات الجاهزة بضغطة واحدة، واضبط السعر الإجمالي أو الخصم قبل حفظ الزيارة.',
    tip: 'النظام يحسب تلقائياً أنابيب السحب المطلوبة لكل مريض والمبلغ المتبقي أو الآجل.',
    selector: '.workspace-panel-catalog',
    icon: FlaskConical,
  },
  {
    id: 'results-print-whatsapp',
    title: 'إدخال النتائج والطباعة وواتساب',
    badge: 'الخطوة ٣ — النتائج والتقارير',
    description:
      'أدخل قيم التحاليل مباشرة أو افتح الفورمات المتخصصة (CBC، G.U.E، S.F.A)، ثم اطبع التقرير فوراً بقياس A4 أو A5 أو أرسله مباشرة لواتساب المريض.',
    tip: 'يُميّز النظام القيم المرتفعة والمنخفضة والحرجة تلقائياً ويعرض آخر نتيجة تاريخية للمقارنة.',
    selector: '.workspace-panel-results',
    icon: FileCheck2,
  },
  {
    id: 'devices-lan',
    title: 'ربط أجهزة المختبر والشبكة المحلية (LAN)',
    badge: 'الخطوة ٤ — الأجهزة والشبكة',
    description:
      'من قسم الأجهزة يمكنك استقبال نتائج أجهزة التحليل الطبية تلقائياً (ASTM / HL7)، وربط هواتف وحواسيب الاستقبال والطبيب بنفس شبكة المختبر المحلية (LAN) بدون إنترنت.',
    tip: 'يمكن لأكثر من موظف العمل في وقت واحد من أي حاسوب أو هاتف متصل بنفس الراوتر.',
    selector: 'a[href="/devices"]',
    icon: Cpu,
  },
  {
    id: 'backup-and-trial',
    title: 'النسخ الاحتياطي والفترة التجريبية (48 ساعة)',
    badge: 'الخطوة ٥ — الأمان والترخيص',
    description:
      'من قسم الشبكة والنسخ الاحتياطي يمكنك إنشاء نسخة احتياطية مشفّرة يومياً واستعادتها بأمان، كما يمكنك تفعيل الترخيص الدائم في أي وقت خلال أو بعد الفترة التجريبية المجانية (48 ساعة).',
    tip: 'يمكنك إعادة تشغيل هذا الدليل التفاعلي في أي وقت عبر زر «جولة» أسفل القائمة الجانبية.',
    selector: 'a[href="/system"]',
    icon: ShieldCheck,
  },
];

interface TargetRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const CARD_WIDTH = 390;
const CARD_ESTIMATED_HEIGHT = 270;
const VIEWPORT_MARGIN = 16;

function getRootCssZoom(): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 1;
  try {
    const raw = parseFloat(window.getComputedStyle(document.documentElement).zoom || '1');
    return Number.isFinite(raw) && raw > 0.2 ? raw : 1;
  } catch {
    return 1;
  }
}

function computePopoverStyle(rect: TargetRect | null): React.CSSProperties {
  if (!rect || typeof window === 'undefined') {
    return {
      position: 'fixed',
      top: '50%',
      left: '50%',
      transform: 'translate(-50%, -50%)',
      width: `min(${CARD_WIDTH}px, calc(100vw - 32px))`,
    };
  }

  const rootZoom = getRootCssZoom();
  const vw = window.innerWidth / rootZoom;
  const vh = window.innerHeight / rootZoom;
  const effectiveCardWidth = Math.min(CARD_WIDTH, vw - VIEWPORT_MARGIN * 2);

  // Prefer placing to the left of the highlighted element (natural for RTL right-hand panels/sidebar)
  let left = rect.left - effectiveCardWidth - 18;
  let top = rect.top + 12;

  if (left < VIEWPORT_MARGIN) {
    // Try right side of target
    const rightSpace = vw - (rect.left + rect.width);
    if (rightSpace >= effectiveCardWidth + 24) {
      left = rect.left + rect.width + 18;
    } else {
      // Fallback: place below or above target, or centered if target spans most of viewport
      left = Math.max(
        VIEWPORT_MARGIN,
        Math.min(vw - effectiveCardWidth - VIEWPORT_MARGIN, rect.left + (rect.width - effectiveCardWidth) / 2)
      );
      if (rect.top + rect.height + CARD_ESTIMATED_HEIGHT + 24 < vh) {
        top = rect.top + rect.height + 14;
      } else if (rect.top - CARD_ESTIMATED_HEIGHT - 24 > VIEWPORT_MARGIN) {
        top = rect.top - CARD_ESTIMATED_HEIGHT - 14;
      } else {
        return {
          position: 'fixed',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          width: `${effectiveCardWidth}px`,
        };
      }
    }
  }

  top = Math.max(VIEWPORT_MARGIN, Math.min(vh - CARD_ESTIMATED_HEIGHT - VIEWPORT_MARGIN, top));

  return {
    position: 'fixed',
    top: `${Math.round(top)}px`,
    left: `${Math.round(left)}px`,
    width: `${effectiveCardWidth}px`,
  };
}

export default function FirstRunGuidedTour() {
  const pathname = usePathname();
  const { labProfile } = useLab();
  const [isOpen, setIsOpen] = useState(false);
  const [mode, setMode] = useState<'prompt' | 'training' | 'tour'>('prompt');
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<TargetRect | null>(null);

  // Role-based isolated training state (100% in-memory, zero DB writes)
  // NEVER assume OWNER before /api/auth/me resolves!
  const [authResolved, setAuthResolved] = useState(false);
  const [userRole, setUserRole] = useState<StaffRole | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<'SINGLE_USER' | 'MULTI_USER'>('SINGLE_USER');
  const [trainingStepIdx, setTrainingStepIdx] = useState(0);
  const [trainingPreviewBw, setTrainingPreviewBw] = useState(false);
  const [trainingTriedBw, setTrainingTriedBw] = useState(false);
  const [trainingRestoredColor, setTrainingRestoredColor] = useState(false);
  const [trainingReceiptMode, setTrainingReceiptMode] = useState<'DETAILED' | 'TOTAL_ONLY'>('DETAILED');
  const [trainingTriedTotalOnly, setTrainingTriedTotalOnly] = useState(false);
  const [trainingSelectedAnswer, setTrainingSelectedAnswer] = useState<string>('');
  const [trainingPreviewTab, setTrainingPreviewTab] = useState<'report' | 'receipt'>('report');
  const [completedStepIds, setCompletedStepIds] = useState<string[]>([]);

  // Post-setup temporary onboarding checklist card (wired to evaluateOnboardingChecklist)
  const [checklistConfirmedIds, setChecklistConfirmedIds] = useState<string[]>([]);
  const [checklistDismissed, setChecklistDismissed] = useState<boolean>(true);

  const isPublicRoute =
    pathname?.startsWith('/verify') ||
    pathname?.startsWith('/connect') ||
    pathname?.startsWith('/showcase') ||
    pathname === '/ready' ||
    pathname === '/health' ||
    pathname === '/login';

  const storageKey = useMemo(
    () =>
      buildTrainingStorageKey({
        labIdentifier: labProfile?.labName || 'local-lab',
        userId,
        authMode,
      }),
    [labProfile?.labName, userId, authMode]
  );

  const checklistStorageKey = useMemo(
    () => `${storageKey}_checklist`,
    [storageKey]
  );

  const roleTrainingSteps = useMemo(
    () => (userRole ? getTrainingStepsForRole(userRole) : []),
    [userRole]
  );

  const fetchAuthoritativeIdentity = useCallback(async () => {
    try {
      const r = await fetch('/api/auth/me', { cache: 'no-store' });
      if (!r.ok) {
        setAuthResolved(true);
        return null;
      }
      const data = await r.json();
      const nextMode: 'SINGLE_USER' | 'MULTI_USER' =
        data?.authMode === 'MULTI_USER' ? 'MULTI_USER' : 'SINGLE_USER';
      const nextUserId = data?.user?.id ? String(data.user.id) : null;
      const nextRole: StaffRole | null =
        nextMode === 'MULTI_USER'
          ? (data?.user?.role ? normalizeTrainingRole(data.user.role) : null)
          : (data?.user?.role ? normalizeTrainingRole(data.user.role) : 'OWNER');
      setAuthMode(nextMode);
      setUserId(nextUserId);
      setUserRole(nextRole);
      setAuthResolved(true);
      return { authMode: nextMode, userId: nextUserId, role: nextRole };
    } catch {
      setAuthResolved(true);
      return null;
    }
  }, []);

  // Resolve real user identity on mount BEFORE any auto-open decision
  useEffect(() => {
    if (isPublicRoute) return;
    void fetchAuthoritativeIdentity();
  }, [isPublicRoute, fetchAuthoritativeIdentity]);

  // Hydrate post-setup checklist dismissal & confirmed items per lab/user
  useEffect(() => {
    if (typeof window === 'undefined' || !authResolved) return;
    try {
      const raw = localStorage.getItem(checklistStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        setChecklistDismissed(Boolean(parsed?.dismissed));
        setChecklistConfirmedIds(Array.isArray(parsed?.confirmedIds) ? parsed.confirmedIds : []);
      } else {
        setChecklistDismissed(false);
        setChecklistConfirmedIds([]);
      }
    } catch {
      setChecklistDismissed(true);
    }
  }, [checklistStorageKey, authResolved]);

  const saveTrainingStatus = useCallback(
    (status: TrainingProgressStatus, doneSteps: string[] = completedStepIds) => {
      try {
        if (typeof window !== 'undefined') {
          localStorage.setItem(
            storageKey,
            JSON.stringify({ status, completedStepIds: doneSteps, updatedAt: Date.now() })
          );
          // Only write legacy single-user key in SINGLE_USER mode so User 2 in MULTI_USER is NEVER hidden!
          if (authMode === 'SINGLE_USER' && (status === 'completed' || status === 'skipped')) {
            localStorage.setItem(GUIDED_TOUR_STORAGE_KEY, 'true');
          }
        }
      } catch {}
    },
    [storageKey, completedStepIds, authMode]
  );

  const markCompletedAndClose = useCallback(
    (status: TrainingProgressStatus = 'completed') => {
      saveTrainingStatus(status);
      setIsOpen(false);
    },
    [saveTrainingStatus]
  );

  useEffect(() => {
    const onStartTour = async (event: Event) => {
      const detail = (event as CustomEvent<{ auto?: boolean; mode?: 'prompt' | 'training' | 'tour' }>)?.detail;
      const isAuto = Boolean(detail?.auto);

      // Always resolve identity BEFORE making any display or role decision
      let resolvedAuthMode = authMode;
      let resolvedUserId = userId;
      let resolvedRole = userRole;
      if (!authResolved || !resolvedRole) {
        const fetched = await fetchAuthoritativeIdentity();
        if (fetched) {
          resolvedAuthMode = fetched.authMode;
          resolvedUserId = fetched.userId;
          resolvedRole = fetched.role;
        }
      }

      // In MULTI_USER mode without an authenticated user/role, NEVER open or assume OWNER
      if (resolvedAuthMode === 'MULTI_USER' && (!resolvedUserId || !resolvedRole)) {
        return;
      }

      const effectiveKey = buildTrainingStorageKey({
        labIdentifier: labProfile?.labName || 'local-lab',
        userId: resolvedUserId,
        authMode: resolvedAuthMode,
      });

      let savedDoneSteps: string[] = [];
      try {
        const raw = localStorage.getItem(effectiveKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed?.completedStepIds)) {
            savedDoneSteps = parsed.completedStepIds;
          }
          if (isAuto && (parsed?.status === 'completed' || parsed?.status === 'skipped')) {
            return;
          }
        } else if (isAuto && resolvedAuthMode === 'SINGLE_USER' && localStorage.getItem(GUIDED_TOUR_STORAGE_KEY) === 'true') {
          return;
        }
      } catch {}

      // Resume from the first incomplete step (never reset saved progress to zero!)
      const stepsForRole = resolvedRole ? getTrainingStepsForRole(resolvedRole) : [];
      const firstIncompleteIdx = stepsForRole.findIndex((s) => !savedDoneSteps.includes(s.id));
      setStepIndex(0);
      setCompletedStepIds(savedDoneSteps);
      setTrainingStepIdx(firstIncompleteIdx >= 0 ? firstIncompleteIdx : 0);
      setTrainingTriedBw(false);
      setTrainingRestoredColor(false);
      setTrainingTriedTotalOnly(false);
      setTrainingSelectedAnswer('');
      setMode(detail?.mode || 'prompt');
      setIsOpen(true);
    };

    window.addEventListener(GUIDED_TOUR_EVENT_NAME, onStartTour as EventListener);
    return () => window.removeEventListener(GUIDED_TOUR_EVENT_NAME, onStartTour as EventListener);
  }, [authMode, userId, userRole, authResolved, labProfile?.labName, fetchAuthoritativeIdentity]);

  const updateTargetMeasurement = useCallback(() => {
    if (!isOpen || typeof document === 'undefined') {
      setTargetRect(null);
      return;
    }
    const currentStep = GUIDED_TOUR_STEPS[stepIndex];
    if (!currentStep?.selector) {
      setTargetRect(null);
      return;
    }
    try {
      const el = document.querySelector(currentStep.selector) as HTMLElement | null;
      if (!el) {
        setTargetRect(null);
        return;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width < 16 || rect.height < 16) {
        setTargetRect(null);
        return;
      }
      const rootZoom = getRootCssZoom();
      setTargetRect({
        top: Math.max(4, rect.top / rootZoom - 4),
        left: Math.max(4, rect.left / rootZoom - 4),
        width: rect.width / rootZoom + 8,
        height: rect.height / rootZoom + 8,
      });
    } catch {
      setTargetRect(null);
    }
  }, [isOpen, stepIndex]);

  useEffect(() => {
    if (!isOpen) return;
    updateTargetMeasurement();
    const timer = setTimeout(updateTargetMeasurement, 120);
    window.addEventListener('resize', updateTargetMeasurement);
    window.addEventListener('scroll', updateTargetMeasurement, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', updateTargetMeasurement);
      window.removeEventListener('scroll', updateTargetMeasurement, true);
    };
  }, [isOpen, stepIndex, pathname, updateTargetMeasurement]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        markCompletedAndClose();
      } else if (e.key === 'ArrowLeft') {
        if (stepIndex < GUIDED_TOUR_STEPS.length - 1) {
          setStepIndex((i) => i + 1);
        } else {
          markCompletedAndClose();
        }
      } else if (e.key === 'ArrowRight') {
        if (stepIndex > 0) {
          setStepIndex((i) => i - 1);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, stepIndex, markCompletedAndClose]);

  const checklistItems = useMemo(
    () => evaluateOnboardingChecklist(labProfile as any, checklistConfirmedIds),
    [labProfile, checklistConfirmedIds]
  );
  const allChecklistDone = checklistItems.every((i) => i.done);

  const persistChecklistState = (nextConfirmed: string[], nextDismissed: boolean) => {
    setChecklistConfirmedIds(nextConfirmed);
    setChecklistDismissed(nextDismissed);
    try {
      localStorage.setItem(
        checklistStorageKey,
        JSON.stringify({ confirmedIds: nextConfirmed, dismissed: nextDismissed })
      );
    } catch {}
  };

  if (isPublicRoute) {
    return null;
  }

  // Temporary Post-Setup Checklist Card (wired to evaluateOnboardingChecklist, auto-hides on completion or dismissal)
  if (!isOpen) {
    const canShowChecklist =
      pathname === '/' &&
      Boolean(labProfile?.isConfigured) &&
      authResolved &&
      (authMode === 'SINGLE_USER' || userRole === 'OWNER') &&
      !checklistDismissed &&
      !allChecklistDone;

    if (!canShowChecklist) return null;

    const doneCount = checklistItems.filter((i) => i.done).length;
    return (
      <aside
        dir="rtl"
        aria-label="بطاقة متابعة تجهيز المختبر"
        style={{
          position: 'fixed',
          bottom: '64px',
          left: '16px',
          zIndex: 45,
          width: 'min(310px, calc(100vw - 32px))',
          background: 'var(--bg-card)',
          border: '1.5px solid var(--accent-cyan)',
          borderRadius: '14px',
          padding: '12px 14px',
          boxShadow: '0 12px 30px rgba(15, 23, 42, 0.22)',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Sparkles size={14} color="var(--accent-cyan)" />
            <strong style={{ fontSize: '12px', color: 'var(--text-main)' }}>
              جاهزية المختبر ({doneCount}/{checklistItems.length})
            </strong>
          </div>
          <button
            type="button"
            onClick={() => persistChecklistState(checklistConfirmedIds, true)}
            aria-label="إخفاء بطاقة التجهيز"
            style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: '11px', fontWeight: 700 }}
          >
            إخفاء
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
          {checklistItems.map((item) => (
            <div
              key={item.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '6px',
                fontSize: '11.5px',
                padding: '4px 6px',
                borderRadius: '7px',
                background: item.done ? 'rgba(16, 185, 129, 0.08)' : 'var(--bg-input-deep)',
              }}
            >
              <a
                href={item.href}
                style={{
                  color: item.done ? '#059669' : 'var(--text-main)',
                  textDecoration: item.done ? 'line-through' : 'none',
                  fontWeight: 700,
                }}
              >
                {item.done ? '✓ ' : '○ '}
                {item.labelAr}
              </a>
              {!item.done && (
                <button
                  type="button"
                  onClick={() => {
                    const next = [...checklistConfirmedIds, item.id];
                    persistChecklistState(next, false);
                  }}
                  style={{
                    border: '1px solid var(--border-color)',
                    background: 'var(--bg-card)',
                    color: 'var(--accent-cyan)',
                    borderRadius: '5px',
                    padding: '1px 6px',
                    fontSize: '10px',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  تم
                </button>
              )}
            </div>
          ))}
        </div>
      </aside>
    );
  }

  if (!authResolved || !userRole || roleTrainingSteps.length === 0) {
    return null;
  }

  // Mode 1: Prompt ("جرّب زيارة تدريبية" / "لاحقاً" / "تخطّى")
  if (mode === 'prompt') {
    const roleMeta = STAFF_ROLE_META[userRole];
    return (
      <div
        dir="rtl"
        role="dialog"
        aria-modal="true"
        aria-label="تدريب تفاعلي معزول حسب الصلاحية"
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 100050,
          background: 'rgba(2, 6, 23, 0.72)',
          backdropFilter: 'blur(3px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '16px',
        }}
      >
        <div
          style={{
            width: 'min(480px, 100%)',
            background: 'var(--bg-surface, var(--bg-secondary))',
            color: 'var(--text-main)',
            border: '2px solid var(--accent-cyan)',
            borderRadius: '16px',
            padding: '20px',
            boxShadow: '0 22px 55px rgba(0, 0, 0, 0.45)',
            display: 'flex',
            flexDirection: 'column',
            gap: '14px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Sparkles size={18} color="var(--accent-cyan)" />
              <strong style={{ fontSize: '15px' }}>زيارة تدريبية معزولة وآمنة</strong>
            </div>
            <span
              style={{
                fontSize: '11px',
                fontWeight: 800,
                padding: '2px 8px',
                borderRadius: '999px',
                background: roleMeta.badgeBg,
                color: roleMeta.badgeColor,
                border: `1px solid ${roleMeta.badgeBorder}`,
              }}
            >
              {roleMeta.labelAr}
            </span>
          </div>

          <p style={{ margin: 0, fontSize: '12.5px', lineHeight: 1.65, color: 'var(--text-muted)' }}>
            جرّب مثالاً تدريبياً مصمماً خصيصاً لدورك ({roleMeta.labelAr}) باستخدام بيانات افتراضية في الذاكرة فقط.
            لا تُسجّل أي زيارة حقيقية ولا تتأثر الحسابات أو المخزون أو الواتساب أو الأجهزة.
          </p>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', justifyContent: 'flex-end' }}>
            <button
              type="button"
              onClick={() => markCompletedAndClose('skipped')}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'var(--text-muted)',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
                padding: '7px 10px',
              }}
            >
              تخطّى
            </button>
            <button
              type="button"
              onClick={() => markCompletedAndClose('later')}
              className="btn-secondary"
              style={{ padding: '7px 14px', fontSize: '12px', fontWeight: 800 }}
            >
              لاحقاً
            </button>
            <button
              type="button"
              onClick={() => setMode('tour')}
              className="btn-secondary"
              style={{ padding: '7px 14px', fontSize: '12px', fontWeight: 800 }}
            >
              جولة الشاشة السريعة
            </button>
            <button
              type="button"
              onClick={() => {
                // Resume from saved step index (computed on open), do NOT reset to 0!
                setMode('training');
              }}
              className="btn-cyan-primary"
              style={{ padding: '8px 16px', fontSize: '12.5px', fontWeight: 900, border: 'none', borderRadius: '8px', cursor: 'pointer' }}
            >
              {completedStepIds.length > 0 ? 'متابعة الزيارة التدريبية' : 'جرّب زيارة تدريبية'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Mode 2: Interactive Isolated Role-Based Training Sandbox (ZERO DB writes, preview-only)
  if (mode === 'training') {
    const activeTrainingStep = roleTrainingSteps[trainingStepIdx] || roleTrainingSteps[0];
    const isStepDone = completedStepIds.includes(activeTrainingStep.id);
    const isLastTraining = trainingStepIdx >= roleTrainingSteps.length - 1;
    const previewHtml = buildIsolatedTrainingPreviewHtml(trainingPreviewTab, {
      bwArrows: trainingPreviewBw,
      receiptMode: trainingReceiptMode,
    });

    // Real interactive pass-criterion evaluation per training step
    const stepInteractionSatisfied = (() => {
      if (isStepDone) return true;
      switch (activeTrainingStep.interactiveType) {
        case 'design_preview_restore':
          return trainingTriedBw && trainingRestoredColor;
        case 'receipt_net_check':
          return trainingTriedTotalOnly && trainingSelectedAnswer === '28000';
        case 'arrows_review':
          return trainingTriedBw && trainingSelectedAnswer === 'tsh_up_k_down';
        case 'multirange_review':
          return trainingSelectedAnswer === 'three_sections';
        case 'balance_check':
          return trainingSelectedAnswer === 'net_28000_rem_13000';
      }
    })();

    const completeCurrentStep = () => {
      if (!stepInteractionSatisfied) return;
      const nextDone = completedStepIds.includes(activeTrainingStep.id)
        ? completedStepIds
        : [...completedStepIds, activeTrainingStep.id];
      setCompletedStepIds(nextDone);
      saveTrainingStatus('later', nextDone);
    };

    return (
      <div
        dir="rtl"
        role="dialog"
        aria-modal="true"
        aria-label={`التدريب المعزول — ${activeTrainingStep.titleAr}`}
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 100050,
          background: 'rgba(2, 6, 23, 0.76)',
          backdropFilter: 'blur(3px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '14px',
        }}
      >
        <div
          style={{
            width: 'min(760px, 100%)',
            maxHeight: '90vh',
            background: 'var(--bg-surface, var(--bg-secondary))',
            color: 'var(--text-main)',
            border: '2px solid var(--accent-cyan)',
            borderRadius: '16px',
            padding: '18px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
            overflow: 'hidden',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 900,
                  padding: '2px 8px',
                  borderRadius: '6px',
                  background: 'rgba(245, 158, 11, 0.16)',
                  color: '#b45309',
                  border: '1px solid rgba(245, 158, 11, 0.4)',
                }}
              >
                وضع تدريب معزول — لا يُحفظ أي سجل
              </span>
              <strong style={{ fontSize: '14px' }}>{activeTrainingStep.titleAr}</strong>
            </div>
            <button
              type="button"
              onClick={() => markCompletedAndClose('later')}
              aria-label="إغلاق التدريب لاحقاً"
              style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
            >
              <X size={18} />
            </button>
          </div>

          <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-muted)', lineHeight: 1.6 }}>
            {activeTrainingStep.instructionAr}
          </p>

          {/* Interactive Controls (strictly in-memory) */}
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              onClick={() => setTrainingPreviewTab('report')}
              className={trainingPreviewTab === 'report' ? 'btn-cyan-primary' : 'btn-secondary'}
              style={{ padding: '5px 11px', fontSize: '11.5px', fontWeight: 800, borderRadius: '7px' }}
            >
              معاينة التقرير التدريبي
            </button>
            <button
              type="button"
              onClick={() => setTrainingPreviewTab('receipt')}
              className={trainingPreviewTab === 'receipt' ? 'btn-cyan-primary' : 'btn-secondary'}
              style={{ padding: '5px 11px', fontSize: '11.5px', fontWeight: 800, borderRadius: '7px' }}
            >
              معاينة الوصل التدريبي
            </button>

            {trainingPreviewTab === 'report' ? (
              <button
                type="button"
                onClick={() => {
                  const nextBw = !trainingPreviewBw;
                  setTrainingPreviewBw(nextBw);
                  if (nextBw) setTrainingTriedBw(true);
                  else if (trainingTriedBw) setTrainingRestoredColor(true);
                }}
                className="btn-secondary"
                style={{ padding: '5px 11px', fontSize: '11.5px', fontWeight: 800 }}
              >
                {trainingPreviewBw ? 'استعادة الملوّن المعتمد' : 'تجربة أسود مع أسهم (↑ ↓)'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  const nextMode = trainingReceiptMode === 'DETAILED' ? 'TOTAL_ONLY' : 'DETAILED';
                  setTrainingReceiptMode(nextMode);
                  if (nextMode === 'TOTAL_ONLY') setTrainingTriedTotalOnly(true);
                }}
                className="btn-secondary"
                style={{ padding: '5px 11px', fontSize: '11.5px', fontWeight: 800 }}
              >
                {trainingReceiptMode === 'DETAILED' ? 'تبديل إلى المجموع فقط' : 'تبديل إلى الوصل التفصيلي'}
              </button>
            )}

            {/* Interactive verification choices for pass criteria */}
            {activeTrainingStep.interactiveType === 'receipt_net_check' && (
              <select
                aria-label="اختر صافي الوصل الصحيح"
                value={trainingSelectedAnswer}
                onChange={(e) => setTrainingSelectedAnswer(e.target.value)}
                className="input-control"
                style={{ height: '30px', fontSize: '11px', padding: '0 8px' }}
              >
                <option value="">ما الصافي الظاهر في الوصل المختصر؟</option>
                <option value="30000">30,000 د.ع (الإجمالي قبل الخصم)</option>
                <option value="28000">28,000 د.ع (الصافي بعد الخصم)</option>
                <option value="15000">15,000 د.ع (المدفوع فقط)</option>
              </select>
            )}
            {activeTrainingStep.interactiveType === 'arrows_review' && (
              <select
                aria-label="تحقق من اتجاه الأسهم"
                value={trainingSelectedAnswer}
                onChange={(e) => setTrainingSelectedAnswer(e.target.value)}
                className="input-control"
                style={{ height: '30px', fontSize: '11px', padding: '0 8px' }}
              >
                <option value="">اختر التفسير الصحيح للأسهم في التقرير:</option>
                <option value="tsh_up_k_down">TSH مرتفع (↑) و K+ منخفض (↓) و Creatinine بلا سهم</option>
                <option value="all_up">جميع الفحوصات تحمل سهم ↑</option>
              </select>
            )}
            {activeTrainingStep.interactiveType === 'multirange_review' && (
              <select
                aria-label="تأكيد مراجعة التقرير"
                value={trainingSelectedAnswer}
                onChange={(e) => setTrainingSelectedAnswer(e.target.value)}
                className="input-control"
                style={{ height: '30px', fontSize: '11px', padding: '0 8px' }}
              >
                <option value="">اختر الأقسام الظاهرة في التقرير التدريبي:</option>
                <option value="three_sections">Hormones و Renal Function و Electrolytes</option>
                <option value="one_section">قسم واحد فقط</option>
              </select>
            )}
            {activeTrainingStep.interactiveType === 'balance_check' && (
              <select
                aria-label="التمييز بين الصافي والباقي"
                value={trainingSelectedAnswer}
                onChange={(e) => setTrainingSelectedAnswer(e.target.value)}
                className="input-control"
                style={{ height: '30px', fontSize: '11px', padding: '0 8px' }}
              >
                <option value="">ميّز بين صافي الزيارة والباقي:</option>
                <option value="net_28000_rem_13000">الصافي 28,000 د.ع والباقي 13,000 د.ع</option>
                <option value="net_15000">الصافي 15,000 د.ع</option>
              </select>
            )}

            <button
              type="button"
              disabled={!stepInteractionSatisfied}
              onClick={completeCurrentStep}
              style={{
                padding: '5px 12px',
                fontSize: '11.5px',
                fontWeight: 800,
                borderRadius: '7px',
                border: isStepDone ? '1px solid #10b981' : '1px solid var(--accent-cyan)',
                background: isStepDone ? 'rgba(16, 185, 129, 0.14)' : 'var(--accent-cyan-subtle)',
                color: isStepDone ? '#059669' : 'var(--accent-cyan)',
                opacity: stepInteractionSatisfied ? 1 : 0.45,
                cursor: stepInteractionSatisfied ? 'pointer' : 'not-allowed',
              }}
            >
              {isStepDone
                ? '✓ تم اجتياز الخطوة'
                : stepInteractionSatisfied
                  ? 'تأكيد اجتياز الخطوة'
                  : 'نفّذ المطلوب أعلاه للتأكيد'}
            </button>
          </div>

          <div style={{ fontSize: '11px', color: 'var(--text-muted)', background: 'var(--bg-input-deep)', padding: '6px 10px', borderRadius: '8px' }}>
            معيار الاجتياز: <strong style={{ color: 'var(--text-main)' }}>{activeTrainingStep.passCriterionAr}</strong>
            {' • '}
            البيانات: {SYNTHETIC_TRAINING_VISIT.patientName} (صافي {SYNTHETIC_TRAINING_VISIT.netTotal.toLocaleString('en-US')} د.ع، مدفوع {SYNTHETIC_TRAINING_VISIT.paidAmount.toLocaleString('en-US')} د.ع، باقي {SYNTHETIC_TRAINING_VISIT.remainingDebt.toLocaleString('en-US')} د.ع)
          </div>

          {/* Isolated Preview-Only Iframe */}
          <div style={{ flex: 1, minHeight: '240px', border: '1px solid var(--border-color)', borderRadius: '10px', overflow: 'hidden', background: '#ffffff' }}>
            <iframe
              title="معاينة تدريبية معزولة"
              srcDoc={previewHtml}
              sandbox=""
              style={{ width: '100%', height: '270px', border: 'none', display: 'block' }}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', paddingTop: '6px', borderTop: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                onClick={() => markCompletedAndClose('skipped')}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer' }}
              >
                تخطّى
              </button>
              <button
                type="button"
                onClick={() => markCompletedAndClose('later')}
                className="btn-secondary"
                style={{ padding: '6px 11px', fontSize: '11.5px', fontWeight: 700 }}
              >
                لاحقاً
              </button>
            </div>

            <div style={{ display: 'flex', gap: '8px' }}>
              {trainingStepIdx > 0 && (
                <button
                  type="button"
                  onClick={() => setTrainingStepIdx((i) => Math.max(0, i - 1))}
                  className="btn-secondary"
                  style={{ padding: '6px 12px', fontSize: '12px', fontWeight: 800 }}
                >
                  السابق
                </button>
              )}
              {isLastTraining ? (
                <button
                  type="button"
                  disabled={!stepInteractionSatisfied}
                  onClick={() => {
                    const finalDone = completedStepIds.includes(activeTrainingStep.id)
                      ? completedStepIds
                      : [...completedStepIds, activeTrainingStep.id];
                    setCompletedStepIds(finalDone);
                    saveTrainingStatus('completed', finalDone);
                    setIsOpen(false);
                  }}
                  className="btn-cyan-primary"
                  style={{
                    padding: '7px 16px',
                    fontSize: '12px',
                    fontWeight: 900,
                    border: 'none',
                    borderRadius: '8px',
                    opacity: stepInteractionSatisfied ? 1 : 0.45,
                    cursor: stepInteractionSatisfied ? 'pointer' : 'not-allowed',
                  }}
                >
                  إكمال التدريب
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setTrainingStepIdx((i) => Math.min(roleTrainingSteps.length - 1, i + 1))}
                  className="btn-cyan-primary"
                  style={{ padding: '7px 16px', fontSize: '12px', fontWeight: 900, border: 'none', borderRadius: '8px', cursor: 'pointer' }}
                >
                  الخطوة التالية
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const currentStep = GUIDED_TOUR_STEPS[stepIndex] || GUIDED_TOUR_STEPS[0];
  const StepIcon = currentStep.icon;
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === GUIDED_TOUR_STEPS.length - 1;
  const popoverStyle = computePopoverStyle(targetRect);

  return (
    <div
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label={`دليل الاستخدام السريع — ${currentStep.title}`}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100050,
        pointerEvents: 'auto',
      }}
    >
      {/* Dimmed Backdrop (when no visible DOM target is found, full backdrop; otherwise spotlight ring handles dimming) */}
      {!targetRect ? (
          <div
            onClick={() => markCompletedAndClose('later')}
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(2, 6, 23, 0.72)',
              backdropFilter: 'blur(3px)',
            }}
          />
        ) : (
          <>
            <div
              onClick={() => markCompletedAndClose('later')}
              style={{
                position: 'fixed',
                inset: 0,
                background: 'transparent',
              }}
            />
          <div
            aria-hidden="true"
            style={{
              position: 'fixed',
              top: `${targetRect.top}px`,
              left: `${targetRect.left}px`,
              width: `${targetRect.width}px`,
              height: `${targetRect.height}px`,
              borderRadius: '12px',
              border: '2px solid var(--accent-cyan)',
              boxShadow:
                '0 0 0 9999px rgba(2, 6, 23, 0.72), 0 0 0 4px rgba(56, 189, 248, 0.28), 0 0 28px rgba(56, 189, 248, 0.45)',
              pointerEvents: 'none',
              transition: 'all 0.22s ease',
            }}
          />
        </>
      )}

      {/* Guided Tour Popover Card */}
      <div
        style={{
          ...popoverStyle,
          zIndex: 100060,
          background: 'var(--bg-surface, var(--bg-secondary))',
          color: 'var(--text-main)',
          border: '2px solid var(--accent-cyan)',
          borderRadius: '16px',
          padding: '18px',
          boxShadow: '0 22px 55px rgba(0, 0, 0, 0.5)',
          transition: 'top 0.22s ease, left 0.22s ease',
        }}
      >
        {/* Top Row: Step Badge + Close */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            marginBottom: '12px',
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '11px',
              fontWeight: 900,
              color: 'var(--accent-cyan)',
              background: 'var(--accent-cyan-subtle, rgba(6, 182, 212, 0.14))',
              padding: '3px 10px',
              borderRadius: '9999px',
            }}
          >
            <Sparkles size={12} />
            <span>{currentStep.badge}</span>
          </span>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-muted)' }}>
              {stepIndex + 1} / {GUIDED_TOUR_STEPS.length}
            </span>
            <button
              type="button"
              onClick={() => markCompletedAndClose('later')}
              aria-label="إغلاق الدليل"
              style={{
                width: '28px',
                height: '28px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                background: 'var(--bg-card)',
                color: 'var(--text-muted)',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Title & Icon */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
          <div
            style={{
              width: '38px',
              height: '38px',
              borderRadius: '11px',
              background: 'linear-gradient(135deg, #06b6d4, #0284c7)',
              color: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              boxShadow: '0 4px 12px rgba(2, 132, 199, 0.3)',
            }}
          >
            <StepIcon size={19} />
          </div>
          <h3 style={{ margin: 0, fontSize: '15.5px', fontWeight: 900, color: 'var(--text-main)' }}>
            {currentStep.title}
          </h3>
        </div>

        {/* Description */}
        <p
          style={{
            margin: '0 0 10px 0',
            fontSize: '12.5px',
            lineHeight: 1.65,
            color: 'var(--text-main)',
          }}
        >
          {currentStep.description}
        </p>

        {/* Practical Tip Box */}
        <div
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRight: '3px solid var(--accent-teal, #0d9488)',
            borderRadius: '8px',
            padding: '8px 10px',
            fontSize: '11.5px',
            color: 'var(--text-muted)',
            lineHeight: 1.5,
            marginBottom: '14px',
          }}
        >
          💡 {currentStep.tip}
        </div>

        {/* Progress Dots */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', marginBottom: '14px' }}>
          {GUIDED_TOUR_STEPS.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setStepIndex(idx)}
              aria-label={`الانتقال إلى الخطوة ${idx + 1}: ${s.title}`}
              style={{
                width: idx === stepIndex ? '22px' : '8px',
                height: '8px',
                borderRadius: '9999px',
                border: 'none',
                background: idx === stepIndex ? 'var(--accent-cyan)' : 'var(--border-color)',
                cursor: 'pointer',
                padding: 0,
                transition: 'all 0.18s ease',
              }}
            />
          ))}
        </div>

        {/* Action Buttons: Skip / Prev / Next / Finish */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            paddingTop: '10px',
            borderTop: '1px solid var(--border-color)',
          }}
        >
          <button
            type="button"
            onClick={() => markCompletedAndClose('skipped')}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-muted)',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
              padding: '6px 8px',
            }}
          >
            تخطي
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {!isFirst && (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                className="btn-secondary"
                style={{ padding: '7px 12px', fontSize: '12px', fontWeight: 800 }}
              >
                <ArrowRight size={14} />
                <span>السابق</span>
              </button>
            )}

            {isLast ? (
              <button
                type="button"
                onClick={() => markCompletedAndClose('completed')}
                className="btn-cyan-primary"
                style={{
                  padding: '7px 16px',
                  fontSize: '12.5px',
                  fontWeight: 900,
                  background: 'linear-gradient(135deg, #059669 0%, #0d9488 100%)',
                  color: '#ffffff',
                }}
              >
                <CheckCircle2 size={15} />
                <span>إنهاء الجولة</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.min(GUIDED_TOUR_STEPS.length - 1, i + 1))}
                className="btn-cyan-primary"
                style={{ padding: '7px 16px', fontSize: '12.5px', fontWeight: 900 }}
              >
                <span>التالي</span>
                <ArrowLeft size={14} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
