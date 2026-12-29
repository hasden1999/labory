'use client';

import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  DollarSign,
  Eye,
  Image as ImageIcon,
  Layers,
  Microscope,
  Printer,
  QrCode,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import {
  SUPPORTED_CURRENCIES,
  calculateConversionMultiplier,
  getSamplePriceConversions,
} from '../../../lib/currencies';
import {
  CBC_LAYOUT_TEMPLATES_LIST,
  buildShowFooterTogglePatch,
  type DesignerSnapshot,
} from './designerState';
import {
  DesignerCard,
  DesignerRange,
  SegmentedOption,
  ToggleRow,
  type UpdateDesignFn,
} from './DesignerPrimitives';

interface Step4Props {
  state: DesignerSnapshot;
  update: UpdateDesignFn;
  searchQuery: string;
  currentSavedCurrency: string;
  onWatermarkLogoUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onOpenCbcTestPrint: (cbcLayoutId: string) => void;
  onPreviewCbcLive: () => void;
  selectedCurrencyCode: string;
  isCustomCurrency: boolean;
  customMultiplier: string;
  convertingPrices: boolean;
  resettingPrices: boolean;
  conversionSuccessMsg: string | null;
  onSelectCurrency: (code: string) => void;
  onChangeCustomMultiplier: (val: string) => void;
  onConvertPrices: () => void;
  onResetPricesToDefault: () => void;
  onNotify: (type: 'success' | 'info' | 'warning' | 'error', msg: string, title?: string) => void;
}

export default function Step4SecurityReports({
  state,
  update,
  searchQuery,
  currentSavedCurrency,
  onWatermarkLogoUpload,
  onOpenCbcTestPrint,
  onPreviewCbcLive,
  selectedCurrencyCode,
  isCustomCurrency,
  customMultiplier,
  convertingPrices,
  resettingPrices,
  conversionSuccessMsg,
  onSelectCurrency,
  onChangeCustomMultiplier,
  onConvertPrices,
  onResetPricesToDefault,
  onNotify,
}: Step4Props) {
  const watermarkInputRef = useRef<HTMLInputElement>(null);
  const [showPreviewSamples, setShowPreviewSamples] = useState(false);

  const effectiveMultiplier =
    Number(customMultiplier) > 0
      ? Number(customMultiplier)
      : calculateConversionMultiplier(currentSavedCurrency || 'د.ع', selectedCurrencyCode || 'IQD');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {/* 1. Unified Security Watermark (Single Control Center — Zero Duplication) */}
      <DesignerCard
        title="العلامة المائية للأمان والتوثيق"
        subtitle="مكان واحد موحد للتحكم بالعلامة المائية وسط الورقة (شعار متجهي، صورة مرفوعة، أو نص)"
        badge={state.enableWatermark ? 'مفعّلة' : 'معطّلة'}
        accent={state.enableWatermark ? '#10b981' : undefined}
        icon={<ShieldCheck size={17} />}
        keywords="العلامة المائية watermark شعار متجهي صورة نص شفافية زاوية الميلان حجم لون أمان توثيق"
        searchQuery={searchQuery}
      >
        <ToggleRow
          label="تفعيل العلامة المائية وسط التقرير"
          description="تظهر بشكل شفاف خلف جدول النتائج لمنع التزوير"
          checked={state.enableWatermark}
          accentColor="#10b981"
          onChange={(checked) => {
            if (checked && state.watermarkType === 'IMAGE') {
              update({
                enableWatermark: true,
                ...(!state.watermarkImage && state.logoUrl
                  ? {
                      watermarkImage: state.logoUrl,
                      ...(state.watermarkAngle === -30 ? { watermarkAngle: 0 } : {}),
                    }
                  : {}),
                ...(state.watermarkOpacity <= 0.08 ? { watermarkOpacity: 0.14 } : {}),
              });
            } else {
              update({ enableWatermark: checked });
            }
          }}
        />

        {state.enableWatermark && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '11px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
              <SegmentedOption
                active={state.watermarkType === 'EMBLEM'}
                title="⚛️ شعار متجهي"
                onClick={() =>
                  update({
                    watermarkType: 'EMBLEM',
                    enableWatermark: true,
                    ...(state.watermarkOpacity <= 0.05 ? { watermarkOpacity: 0.1 } : {}),
                  })
                }
              />
              <SegmentedOption
                active={state.watermarkType === 'IMAGE'}
                title="🖼️ صورة / شعار"
                onClick={() =>
                  update({
                    watermarkType: 'IMAGE',
                    enableWatermark: true,
                    ...(!state.watermarkImage && state.logoUrl
                      ? {
                          watermarkImage: state.logoUrl,
                          ...(state.watermarkAngle === -30 ? { watermarkAngle: 0 } : {}),
                        }
                      : {}),
                    ...(state.watermarkOpacity <= 0.08 ? { watermarkOpacity: 0.14 } : {}),
                  })
                }
              />
              <SegmentedOption
                active={state.watermarkType === 'TEXT'}
                title="🔤 نص (كلام)"
                onClick={() => update({ watermarkType: 'TEXT', enableWatermark: true })}
              />
            </div>

            {state.watermarkType === 'TEXT' && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '8px', alignItems: 'end' }}>
                <div>
                  <label className="input-label" style={{ fontSize: '11px' }}>
                    نص العلامة المائية:
                  </label>
                  <input
                    type="text"
                    className="input-control"
                    value={state.watermarkText}
                    onChange={(e) => update({ watermarkText: e.target.value }, { coalesceKey: 'wm-text' })}
                    placeholder={state.labName || 'ORIGINAL REPORT'}
                    style={{ height: '34px', fontSize: '12px' }}
                  />
                </div>
                <div>
                  <label className="input-label" style={{ fontSize: '11px' }}>
                    اللون:
                  </label>
                  <input
                    type="color"
                    value={state.watermarkColor}
                    onChange={(e) => update({ watermarkColor: e.target.value }, { coalesceKey: 'wm-color' })}
                    style={{ width: '40px', height: '34px', borderRadius: '7px', border: '1px solid var(--border-color)', cursor: 'pointer', background: 'transparent' }}
                  />
                </div>
              </div>
            )}

            {state.watermarkType === 'IMAGE' && (
              <div
                style={{
                  background: 'var(--bg-input-deep)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '10px',
                  padding: '10px 12px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  flexWrap: 'wrap',
                }}
              >
                {state.watermarkImage || state.logoUrl ? (
                  <div
                    style={{
                      position: 'relative',
                      width: '56px',
                      height: '56px',
                      border: '1px solid var(--border-color)',
                      borderRadius: '8px',
                      padding: '4px',
                      background: '#ffffff',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <img
                      src={state.watermarkImage || state.logoUrl}
                      alt="Watermark"
                      style={{
                        maxWidth: '100%',
                        maxHeight: '100%',
                        objectFit: 'contain',
                        opacity: Math.min(1, Math.max(0.35, state.watermarkOpacity * 2.5)),
                      }}
                    />
                    {state.watermarkImage && (
                      <button
                        type="button"
                        onClick={() => {
                          update({ watermarkImage: '' });
                          onNotify('info', 'تم حذف صورة العلامة المائية المخصصة');
                        }}
                        title="حذف صورة العلامة المائية"
                        style={{
                          position: 'absolute',
                          top: '-6px',
                          right: '-6px',
                          background: '#ef4444',
                          color: '#ffffff',
                          border: 'none',
                          borderRadius: '50%',
                          width: '18px',
                          height: '18px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer',
                        }}
                      >
                        <X size={11} />
                      </button>
                    )}
                  </div>
                ) : (
                  <div
                    style={{
                      width: '56px',
                      height: '56px',
                      border: '1px dashed #f59e0b',
                      borderRadius: '8px',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#f59e0b',
                      gap: '2px',
                      flexShrink: 0,
                    }}
                  >
                    <ImageIcon size={20} />
                    <span style={{ fontSize: '8.5px', fontWeight: 800 }}>بلا صورة</span>
                  </div>
                )}

                <div style={{ flex: 1, minWidth: '170px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div style={{ display: 'flex', gap: '7px', flexWrap: 'wrap' }}>
                    <label
                      className="btn-cyan-primary"
                      style={{ padding: '5px 11px', fontSize: '11px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px', fontWeight: 800 }}
                    >
                      <Upload size={13} />
                      <span>{state.watermarkImage ? 'تغيير الصورة' : 'رفع صورة العلامة المائية'}</span>
                      <input
                        ref={watermarkInputRef}
                        type="file"
                        accept="image/*"
                        onChange={onWatermarkLogoUpload}
                        style={{ display: 'none' }}
                      />
                    </label>
                    {state.logoUrl && state.watermarkImage !== state.logoUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          update({
                            watermarkImage: state.logoUrl,
                            watermarkType: 'IMAGE',
                            enableWatermark: true,
                            ...(state.watermarkAngle === -30 ? { watermarkAngle: 0 } : {}),
                            ...(state.watermarkOpacity <= 0.08 ? { watermarkOpacity: 0.14 } : {}),
                          });
                          onNotify('success', 'تم استخدام شعار الترويسة كعلامة مائية وسط الورقة!');
                        }}
                        className="btn-secondary"
                        style={{ padding: '5px 10px', fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                      >
                        <Sparkles size={12} />
                        <span>استخدام شعار الترويسة</span>
                      </button>
                    )}
                  </div>
                  <span style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                    {state.watermarkImage
                      ? 'تُعرض الصورة المختارة وسط الورقة عند المعاينة والطباعة.'
                      : state.logoUrl
                        ? 'سيتم استخدام شعار الترويسة تلقائياً وسط التقرير.'
                        : 'ارفع صورة شعار لتظهر وسط الورقة عند الطباعة.'}
                  </span>
                </div>
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '8px' }}>
              <DesignerRange
                label="درجة الشفافية"
                value={state.watermarkOpacity}
                displayValue={`${Math.round(state.watermarkOpacity * 100)}%`}
                min={0.03}
                max={0.45}
                step={0.01}
                onChange={(v) => update({ watermarkOpacity: v }, { coalesceKey: 'wm-opacity' })}
              />
              <DesignerRange
                label={state.watermarkType === 'IMAGE' ? 'حجم الشعار' : 'حجم العلامة'}
                value={state.watermarkSize}
                displayValue={
                  state.watermarkType === 'IMAGE'
                    ? `${Math.round(state.watermarkSize * 4.8)}px`
                    : `${state.watermarkSize}px`
                }
                min={24}
                max={110}
                onChange={(v) => update({ watermarkSize: v }, { coalesceKey: 'wm-size' })}
              />
              <DesignerRange
                label="زاوية الميلان"
                value={state.watermarkAngle}
                displayValue={`${state.watermarkAngle}°`}
                min={-90}
                max={90}
                step={5}
                extra={
                  state.watermarkAngle !== 0 ? (
                    <button
                      type="button"
                      onClick={() => update({ watermarkAngle: 0 })}
                      className="btn-secondary"
                      style={{ padding: '1px 6px', fontSize: '9.5px' }}
                    >
                      0° مستقيم
                    </button>
                  ) : null
                }
                onChange={(v) => update({ watermarkAngle: v }, { coalesceKey: 'wm-angle' })}
              />
            </div>
          </div>
        )}
      </DesignerCard>

      {/* 2. QR Code & Code-128 Barcode */}
      <DesignerCard
        title="التحقق الإلكتروني (QR) والباركود الخطي"
        subtitle="إظهار كود QR للتحقق أو الواتساب وباركود رقم العينة الخطي (Code-128)"
        icon={<QrCode size={17} />}
        keywords="باركود QR التحقق الإلكتروني أوفلاين واتساب رابط شبكة Code-128 رقم العينة barcodePosition qrCodeMode"
        searchQuery={searchQuery}
      >
        <ToggleRow
          label="باركود التحقق الإلكتروني (QR Code)"
          description="يتيح للمريض أو الطبيب مسح الكود للتحقق من التقرير"
          checked={state.enableQrCode}
          onChange={(checked) => update({ enableQrCode: checked })}
        />

        {state.enableQrCode && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px 12px', borderRadius: '10px', background: 'var(--bg-input-deep)', border: '1px solid var(--border-color)' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '6px' }}>
              <SegmentedOption
                active={state.qrCodePosition === 'HEADER'}
                title="في الترويسة (Header)"
                onClick={() => update({ qrCodePosition: 'HEADER' })}
              />
              <SegmentedOption
                active={state.qrCodePosition === 'FOOTER'}
                title="في التذييل (Footer)"
                onClick={() => update({ qrCodePosition: 'FOOTER' })}
              />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '6px' }}>
              <SegmentedOption
                active={state.qrCodeMode === 'OFFLINE_CARD'}
                title="بطاقة النتائج أوفلاين"
                description="يعمل خارج الشبكة"
                onClick={() => update({ qrCodeMode: 'OFFLINE_CARD' })}
              />
              <SegmentedOption
                active={state.qrCodeMode === 'WHATSAPP_LINK'}
                title="رسالة تحقق واتساب"
                description="يربط برقم واتساب المختبر"
                onClick={() => update({ qrCodeMode: 'WHATSAPP_LINK' })}
              />
              <SegmentedOption
                active={state.qrCodeMode === 'VERIFY_URL'}
                title="رابط الشبكة المحلي"
                description="رابط URL على الشبكة"
                onClick={() => update({ qrCodeMode: 'VERIFY_URL' })}
              />
            </div>
          </div>
        )}

        <ToggleRow
          label="باركود رقم العينة الخطي (Code-128)"
          description="باركود خطي سريع للمسح الضوئي لرقم العينة"
          checked={state.showBarcode}
          onChange={(checked) => update({ showBarcode: checked })}
        />

        {state.showBarcode && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
            {([
              ['HEADER', 'في الهيدر العلوي'],
              ['PATIENT_BOX', 'مع بيانات المريض'],
              ['FOOTER', 'في التذييل السفلي'],
            ] as const).map(([pos, label]) => (
              <SegmentedOption
                key={pos}
                active={state.barcodePosition === pos}
                title={label}
                onClick={() => update({ barcodePosition: pos })}
              />
            ))}
          </div>
        )}
      </DesignerCard>

      {/* 3. Clinical & Diagnostic Report Options (Unified from /settings header!) */}
      <DesignerCard
        title="خيارات التقارير السريرية والتشخيصية"
        subtitle="إعدادات النتيجة السابقة، التقارير التشخيصية التلقائية (CBC و S.F.A)، وقالب السائل المنوي"
        icon={<Microscope size={17} />}
        accent="#0f766e"
        keywords="النتيجة السابقة التقرير التشخيصي CBC السائل المنوي SFA صفحتان ثلاث صفحات رسوم تشريحية showPreviousResults enableCbcDiagnosticReport enableSfaDiagnosticReport sfaReportTemplate"
        searchQuery={searchQuery}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <ToggleRow
            label="إظهار النتيجة السابقة افتراضياً في التقرير (Previous)"
            description="يعرض عمود المقارنة بالنتيجة السابقة للمريض تلقائياً عند الطباعة"
            checked={state.showPreviousResults}
            accentColor="#0284c7"
            onChange={(checked) => {
              update({ showPreviousResults: checked });
              onNotify(
                'info',
                checked
                  ? 'تم تفعيل إظهار النتيجة السابقة في المسودة — اضغط «حفظ واعتماد» لتثبيته'
                  : 'تم إخفاء النتيجة السابقة في المسودة — اضغط «حفظ واعتماد» لتثبيته'
              );
            }}
          />

          <ToggleRow
            label="التقرير التشخيصي التلقائي لصورة الدم (CBC)"
            description="إظهار التفسير التشخيصي الإنجليزي التلقائي أسفل تقرير CBC"
            checked={state.enableCbcDiagnosticReport}
            accentColor="#dc2626"
            onChange={(checked) => {
              update({ enableCbcDiagnosticReport: checked });
              onNotify(
                'info',
                checked
                  ? 'تم تفعيل التقرير التشخيصي لـ CBC في المسودة — اضغط «حفظ واعتماد» لتثبيته'
                  : 'تم إيقاف التقرير التشخيصي لـ CBC في المسودة — اضغط «حفظ واعتماد» لتثبيته'
              );
            }}
          />

          <ToggleRow
            label="التقرير التشخيصي التلقائي للسائل المنوي (S.F.A)"
            description="إظهار التفسير التشخيصي الإنجليزي التلقائي في نتيجة السائل المنوي"
            checked={state.enableSfaDiagnosticReport}
            accentColor="#0f766e"
            onChange={(checked) => {
              update({ enableSfaDiagnosticReport: checked });
              onNotify(
                'info',
                checked
                  ? 'تم تفعيل التقرير التشخيصي لـ S.F.A في المسودة — اضغط «حفظ واعتماد» لتثبيته'
                  : 'تم إيقاف التقرير التشخيصي لـ S.F.A في المسودة — اضغط «حفظ واعتماد» لتثبيته'
              );
            }}
          />
        </div>

        <div>
          <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
            قالب تقرير السائل المنوي (S.F.A Report Template):
          </span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '7px' }}>
            <SegmentedOption
              active={state.sfaReportTemplate === 'ADVANCED_3PAGE'}
              title="📊 المتقدم (3 صفحات + رسوم)"
              description="تقرير حديث شامل مع الرسوم التشريحية التوضيحية"
              onClick={() => {
                update({ sfaReportTemplate: 'ADVANCED_3PAGE' });
                onNotify('info', 'تم اختيار قالب السائل المنوي المتقدم (3 صفحات) في المسودة — اضغط «حفظ واعتماد» لتثبيته');
              }}
            />
            <SegmentedOption
              active={state.sfaReportTemplate === 'CLASSIC_2PAGE'}
              title="📄 السابق الكلاسيكي (صفحتان)"
              description="القالب الكلاسيكي المدمج في صفحتين"
              onClick={() => {
                update({ sfaReportTemplate: 'CLASSIC_2PAGE' });
                onNotify('info', 'تم اختيار قالب السائل المنوي الكلاسيكي (صفحتان) في المسودة — اضغط «حفظ واعتماد» لتثبيته');
              }}
            />
          </div>
        </div>
      </DesignerCard>

      {/* 4. CBC Analyzer Formats (6 Certified Layouts with Patient History Strip) */}
      <DesignerCard
        title="فورمات وتصاميم صورة الدم الشامل (CBC)"
        subtitle="اختر التصميم السريري الموحّد المتناغم أو تصميم جهاز الدم في مختبرك (صفحة A4 واحدة مع المنحنيات وسجل الزيارات السابقة)"
        badge="6 تصاميم معتمدة"
        accent="#e11d48"
        icon={<Microscope size={17} />}
        keywords="صورة الدم CBC التصميم السريري الموحد CLINICAL_UNIFIED السجل السابق Swelab سوي لاب Mindray ميندراي Sysmex سيسمكس Classic 5-Part جهاز الدم منحنيات دايكرام histogram"
        searchQuery={searchQuery}
      >
        <ToggleRow
          label="إظهار دايكرام (منحنيات) صورة الدم عند الإدخال اليدوي"
          description="عند التفعيل تُرسم منحنيات توضيحية (WBC / RBC / PLT) متكيّفة مع نتائج المريض في حال عدم وجود منحنيات قادمة من جهاز التحليل. وعند الإيقاف تظهر المنحنيات الحقيقية من الجهاز فقط."
          checked={state.showManualCbcHistograms}
          accentColor="#e11d48"
          onChange={(checked) => {
            update({ showManualCbcHistograms: checked });
            onNotify(
              'info',
              checked
                ? 'تم تفعيل منحنيات صورة الدم للإدخال اليدوي في المسودة — اضغط «حفظ واعتماد» لتثبيته'
                : 'تم إيقاف المنحنيات التوضيحية في المسودة — اضغط «حفظ واعتماد» لتثبيته',
              'منحنيات صورة الدم'
            );
          }}
        />

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={onPreviewCbcLive}
            className="btn-secondary"
            style={{ padding: '6px 12px', fontSize: '11.5px', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '5px' }}
          >
            <Eye size={13} />
            <span>معاينة CBC حية في الورقة</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenCbcTestPrint(state.cbcLayoutTemplate)}
            className="btn-cyan-primary"
            style={{ padding: '6px 13px', fontSize: '11.5px', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '5px', border: 'none', borderRadius: '8px', cursor: 'pointer' }}
          >
            <Printer size={13} />
            <span>طباعة تجريبية لتصميم CBC المختار</span>
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(225px, 1fr))', gap: '9px' }}>
          {CBC_LAYOUT_TEMPLATES_LIST.map((tpl) => {
            const isSelected = state.cbcLayoutTemplate === tpl.id;
            return (
              <div
                key={tpl.id}
                onClick={() => {
                  update({ cbcLayoutTemplate: tpl.id });
                  onNotify('info', `تم اختيار تصميم CBC (${tpl.nameAr}) في المسودة — اضغط «حفظ واعتماد» لتثبيته`, 'قالب فحص الدم');
                }}
                style={{
                  padding: '10px 12px',
                  borderRadius: '10px',
                  border: isSelected ? `2px solid ${tpl.accentColor}` : '1px solid var(--border-color)',
                  background: isSelected ? 'var(--accent-cyan-subtle)' : 'var(--bg-input-deep)',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '5px',
                  transition: 'all 0.14s ease',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                  <span
                    style={{
                      fontSize: '9.5px',
                      fontWeight: 800,
                      padding: '2px 7px',
                      borderRadius: '999px',
                      background: tpl.accentColor,
                      color: '#ffffff',
                    }}
                  >
                    {tpl.badge}
                  </span>
                  {isSelected && <CheckCircle2 size={15} color="var(--accent-cyan)" />}
                </div>
                <strong style={{ fontSize: '11.5px', color: isSelected ? 'var(--accent-cyan)' : 'var(--text-main)' }}>
                  {tpl.nameAr}
                </strong>
                <span style={{ fontSize: '10px', color: 'var(--text-muted)', lineHeight: 1.4 }}>{tpl.descriptionAr}</span>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginTop: 'auto',
                    paddingTop: '5px',
                    borderTop: '1px dashed var(--border-color)',
                  }}
                >
                  <span style={{ fontSize: '9.5px', fontFamily: 'monospace', color: 'var(--text-muted)' }} dir="ltr">
                    {tpl.id}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenCbcTestPrint(tpl.id);
                    }}
                    style={{
                      fontSize: '10.5px',
                      fontWeight: 800,
                      color: 'var(--accent-cyan)',
                      background: 'transparent',
                      border: 'none',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: 0,
                    }}
                  >
                    <Printer size={12} />
                    <span>طباعة تجريبية</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </DesignerCard>

      {/* 5. All 8 Master Visibility Switches */}
      <DesignerCard
        title="مفاتيح إظهار وإخفاء عناصر التقرير (8 عناصر)"
        subtitle="تحكم مركزي سريع في إظهار أو إخفاء أي عنصر رئيسي من عناصر الفورمة"
        icon={<Layers size={17} />}
        keywords="مفاتيح إظهار إخفاء اسم المختبر الوصف الفرعي بيانات التواصل الطبيب المشرف صندوق المريض إطار الورقة تذييل التوقيع 8 switches showLabName showLabSubtitle showContactInfo showDoctorInfo showPatientBox showReportBorder showFooter showFooterSignature"
        searchQuery={searchQuery}
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(205px, 1fr))', gap: '8px' }}>
          <ToggleRow
            label="اسم المختبر الرسمي"
            description="الاسم الرئيسي في الترويسة"
            checked={state.showLabName}
            onChange={(v) => update({ showLabName: v })}
          />
          <ToggleRow
            label="الوصف الفرعي للمختبر"
            description="العبارة التعريفية أسفل الاسم"
            checked={state.showLabSubtitle}
            onChange={(v) => update({ showLabSubtitle: v })}
          />
          <ToggleRow
            label="بيانات التواصل والعنوان"
            description="العنوان الجغرافي والهاتف"
            checked={state.showContactInfo}
            onChange={(v) => update({ showContactInfo: v })}
          />
          <ToggleRow
            label="بيانات الطبيب / المشرف"
            description="اسم الطبيب واختصاصه وترخيصه"
            checked={state.showDoctorInfo}
            onChange={(v) => update({ showDoctorInfo: v })}
          />
          <ToggleRow
            label="صندوق معلومات المريض"
            description="الاسم، العمر، الجنس، رقم العينة"
            checked={state.showPatientBox}
            onChange={(v) => update({ showPatientBox: v })}
          />
          <ToggleRow
            label="إطار ورقة التقرير الخارجية"
            description="برواز أنيق يحيط بالورقة"
            checked={state.showReportBorder}
            onChange={(v) => update({ showReportBorder: v })}
          />
          <ToggleRow
            label="تذييل التقرير الرسمي"
            description="عبارة الاعتماد القانوني"
            checked={state.showFooter}
            onChange={(v) => update(buildShowFooterTogglePatch(v, state.reportFooter))}
          />
          <ToggleRow
            label="توقيع وتفويض المختبر"
            description="ختم وتفويض الطبيب السريري"
            checked={state.showFooterSignature}
            onChange={(v) => update({ showFooterSignature: v })}
          />
        </div>
      </DesignerCard>

      {/* 6. Currency & Catalog Pricing Engine */}
      <DesignerCard
        title="العملة وتحويل أسعار الكتالوج"
        subtitle="تحديد رمز العملة المعتمدة مع إمكانية تحويل كافة أسعار الفحوصات والباقات بضغطة زر"
        badge={`العملة: ${state.currency || 'د.ع'}`}
        accent="#059669"
        icon={<DollarSign size={17} />}
        keywords="العملة الدينار العراقي الدولار الريال تسعير الكتالوج تحويل الأسعار currency IQD USD عملة دينار دولار ريال جنيه درهم معامل التحويل استعادة أسعار الكتالوج"
        searchQuery={searchQuery}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(125px, 1fr))', gap: '6px' }}>
            {SUPPORTED_CURRENCIES.map((curr) => {
              const isSelected = selectedCurrencyCode === curr.code;
              return (
                <button
                  key={curr.code}
                  type="button"
                  onClick={() => onSelectCurrency(curr.code)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '6px 8px',
                    borderRadius: '7px',
                    border: isSelected ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                    background: isSelected ? 'var(--accent-cyan-subtle)' : 'var(--bg-card)',
                    color: isSelected ? 'var(--accent-cyan)' : 'var(--text-main)',
                    cursor: 'pointer',
                    fontSize: '11px',
                    textAlign: 'right',
                  }}
                >
                  <span style={{ fontSize: '14px' }}>{curr.flag}</span>
                  <span style={{ fontWeight: isSelected ? 800 : 600 }}>{curr.nameAr}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => onSelectCurrency('CUSTOM')}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 8px',
                borderRadius: '7px',
                border: isCustomCurrency ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                background: isCustomCurrency ? 'var(--accent-cyan-subtle)' : 'var(--bg-card)',
                color: isCustomCurrency ? 'var(--accent-cyan)' : 'var(--text-main)',
                cursor: 'pointer',
                fontSize: '11px',
                fontWeight: isCustomCurrency ? 800 : 600,
              }}
            >
              <span>⚙️</span>
              <span>عملة مخصصة</span>
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '8px' }}>
            <div>
              <label className="input-label" style={{ fontSize: '11px' }}>
                رمز العملة الظاهر بالوصولات:
              </label>
              <input
                type="text"
                className="input-control"
                value={state.currency}
                onChange={(e) => update({ currency: e.target.value }, { coalesceKey: 'currency' })}
                placeholder="د.ع"
                style={{ height: '33px', fontSize: '12px' }}
              />
            </div>
            <div>
              <label className="input-label" style={{ fontSize: '11px' }}>
                معامل تحويل الأسعار (اختياري):
              </label>
              <input
                type="number"
                step="any"
                dir="ltr"
                className="input-control"
                value={customMultiplier}
                onChange={(e) => onChangeCustomMultiplier(e.target.value)}
                placeholder="1"
                style={{ height: '33px', fontSize: '12px', textAlign: 'left' }}
              />
            </div>
          </div>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              onClick={onConvertPrices}
              disabled={convertingPrices || !state.currency.trim()}
              className="btn-cyan-primary"
              style={{
                padding: '7px 14px',
                fontSize: '11.5px',
                fontWeight: 800,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                border: 'none',
                borderRadius: '8px',
                cursor: 'pointer',
              }}
            >
              <Zap size={14} />
              <span>{convertingPrices ? 'جاري التحويل...' : `تحويل أسعار الكتالوج إلى (${state.currency})`}</span>
            </button>

            <button
              type="button"
              onClick={onResetPricesToDefault}
              disabled={resettingPrices}
              className="btn-secondary"
              style={{
                padding: '7px 12px',
                fontSize: '11px',
                color: 'var(--accent-amber)',
                borderColor: 'rgba(245, 158, 11, 0.4)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <RotateCcw size={13} />
              <span>{resettingPrices ? 'جاري الاستعادة...' : 'استعادة الدينار العراقي (د.ع)'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowPreviewSamples((v) => !v)}
              className="btn-secondary"
              style={{ padding: '7px 10px', fontSize: '11px' }}
            >
              {showPreviewSamples ? 'إخفاء أمثلة التحويل' : 'معاينة أمثلة التحويل'}
            </button>
          </div>

          {showPreviewSamples && (
            <div
              style={{
                padding: '8px 10px',
                borderRadius: '8px',
                background: 'var(--bg-card)',
                border: '1px solid var(--border-color)',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
                gap: '6px',
                fontSize: '11px',
              }}
            >
              {getSamplePriceConversions(
                currentSavedCurrency || 'د.ع',
                state.currency || 'د.ع',
                effectiveMultiplier
              ).map((sample) => (
                <div key={sample.code} style={{ display: 'flex', justifyContent: 'space-between', gap: '6px' }}>
                  <span style={{ color: 'var(--text-muted)' }}>{sample.name}:</span>
                  <strong style={{ color: 'var(--text-main)' }}>
                    {sample.newPrice} {state.currency}
                  </strong>
                </div>
              ))}
            </div>
          )}

          {conversionSuccessMsg && (
            <div
              style={{
                padding: '7px 10px',
                background: 'rgba(16, 185, 129, 0.14)',
                border: '1px solid #10b981',
                borderRadius: '7px',
                fontSize: '11px',
                fontWeight: 700,
                color: '#059669',
              }}
            >
              ✓ {conversionSuccessMsg}
            </div>
          )}
        </div>
      </DesignerCard>
    </div>
  );
}
