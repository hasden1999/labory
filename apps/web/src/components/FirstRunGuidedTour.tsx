'use client';

import React, { useCallback, useEffect, useState } from 'react';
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
  const [isOpen, setIsOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<TargetRect | null>(null);

  const isPublicRoute =
    pathname?.startsWith('/verify') ||
    pathname?.startsWith('/connect') ||
    pathname?.startsWith('/showcase') ||
    pathname === '/ready' ||
    pathname === '/health' ||
    pathname === '/login';

  const markCompletedAndClose = useCallback(() => {
    try {
      if (typeof window !== 'undefined') {
        localStorage.setItem(GUIDED_TOUR_STORAGE_KEY, 'true');
      }
    } catch {}
    setIsOpen(false);
  }, []);

  useEffect(() => {
    const onStartTour = (event: Event) => {
      const detail = (event as CustomEvent<{ auto?: boolean }>)?.detail;
      const isAuto = Boolean(detail?.auto);
      if (isAuto) {
        try {
          if (localStorage.getItem(GUIDED_TOUR_STORAGE_KEY) === 'true') {
            return;
          }
        } catch {}
      }
      setStepIndex(0);
      setIsOpen(true);
    };

    window.addEventListener(GUIDED_TOUR_EVENT_NAME, onStartTour);
    return () => window.removeEventListener(GUIDED_TOUR_EVENT_NAME, onStartTour);
  }, []);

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

  if (!isOpen || isPublicRoute) {
    return null;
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
          onClick={markCompletedAndClose}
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
            onClick={markCompletedAndClose}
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
              onClick={markCompletedAndClose}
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
            onClick={markCompletedAndClose}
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
                onClick={markCompletedAndClose}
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
