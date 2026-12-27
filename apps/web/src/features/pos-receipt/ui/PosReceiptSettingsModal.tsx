'use client';

import React, { useEffect } from 'react';
import { ReceiptText, X } from 'lucide-react';
import PosReceiptSettingsPanel from './PosReceiptSettingsPanel';

export interface PosReceiptSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  labProfile?: any;
  updateLabProfile?: (patch: Record<string, any>) => Promise<any> | void;
  onNotify?: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

export default function PosReceiptSettingsModal({
  isOpen,
  onClose,
  labProfile,
  updateLabProfile,
  onNotify,
}: PosReceiptSettingsModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pos-receipt-settings-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(2, 6, 23, 0.72)',
        backdropFilter: 'blur(4px)',
        zIndex: 9500,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '1040px',
          maxHeight: '90vh',
          backgroundColor: 'var(--bg-primary)',
          border: '1px solid var(--border-color)',
          borderRadius: '14px',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.45)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Modal Header */}
        <div
          style={{
            padding: '13px 18px',
            borderBottom: '1px solid var(--border-color)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            backgroundColor: 'var(--bg-card)',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '10px',
                backgroundColor: 'rgba(15, 118, 110, 0.14)',
                color: '#0f766e',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <ReceiptText size={19} />
            </div>
            <div>
              <h2
                id="pos-receipt-settings-modal-title"
                style={{
                  margin: 0,
                  fontSize: '15px',
                  fontWeight: 900,
                  color: 'var(--text-main)',
                }}
              >
                إعدادات طابعة الفواتير الحرارية (POS 80mm / 58mm)
              </h2>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                تخصيص طابعة الكاشير، مقاس الرول، الطباعة التلقائية، ودرج النقود الاختياري
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            title="إغلاق (Esc)"
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-input)',
              color: 'var(--text-muted)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Modal Scrollable Body */}
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '16px 18px',
          }}
        >
          <PosReceiptSettingsPanel
            labProfile={labProfile}
            updateLabProfile={updateLabProfile}
            onNotify={onNotify}
          />
        </div>
      </div>
    </div>
  );
}
