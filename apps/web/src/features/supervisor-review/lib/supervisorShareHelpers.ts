import { apiRequest } from '../../../lib/api';
import { shareReportToWhatsApp, type ShareReportResult } from '../../../lib/shareReportToWhatsApp';
import { resolveLabSupervisors } from '../../../lib/supervisors';
import type { SupervisorContactOption, SupervisorReviewRecordDto } from '../model/types';

export function resolveSupervisorContacts(labProfile?: any): SupervisorContactOption[] {
  const sups = resolveLabSupervisors(labProfile);
  const out: SupervisorContactOption[] = [];
  for (const s of sups) {
    const phone = String(s.phone || '').trim();
    if (s.name || phone) {
      out.push({
        name: s.name || 'المشرف الفني',
        title: s.title || '',
        phone,
      });
    }
  }
  return out;
}

export function buildSupervisorReviewCaption(params: {
  supervisorName?: string;
  labName?: string;
  sampleNumber?: number | string;
  patientName?: string;
  patientAgeSex?: string;
  abnormalTests?: string[];
  hasCritical?: boolean;
  technicianNote?: string;
}): string {
  const greetingName = params.supervisorName ? `${params.supervisorName} المحترم` : 'المشرف الفني المحترم';
  const lines: string[] = [];
  lines.push(`تحية طيبة ${greetingName}،`);
  const patientPart = params.patientName
    ? `${params.patientName}${params.patientAgeSex ? ` (${params.patientAgeSex})` : ''}`
    : 'المريض';
  const numPart = params.sampleNumber !== undefined ? ` — عينة رقم (#${params.sampleNumber})` : '';
  lines.push(`مرفق تقرير نتائج: ${patientPart}${numPart} للمراجعة وإبداء الرأي.`);

  if (params.hasCritical) {
    lines.push('⚠️ تنبيه: يحتوي التقرير على قيمة حرجة (Panic Value) تستوجب الانتباه.');
  }
  if (Array.isArray(params.abnormalTests) && params.abnormalTests.length > 0) {
    lines.push(`الفحوصات غير الطبيعية: ${params.abnormalTests.slice(0, 12).join('، ')}`);
  }
  if (params.technicianNote && params.technicianNote.trim()) {
    lines.push(`ملاحظة الفني: ${params.technicianNote.trim()}`);
  }
  if (params.labName && params.labName.trim()) {
    lines.push(`— ${params.labName.trim()}`);
  }
  return lines.join('\n');
}

export async function updateSampleReviewAction(
  sampleId: string,
  payload: {
    action: 'REQUEST' | 'SHARED_WHATSAPP' | 'MARK_REVIEWED' | 'CLEAR';
    technicianNote?: string;
    supervisorName?: string;
    supervisorPhone?: string;
    supervisorNote?: string;
  }
): Promise<{ success: boolean; review: SupervisorReviewRecordDto | null }> {
  return apiRequest(`/samples/${encodeURIComponent(sampleId)}/review`, 'POST', payload);
}

/**
 * Direct-shares report images + clinical review caption straight to the Supervisor's WhatsApp
 * WITHOUT Baileys middleware (`bypassWhatsAppWeb: true`) and WITHOUT marking the sample delivered
 * to the patient (`markDelivered: false`).
 */
export async function shareSampleDirectToSupervisor(params: {
  sampleId: string;
  sampleNumber?: number | string;
  supervisorName?: string;
  supervisorPhone: string;
  labName?: string;
  patientName?: string;
  patientAgeSex?: string;
  abnormalTests?: string[];
  hasCritical?: boolean;
  technicianNote?: string;
  paperSize?: 'A4' | 'A5';
}): Promise<{ shareResult: ShareReportResult; review: SupervisorReviewRecordDto | null }> {
  const caption = buildSupervisorReviewCaption({
    supervisorName: params.supervisorName,
    labName: params.labName,
    sampleNumber: params.sampleNumber,
    patientName: params.patientName,
    patientAgeSex: params.patientAgeSex,
    abnormalTests: params.abnormalTests,
    hasCritical: params.hasCritical,
    technicianNote: params.technicianNote,
  });

  const shareResult = await shareReportToWhatsApp({
    sampleId: params.sampleId,
    phone: params.supervisorPhone,
    caption,
    format: 'image',
    paperSize: params.paperSize || 'A4',
    bypassWhatsAppWeb: true,
    markDelivered: false,
  });

  let review: SupervisorReviewRecordDto | null = null;
  if (shareResult.ok) {
    try {
      const res = await updateSampleReviewAction(params.sampleId, {
        action: 'SHARED_WHATSAPP',
        supervisorName: params.supervisorName,
        supervisorPhone: params.supervisorPhone,
        technicianNote: params.technicianNote,
      });
      review = res.review;
    } catch {}
  }

  return { shareResult, review };
}
