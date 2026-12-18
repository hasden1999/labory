'use client';

import React, { useRef } from 'react';

interface FooterContactOwnerPanelProps {
  contactPlacement: 'header' | 'footer' | 'both' | 'none';
  footerContactStyle: 'editorial_sweep' | 'ribbon' | 'framed' | 'minimal';
  contactFontSize: number;
  workingHours: string;
  showAddress: boolean;
  showPhone: boolean;
  showWhatsapp: boolean;
  showWorkingHours: boolean;
  ownerPlacement: 'header' | 'footer' | 'both' | 'none';
  ownerAlign: 'right' | 'center' | 'left';
  ownerCardStyle: 'editorial_clean' | 'signature_card' | 'double_frame' | 'classic_clean';
  showSignLine: boolean;
  showStamp: boolean;
  customStampUrl: string;
  onChange: (patch: Record<string, any>) => void;
}

export default function FooterContactOwnerPanel({
  contactPlacement,
  footerContactStyle,
  contactFontSize,
  workingHours,
  showAddress,
  showPhone,
  showWhatsapp,
  showWorkingHours,
  ownerPlacement,
  ownerAlign,
  ownerCardStyle,
  showSignLine,
  showStamp,
  customStampUrl,
  onChange,
}: FooterContactOwnerPanelProps) {
  const stampInputRef = useRef<HTMLInputElement>(null);

  const segBtn = (active: boolean, emerald = false): React.CSSProperties => ({
    padding: '6px 8px',
    borderRadius: '7px',
    border: active
      ? `1.5px solid ${emerald ? '#10b981' : 'var(--accent-cyan)'}`
      : '1px solid var(--border-color)',
    background: active
      ? emerald
        ? 'rgba(16, 185, 129, 0.16)'
        : 'rgba(6, 182, 212, 0.16)'
      : 'var(--bg-card)',
    color: active ? (emerald ? '#10b981' : 'var(--accent-cyan)') : 'var(--text-main)',
    fontSize: '10.5px',
    fontWeight: 700,
    cursor: 'pointer',
  });

  const handleStampFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) return;
    const compressStamp = (rawFile: File): Promise<string> =>
      new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          if (!dataUrl) {
            resolve('');
            return;
          }
          const img = new Image();
          img.onload = () => {
            const maxDim = 512;
            const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
            const w = Math.max(1, Math.round((img.width || maxDim) * scale));
            const h = Math.max(1, Math.round((img.height || maxDim) * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              resolve(dataUrl);
              return;
            }
            ctx.drawImage(img, 0, 0, w, h);
            resolve(canvas.toDataURL('image/png'));
          };
          img.onerror = () => resolve(dataUrl);
          img.src = dataUrl;
        };
        reader.onerror = () => resolve('');
        reader.readAsDataURL(rawFile);
      });

    const url = await compressStamp(file);
    if (url) {
      onChange({
        customStampUrl: url,
        showStamp: true,
        ownerPlacement:
          ownerPlacement === 'header' || ownerPlacement === 'none' ? 'footer' : ownerPlacement,
      });
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {/* 1. Bottom / Header Contact & Address */}
      <div
        style={{
          background: 'linear-gradient(180deg, rgba(16,185,129,0.06) 0%, var(--bg-input-deep) 40%)',
          border: '1px solid rgba(16, 185, 129, 0.35)',
          borderRadius: '11px',
          padding: '12px',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: '12px', fontWeight: 900, color: 'var(--text-main)' }}>
            📍 موضع عنوان المختبر ومعلومات التواصل (أسفل الصفحة أو الهيدر)
          </span>
          <span
            style={{
              fontSize: '9.5px',
              fontWeight: 800,
              padding: '2px 8px',
              borderRadius: '999px',
              background: 'rgba(16,185,129,0.16)',
              color: '#10b981',
            }}
          >
            مرونة كاملة
          </span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '6px' }}>
          {(
            [
              ['footer', '⬇ أسفل الصفحة فقط (Footer)'],
              ['header', '⬆ في الهيدر العلوي فقط'],
              ['both', '⬆⬇ في الهيدر والأسفل معاً'],
              ['none', 'مخفي تماماً'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              style={segBtn(contactPlacement === id, true)}
              onClick={() => onChange({ contactPlacement: id, showContactInfo: id !== 'none' })}
            >
              {label}
            </button>
          ))}
        </div>

        <div>
          <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '4px' }}>
            أوقات الدوام / ملاحظة التواصل الإضافية:
          </label>
          <input
            type="text"
            className="input-control"
            value={workingHours}
            placeholder="مثال: يومياً 8:00 ص – 9:00 م"
            onChange={(e) => onChange({ workingHours: e.target.value })}
          />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '6px' }}>
          {[
            ['showAddress', 'إظهار العنوان الجغرافي', showAddress],
            ['showPhone', 'إظهار رقم الهاتف', showPhone],
            ['showWhatsapp', 'إظهار رقم الواتساب', showWhatsapp],
            ['showWorkingHours', 'إظهار أوقات الدوام', showWorkingHours],
          ].map(([key, label, checked]) => (
            <label
              key={String(key)}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '6px 9px',
                borderRadius: '7px',
                background: 'var(--bg-card)',
                border: '1px solid var(--border-color)',
                fontSize: '10.5px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <span>{String(label)}</span>
              <input
                type="checkbox"
                checked={Boolean(checked)}
                onChange={(e) => onChange({ [String(key)]: e.target.checked })}
              />
            </label>
          ))}
        </div>

        <div>
          <div style={{ fontSize: '10.5px', fontWeight: 800, color: 'var(--text-muted)', marginBottom: '5px' }}>
            تصميم شريط التواصل أسفل الصفحة:
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '5px' }}>
            {(
              [
                ['editorial_sweep', 'شريط مطبعي متناظر مع الهيدر'],
                ['ribbon', 'شريط ملون متدرج بالكامل'],
                ['framed', 'بطاقة رسمية بإطار ناعم'],
                ['minimal', 'خط فاصل تحريري أنيق'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                style={segBtn(footerContactStyle === id)}
                onClick={() =>
                  onChange({
                    footerContactStyle: id,
                    showContactInfo: true,
                    ...(contactPlacement === 'header' || contactPlacement === 'none'
                      ? { contactPlacement: 'footer' }
                      : {}),
                  })
                }
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10.5px', fontWeight: 700, marginBottom: '3px' }}>
            <span>حجم خط شريط التواصل السفلي:</span>
            <span>{contactFontSize}px</span>
          </div>
          <input
            type="range"
            min={8}
            max={13}
            step={0.5}
            value={contactFontSize}
            onChange={(e) => onChange({ contactFontSize: Number(e.target.value) })}
            style={{ width: '100%' }}
          />
        </div>
      </div>

      {/* 2. Lab Owner / Director Specialty & Signature Block at Bottom */}
      <div
        style={{
          background: 'linear-gradient(180deg, rgba(6,182,212,0.06) 0%, var(--bg-input-deep) 40%)',
          border: '1px solid rgba(6, 182, 212, 0.35)',
          borderRadius: '11px',
          padding: '12px',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
        }}
      >
        <div style={{ fontSize: '12px', fontWeight: 900, color: 'var(--text-main)' }}>
          👨‍⚕️ موضع اسم صاحب المختبر / المشرفين واختصاصهم أسفل الفورمة
        </div>
        <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
          تُقرأ الأسماء والاختصاصات من قائمة «الكادر المشرف / صاحب المختبر» أعلاه ويمكنك وضعها أسفل الفورمة مع التوقيع والختم.
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '6px' }}>
          {(
            [
              ['footer', '⬇ أسفل الفورمة (منطقة الاعتماد)'],
              ['header', '⬆ في الهيدر العلوي فقط'],
              ['both', '⬆⬇ في الهيدر والأسفل معاً'],
              ['none', 'مخفي'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              style={segBtn(ownerPlacement === id, true)}
              onClick={() => onChange({ ownerPlacement: id, showDoctorInfo: id !== 'none' })}
            >
              {label}
            </button>
          ))}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
          <div>
            <div style={{ fontSize: '10.5px', fontWeight: 800, color: 'var(--text-muted)', marginBottom: '5px' }}>
              محاذاة البطاقة أسفل الفورمة:
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '5px' }}>
              {(
                [
                  ['right', 'يمين'],
                  ['center', 'وسط'],
                  ['left', 'يسار'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  style={segBtn(ownerAlign === id)}
                  onClick={() =>
                    onChange({
                      ownerAlign: id,
                      showDoctorInfo: true,
                      ...(ownerPlacement === 'header' || ownerPlacement === 'none'
                        ? { ownerPlacement: 'footer' }
                        : {}),
                    })
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div style={{ fontSize: '10.5px', fontWeight: 800, color: 'var(--text-muted)', marginBottom: '5px' }}>
              مظهر بطاقة الاعتماد:
            </div>
            <select
              value={ownerCardStyle}
              onChange={(e) =>
                onChange({
                  ownerCardStyle: e.target.value,
                  showDoctorInfo: true,
                  ...(ownerPlacement === 'header' || ownerPlacement === 'none'
                    ? { ownerPlacement: 'footer' }
                    : {}),
                })
              }
              className="input-control"
              style={{ width: '100%', height: '34px', fontSize: '11px', fontWeight: 700 }}
            >
              <option value="editorial_clean">توقيع مطبعي راقٍ (خط جانبي)</option>
              <option value="signature_card">بطاقة اعتماد رسمية + شريط علوي</option>
              <option value="double_frame">إطار مزدوج ملكي + ختم</option>
              <option value="classic_clean">نص وتوقيع كلاسيكي صافي</option>
            </select>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '6px' }}>
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '6px 9px',
              borderRadius: '7px',
              background: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              fontSize: '10.5px',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <span>إظهار خط التوقيع اليدوي</span>
            <input
              type="checkbox"
              checked={showSignLine}
              onChange={(e) =>
                onChange({
                  showSignLine: e.target.checked,
                  ...(e.target.checked && (ownerPlacement === 'header' || ownerPlacement === 'none')
                    ? { ownerPlacement: 'footer' }
                    : {}),
                })
              }
            />
          </label>
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '6px 9px',
              borderRadius: '7px',
              background: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              fontSize: '10.5px',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <span>إظهار الختم / الاعتماد</span>
            <input
              type="checkbox"
              checked={showStamp}
              onChange={(e) =>
                onChange({
                  showStamp: e.target.checked,
                  ...(e.target.checked && (ownerPlacement === 'header' || ownerPlacement === 'none')
                    ? { ownerPlacement: 'footer' }
                    : {}),
                })
              }
            />
          </label>
        </div>

        {/* Custom Stamp / Signature Upload */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '8px',
            padding: '7px 10px',
            borderRadius: '8px',
            background: 'var(--bg-card)',
            border: '1px dashed var(--border-color)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {customStampUrl && (
              <img
                src={customStampUrl}
                alt="Stamp"
                style={{ width: '32px', height: '32px', objectFit: 'contain', borderRadius: '4px', background: '#fff' }}
              />
            )}
            <span style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
              {customStampUrl ? 'تم اعتماد صورة الختم/التوقيع الخاص بك' : 'رفع صورة ختم أو توقيع خاص (PNG شفاف):'}
            </span>
          </div>
          <div style={{ display: 'flex', gap: '6px' }}>
            <input
              ref={stampInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={handleStampFile}
            />
            <button
              type="button"
              onClick={() => stampInputRef.current?.click()}
              style={{
                padding: '5px 10px',
                borderRadius: '7px',
                border: '1px solid var(--accent-cyan)',
                background: 'rgba(6,182,212,0.14)',
                color: 'var(--accent-cyan)',
                fontSize: '10.5px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              📤 رفع صورة ختم
            </button>
            {customStampUrl && (
              <button
                type="button"
                onClick={() => onChange({ customStampUrl: '' })}
                style={{
                  padding: '5px 9px',
                  borderRadius: '7px',
                  border: '1px solid rgba(239,68,68,0.45)',
                  background: 'rgba(239,68,68,0.1)',
                  color: '#ef4444',
                  fontSize: '10.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                حذف
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
