'use client';

import React, { useRef } from 'react';
import {
  Building2,
  Camera,
  Image as ImageIcon,
  MoveDown,
  MoveUp,
  Phone,
  Plus,
  QrCode,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import AdaptiveEmblemPicker from './AdaptiveEmblemPicker';
import type { DesignerSnapshot } from './designerState';
import {
  DesignerCard,
  DesignerDisclosure,
  DesignerRange,
  SegmentedOption,
  ToggleRow,
  type UpdateDesignFn,
} from './DesignerPrimitives';

interface Step2Props {
  state: DesignerSnapshot;
  update: UpdateDesignFn;
  searchQuery: string;
  onLogoUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onRemoveLogoWhiteBg: () => void;
  isCameraOpen: boolean;
  videoRef: React.RefObject<HTMLVideoElement>;
  onStartCamera: () => void;
  onCapturePhoto: () => void;
  onStopCamera: () => void;
  onNotify: (type: 'success' | 'info' | 'warning' | 'error', msg: string, title?: string) => void;
}

export default function Step2LabIdentityLogo({
  state,
  update,
  searchQuery,
  onLogoUpload,
  onRemoveLogoWhiteBg,
  isCameraOpen,
  videoRef,
  onStartCamera,
  onCapturePhoto,
  onStopCamera,
  onNotify,
}: Step2Props) {
  const logoFileInputRef = useRef<HTMLInputElement>(null);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {/* 1. Core Lab Identity */}
      <DesignerCard
        title="هوية واسم المختبر والترخيص"
        subtitle="الاسم العربي والإنجليزي، العبارة التعريفية، ورقم الترخيص الوزاري"
        icon={<Building2 size={17} />}
        keywords="اسم المختبر الرسمي الاسم الإنجليزي وصف فرعي عبارة القيم ترخيص وزاري اعتماد ISO شارة labName labNameEn labSubtitle tagline license accreditation"
        searchQuery={searchQuery}
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '10px' }}>
          <div>
            <label className="input-label" style={{ fontSize: '11.5px', fontWeight: 700 }}>
              اسم المختبر الرسمي *
            </label>
            <input
              type="text"
              className="input-control"
              value={state.labName}
              onChange={(e) => update({ labName: e.target.value }, { coalesceKey: 'labName' })}
              placeholder="مثال: مختبر سنا البرق التخصصي"
              style={{ height: '35px', fontSize: '12px' }}
            />
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
              <label className="input-label" style={{ fontSize: '11.5px', fontWeight: 700, margin: 0 }}>
                الاسم الإنجليزي (English Name)
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '10.5px', color: 'var(--text-muted)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={state.showLabNameEn}
                  onChange={(e) => update({ showLabNameEn: e.target.checked })}
                />
                <span>إظهار</span>
              </label>
            </div>
            <input
              type="text"
              dir="ltr"
              className="input-control"
              value={state.labNameEn}
              onChange={(e) => update({ labNameEn: e.target.value }, { coalesceKey: 'labNameEn' })}
              placeholder="e.g. SANA ALBARQ LAB"
              style={{ height: '35px', fontSize: '12px', textAlign: 'left' }}
            />
          </div>

          <div>
            <label className="input-label" style={{ fontSize: '11.5px', fontWeight: 700 }}>
              الوصف الفرعي (Subtitle)
            </label>
            <input
              type="text"
              className="input-control"
              value={state.labSubtitle}
              onChange={(e) => update({ labSubtitle: e.target.value }, { coalesceKey: 'labSubtitle' })}
              placeholder="للتحليلات المرضية والهرمونات"
              style={{ height: '35px', fontSize: '12px' }}
            />
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
              <label className="input-label" style={{ fontSize: '11.5px', fontWeight: 700, margin: 0 }}>
                عبارة القيم (Tagline)
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '10.5px', color: 'var(--text-muted)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={state.showTagline}
                  onChange={(e) => update({ showTagline: e.target.checked })}
                />
                <span>إظهار</span>
              </label>
            </div>
            <input
              type="text"
              className="input-control"
              value={state.labTagline}
              onChange={(e) => update({ labTagline: e.target.value }, { coalesceKey: 'labTagline' })}
              placeholder="مثال: دقة .. ثقة .. سرعة"
              style={{ height: '35px', fontSize: '12px' }}
            />
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
              <label className="input-label" style={{ fontSize: '11.5px', fontWeight: 700, margin: 0 }}>
                رقم الترخيص الوزاري (MOH License)
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '10.5px', color: 'var(--text-muted)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={state.showLabLicense}
                  onChange={(e) => update({ showLabLicense: e.target.checked })}
                />
                <span>إظهار</span>
              </label>
            </div>
            <input
              type="text"
              className="input-control"
              value={state.labLicense}
              onChange={(e) => update({ labLicense: e.target.value }, { coalesceKey: 'labLicense' })}
              placeholder="رقم إجازة وزارة الصحة (اختياري)"
              style={{ height: '35px', fontSize: '12px' }}
            />
          </div>

          <div>
            <label className="input-label" style={{ fontSize: '11.5px', fontWeight: 700 }}>
              شارة الاعتماد والجودة (Accreditation Badge)
            </label>
            <input
              type="text"
              className="input-control"
              value={state.accreditationBadge}
              onChange={(e) => update({ accreditationBadge: e.target.value }, { coalesceKey: 'accreditationBadge' })}
              placeholder="ISO 15189 Certified Lab"
              style={{ height: '35px', fontSize: '12px' }}
            />
          </div>
        </div>

        <DesignerDisclosure
          title="تنسيق اسم المختبر في الترويسة (الحجم، المحاذاة، النمط، اللون)"
          keywords="حجم خط اسم المختبر محاذاة الاسم نمط وتأطير لون اسم المختبر labNameFontSize labNameAlignment labNameStyle labNameColor"
          searchQuery={searchQuery}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
            <DesignerRange
              label="حجم خط اسم المختبر"
              value={state.labNameFontSize}
              unit="px"
              min={16}
              max={32}
              onChange={(v) => update({ labNameFontSize: v }, { coalesceKey: 'labNameFontSize' })}
            />

            <div
              style={{
                background: 'var(--bg-card)',
                border: '1px solid var(--border-color)',
                borderRadius: '9px',
                padding: '9px 11px',
              }}
            >
              <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-main)', display: 'block', marginBottom: '6px' }}>
                لون اسم المختبر
              </span>
              <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                <input
                  type="color"
                  value={state.labNameColor}
                  onChange={(e) => update({ labNameColor: e.target.value, printColorMode: 'COLOR' }, { coalesceKey: 'labNameColor' })}
                  style={{ width: '34px', height: '30px', borderRadius: '6px', border: '1px solid var(--border-color)', cursor: 'pointer', background: 'transparent' }}
                />
                <input
                  type="text"
                  dir="ltr"
                  value={state.labNameColor}
                  onChange={(e) => update({ labNameColor: e.target.value, printColorMode: 'COLOR' }, { coalesceKey: 'labNameColor' })}
                  className="input-control"
                  style={{ height: '30px', fontSize: '11px', textAlign: 'center', fontWeight: 800, flex: 1 }}
                />
              </div>
            </div>
          </div>

          <div>
            <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
              محاذاة الاسم في الترويسة:
            </span>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
              {([
                ['RIGHT', 'يمين'],
                ['CENTER', 'وسط'],
                ['LEFT', 'يسار'],
              ] as const).map(([pos, label]) => (
                <SegmentedOption
                  key={pos}
                  active={state.labNameAlignment === pos}
                  title={label}
                  onClick={() => update({ labNameAlignment: pos })}
                />
              ))}
            </div>
          </div>

          <div>
            <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
              نمط وتأطير الاسم:
            </span>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '6px' }}>
              {([
                ['DEFAULT', 'كلاسيكي'],
                ['BOLD', 'عريض بارز'],
                ['MODERN_BADGE', 'شارة حديثة'],
                ['ELEGANT_BORDER', 'إطار رسمي'],
              ] as const).map(([id, title]) => (
                <SegmentedOption
                  key={id}
                  active={state.labNameStyle === id}
                  title={title}
                  onClick={() => {
                    update({
                      labNameStyle: id,
                      showLabName: true,
                      ...(state.headerMode === 'PREPRINTED' ? { headerMode: 'DIGITAL' } : {}),
                      ...(state.letterheadMode === 'PREPRINTED' ? { letterheadMode: 'DIGITAL_BACKGROUND' } : {}),
                    });
                    onNotify('success', `تم تطبيق نمط وتأطير الاسم: ${title}`, 'تحديث اسم المختبر');
                  }}
                />
              ))}
            </div>
          </div>
        </DesignerDisclosure>
      </DesignerCard>

      {/* 2. Unified Logo & Emblem Studio (Zero Duplication, 100% Features Kept) */}
      <DesignerCard
        title="استوديو الشعار والزخرفة"
        subtitle="ارفع شعارك أو التقطه بالكاميرا، أو اختر من 20 شعاراً متجهياً مع معايرة المقاس والموضع بالمليمتر"
        icon={<Sparkles size={17} />}
        keywords="شعار المختبر رفع صورة التقاط بالكاميرا إزالة الخلفية البيضاء مكتبة الشعارات متجهي مونوغرام إطار زخرفة الهيدر رسوم الحواف logo camera emblem motif"
        searchQuery={searchQuery}
      >
        {/* Upload & Webcam Bar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
            padding: '10px 12px',
            borderRadius: '10px',
            background: 'var(--bg-input-deep)',
            border: '1px solid var(--border-color)',
            flexWrap: 'wrap',
          }}
        >
          {state.logoUrl ? (
            <div
              style={{
                position: 'relative',
                width: '62px',
                height: '62px',
                border: '1px solid var(--border-color)',
                borderRadius: '9px',
                padding: '4px',
                background: '#ffffff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <img src={state.logoUrl} alt="Lab Logo" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
              <button
                type="button"
                onClick={() => update({ logoUrl: '', logoSource: 'library' })}
                title="حذف الشعار المرفوع"
                style={{
                  position: 'absolute',
                  top: '-7px',
                  right: '-7px',
                  background: '#ef4444',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: '50%',
                  width: '20px',
                  height: '20px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                }}
              >
                <X size={11} />
              </button>
            </div>
          ) : (
            <div
              style={{
                width: '62px',
                height: '62px',
                border: '1px dashed var(--border-color)',
                borderRadius: '9px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--text-muted)',
                flexShrink: 0,
              }}
            >
              <ImageIcon size={24} />
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: 1, minWidth: '180px' }}>
            <div style={{ display: 'flex', gap: '7px', flexWrap: 'wrap' }}>
              <label
                className="btn-secondary"
                style={{ padding: '6px 12px', fontSize: '11.5px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px', fontWeight: 700 }}
              >
                <Upload size={13} />
                <span>{state.logoUrl ? 'تغيير ملف الشعار' : 'رفع ملف الشعار'}</span>
                <input
                  ref={logoFileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={onLogoUpload}
                  style={{ display: 'none' }}
                />
              </label>

              <button
                type="button"
                onClick={onStartCamera}
                className="btn-secondary"
                style={{ padding: '6px 12px', fontSize: '11.5px', display: 'inline-flex', alignItems: 'center', gap: '5px', fontWeight: 700 }}
              >
                <Camera size={13} />
                <span>التقاط بالكاميرا</span>
              </button>

              {state.logoUrl && (
                <button
                  type="button"
                  onClick={onRemoveLogoWhiteBg}
                  style={{
                    padding: '6px 11px',
                    borderRadius: '8px',
                    border: '1px solid rgba(16,185,129,0.45)',
                    background: 'rgba(16,185,129,0.12)',
                    color: '#059669',
                    fontSize: '11px',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  ✨ إزالة الخلفية البيضاء
                </button>
              )}
            </div>
            <span style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
              يدعم PNG الشفاف وSVG وJPG — يتم ضغط الشعار تلقائياً واستخراج ألوان هويتك منه.
            </span>
          </div>
        </div>

        {/* Webcam Capture Box */}
        {isCameraOpen && (
          <div style={{ background: '#0f172a', borderRadius: '10px', padding: '10px', textAlign: 'center' }}>
            <video ref={videoRef} style={{ width: '100%', maxHeight: '220px', objectFit: 'cover', borderRadius: '7px' }} />
            <div style={{ display: 'flex', justifyContent: 'center', gap: '8px', marginTop: '8px' }}>
              <button type="button" onClick={onCapturePhoto} className="btn-cyan-primary" style={{ padding: '6px 16px', fontSize: '12px' }}>
                التقاط الصورة
              </button>
              <button type="button" onClick={onStopCamera} className="btn-secondary" style={{ padding: '6px 16px', fontSize: '12px' }}>
                إلغاء
              </button>
            </div>
          </div>
        )}

        <AdaptiveEmblemPicker
          primaryColor={state.primaryColor}
          secondaryColor={state.secondaryColor}
          logoSource={state.logoSource}
          emblemId={state.emblemId}
          emblemColorMode={state.emblemColorMode}
          monogramText={state.monogramText}
          logoFrame={state.logoFrame}
          logoUrl={state.logoUrl}
          logoWidthMm={state.logoWidthMm}
          logoAlign={state.logoAlign}
          logoOffsetXMm={state.logoOffsetXMm}
          logoOffsetYMm={state.logoOffsetYMm}
          headerMotif={state.headerMotif}
          motifOpacity={state.motifOpacity}
          onChange={(patch) => update(patch as Partial<DesignerSnapshot>, { coalesceKey: 'logo-emblem-patch' })}
          onRemoveWhiteBg={onRemoveLogoWhiteBg}
        />

        <ToggleRow
          label="إظهار رسوم وزخارف حواف الورقة (Edge Art)"
          description="الزخارف الهندسية والمعمارية حول إطار الصفحة في القوالب الـ 12 الجديدة"
          checked={state.showEdgeArt}
          onChange={(checked) => update({ showEdgeArt: checked })}
        />

        <DesignerDisclosure
          title="رمز الزاوية الكلاسيكي للقوالب السابقة (Legacy Emblem)"
          hint="للقوالب الكلاسيكية الـ 27 فقط"
          keywords="رمز كلاسيكي مجهر أنابيب dna قطرة دم شارة labEmblem emblemPlacement"
          searchQuery={searchQuery}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
            {([
              ['microscope', '🔬 مجهر طبي'],
              ['tubes', '🧪 أنابيب فحص'],
              ['dna', '🧬 حلزون DNA'],
              ['badge', '🏅 شارة اعتماد'],
              ['blood', '🩸 قطرة دم'],
              ['none', 'بدون رمز'],
            ] as const).map(([id, label]) => (
              <SegmentedOption
                key={id}
                active={state.labEmblem === id}
                title={label}
                onClick={() => update({ labEmblem: id })}
              />
            ))}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '6px' }}>
            {([
              ['header_corner', 'في زاوية الترويسة'],
              ['with_logo', 'بجانب الشعار'],
              ['watermark', 'علامة مائية خفيفة'],
              ['both', 'في الزاوية والعلامة المائية'],
            ] as const).map(([id, label]) => (
              <SegmentedOption
                key={id}
                active={state.emblemPlacement === id}
                title={label}
                onClick={() => update({ emblemPlacement: id })}
              />
            ))}
          </div>
        </DesignerDisclosure>

        <DesignerDisclosure
          title="الزخرفة الجانبية المتجهية للورقة (إطار يمين ويسار آمن للطباعة)"
          keywords="زخرفة جانبية اطار حافة يمين يسار كلاسيكي شريط sideOrnamentStyle sideOrnamentColor sideOrnamentWidthPx"
          searchQuery={searchQuery}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(115px, 1fr))', gap: '6px' }}>
            {([
              ['none', 'بدون زخرفة'],
              ['classic_vine', 'زخرفة كلاسيكية'],
              ['geometric_strip', 'شريط هندسي'],
              ['double_rule', 'خطوط مزدوجة'],
              ['clinical_dots', 'نقاط سريرية'],
            ] as const).map(([id, label]) => (
              <SegmentedOption
                key={id}
                active={state.sideOrnamentStyle === id}
                title={label}
                onClick={() => update({ sideOrnamentStyle: id })}
              />
            ))}
          </div>

          {state.sideOrnamentStyle !== 'none' && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px', marginTop: '8px' }}>
              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '9px', padding: '8px 10px' }}>
                <span style={{ fontSize: '11px', fontWeight: 700, display: 'block', marginBottom: '5px' }}>لون الزخرفة الجانبية</span>
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                  <input
                    type="color"
                    value={state.sideOrnamentColor}
                    onChange={(e) => update({ sideOrnamentColor: e.target.value }, { coalesceKey: 'sideOrnamentColor' })}
                    style={{ width: '32px', height: '28px', borderRadius: '6px', border: '1px solid var(--border-color)', cursor: 'pointer' }}
                  />
                  <input
                    type="text"
                    dir="ltr"
                    value={state.sideOrnamentColor}
                    onChange={(e) => update({ sideOrnamentColor: e.target.value }, { coalesceKey: 'sideOrnamentColor' })}
                    className="input-control"
                    style={{ height: '28px', fontSize: '11px', textAlign: 'center', fontWeight: 700, flex: 1 }}
                  />
                </div>
              </div>
              <DesignerRange
                label="عرض الزخرفة الجانبية"
                value={state.sideOrnamentWidthPx}
                unit="px"
                min={10}
                max={28}
                onChange={(v) => update({ sideOrnamentWidthPx: v }, { coalesceKey: 'sideOrnamentWidthPx' })}
              />
            </div>
          )}
        </DesignerDisclosure>
      </DesignerCard>

      {/* 3. Supervisors / Lab Directors */}
      <DesignerCard
        title="الأطباء والمشرفون الفنيون واختصاصاتهم"
        subtitle="يمكنك إضافة أكثر من مشرف وترتيبهم بالأسهم — يُعرضون في الترويسة أو منطقة التوقيع السفلي"
        badge={state.supervisors.length > 1 ? `${state.supervisors.length} مشرفين` : undefined}
        icon={<UserCheck size={17} />}
        keywords="الطبيب المشرف الفني صاحب المختبر الاختصاص العلمي الكادر supervisors doctorName doctorTitle"
        searchQuery={searchQuery}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {state.supervisors.map((sup, idx) => (
            <div
              key={idx}
              style={{
                display: 'grid',
                gridTemplateColumns: state.supervisors.length > 1 ? '1fr 1fr 0.85fr auto' : '1fr 1fr 0.85fr',
                gap: '8px',
                alignItems: 'end',
                padding: '9px 10px',
                borderRadius: '10px',
                background: 'var(--bg-input-deep)',
                border: '1px solid var(--border-color)',
              }}
            >
              <div>
                <label className="input-label" style={{ fontSize: '11px' }}>
                  {state.supervisors.length === 1 ? 'الطبيب أو المشرف الفني *' : `المشرف الفني (${idx + 1})${idx === 0 ? ' *' : ''}`}
                </label>
                <input
                  type="text"
                  className="input-control"
                  value={sup.name}
                  onChange={(e) => {
                    const val = e.target.value;
                    update(
                      (prev) => ({
                        ...prev,
                        supervisors: prev.supervisors.map((item, i) => (i === idx ? { ...item, name: val } : item)),
                      }),
                      { coalesceKey: `sup-name-${idx}` }
                    );
                  }}
                  placeholder="مثال: د. أحمد فاضل"
                  style={{ height: '33px', fontSize: '11.5px' }}
                />
              </div>

              <div>
                <label className="input-label" style={{ fontSize: '11px' }}>
                  {state.supervisors.length === 1 ? 'اللقب والاختصاص العلمي' : `الاختصاص العلمي (${idx + 1})`}
                </label>
                <input
                  type="text"
                  className="input-control"
                  value={sup.title}
                  onChange={(e) => {
                    const val = e.target.value;
                    update(
                      (prev) => ({
                        ...prev,
                        supervisors: prev.supervisors.map((item, i) => (i === idx ? { ...item, title: val } : item)),
                      }),
                      { coalesceKey: `sup-title-${idx}` }
                    );
                  }}
                  placeholder="مثال: استشاري التحليلات المرضية"
                  style={{ height: '33px', fontSize: '11.5px' }}
                />
              </div>

              <div>
                <label className="input-label" style={{ fontSize: '11px' }}>
                  واتساب المشرف (للمراجعة)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  lang="en"
                  className="input-control"
                  value={sup.phone || ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    update(
                      (prev) => ({
                        ...prev,
                        supervisors: prev.supervisors.map((item, i) => (i === idx ? { ...item, phone: val } : item)),
                      }),
                      { coalesceKey: `sup-phone-${idx}` }
                    );
                  }}
                  placeholder="0770xxxxxxx"
                  style={{ height: '33px', fontSize: '11.5px', fontFamily: 'monospace' }}
                />
              </div>

              {state.supervisors.length > 1 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <button
                    type="button"
                    disabled={idx === 0}
                    title="تقديم للأعلى"
                    onClick={() => {
                      if (idx === 0) return;
                      update((prev) => {
                        const next = [...prev.supervisors];
                        [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                        return { ...prev, supervisors: next };
                      });
                    }}
                    className="btn-secondary"
                    style={{ height: '33px', width: '28px', padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', opacity: idx === 0 ? 0.4 : 1 }}
                  >
                    <MoveUp size={12} />
                  </button>
                  <button
                    type="button"
                    disabled={idx === state.supervisors.length - 1}
                    title="تأخير للأسفل"
                    onClick={() => {
                      if (idx === state.supervisors.length - 1) return;
                      update((prev) => {
                        const next = [...prev.supervisors];
                        [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                        return { ...prev, supervisors: next };
                      });
                    }}
                    className="btn-secondary"
                    style={{ height: '33px', width: '28px', padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', opacity: idx === state.supervisors.length - 1 ? 0.4 : 1 }}
                  >
                    <MoveDown size={12} />
                  </button>
                  <button
                    type="button"
                    title="حذف المشرف"
                    onClick={() =>
                      update((prev) => ({
                        ...prev,
                        supervisors: prev.supervisors.length > 1 ? prev.supervisors.filter((_, i) => i !== idx) : prev.supervisors,
                      }))
                    }
                    style={{
                      height: '33px',
                      width: '28px',
                      borderRadius: '7px',
                      border: '1px solid rgba(239, 68, 68, 0.35)',
                      background: 'rgba(239, 68, 68, 0.1)',
                      color: '#ef4444',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>

        <div>
          <button
            type="button"
            onClick={() =>
              update((prev) => ({
                ...prev,
                supervisors: [...prev.supervisors, { name: '', title: '' }],
              }))
            }
            style={{
              height: '32px',
              padding: '0 12px',
              borderRadius: '8px',
              border: '1px solid var(--accent-cyan)',
              background: 'var(--accent-cyan-subtle)',
              color: 'var(--accent-cyan)',
              fontSize: '11.5px',
              fontWeight: 800,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
            }}
          >
            <Plus size={14} />
            <span>إضافة مشرف آخر</span>
          </button>
        </div>

        <DesignerDisclosure
          title="توزيع المشرفَين المتجاورَين وأحجام الأسماء المستقلة (A4 / A5)"
          keywords="مشرفين متجاورين توزيع مرن حجم اسم المشرف الاول الثاني supervisorsLayout side_by_side split_edges two_columns"
          searchQuery={searchQuery}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '6px' }}>
            {([
              ['default', 'الافتراضي (القالب)'],
              ['split_edges', 'يمين ويسار الترويسة'],
              ['side_by_side', 'متجاوران بمرونة'],
              ['two_columns', 'عمودان متساويان'],
              ['stacked', 'رأسي متتابع'],
            ] as const).map(([modeId, label]) => (
              <SegmentedOption
                key={modeId}
                active={state.supervisorsLayout.mode === modeId}
                title={label}
                onClick={() =>
                  update((prev) => ({
                    ...prev,
                    supervisorsLayout: { ...prev.supervisorsLayout, mode: modeId },
                  }))
                }
              />
            ))}
          </div>

          {state.supervisorsLayout.mode !== 'default' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '8px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: '8px' }}>
                <DesignerRange
                  label="حجم اسم المشرف الأول"
                  value={state.supervisorsLayout.primaryNameFontSizePx}
                  unit="px"
                  min={9}
                  max={22}
                  onChange={(v) =>
                    update(
                      (prev) => ({
                        ...prev,
                        supervisorsLayout: { ...prev.supervisorsLayout, primaryNameFontSizePx: v },
                      }),
                      { coalesceKey: 'sup-primary-size' }
                    )
                  }
                />
                <DesignerRange
                  label="حجم اسم المشرف الثاني"
                  value={state.supervisorsLayout.secondaryNameFontSizePx}
                  unit="px"
                  min={9}
                  max={22}
                  onChange={(v) =>
                    update(
                      (prev) => ({
                        ...prev,
                        supervisorsLayout: { ...prev.supervisorsLayout, secondaryNameFontSizePx: v },
                      }),
                      { coalesceKey: 'sup-secondary-size' }
                    )
                  }
                />
                <DesignerRange
                  label="حجم اللقب والاختصاص"
                  value={state.supervisorsLayout.titleFontSizePx}
                  unit="px"
                  min={8}
                  max={16}
                  onChange={(v) =>
                    update(
                      (prev) => ({
                        ...prev,
                        supervisorsLayout: { ...prev.supervisorsLayout, titleFontSizePx: v },
                      }),
                      { coalesceKey: 'sup-title-size' }
                    )
                  }
                />
                <DesignerRange
                  label="المسافة بين المشرفَين"
                  value={state.supervisorsLayout.gapPx}
                  unit="px"
                  min={6}
                  max={48}
                  onChange={(v) =>
                    update(
                      (prev) => ({
                        ...prev,
                        supervisorsLayout: { ...prev.supervisorsLayout, gapPx: v },
                      }),
                      { coalesceKey: 'sup-gap' }
                    )
                  }
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '6px' }}>
                {([
                  ['space_between', 'متباعد على الأطراف'],
                  ['even_columns', 'أعمدة متساوية'],
                  ['center_pair', 'متمركز متجاور'],
                  ['compact', 'مدمج'],
                ] as const).map(([distId, label]) => (
                  <SegmentedOption
                    key={distId}
                    active={state.supervisorsLayout.distribution === distId}
                    title={label}
                    onClick={() =>
                      update((prev) => ({
                        ...prev,
                        supervisorsLayout: { ...prev.supervisorsLayout, distribution: distId },
                      }))
                    }
                  />
                ))}
              </div>

              <ToggleRow
                label="إظهار خط فاصل عمودي بين المشرفَين"
                checked={state.supervisorsLayout.showDivider}
                onChange={(checked) =>
                  update((prev) => ({
                    ...prev,
                    supervisorsLayout: { ...prev.supervisorsLayout, showDivider: checked },
                  }))
                }
              />
            </div>
          )}
        </DesignerDisclosure>
      </DesignerCard>

      {/* 4. Contact Info & WhatsApp QR */}
      <DesignerCard
        title="بيانات التواصل والعنوان والواتساب"
        subtitle="تظهر في شريط التواصل السفلي أو الترويسة حسب موضع التواصل المختار"
        icon={<Phone size={17} />}
        keywords="هاتف واتساب باركود ربط QR عنوان جغرافي أوقات الدوام phone whatsapp address workingHours"
        searchQuery={searchQuery}
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '10px' }}>
          <div>
            <label className="input-label" style={{ fontSize: '11.5px', fontWeight: 700 }}>
              رقم الهاتف الرسمي
            </label>
            <input
              type="text"
              className="input-control"
              value={state.phone}
              onChange={(e) => update({ phone: e.target.value }, { coalesceKey: 'phone' })}
              placeholder="0770 000 0000"
              style={{ height: '35px', fontSize: '12px' }}
            />
          </div>

          <div>
            <label className="input-label" style={{ fontSize: '11.5px', fontWeight: 700 }}>
              رقم الواتساب للنتائج
            </label>
            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
              <input
                type="text"
                className="input-control"
                value={state.whatsappNumber}
                onChange={(e) => update({ whatsappNumber: e.target.value }, { coalesceKey: 'whatsappNumber' })}
                placeholder="0780 000 0000"
                style={{ height: '35px', fontSize: '12px', flex: 1 }}
              />
              <button
                type="button"
                onClick={() => {
                  if (typeof window !== 'undefined') {
                    window.dispatchEvent(new CustomEvent('labryo:open-whatsapp-qr'));
                  }
                }}
                title="فتح شاشة باركود ربط واتساب ويب وتفعيل الإرسال التلقائي"
                style={{
                  height: '35px',
                  padding: '0 11px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#16a34a',
                  color: '#ffffff',
                  fontSize: '11px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                <QrCode size={13} />
                <span>ربط الباركود (QR)</span>
              </button>
            </div>
          </div>

          <div>
            <label className="input-label" style={{ fontSize: '11.5px', fontWeight: 700 }}>
              العنوان الجغرافي
            </label>
            <input
              type="text"
              className="input-control"
              value={state.address}
              onChange={(e) => update({ address: e.target.value }, { coalesceKey: 'address' })}
              placeholder="بغداد - الكرادة - شارع..."
              style={{ height: '35px', fontSize: '12px' }}
            />
          </div>

          <div>
            <label className="input-label" style={{ fontSize: '11.5px', fontWeight: 700 }}>
              أوقات الدوام / ملاحظة إضافية
            </label>
            <input
              type="text"
              className="input-control"
              value={state.workingHours}
              onChange={(e) => update({ workingHours: e.target.value }, { coalesceKey: 'workingHours' })}
              placeholder="يومياً 8:00 ص – 9:00 م"
              style={{ height: '35px', fontSize: '12px' }}
            />
          </div>
        </div>
      </DesignerCard>
    </div>
  );
}
