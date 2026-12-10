'use client';

import React, { useEffect } from 'react';
import dynamic from 'next/dynamic';
import { ToastProvider } from './Toast';
import { ThemeProvider } from './ThemeContext';
import { LabProvider } from './LabContext';
import TrialLockGuard from './TrialLockGuard';
import NetworkSyncProvider from './NetworkSyncProvider';
import EnglishDigitsEnforcer from './EnglishDigitsEnforcer';

const LabOnboardingModal = dynamic(() => import('./LabOnboardingModal'), { ssr: false });
const FirstRunGuidedTour = dynamic(() => import('./FirstRunGuidedTour'), { ssr: false });

function DesktopUiReadyBeacon() {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const desktop = (window as any).electronDesktop;
    if (!desktop || typeof desktop.notifyUiReady !== 'function') return;

    let cancelled = false;
    let raf1 = 0;
    let raf2 = 0;
    // Wait for two animation frames so React mount + CSS styles + first Chromium paint
    // are committed before Electron swaps out the Splash window (eliminates black flash).
    raf1 = window.requestAnimationFrame(() => {
      if (cancelled) return;
      raf2 = window.requestAnimationFrame(() => {
        if (cancelled) return;
        try {
          desktop.notifyUiReady();
        } catch {}
      });
    });

    return () => {
      cancelled = true;
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, []);

  return null;
}

export default function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <LabProvider>
        <ToastProvider>
          <NetworkSyncProvider>
            <DesktopUiReadyBeacon />
            <EnglishDigitsEnforcer />
            <TrialLockGuard>
              {children}
              <LabOnboardingModal />
              <FirstRunGuidedTour />
            </TrialLockGuard>
          </NetworkSyncProvider>
        </ToastProvider>
      </LabProvider>
    </ThemeProvider>
  );
}
