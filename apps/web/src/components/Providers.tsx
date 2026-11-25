'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import { ToastProvider } from './Toast';
import { ThemeProvider } from './ThemeContext';
import { LabProvider } from './LabContext';
import TrialLockGuard from './TrialLockGuard';
import NetworkSyncProvider from './NetworkSyncProvider';

const LabOnboardingModal = dynamic(() => import('./LabOnboardingModal'), { ssr: false });
const FirstRunGuidedTour = dynamic(() => import('./FirstRunGuidedTour'), { ssr: false });

export default function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <LabProvider>
        <ToastProvider>
          <NetworkSyncProvider>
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
