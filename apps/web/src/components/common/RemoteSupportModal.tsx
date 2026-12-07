'use client';

import React, { useState } from 'react';
import {
  Headphones,
  MessageSquare,
  Monitor,
  ExternalLink,
  Copy,
  Check,
  X,
  ShieldCheck,
  FileArchive,
} from 'lucide-react';
import { useLab } from '../LabContext';
import { formatEnglishDateTime } from '../../lib/formatters';
import { formatSupervisorsInline, resolveLabSupervisors } from '../../lib/supervisors';
import { APP_RUNTIME_VERSION } from '../../lib/appVersion';

interface RemoteSupportModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function RemoteSupportModal({ isOpen, onClose }: RemoteSupportModalProps) {
  const { labProfile } = useLab();
  const [copied, setCopied] = useState(false);
  const [exportingDiag, setExportingDiag] = useState(false);
  const [diagMessage, setDiagMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  if (!isOpen) return null;

  const currentHost = typeof window !== 'undefined' ? window.location.host : 'localhost:8080';
  const installedVer = labProfile?.installedVersion || `v${APP_RUNTIME_VERSION}`;
  const desktopDiagnostics =
    typeof window !== 'undefined' ? (window as any).electronDesktop?.diagnostics : null;

  const handleExportDiagnostics = async () => {
    if (!desktopDiagnostics || typeof desktopDiagnostics.exportBundle !== 'function') {
      setDiagMessage({ type: 'err', text: 'تصدير حزمة التشخيص متاح من تطبيق سطح المكتب فقط.' });
      return;
    }
    setExportingDiag(true);
    setDiagMessage(null);
    try {
      const res = await desktopDiagnostics.exportBundle();
      if (res?.cancelled) {
        setDiagMessage(null);
      } else if (res?.success) {
        setDiagMessage({
          type: 'ok',
          text: `تم تصدير حزمة التشخيص الآمنة بنجاح (بدون أي بيانات مرضى): ${res.fileName || ''}`,
        });
      } else {
        setDiagMessage({ type: 'err', text: res?.error || 'تعذر تصدير حزمة التشخيص.' });
      }
    } catch (err: any) {
      setDiagMessage({ type: 'err', text: err?.message || 'تعذر تصدير حزمة التشخيص.' });
    } finally {
      setExportingDiag(false);
    }
  };

  const supportMessage = encodeURIComponent(
    `السلام عليكم، أحتاج دعماً فنياً بخصوص برنامج Labryo LIMS.\nاسم المختبر: ${labProfile?.labName || 'مختبر طبي'}\nالإصدار: ${installedVer}\nعنوان الشبكة: ${currentHost}`
  );

  // AUD-130: Read support phone from settings/env instead of a hardcoded placeholder number
  const rawSupportPhone = String(
    (labProfile as any)?.supportPhone || process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP || ''
  ).replace(/\D/g, '');
  const normalizedSupportPhone =
    rawSupportPhone.startsWith('07') && rawSupportPhone.length === 11
      ? `964${rawSupportPhone.slice(1)}`
      : rawSupportPhone.length >= 10
        ? rawSupportPhone
        : '';
  const whatsappSupportUrl = normalizedSupportPhone
    ? `https://wa.me/${normalizedSupportPhone}?text=${supportMessage}`
    : '';

  const copyDiagnosticInfo = () => {
    const supLabel = formatSupervisorsInline(resolveLabSupervisors(labProfile), true) || labProfile?.doctorName || '-';
    const info = `نظام: Labryo LIMS (${installedVer})\nالمختبر: ${labProfile?.labName || '-'}\nالمشرف: ${supLabel}\nالمضيف: ${currentHost}\nالتاريخ: ${formatEnglishDateTime(new Date())}`;
    navigator.clipboard.writeText(info).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    });
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.75)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 99999,
        padding: '20px',
      }}
      onClick={onClose}
    >
      <div
        dir="rtl"
        style={{
          width: '560px',
          maxWidth: '95vw',
          backgroundColor: 'var(--bg-surface, #ffffff)',
          color: 'var(--text-main, #0f172a)',
          borderRadius: '16px',
          border: '1px solid var(--border-color, #e2e8f0)',
          boxShadow: '0 25px 60px rgba(0, 0, 0, 0.4)',
          overflow: 'hidden',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            padding: '16px 20px',
            backgroundColor: '#0f766e',
            color: '#ffffff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '10px',
                backgroundColor: 'rgba(255, 255, 255, 0.2)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Headphones size={20} />
            </div>
            <div>
              <h3 style={{ fontSize: '16px', fontWeight: 900, margin: 0 }}>
                مركز الدعم الفني عن بُعد المباشر
              </h3>
              <span style={{ fontSize: '11px', opacity: 0.9 }}>
                فريق الدعم الفني لبرنامج Labryo LIMS في خدمتكم
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: 'none',
              border: 'none',
              color: '#ffffff',
              cursor: 'pointer',
              padding: '4px',
            }}
          >
            <X size={20} />
          </button>
        </div>

        {/* Content Body */}
        <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {/* Card 1: AnyDesk Remote Access */}
          <div
            style={{
              backgroundColor: 'var(--bg-card, #f8fafc)',
              border: '1px solid var(--border-color, #e2e8f0)',
              borderRadius: '12px',
              padding: '14px',
              display: 'flex',
              alignItems: 'flex-start',
              gap: '12px',
            }}
          >
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '10px',
                backgroundColor: '#ef444415',
                color: '#ef4444',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Monitor size={22} />
            </div>
            <div style={{ flex: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h4 style={{ fontSize: '14px', fontWeight: 800, margin: '0 0 4px 0' }}>
                  1. التحكم والدعم عن بُعد (AnyDesk)
                </h4>
                <span
                  style={{
                    fontSize: '10px',
                    backgroundColor: '#ef444420',
                    color: '#ef4444',
                    padding: '2px 8px',
                    borderRadius: '4px',
                    fontWeight: 800,
                  }}
                >
                  تحكم مباشر
                </span>
              </div>
              <p style={{ fontSize: '11.5px', color: 'var(--text-muted, #64748b)', margin: '0 0 10px 0', lineHeight: 1.5 }}>
                شغّل برنامج AnyDesk وزوّد مهندس الدعم الفني برقم الـ ID الظاهر على شاشتك للسماح له بربط الأجهزة أو حل أي مشكلة فوراً.
              </p>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <a
                  href="https://download.anydesk.com/AnyDesk.exe"
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '6px 14px',
                    borderRadius: '6px',
                    backgroundColor: '#ef4444',
                    color: '#ffffff',
                    fontSize: '12px',
                    fontWeight: 800,
                    textDecoration: 'none',
                  }}
                >
                  <ExternalLink size={13} />
                  <span>تنزيل أداة AnyDesk الخفيفة (مباشر)</span>
                </a>
              </div>
            </div>
          </div>

          {/* Card 2: WhatsApp Chat Support */}
          <div
            style={{
              backgroundColor: 'var(--bg-card, #f8fafc)',
              border: '1px solid var(--border-color, #e2e8f0)',
              borderRadius: '12px',
              padding: '14px',
              display: 'flex',
              alignItems: 'flex-start',
              gap: '12px',
            }}
          >
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '10px',
                backgroundColor: '#16a34a15',
                color: '#16a34a',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <MessageSquare size={22} />
            </div>
            <div style={{ flex: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h4 style={{ fontSize: '14px', fontWeight: 800, margin: '0 0 4px 0' }}>
                  2. محادثة الدعم الفني على واتساب
                </h4>
                <span
                  style={{
                    fontSize: '10px',
                    backgroundColor: '#16a34a20',
                    color: '#16a34a',
                    padding: '2px 8px',
                    borderRadius: '4px',
                    fontWeight: 800,
                  }}
                >
                  استجابة سريعة
                </span>
              </div>
              <p style={{ fontSize: '11.5px', color: 'var(--text-muted, #64748b)', margin: '0 0 10px 0', lineHeight: 1.5 }}>
                تواصل مباشرة مع المشرف الفني عبر واتساب لإرسال حزمة التشخيص الآمنة أو الاستفسار عن ميزات البرنامج.
              </p>
              {whatsappSupportUrl ? (
                <a
                  href={whatsappSupportUrl}
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '6px 14px',
                    borderRadius: '6px',
                    backgroundColor: '#16a34a',
                    color: '#ffffff',
                    fontSize: '12px',
                    fontWeight: 800,
                    textDecoration: 'none',
                  }}
                >
                  <MessageSquare size={13} />
                  <span>فتح محادثة واتساب الدعم الفني</span>
                </a>
              ) : (
                <div
                  style={{
                    fontSize: '11.5px',
                    color: 'var(--text-muted, #64748b)',
                    padding: '6px 10px',
                    borderRadius: '6px',
                    border: '1px dashed var(--border-color, #cbd5e1)',
                  }}
                >
                  يمكنك تصدير حزمة التشخيص الآمنة أدناه أو نسخ بيانات النظام وإرسالها لمهندس الدعم المختص لديكم.
                </div>
              )}
            </div>
          </div>

          {/* Card 3: Diagnostic Info & Zero-PHI Bundle Exporter for Support Staff */}
          <div
            style={{
              backgroundColor: 'var(--bg-input, #f1f5f9)',
              borderRadius: '10px',
              padding: '12px',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <ShieldCheck size={16} color="#0f766e" />
                <div>
                  <span style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-main, #0f172a)', display: 'block' }}>
                    بيانات تشخيص النظام السريعة:
                  </span>
                  <span style={{ fontSize: '10.5px', color: 'var(--text-muted, #64748b)' }}>
                    إصدار البرنامج: {installedVer} | المضيف: {currentHost}
                  </span>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                {desktopDiagnostics && (
                  <button
                    type="button"
                    onClick={handleExportDiagnostics}
                    disabled={exportingDiag}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '5px 12px',
                      borderRadius: '6px',
                      border: '1px solid #0f766e',
                      backgroundColor: '#0f766e',
                      color: '#ffffff',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      cursor: exportingDiag ? 'wait' : 'pointer',
                    }}
                  >
                    <FileArchive size={13} />
                    <span>{exportingDiag ? 'جاري التجهيز...' : 'تصدير حزمة تشخيص آمنة (بدون بيانات مرضى)'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={copyDiagnosticInfo}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    padding: '5px 12px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color, #cbd5e1)',
                    backgroundColor: '#ffffff',
                    color: '#0f172a',
                    fontSize: '11.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {copied ? <Check size={13} color="#16a34a" /> : <Copy size={13} />}
                  <span>{copied ? 'تم النسخ!' : 'نسخ التقرير'}</span>
                </button>
              </div>
            </div>
            {diagMessage && (
              <div
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  padding: '6px 10px',
                  borderRadius: '6px',
                  backgroundColor: diagMessage.type === 'ok' ? '#dcfce7' : '#fee2e2',
                  color: diagMessage.type === 'ok' ? '#166534' : '#991b1b',
                }}
              >
                {diagMessage.text}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
