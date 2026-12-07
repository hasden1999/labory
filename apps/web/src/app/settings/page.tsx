'use client';

import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import dynamicImport from 'next/dynamic';

const PaperDesignerV2 = dynamicImport(() => import('../../components/workspace/PaperDesignerV2'), {
  ssr: false,
  loading: () => (
    <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
      جاري تحميل مصمم فورمة المختبر والطباعة...
    </div>
  ),
});

export default function SettingsPage() {
  const router = useRouter();

  // Backwards-compatible redirect for legacy /settings?tab=... or ?editRanges=... links
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const editRangesId = params.get('editRanges')?.trim();
    if (editRangesId) {
      router.replace(`/catalog?${params.toString()}`);
      return;
    }
    const rawTab = params.get('tab')?.trim().toLowerCase();
    if (!rawTab) return;
    if (rawTab === 'catalog') {
      router.replace('/catalog');
    } else if (rawTab === 'whatsapp') {
      router.replace('/whatsapp');
    } else if (rawTab === 'barcode') {
      router.replace('/phlebotomy?tab=settings');
    } else if (rawTab === 'license' || rawTab === 'staff' || rawTab === 'auth') {
      router.replace(`/system?tab=${encodeURIComponent(rawTab)}`);
    } else if (rawTab === 'system' || rawTab === 'network' || rawTab === 'backup') {
      router.replace(rawTab === 'system' ? '/system' : `/system?tab=${encodeURIComponent(rawTab)}`);
    }
  }, [router]);

  // Honor PaperDesignerV2 shortcut button to open WhatsApp QR pairing page
  useEffect(() => {
    const onOpenWaQr = () => {
      router.push('/whatsapp');
    };
    window.addEventListener('labryo:open-whatsapp-qr', onOpenWaQr);
    return () => window.removeEventListener('labryo:open-whatsapp-qr', onOpenWaQr);
  }, [router]);

  return (
    <div
      dir="rtl"
      style={{
        height: '100%',
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: 'var(--bg-primary)',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <PaperDesignerV2 />
      </div>
    </div>
  );
}
