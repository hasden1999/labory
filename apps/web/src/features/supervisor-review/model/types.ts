export type SupervisorReviewStatus = 'REQUESTED' | 'SHARED_WHATSAPP' | 'REVIEWED';

export interface SupervisorReviewRecordDto {
  sampleId: string;
  sampleNumber?: number;
  status: SupervisorReviewStatus;
  requestedBy?: string;
  requestedAt: number;
  technicianNote?: string;
  supervisorName?: string;
  supervisorPhone?: string;
  sharedViaWhatsappAt?: number;
  reviewedBy?: string;
  reviewedAt?: number;
  supervisorNote?: string;
  updatedAt: number;
}

export interface SupervisorReviewQueueItemDto extends SupervisorReviewRecordDto {
  sampleStatus?: string;
  isUrgent?: boolean;
  sampleCreatedAt?: string;
  patient?: {
    id: string;
    name: string;
    age?: number | null;
    ageMonths?: number | null;
    ageDays?: number | null;
    gender?: string | null;
    phone?: string | null;
  } | null;
  testsCount?: number;
  abnormalTests?: string[];
  hasCritical?: boolean;
}

export interface SupervisorContactOption {
  name: string;
  title: string;
  phone: string;
}
