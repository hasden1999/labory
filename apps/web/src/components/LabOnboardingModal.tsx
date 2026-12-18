'use client';

import React, { useState, useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useLab, LabProfile } from './LabContext';
import { useToast } from './Toast';
import {
  Building2,
  Sparkles,
  CheckCircle2,
  Layout,
  Phone,
  Printer,
  FileText,
  X,
  ArrowLeft,
  ArrowRight,
  TestTube,
  Plus,
  Trash2,
  Upload,
  Image as ImageIcon,
  Coins,
  Check,
} from 'lucide-react';
import { type LabSupervisor, normalizeSupervisorsList, resolveLabSupervisors } from '../lib/supervisors';
import { readPrintColorMode } from '../lib/printDesignExtensions';
import { REPORT_HEADER_OPTIONS, TEMPLATE_TO_HEADER_STYLE_MAP } from '@lab/domain';

type WizardStep = 0 | 1 | 2 | 3;

const CURRENCY_PRESETS = [
  { value: 'د.ع', label: 'د.ع (دينار عراقي)' },
  { value: '$', label: '$ (دولار أمريكي)' },
  { value: 'ر.س', label: 'ر.س (ريال سعودي)' },
  { value: 'د.أ', label: 'د.أ (دينار أردني)' },
  { value: 'ج.م', label: 'ج.م (جنيه مصري)' },
];

const DIGITAL_TEMPLATES = [
  {
    id: 'SUSPENDED_WAVE_ORB' as const,
    title: '🌊 الموجة العلوية والمدار الطافي (Suspended Wave)',
    desc: 'التصميم الافتراضي المعتمد بهوية كحلي وذهبي بغدادي وبطاقات عصرية وخط المراعي.',
    badge: 'الافتراضي المعتمد',
    color: '#1e3a8a',
  },
  {
    id: 'CLASSIC' as const,
    title: '🏛️ كلاسيكي أكاديمي (Classic)',
    desc: 'ترويسة طبية معتمدة بإطار أزرق وجداول دقيقة ومفصلة للمختبرات والمستشفيات.',
    badge: 'كلاسيكي',
    color: '#0284c7',
  },
  {
    id: 'MODERN' as const,
    title: '⚡ عصري حديث (Modern)',
    desc: 'ترويسة بتدرج فيروزي أنيق وبطاقات واضحة مع رمز QR بارز للتحقق الرقمي.',
    badge: 'تصميم حديث',
    color: '#0d9488',
  },
  {
    id: 'EXECUTIVE' as const,
    title: '👑 مؤسسي فخم (Executive)',
    desc: 'ترويسة كحلية ملكية رسمية بطابع فاخر وموثق للمختبرات التخصصية.',
    badge: 'فخم وموثق',
    color: '#1e3a8a',
  },
  {
    id: 'COMPACT' as const,
    title: '🌿 مدمج مقتصد (Compact)',
    desc: 'مصمم للطباعة السريعة والموفرة للأحبار لاستيعاب أكبر عدد من الفحوصات بصفحة واحدة.',
    badge: 'موفر للأحبار',
    color: '#334155',
  },
];

function FieldLabelWithTooltip({
  label,
  required,
  tooltip,
}: {
  label: string;
  required?: boolean;
  tooltip: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '6px',
        marginBottom: '4px',
        position: 'relative',
      }}
    >
      <label className="input-label" style={{ marginBottom: 0, fontWeight: 800, textTransform: 'none', letterSpacing: 0 }}>
        {label}
        {required ? <span style={{ color: '#ef4444', marginRight: '3px' }}>*</span> : null}
      </label>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        onBlur={() => setOpen(false)}
        title={tooltip}
        aria-label={`توضيح حول ${label}: ${tooltip}`}
        style={{
          width: '18px',
          height: '18px',
          borderRadius: '9999px',
          border: '1px solid var(--border-color)',
          background: open ? 'var(--accent-cyan)' : 'var(--bg-input)',
          color: open ? '#ffffff' : 'var(--text-muted)',
          fontSize: '11px',
          fontWeight: 900,
          lineHeight: 1,
          cursor: 'pointer',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        ؟
      </button>
      {open && (
        <div
          role="tooltip"
          style={{
            position: 'absolute',
            top: '24px',
            left: 0,
            zIndex: 40,
            maxWidth: '280px',
            background: 'var(--bg-surface, var(--bg-secondary))',
            color: 'var(--text-main)',
            border: '1px solid var(--accent-cyan)',
            borderRadius: '8px',
            padding: '7px 10px',
            fontSize: '11px',
            lineHeight: 1.5,
            boxShadow: '0 10px 25px rgba(0, 0, 0, 0.28)',
          }}
        >
          {tooltip}
        </div>
      )}
    </div>
  );
}

function FieldHintLine({ text }: { text: string }) {
  return (
    <p
      style={{
        margin: '4px 0 0 0',
        fontSize: '11px',
        color: 'var(--text-muted)',
        lineHeight: 1.45,
      }}
    >
      {text}
    </p>
  );
}

function resizeLogoFileToDataUrl(file: File, maxDimension = 420): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الشعار'));
    reader.onload = () => {
      const rawDataUrl = String(reader.result || '');
      if (!rawDataUrl) {
        reject(new Error('ملف الشعار فارغ'));
        return;
      }
      if (file.type === 'image/svg+xml') {
        resolve(rawDataUrl);
        return;
      }
      const img = new window.Image();
      img.onerror = () => resolve(rawDataUrl);
      img.onload = () => {
        try {
          const scale = Math.min(1, maxDimension / Math.max(img.width || 1, img.height || 1));
          const targetW = Math.max(1, Math.round((img.width || maxDimension) * scale));
          const targetH = Math.max(1, Math.round((img.height || maxDimension) * scale));
          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(rawDataUrl);
            return;
          }
          ctx.clearRect(0, 0, targetW, targetH);
          ctx.drawImage(img, 0, 0, targetW, targetH);
          resolve(canvas.toDataURL('image/png'));
        } catch {
          resolve(rawDataUrl);
        }
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  });
}

export default function LabOnboardingModal() {
  const router = useRouter();
  const { labProfile, updateLabProfile, showSetupModal, setShowSetupModal, dismissSetupWizard } = useLab();
  const toast = useToast();
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const [step, setStep] = useState<WizardStep>(0);
  const [authRole, setAuthRole] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<'SINGLE_USER' | 'MULTI_USER'>('SINGLE_USER');
  const [restoreGuideMsg, setRestoreGuideMsg] = useState<string | null>(null);
  const [printColorMode, setPrintColorMode] = useState<'COLOR' | 'BW_ARROWS'>('COLOR');
  const [fieldErrors, setFieldErrors] = useState<{ labName?: string; doctorName?: string; phone?: string; address?: string }>({});
  const [labName, setLabName] = useState('');
  const [labSubtitle, setLabSubtitle] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [supervisors, setSupervisors] = useState<LabSupervisor[]>([
    { name: '', title: 'استشاري التحليلات المرضية والمناعة السريرية' },
  ]);
  const [phone, setPhone] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [address, setAddress] = useState('');
  const [currency, setCurrency] = useState('د.ع');
  const [headerMode, setHeaderMode] = useState<'DIGITAL' | 'PREPRINTED'>('DIGITAL');
  const [reportTemplate, setReportTemplate] = useState<LabProfile['reportTemplate']>('SUSPENDED_WAVE_ORB');
  const [paperSize, setPaperSize] = useState<'A4' | 'A5'>('A4');
  const [saving, setSaving] = useState(false);

  const doctorName = supervisors[0]?.name || '';
  const doctorTitle = supervisors[0]?.title || '';

  useEffect(() => {
    if (!showSetupModal) return;
    let active = true;
    fetch('/api/auth/me', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        const mode = data.authMode === 'MULTI_USER' ? 'MULTI_USER' : 'SINGLE_USER';
        setAuthMode(mode);
        setAuthRole(data.user?.role ? String(data.user.role).toUpperCase() : null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [showSetupModal]);

  useEffect(() => {
    if (showSetupModal) {
      setStep(labProfile?.isConfigured ? 1 : 0);
      setRestoreGuideMsg(null);
      setFieldErrors({});
    }
    if (labProfile) {
      setPrintColorMode(readPrintColorMode(labProfile));
      setLabName(labProfile.labName || '');
      setLabSubtitle(labProfile.labSubtitle || '');
      setLogoUrl(labProfile.logoUrl || '');
      const hydrated = resolveLabSupervisors(labProfile);
      setSupervisors(
        hydrated.length > 0
          ? hydrated
          : [{ name: '', title: 'استشاري التحليلات المرضية والمناعة السريرية' }]
      );
      setPhone(labProfile.phone || '');
      setWhatsappNumber(labProfile.whatsappNumber || '');
      setAddress(labProfile.address || '');
      setCurrency(labProfile.currency || 'د.ع');
      const isPreprinted = labProfile.headerMode === 'PREPRINTED' || labProfile.reportTemplate === 'PREPRINTED';
      setHeaderMode(isPreprinted ? 'PREPRINTED' : 'DIGITAL');
      const storedTpl = String(labProfile.reportTemplate || '').trim();
      const validTemplates = new Set([
        'SUSPENDED_WAVE_ORB',
        'CLASSIC',
        'MODERN',
        'EXECUTIVE',
        'COMPACT',
        ...REPORT_HEADER_OPTIONS.map((o) => o.template),
      ]);
      setReportTemplate(
        isPreprinted
          ? 'SUSPENDED_WAVE_ORB'
          : (validTemplates.has(storedTpl)
              ? labProfile.reportTemplate
              : 'SUSPENDED_WAVE_ORB')
      );
      setPaperSize(labProfile.paperSize === 'A5' ? 'A5' : 'A4');
    }
  }, [labProfile, showSetupModal]);

  const pathname = usePathname();
  const isBlockedForStaff =
    authMode === 'MULTI_USER' && authRole !== null && authRole !== 'OWNER';

  if (
    !showSetupModal ||
    isBlockedForStaff ||
    pathname?.startsWith('/verify') ||
    pathname?.startsWith('/connect') ||
    pathname === '/ready' ||
    pathname === '/health' ||
    pathname === '/login'
  ) {
    return null;
  }

  const validateStep1 = (): boolean => {
    const errs: typeof fieldErrors = {};
    if (!labName.trim()) {
      errs.labName = 'يرجى إدخال اسم المختبر الرسمي للمتابعة.';
    }
    if (!doctorName.trim()) {
      errs.doctorName = 'يرجى إدخال اسم الطبيب أو المدير المسؤول للمتابعة.';
    }
    setFieldErrors(errs);
    if (errs.labName) {
      toast.warning(errs.labName, 'حقل إلزامي');
      return false;
    }
    if (errs.doctorName) {
      toast.warning(errs.doctorName, 'حقل إلزامي');
      return false;
    }
    return true;
  };

  const validateStep2 = (): boolean => {
    const errs: typeof fieldErrors = {};
    if (!phone.trim()) {
      errs.phone = 'يرجى إدخال رقم هاتف المختبر الرسمي للمتابعة.';
    }
    if (!address.trim()) {
      errs.address = 'يرجى إدخال عنوان المختبر والمحافظة للمتابعة.';
    }
    setFieldErrors(errs);
    if (errs.phone) {
      toast.warning(errs.phone, 'حقل إلزامي');
      return false;
    }
    if (errs.address) {
      toast.warning(errs.address, 'حقل إلزامي');
      return false;
    }
    return true;
  };

  const handleGoNext = () => {
    if (step === 1) {
      if (!validateStep1()) return;
      setStep(2);
    } else if (step === 2) {
      if (!validateStep2()) return;
      setStep(3);
    }
  };

  const handleStepClick = (target: WizardStep) => {
    if (target < step) {
      setStep(target);
      return;
    }
    if (target === 2 && validateStep1()) {
      setStep(2);
    } else if (target === 3 && validateStep1() && validateStep2()) {
      setStep(3);
    }
  };

  const handleLogoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.warning('يرجى اختيار ملف صورة صالح (PNG أو JPG أو WebP)', 'نوع ملف غير مدعوم');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.warning('حجم الصورة كبير جداً (الحد الأقصى 5 ميغابايت)', 'حجم كبير');
      return;
    }
    setUploadingLogo(true);
    try {
      const dataUrl = await resizeLogoFileToDataUrl(file, 420);
      setLogoUrl(dataUrl);
      toast.success('تم تحميل شعار المختبر ومعاينته بنجاح');
    } catch (err: any) {
      toast.error(err?.message || 'تعذر معالجة صورة الشعار');
    } finally {
      setUploadingLogo(false);
      if (logoInputRef.current) logoInputRef.current.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (step < 3) {
      handleGoNext();
      return;
    }
    if (!validateStep1()) {
      setStep(1);
      return;
    }
    if (!validateStep2()) {
      setStep(2);
      return;
    }

    setSaving(true);
    try {
      const cleanedSupervisors = normalizeSupervisorsList(supervisors).map((s, idx) =>
        idx === 0 && !s.title ? { ...s, title: 'استشاري التحليلات المرضية والمناعة السريرية' } : s
      );
      const effectiveTemplate = headerMode === 'PREPRINTED' ? 'PREPRINTED' : reportTemplate;
      const effectiveHeaderStyle =
        headerMode === 'PREPRINTED'
          ? 'default'
          : (TEMPLATE_TO_HEADER_STYLE_MAP[effectiveTemplate] || 'suspended_wave_orb');

      await updateLabProfile({
        labName: labName.trim(),
        labSubtitle: labSubtitle.trim() || 'فحوصات مرضية وتطبيقية دقيقة - تشخيص إلكتروني',
        logoUrl: logoUrl || '',
        doctorName: cleanedSupervisors[0]?.name || doctorName.trim(),
        doctorTitle:
          cleanedSupervisors[0]?.title ||
          doctorTitle.trim() ||
          'استشاري التحليلات المرضية والمناعة السريرية',
        supervisors: cleanedSupervisors,
        phone: phone.trim(),
        whatsappNumber: whatsappNumber.trim() || phone.trim(),
        address: address.trim(),
        currency: currency.trim() || 'د.ع',
        headerMode,
        headerStyle: effectiveHeaderStyle,
        reportTemplate: effectiveTemplate,
        paperSize,
        reportHeader: labName.trim(),
        isConfigured: true,
        ...({ printColorMode } as Partial<LabProfile>),
      });

      if (typeof window !== 'undefined') {
        localStorage.setItem('lab_setup_completed', 'true');
      }
      setShowSetupModal(false);
      toast.success(
        `مرحباً بكم في (${labName.trim()})! تم حفظ هوية مختبرك بنجاح وجاهزية النظام للعمل.`,
        'تمت التهيئة بنجاح'
      );

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('labryo:start-guided-tour', { detail: { auto: true } }));
      }
    } catch (err: any) {
      toast.error(err?.message || 'حدث خطأ أثناء حفظ الإعدادات', 'خطأ');
    } finally {
      setSaving(false);
    }
  };

  const stepsMeta: Array<{ id: WizardStep; title: string; subtitle: string; icon: React.ComponentType<any> }> = [
    { id: 1, title: 'هوية المختبر والمشرفين', subtitle: 'الاسم، الشعار، والأطباء', icon: Building2 },
    { id: 2, title: 'بيانات التواصل والعملة', subtitle: 'الهاتف، واتساب، العنوان', icon: Phone },
    { id: 3, title: 'تصميم الورق والطباعة', subtitle: 'ترويسة رقمية أو ورق مروّس', icon: Printer },
  ];

  const activeTemplateObj =
    DIGITAL_TEMPLATES.find((t) => t.id === reportTemplate) || DIGITAL_TEMPLATES[0];

  return (
    <div className="modal-overlay" style={{ zIndex: 99999, padding: '14px' }}>
      <div
        className="modal-content"
        dir="rtl"
        role="dialog"
        aria-modal="true"
        aria-label="معالج إعداد المختبر لأول مرة"
        style={{
          maxWidth: '860px',
          width: '100%',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          borderRadius: '18px',
          border: '2px solid var(--accent-cyan)',
          boxShadow: '0 25px 60px rgba(0, 0, 0, 0.48)',
          padding: 0,
          background: 'var(--bg-surface, var(--bg-secondary))',
          color: 'var(--text-main)',
        }}
      >
        {/* Fixed Top Header + Step Progress Bar */}
        <div
          style={{
            padding: '16px 20px 14px 20px',
            borderBottom: '1px solid var(--border-color)',
            background: 'var(--bg-card)',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', marginBottom: '14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <div
                style={{
                  width: '42px',
                  height: '42px',
                  borderRadius: '12px',
                  background: 'linear-gradient(135deg, #06b6d4, #0284c7)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#ffffff',
                  boxShadow: '0 4px 14px rgba(6, 182, 212, 0.3)',
                  flexShrink: 0,
                }}
              >
                <Building2 size={22} />
              </div>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <h2 style={{ fontSize: '17px', fontWeight: 900, color: 'var(--text-main)', margin: 0 }}>
                    إعداد وتجهيز مختبرك للعمل لأول مرة
                  </h2>
                  <span
                    style={{
                      fontSize: '11px',
                      background: 'rgba(6, 182, 212, 0.14)',
                      color: 'var(--accent-cyan)',
                      padding: '2px 8px',
                      borderRadius: '6px',
                      fontWeight: 800,
                    }}
                  >
                    {step === 0 ? 'اختيار البداية' : <>الخطوة {step} من 3</>}
                  </span>
                </div>
                <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '3px 0 0 0' }}>
                  ثلاث خطوات سريعة لضبط هوية التقارير والفواتير وواتساب — يمكنك تعديل كل شيء لاحقاً من الإعدادات.
                </p>
              </div>
            </div>

            {labProfile.isConfigured && (
              <button
                type="button"
                onClick={() => setShowSetupModal(false)}
                aria-label="إغلاق"
                style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  background: 'var(--bg-input)',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <X size={18} />
              </button>
            )}
          </div>

          {/* 3-Step Visual Stepper (shown on steps 1..3) */}
          {step === 0 ? (
            <div style={{ padding: '14px 4px 4px 4px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
                <button
                  type="button"
                  onClick={() => {
                    setRestoreGuideMsg(null);
                    setStep(1);
                  }}
                  style={{
                    textAlign: 'right',
                    padding: '14px',
                    borderRadius: '12px',
                    border: '2px solid var(--accent-cyan)',
                    background: 'var(--accent-cyan-subtle)',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px',
                  }}
                >
                  <strong style={{ fontSize: '14px', color: 'var(--text-main)' }}>إعداد مختبر جديد</strong>
                  <span style={{ fontSize: '11.5px', color: 'var(--text-muted)', lineHeight: 1.5 }}>
                    إدخال اسم المختبر والتواصل واختيار الفورمة الأولى في 3 خطوات سريعة.
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (authMode === 'MULTI_USER' && authRole !== 'OWNER') {
                      setRestoreGuideMsg('استعادة النسخة الاحتياطية تتطلب تسجيل دخول مدير المختبر (OWNER) أولاً من صفحة النظام.');
                      return;
                    }
                    setShowSetupModal(false);
                    router.push('/system?tab=backup');
                  }}
                  style={{
                    textAlign: 'right',
                    padding: '14px',
                    borderRadius: '12px',
                    border: '1px solid var(--border-color)',
                    background: 'var(--bg-input-deep)',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px',
                  }}
                >
                  <strong style={{ fontSize: '14px', color: 'var(--text-main)' }}>استعادة نسخة احتياطية</strong>
                  <span style={{ fontSize: '11.5px', color: 'var(--text-muted)', lineHeight: 1.5 }}>
                    الانتقال إلى مسار الاستعادة المحمي مع التحقق من الصلاحية والتأكيد (بدون استعادة تلقائية).
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowSetupModal(false);
                    router.push('/connect');
                  }}
                  style={{
                    textAlign: 'right',
                    padding: '14px',
                    borderRadius: '12px',
                    border: '1px solid var(--border-color)',
                    background: 'var(--bg-input-deep)',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px',
                  }}
                >
                  <strong style={{ fontSize: '14px', color: 'var(--text-main)' }}>الاتصال بمختبر موجود</strong>
                  <span style={{ fontSize: '11.5px', color: 'var(--text-muted)', lineHeight: 1.5 }}>
                    ربط هذا الجهاز بمختبر يعمل على الشبكة المحلية (LAN) دون إنشاء مختبر محلي جديد.
                  </span>
                </button>
              </div>
              {restoreGuideMsg && (
                <div
                  role="alert"
                  style={{
                    padding: '9px 12px',
                    borderRadius: '9px',
                    background: 'rgba(245, 158, 11, 0.14)',
                    border: '1px solid rgba(245, 158, 11, 0.4)',
                    color: '#92400e',
                    fontSize: '11.5px',
                    fontWeight: 700,
                  }}
                >
                  {restoreGuideMsg}
                </div>
              )}
            </div>
          ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
            {stepsMeta.map((item) => {
              const Icon = item.icon;
              const isCurrent = step === item.id;
              const isCompleted = step > item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleStepClick(item.id)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '9px',
                    padding: '9px 11px',
                    borderRadius: '10px',
                    border: isCurrent
                      ? '2px solid var(--accent-cyan)'
                      : isCompleted
                        ? '1px solid rgba(16, 185, 129, 0.45)'
                        : '1px solid var(--border-color)',
                    background: isCurrent
                      ? 'var(--accent-cyan-subtle, rgba(6, 182, 212, 0.1))'
                      : isCompleted
                        ? 'rgba(16, 185, 129, 0.08)'
                        : 'var(--bg-surface, var(--bg-secondary))',
                    cursor: 'pointer',
                    textAlign: 'right',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <div
                    style={{
                      width: '28px',
                      height: '28px',
                      borderRadius: '9999px',
                      background: isCompleted
                        ? '#10b981'
                        : isCurrent
                          ? 'var(--accent-cyan)'
                          : 'var(--bg-input)',
                      color: isCompleted || isCurrent ? '#ffffff' : 'var(--text-muted)',
                      border: isCompleted || isCurrent ? 'none' : '1px solid var(--border-color)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '12px',
                      fontWeight: 900,
                      flexShrink: 0,
                    }}
                  >
                    {isCompleted ? <Check size={15} /> : item.id}
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: '12px',
                        fontWeight: 800,
                        color: isCurrent ? 'var(--accent-cyan)' : 'var(--text-main)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '5px',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      <Icon size={13} style={{ flexShrink: 0 }} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.title}</span>
                    </div>
                    <div
                      style={{
                        fontSize: '10.5px',
                        color: 'var(--text-muted)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {item.subtitle}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
          )}
        </div>

        {/* Scrollable Step Body */}
        {step > 0 && (
        <form
          onSubmit={handleSubmit}
          style={{
            display: 'flex',
            flexDirection: 'column',
            flex: 1,
            minHeight: 0,
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: 'auto',
              padding: '18px 20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
            }}
          >
            {/* ==================== STEP 1: Identity & Supervisors ==================== */}
            {step === 1 && (
              <>
                {(fieldErrors.labName || fieldErrors.doctorName) && (
                  <div
                    role="alert"
                    style={{
                      padding: '8px 12px',
                      borderRadius: '8px',
                      background: 'rgba(239, 68, 68, 0.1)',
                      border: '1px solid rgba(239, 68, 68, 0.35)',
                      color: '#dc2626',
                      fontSize: '11.5px',
                      fontWeight: 700,
                    }}
                  >
                    {fieldErrors.labName || fieldErrors.doctorName}
                  </div>
                )}
                <div
                  style={{
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '12px',
                    padding: '15px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '14px',
                  }}
                >
                  <h3
                    style={{
                      fontSize: '13.5px',
                      fontWeight: 900,
                      color: 'var(--accent-cyan)',
                      margin: 0,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                  >
                    <FileText size={15} />
                    <span>بيانات وهوية المختبر الرسمية</span>
                  </h3>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '12px' }}>
                    <div>
                      <FieldLabelWithTooltip
                        label="اسم المختبر الرسمي"
                        required
                        tooltip="يظهر كعنوان رئيسي أعلى كل تقرير طبي وفاتورة استلام وشاشة النظام."
                      />
                      <input
                        type="text"
                        required
                        className="input-control"
                        value={labName}
                        onChange={(e) => setLabName(e.target.value)}
                        placeholder="مثال: مختبر بابل التخصصي للتحليلات المرضية"
                      />
                      <FieldHintLine text="أدخل الاسم الرسمي الكامل لمختبرك — يظهر كعنوان رئيسي أعلى كل تقرير طبي وفاتورة." />
                    </div>

                    <div>
                      <FieldLabelWithTooltip
                        label="الوصف الفرعي (شعار المختبر النصي)"
                        tooltip="جملة تعريفية مختصرة تظهر مباشرة أسفل اسم المختبر في ترويسة التقارير المطبوعة."
                      />
                      <input
                        type="text"
                        className="input-control"
                        value={labSubtitle}
                        onChange={(e) => setLabSubtitle(e.target.value)}
                        placeholder="مثال: فحوصات مرضية وتطبيقية دقيقة - تشخيص إلكتروني"
                      />
                      <FieldHintLine text="أدخل وصفاً قصيراً لخدمات مختبرك — يظهر مباشرة أسفل الاسم في ترويسة التقارير." />
                    </div>
                  </div>

                  {/* Optional Logo Upload */}
                  <div
                    style={{
                      background: 'var(--bg-input-deep, var(--bg-surface))',
                      border: '1px dashed var(--border-color)',
                      borderRadius: '10px',
                      padding: '12px',
                    }}
                  >
                    <FieldLabelWithTooltip
                      label="شعار المختبر (Logo — اختياري)"
                      tooltip="يُطبع تلقائياً في ترويسة التقارير الرقمية والفواتير، ويمكن ضبط حجمه وموضعه لاحقاً من مصمم الورق."
                    />
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginTop: '6px' }}>
                      <div
                        style={{
                          width: '62px',
                          height: '62px',
                          borderRadius: '10px',
                          border: '1px solid var(--border-color)',
                          background: '#ffffff',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          overflow: 'hidden',
                          flexShrink: 0,
                        }}
                      >
                        {logoUrl ? (
                          <img
                            src={logoUrl}
                            alt="معاينة شعار المختبر"
                            style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
                          />
                        ) : (
                          <ImageIcon size={24} color="#94a3b8" />
                        )}
                      </div>

                      <div style={{ flex: 1, minWidth: '200px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <input
                            ref={logoInputRef}
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/svg+xml"
                            onChange={handleLogoSelected}
                            style={{ display: 'none' }}
                          />
                          <button
                            type="button"
                            disabled={uploadingLogo}
                            onClick={() => logoInputRef.current?.click()}
                            className="btn-secondary"
                            style={{ fontSize: '12px', padding: '6px 12px', fontWeight: 800 }}
                          >
                            <Upload size={14} />
                            <span>{uploadingLogo ? 'جاري التحميل...' : logoUrl ? 'تغيير الشعار' : 'رفع شعار المختبر'}</span>
                          </button>

                          {logoUrl && (
                            <button
                              type="button"
                              onClick={() => setLogoUrl('')}
                              style={{
                                padding: '6px 10px',
                                borderRadius: '8px',
                                border: '1px solid rgba(239, 68, 68, 0.35)',
                                background: 'rgba(239, 68, 68, 0.08)',
                                color: '#ef4444',
                                fontSize: '11.5px',
                                fontWeight: 700,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                              }}
                            >
                              <Trash2 size={13} />
                              <span>إزالة</span>
                            </button>
                          )}
                        </div>
                        <FieldHintLine text="ارفع صورة شعار مختبرك (PNG أو JPG بخلفية شفافة أو بيضاء) — يظهر أعلى كل تقرير وفاتورة رقمية." />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Supervisors List */}
                <div
                  style={{
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '12px',
                    padding: '15px',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: '10px',
                      flexWrap: 'wrap',
                      gap: '8px',
                    }}
                  >
                    <div>
                      <span style={{ fontSize: '13px', fontWeight: 900, color: 'var(--text-main)' }}>
                        المشرفون والأطباء المسؤولون {supervisors.length > 1 ? `(${supervisors.length} مشرفين)` : ''}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSupervisors((prev) => [...prev, { name: '', title: '' }])}
                      style={{
                        height: '30px',
                        padding: '0 11px',
                        borderRadius: '7px',
                        border: '1px solid rgba(6, 182, 212, 0.45)',
                        background: 'rgba(6, 182, 212, 0.12)',
                        color: 'var(--accent-cyan)',
                        fontSize: '11.5px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      <Plus size={14} />
                      <span>+ إضافة مشرف</span>
                    </button>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    {supervisors.map((sup, idx) => (
                      <div
                        key={idx}
                        style={{
                          display: 'grid',
                          gridTemplateColumns: supervisors.length > 1 ? '1.15fr 1fr auto' : '1.15fr 1fr',
                          gap: '10px',
                          alignItems: 'start',
                          padding: '10px',
                          borderRadius: '9px',
                          background: 'var(--bg-input-deep, var(--bg-surface))',
                          border: '1px solid var(--border-color)',
                        }}
                      >
                        <div>
                          <FieldLabelWithTooltip
                            label={
                              supervisors.length === 1
                                ? 'اسم الطبيب أو المدير المسؤول'
                                : `اسم المشرف (${idx + 1})`
                            }
                            required={idx === 0}
                            tooltip="يظهر في خانة المشرف الفني والتوقيع داخل ترويسة وتذييل التقارير الطبية."
                          />
                          <input
                            type="text"
                            required={idx === 0}
                            className="input-control"
                            value={sup.name}
                            onChange={(e) => {
                              const val = e.target.value;
                              setSupervisors((prev) =>
                                prev.map((item, i) => (i === idx ? { ...item, name: val } : item))
                              );
                            }}
                            placeholder="مثال: د. مصطفى العلي"
                          />
                          <FieldHintLine text="أدخل اسم الطبيب أو المدير الفني — يظهر في خانة الإشراف والاعتماد على التقارير." />
                        </div>

                        <div>
                          <FieldLabelWithTooltip
                            label={
                              supervisors.length === 1
                                ? 'الصفة والاختصاص الطبي'
                                : `الصفة والاختصاص (${idx + 1})`
                            }
                            tooltip="تظهر مباشرة أسفل اسم المشرف لبيان اللقب العلمي أو التخصص المخبري في التقرير."
                          />
                          <input
                            type="text"
                            className="input-control"
                            value={sup.title}
                            onChange={(e) => {
                              const val = e.target.value;
                              setSupervisors((prev) =>
                                prev.map((item, i) => (i === idx ? { ...item, title: val } : item))
                              );
                            }}
                            placeholder="مثال: استشاري التحليلات المرضية والمناعة السريرية"
                          />
                          <FieldHintLine text="أدخل التخصص أو اللقب العلمي — يظهر أسفل اسم المشرف في التقرير الطبي." />
                        </div>

                        {supervisors.length > 1 && (
                          <button
                            type="button"
                            title="حذف المشرف"
                            aria-label={`حذف المشرف ${idx + 1}`}
                            onClick={() =>
                              setSupervisors((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev))
                            }
                            style={{
                              marginTop: '24px',
                              height: '36px',
                              width: '36px',
                              borderRadius: '8px',
                              border: '1px solid rgba(239, 68, 68, 0.35)',
                              background: 'rgba(239, 68, 68, 0.1)',
                              color: '#ef4444',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}

            {/* ==================== STEP 2: Contact Info & Currency ==================== */}
            {step === 2 && (
              <div
                style={{
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '12px',
                  padding: '16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '16px',
                }}
              >
                <h3
                  style={{
                    fontSize: '13.5px',
                    fontWeight: 900,
                    color: 'var(--accent-cyan)',
                    margin: 0,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <Phone size={15} />
                  <span>بيانات التواصل والعملة المالية للمختبر</span>
                </h3>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '14px' }}>
                  <div>
                    <FieldLabelWithTooltip
                      label="رقم الهاتف الرسمي"
                      required
                      tooltip="يُعرض في ترويسة وتذييل التقارير الطبية والفواتير لتسهيل اتصال المرضى والأطباء."
                    />
                    <input
                      type="text"
                      required
                      className="input-control"
                      style={{ direction: 'ltr', textAlign: 'right' }}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="0770XXXXXXX"
                    />
                    <FieldHintLine text="أدخل رقم هاتف استقبال المختبر — يظهر في ترويسة وتذييل التقارير والفواتير المطبوعة." />
                  </div>

                  <div>
                    <FieldLabelWithTooltip
                      label="رقم واتساب إرسال النتائج"
                      tooltip="يُستخدم لتذييل التقارير وربط خدمة إرسال نتائج التحاليل مباشرة إلى واتساب المرضى."
                    />
                    <input
                      type="text"
                      className="input-control"
                      style={{ direction: 'ltr', textAlign: 'right' }}
                      value={whatsappNumber}
                      onChange={(e) => setWhatsappNumber(e.target.value)}
                      placeholder="0770XXXXXXX (اختياري — يعتمد رقم الهاتف تلقائياً)"
                    />
                    <FieldHintLine text="أدخل رقم واتساب المختبر — يُستخدم لتذييل التقارير وإرسال النتائج للمرضى عبر واتساب." />
                  </div>
                </div>

                <div>
                  <FieldLabelWithTooltip
                    label="العنوان والمحافظة"
                    required
                    tooltip="يظهر في ترويسة وتذييل التقارير الطبية والفواتير لتوضيح موقع المختبر للمرضى."
                  />
                  <input
                    type="text"
                    required
                    className="input-control"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="مثال: بغداد - الكرادة - شارع الأطباء - قرب المجمع الطبي"
                  />
                  <FieldHintLine text="أدخل المحافظة والمنطقة وأقرب نقطة دالة — يظهر في تذييل التقارير الطبية وفواتير الاستلام." />
                </div>

                <div
                  style={{
                    background: 'var(--bg-input-deep, var(--bg-surface))',
                    border: '1px solid var(--border-color)',
                    borderRadius: '10px',
                    padding: '12px',
                  }}
                >
                  <FieldLabelWithTooltip
                    label="العملة الافتراضية"
                    tooltip="تُعتمد في عرض أسعار التحاليل، وصولات الاستلام، كشف الصندوق، وحسابات الديون والمصاريف."
                  />
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginTop: '6px' }}>
                    {CURRENCY_PRESETS.map((opt) => {
                      const active = currency === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setCurrency(opt.value)}
                          style={{
                            padding: '6px 12px',
                            borderRadius: '8px',
                            border: active ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                            background: active ? 'var(--accent-cyan-subtle, rgba(6, 182, 212, 0.14))' : 'var(--bg-card)',
                            color: active ? 'var(--accent-cyan)' : 'var(--text-main)',
                            fontSize: '12px',
                            fontWeight: 800,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                          }}
                        >
                          <Coins size={13} />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                    <input
                      type="text"
                      className="input-control"
                      style={{ width: '110px', textAlign: 'center', fontWeight: 800 }}
                      value={currency}
                      onChange={(e) => setCurrency(e.target.value)}
                      placeholder="د.ع"
                      aria-label="رمز العملة المخصص"
                    />
                  </div>
                  <FieldHintLine text="اختر عملة المختبر (الافتراضي د.ع) أو اكتب رمز عملة مخصص — تظهر في الفواتير والكتالوج والصندوق." />
                </div>
              </div>
            )}

            {/* ==================== STEP 3: Paper Design & Printing ==================== */}
            {step === 3 && (
              <>
                {/* Digital vs Preprinted Mode Comparison */}
                <div
                  style={{
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '12px',
                    padding: '15px',
                  }}
                >
                  <FieldLabelWithTooltip
                    label="نوع ورق الطباعة المعتمد في مختبرك"
                    tooltip="اختر الترويسة الرقمية إذا كنت تطبع على ورق أبيض عادي، أو اختر الورق المروّس إذا كانت لديك أوراق مطبوعة جاهزة بشعار مختبرك من المطبعة."
                  />

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '10px', marginTop: '8px' }}>
                    <button
                      type="button"
                      onClick={() => setHeaderMode('DIGITAL')}
                      style={{
                        textAlign: 'right',
                        padding: '12px 14px',
                        borderRadius: '11px',
                        border: headerMode === 'DIGITAL' ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                        background:
                          headerMode === 'DIGITAL'
                            ? 'var(--accent-cyan-subtle, rgba(6, 182, 212, 0.1))'
                            : 'var(--bg-surface, var(--bg-secondary))',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '5px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span style={{ fontSize: '13px', fontWeight: 900, color: headerMode === 'DIGITAL' ? 'var(--accent-cyan)' : 'var(--text-main)' }}>
                          🖥️ ترويسة رقمية متكاملة (ورق أبيض عادي)
                        </span>
                        {headerMode === 'DIGITAL' && <CheckCircle2 size={17} color="var(--accent-cyan)" />}
                      </div>
                      <span style={{ fontSize: '11.5px', color: 'var(--text-muted)', lineHeight: 1.45 }}>
                        يرسم البرنامج اسم المختبر، الشعار، المشرفين، رمز QR والتذييل تلقائياً على ورق أبيض عادي.
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setHeaderMode('PREPRINTED')}
                      style={{
                        textAlign: 'right',
                        padding: '12px 14px',
                        borderRadius: '11px',
                        border: headerMode === 'PREPRINTED' ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                        background:
                          headerMode === 'PREPRINTED'
                            ? 'var(--accent-cyan-subtle, rgba(6, 182, 212, 0.1))'
                            : 'var(--bg-surface, var(--bg-secondary))',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '5px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span style={{ fontSize: '13px', fontWeight: 900, color: headerMode === 'PREPRINTED' ? 'var(--accent-cyan)' : 'var(--text-main)' }}>
                          📄 ورق مروّس جاهز من المطبعة (Pre-Printed)
                        </span>
                        {headerMode === 'PREPRINTED' && <CheckCircle2 size={17} color="var(--accent-cyan)" />}
                      </div>
                      <span style={{ fontSize: '11.5px', color: 'var(--text-muted)', lineHeight: 1.45 }}>
                        يترك مساحة فارغة أعلى الصفحة لشعار واسم المختبر المطبوع مسبقاً، ويطبع بيانات المريض والنتائج فقط بدقة.
                      </span>
                    </button>
                  </div>
                  <FieldHintLine text="اختر الورق المروّس إذا كانت لديك أوراق مطبوعة جاهزة بشعار مختبرك، أو الترويسة الرقمية للطباعة على ورق أبيض عادي." />

                  {/* Digital Templates Grid (shown when DIGITAL mode is selected) */}
                  {headerMode === 'DIGITAL' && (
                    <div style={{ marginTop: '14px', paddingTop: '12px', borderTop: '1px solid var(--border-color)' }}>
                      <FieldLabelWithTooltip
                        label="قالب التصميم الرقمي للتقارير"
                        tooltip="يحدد شكل الترويسة والألوان والجدول في التقارير المطبوعة وملفات PDF المرسلة للمرضى."
                      />
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '9px', marginTop: '6px' }}>
                        {DIGITAL_TEMPLATES.map((tpl) => {
                          const isSelected = reportTemplate === tpl.id;
                          return (
                            <button
                              key={tpl.id}
                              type="button"
                              onClick={() => setReportTemplate(tpl.id)}
                              style={{
                                textAlign: 'right',
                                border: isSelected ? `2px solid ${tpl.color}` : '1px solid var(--border-color)',
                                background: isSelected
                                  ? 'var(--bg-surface, var(--bg-secondary))'
                                  : 'var(--bg-input-deep, var(--bg-card))',
                                borderRadius: '10px',
                                padding: '10px',
                                cursor: 'pointer',
                                boxShadow: isSelected ? `0 0 0 3px ${tpl.color}22` : 'none',
                              }}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                                <span style={{ fontSize: '12px', fontWeight: 800, color: isSelected ? tpl.color : 'var(--text-main)' }}>
                                  {tpl.title}
                                </span>
                                {isSelected && <CheckCircle2 size={15} color={tpl.color} />}
                              </div>
                              <p style={{ fontSize: '10.5px', color: 'var(--text-muted)', lineHeight: 1.4, margin: '0 0 6px 0' }}>
                                {tpl.desc}
                              </p>
                              <span
                                style={{
                                  fontSize: '9.5px',
                                  background: `${tpl.color}18`,
                                  color: tpl.color,
                                  padding: '2px 6px',
                                  borderRadius: '4px',
                                  fontWeight: 800,
                                }}
                              >
                                {tpl.badge}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      <FieldHintLine text="اختر شكل الترويسة المناسب لهوية مختبرك — يمكنك تخصيص الألوان والخطوط والهوامش بتفصيل أكبر من مصمم الورق لاحقاً." />
                    </div>
                  )}

                  {/* Paper Size Selection */}
                  <div style={{ marginTop: '14px', paddingTop: '12px', borderTop: '1px solid var(--border-color)' }}>
                    <FieldLabelWithTooltip
                      label="قياس الورق الافتراضي للطباعة (A4 / A5)"
                      tooltip="يحدد قياس الصفحة الافتراضي عند الطباعة السريعة وتصدير تقارير PDF، ويمكن تغييره لكل تقرير قبل الطباعة."
                    />
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px', marginTop: '6px' }}>
                      <button
                        type="button"
                        onClick={() => setPaperSize('A4')}
                        style={{
                          padding: '9px 14px',
                          borderRadius: '9px',
                          border: paperSize === 'A4' ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                          background: paperSize === 'A4' ? 'var(--accent-cyan-subtle, rgba(6, 182, 212, 0.12))' : 'var(--bg-surface, var(--bg-secondary))',
                          color: paperSize === 'A4' ? 'var(--accent-cyan)' : 'var(--text-main)',
                          fontWeight: 800,
                          fontSize: '12.5px',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                        }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                          <Printer size={15} />
                          <span>قياس A4 (شامل قياسي)</span>
                        </span>
                        {paperSize === 'A4' && <CheckCircle2 size={15} />}
                      </button>

                      <button
                        type="button"
                        onClick={() => setPaperSize('A5')}
                        style={{
                          padding: '9px 14px',
                          borderRadius: '9px',
                          border: paperSize === 'A5' ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                          background: paperSize === 'A5' ? 'var(--accent-cyan-subtle, rgba(6, 182, 212, 0.12))' : 'var(--bg-surface, var(--bg-secondary))',
                          color: paperSize === 'A5' ? 'var(--accent-cyan)' : 'var(--text-main)',
                          fontWeight: 800,
                          fontSize: '12.5px',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                        }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                          <Printer size={15} />
                          <span>قياس A5 (نصف ورقة موفر)</span>
                        </span>
                        {paperSize === 'A5' && <CheckCircle2 size={15} />}
                      </button>
                    </div>
                    <FieldHintLine text="اختر قياس الورق المستخدم يومياً في طابعتك — يُطبّق تلقائياً عند الطباعة ويمكنك التبديل بين A4 و A5 بضغطة زر." />
                  </div>
                </div>

                {/* Live Report Header Mini-Preview */}
                <div
                  style={{
                    background: '#ffffff',
                    color: '#0f172a',
                    border: '1px solid #cbd5e1',
                    borderRadius: '12px',
                    padding: '13px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                    <span
                      style={{
                        fontSize: '10.5px',
                        background: headerMode === 'PREPRINTED' ? '#475569' : activeTemplateObj.color,
                        color: '#ffffff',
                        padding: '2px 8px',
                        borderRadius: '5px',
                        fontWeight: 800,
                      }}
                    >
                      <Layout size={11} style={{ display: 'inline', verticalAlign: 'middle', marginLeft: '4px' }} />
                      {headerMode === 'PREPRINTED'
                        ? `معاينة الورق المروّس المسبق (${paperSize})`
                        : `معاينة حية لترويسة تقرير مختبرك (${paperSize})`}
                    </span>
                    <span style={{ fontSize: '10.5px', color: '#64748b', fontWeight: 700 }}>
                      العملة: {currency || 'د.ع'}
                    </span>
                  </div>

                  {headerMode === 'PREPRINTED' ? (
                    <div
                      style={{
                        border: '2px dashed #94a3b8',
                        borderRadius: '8px',
                        padding: '16px',
                        textAlign: 'center',
                        background: '#f8fafc',
                        color: '#475569',
                        fontSize: '11.5px',
                        fontWeight: 700,
                      }}
                    >
                      مساحة فارغة محجوزة لترويسة ورق المختبر المطبوع مسبقاً من المطبعة — ستُطبع بيانات المريض وجدول النتائج أسفلها مباشرة.
                    </div>
                  ) : (
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '12px',
                        borderBottom: `2px solid ${activeTemplateObj.color}`,
                        paddingBottom: '8px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        {logoUrl && (
                          <img
                            src={logoUrl}
                            alt="شعار المختبر"
                            style={{ width: '44px', height: '44px', objectFit: 'contain', borderRadius: '6px' }}
                          />
                        )}
                        <div>
                          <h4 style={{ fontSize: '15px', fontWeight: 900, color: activeTemplateObj.color, margin: 0 }}>
                            {!logoUrl && (
                              <TestTube size={14} style={{ display: 'inline', verticalAlign: 'middle', marginLeft: '4px' }} />
                            )}
                            {labName || 'اسم مختبرك الطبي'}
                          </h4>
                          <p style={{ fontSize: '11px', color: '#64748b', margin: '2px 0 0 0' }}>
                            {labSubtitle || 'فحوصات مرضية وتطبيقية دقيقة'}
                          </p>
                          <p style={{ fontSize: '10px', color: '#475569', margin: '2px 0 0 0' }}>
                            العنوان: {address || 'عنوان المختبر'} | هاتف: {phone || 'رقم الهاتف'}
                          </p>
                        </div>
                      </div>

                      <div style={{ textAlign: 'left', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                        {normalizeSupervisorsList(supervisors).length > 0 ? (
                          normalizeSupervisorsList(supervisors).map((sup, idx) => (
                            <div key={idx} style={idx > 0 ? { borderTop: '1px solid #e2e8f0', paddingTop: '3px' } : undefined}>
                              <h5 style={{ fontSize: '12px', fontWeight: 800, color: '#0f172a', margin: 0 }}>
                                {sup.name || 'اسم الطبيب المسؤول'}
                              </h5>
                              {sup.title ? <p style={{ fontSize: '10px', color: '#64748b', margin: 0 }}>{sup.title}</p> : null}
                            </div>
                          ))
                        ) : (
                          <div>
                            <h5 style={{ fontSize: '12px', fontWeight: 800, color: '#0f172a', margin: 0 }}>
                              {doctorName || 'اسم الطبيب المسؤول'}
                            </h5>
                            <p style={{ fontSize: '10px', color: '#64748b', margin: 0 }}>{doctorTitle}</p>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Fixed Footer Navigation */}
          <div
            style={{
              padding: '13px 20px',
              borderTop: '1px solid var(--border-color)',
              background: 'var(--bg-card)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '10px',
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {step > 1 && (
                <button
                  type="button"
                  onClick={() => setStep((prev) => (prev === 3 ? 2 : 1))}
                  className="btn-secondary"
                  style={{ padding: '9px 16px', fontSize: '13px', fontWeight: 800 }}
                >
                  <ArrowRight size={15} />
                  <span>السابق</span>
                </button>
              )}

              {labProfile.isConfigured && (
                <button
                  type="button"
                  onClick={() => dismissSetupWizard()}
                  className="btn-secondary"
                  style={{ padding: '9px 14px', fontSize: '12.5px', color: 'var(--text-muted)' }}
                >
                  إغلاق
                </button>
              )}
            </div>

            <div>
              {step < 3 ? (
                <button
                  key="onboarding-next-btn"
                  type="button"
                  onClick={handleGoNext}
                  className="btn-cyan-primary"
                  style={{
                    padding: '10px 26px',
                    fontSize: '13.5px',
                    fontWeight: 900,
                    borderRadius: '10px',
                  }}
                >
                  <span>التالي</span>
                  <ArrowLeft size={16} />
                </button>
              ) : (
                <button
                  key="onboarding-submit-btn"
                  type="submit"
                  disabled={saving}
                  className="btn-primary"
                  style={{
                    padding: '10px 26px',
                    fontSize: '13.5px',
                    fontWeight: 900,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px',
                    boxShadow: '0 4px 18px rgba(6, 182, 212, 0.35)',
                    background: 'linear-gradient(135deg, #0284c7 0%, #0369a1 100%)',
                    color: '#ffffff',
                    border: 'none',
                    borderRadius: '10px',
                    cursor: 'pointer',
                  }}
                >
                  <Sparkles size={17} />
                  <span>{saving ? 'جاري الحفظ والتهيئة...' : 'حفظ بيانات المختبر وبدء العمل'}</span>
                </button>
              )}
            </div>
          </div>
        </form>
        )}
      </div>
    </div>
  );
}
