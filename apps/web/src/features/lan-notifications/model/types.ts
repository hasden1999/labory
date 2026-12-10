export type LanNotificationCategory =
  | 'SAMPLE_CREATED'
  | 'TUBES_COLLECTED'
  | 'RESULT_READY'
  | 'PANIC_VALUE'
  | 'DEVICE_IMPORT'
  | 'SUPERVISOR_REVIEW';

export type LanNotificationSeverity = 'info' | 'success' | 'warning' | 'urgent';

export interface LanNotificationItem {
  id: string;
  eventId?: number;
  category: LanNotificationCategory;
  severity: LanNotificationSeverity;
  title: string;
  body: string;
  sampleId?: string;
  sampleNumber?: number | string;
  patientName?: string;
  isUrgent?: boolean;
  timestamp: number;
  read: boolean;
}

export interface WorkstationNotificationPrefs {
  enabled: boolean;
  soundEnabled: boolean;
  desktopNativeEnabled: boolean;
  suppressSelf: boolean;
  categories: Record<LanNotificationCategory, boolean>;
}

export interface RawSseEventLike {
  eventId?: number;
  type?: string;
  action?: string;
  recordId?: string;
  timestamp?: number;
  data?: Record<string, any>;
}
