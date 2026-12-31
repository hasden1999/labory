import { NextResponse } from 'next/server';
import {
  getSettingsSql,
  isSqlitePrimaryEnabled,
  lookupSampleByIdOrNumber,
  markSampleDeliveredSql,
  recordAuditLogSql,
} from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';
import {
  isCbcTest,
  isGueTest,
  isGseTest,
  isSfaTest,
  isAmhTest,
  isBhcgTest,
  isCultureTest,
  isGeneralTest,
  detectSpecializedClinicalForm,
} from '../../../../lib/testClassifier';
import { generatePuppeteerPdf } from '../../../../lib/puppeteerPdfGenerator';
import { generateReportImages } from '../../../../lib/puppeteerImageGenerator';
import { whatsappWebEngine } from '../../../../lib/whatsappWebEngine';
import {
  enqueueAndTryDispatchOutbox,
  OutboxMediaItem,
  toOutboxMediaBase64,
} from '../../../../lib/outboxWorker';
import {
  buildArabicWhatsAppClinicalMessage,
  buildDoctorResultWhatsAppMessage,
  formatReferringDoctorLabel,
  WaTestLine,
} from '../../../../lib/orderHelpers';
import { classifyResultRange } from '@lab-manager/domain';
import { formatEnglishDate, formatClinicalAge, evaluateClinicalResult } from '../../../../lib/formatters';
import { requireRole } from '../../../../lib/authSession';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export async function POST(request: Request) {
  try {
    const authGuard = await requireRole(request, [
      'OWNER',
      'PATHOLOGIST',
      'TECHNICIAN',
      'RECEPTION',
    ]);
    if (!authGuard.ok) {
      return authGuard.response;
    }

    const body = await request.json();
    const { sampleId, phone: customPhone } = body;
    const recipientRole: 'PATIENT' | 'DOCTOR' =
      String(body.recipientRole || '').trim().toUpperCase() === 'DOCTOR' ? 'DOCTOR' : 'PATIENT';
    const isDoctorRecipient = recipientRole === 'DOCTOR';
    const shouldMarkDelivered = isDoctorRecipient ? false : body.markDelivered !== false;
    const requestedFormat: 'image' | 'pdf' = String(body.format || 'image').toLowerCase() === 'pdf' ? 'pdf' : 'image';
    const requestedTestIds: string[] = Array.isArray(body.testIds)
      ? body.testIds.map((x: any) => String(x || '').trim()).filter(Boolean)
      : typeof body.testIds === 'string'
        ? body.testIds.split(',').map((s: string) => s.trim()).filter(Boolean)
        : [];
    const requestedPaperSize: 'A4' | 'A5' | undefined =
      body.paperSize && String(body.paperSize).toUpperCase() === 'A5'
        ? 'A5'
        : body.paperSize && String(body.paperSize).toUpperCase() === 'A4'
          ? 'A4'
          : undefined;
    const hidePrevious = Boolean(body.hidePrevious);

    const sample = await lookupSampleByIdOrNumber(sampleId);

    if (!sample) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    const patient = sample.patient || { name: 'المريض', phone: '' };
    const sampleDoctorId = (sample as any).doctorId ? String((sample as any).doctorId) : '';
    const patientFallbackDoctor =
      !sampleDoctorId ||
      (patient as any)?.referringDoctor?.id &&
        String((patient as any).referringDoctor.id) === sampleDoctorId
        ? (patient as any)?.referringDoctor || null
        : null;
    const resolvedDoctorName = String(
      body.doctorName ||
        (sample as any).doctor?.name ||
        (sample as any).referringDoctorName ||
        patientFallbackDoctor?.name ||
        ''
    ).trim();
    const doctorDisplayLabel = formatReferringDoctorLabel(resolvedDoctorName);
    const patientPhone = isDoctorRecipient
      ? String(
          customPhone ||
            (sample as any).doctor?.phone ||
            patientFallbackDoctor?.phone ||
            ''
        ).trim()
      : String(customPhone || patient.phone || '').trim();
    const settings = (await getSettingsSql()) || ({} as any);
    const labName = settings.labName || 'مختبر التحليلات الطبية';

    // Identify active medical sections for this sample
    const activeForms: {
      section: string;
      titleArabic: string;
      titleEnglish: string;
      imageUrl: string;
      printUrl: string;
      testCount: number;
    }[] = [];

    const allSampleTests = sample.tests || [];
    const requestedIdSet = requestedTestIds.length > 0 ? new Set(requestedTestIds) : null;
    const tests = requestedIdSet
      ? allSampleTests.filter(
          (t: any) =>
            requestedIdSet.has(String(t.id || '')) ||
            requestedIdSet.has(String(t.testId || '')) ||
            requestedIdSet.has(String(t.test?.id || ''))
        )
      : allSampleTests;
    const cbcCount = tests.filter(isCbcTest).length;
    const gueCount = tests.filter(isGueTest).length;
    const gseCount = tests.filter(isGseTest).length;
    const sfaCount = tests.filter(isSfaTest).length;
    const amhCount = tests.filter(isAmhTest).length;
    const bhcgCount = tests.filter(isBhcgTest).length;
    const cultureCount = tests.filter(isCultureTest).length;
    const specializedTests = tests.filter((t: any) => Boolean(detectSpecializedClinicalForm(t.test || t)));
    const generalCount = tests.filter((t: any) => isGeneralTest(t) && !detectSpecializedClinicalForm(t.test || t)).length;

    if (generalCount > 0) {
      activeForms.push({
        section: 'general',
        titleArabic: 'الكيمياء السريرية والفحوصات الروتينية',
        titleEnglish: 'Clinical Chemistry & General Tests',
        imageUrl: `/api/samples/${sample.id}/image?section=general`,
        printUrl: `/api/samples/${sample.id}/print?section=general`,
        testCount: generalCount,
      });
    }

    if (cbcCount > 0) {
      activeForms.push({
        section: 'cbc',
        titleArabic: 'صورة الدم الكاملة (CBC)',
        titleEnglish: 'Complete Blood Count (CBC)',
        imageUrl: `/api/samples/${sample.id}/image?section=cbc`,
        printUrl: `/api/samples/${sample.id}/print?section=cbc`,
        testCount: cbcCount,
      });
    }

    if (gueCount > 0) {
      activeForms.push({
        section: 'gue',
        titleArabic: 'الفحص العام للإدرار (G.U.E)',
        titleEnglish: 'General Urine Examination (G.U.E)',
        imageUrl: `/api/samples/${sample.id}/image?section=gue`,
        printUrl: `/api/samples/${sample.id}/print?section=gue`,
        testCount: gueCount,
      });
    }

    if (gseCount > 0) {
      activeForms.push({
        section: 'gse',
        titleArabic: 'الفحص العام للخروج (G.S.E)',
        titleEnglish: 'General Stool Examination (G.S.E)',
        imageUrl: `/api/samples/${sample.id}/image?section=gse`,
        printUrl: `/api/samples/${sample.id}/print?section=gse`,
        testCount: gseCount,
      });
    }

    if (sfaCount > 0) {
      activeForms.push({
        section: 'sfa',
        titleArabic: 'فحص السائل المنوي (S.F.A)',
        titleEnglish: 'Seminal Fluid Analysis (S.F.A)',
        imageUrl: `/api/samples/${sample.id}/image?section=sfa`,
        printUrl: `/api/samples/${sample.id}/print?section=sfa`,
        testCount: sfaCount,
      });
    }

    if (amhCount > 0) {
      activeForms.push({
        section: 'amh',
        titleArabic: 'فحص هرمون مخزون المبيض (AMH)',
        titleEnglish: 'Anti-Mullerian Hormone (AMH)',
        imageUrl: `/api/samples/${sample.id}/image?section=amh`,
        printUrl: `/api/samples/${sample.id}/print?section=amh`,
        testCount: amhCount,
      });
    }

    if (bhcgCount > 0) {
      activeForms.push({
        section: 'bhcg',
        titleArabic: 'فحص الحمل الرقمي (β-HCG)',
        titleEnglish: 'Total Beta-HCG Assay',
        imageUrl: `/api/samples/${sample.id}/image?section=bhcg`,
        printUrl: `/api/samples/${sample.id}/print?section=bhcg`,
        testCount: bhcgCount,
      });
    }

    if (cultureCount > 0) {
      activeForms.push({
        section: 'culture',
        titleArabic: 'فحص المزرعة والحساسية (C&S)',
        titleEnglish: 'Microbiology Culture & Antibiogram',
        imageUrl: `/api/samples/${sample.id}/image?section=culture`,
        printUrl: `/api/samples/${sample.id}/print?section=culture`,
        testCount: cultureCount,
      });
    }

    if (specializedTests.length > 0) {
      activeForms.push({
        section: 'specialized',
        titleArabic: 'التقارير السريرية التخصصية',
        titleEnglish: 'Specialized Clinical Reports',
        imageUrl: `/api/samples/${sample.id}/image?section=specialized`,
        printUrl: `/api/samples/${sample.id}/print?section=specialized`,
        testCount: specializedTests.length,
      });
    }

    const totalForms = activeForms.length;

    // Patient Context for range / flag classification
    const patientContext = {
      gender: patient.gender,
      age: patient.age,
      ageYears: (patient as any).ageYears,
      ageMonths: (patient as any).ageMonths,
      ageDays: (patient as any).ageDays,
      birthDate: patient.birthDate,
      targetDate: sample.createdAt,
    };

    const sanitizeValueForWhatsAppSummary = (rawVal: string, testObj: any): string => {
      const trimmed = rawVal.trim();
      const isStructuredPayload =
        trimmed.startsWith('{') ||
        trimmed.startsWith('[CBC') ||
        trimmed.startsWith('[GUE') ||
        trimmed.startsWith('[G.U.E') ||
        trimmed.startsWith('[GSE') ||
        trimmed.startsWith('[G.S.E') ||
        trimmed.startsWith('[SEMEN') ||
        trimmed.startsWith('[S.F.A') ||
        trimmed.startsWith('[ANTI-MULLERIAN') ||
        trimmed.startsWith('[TOTAL BETA-HCG') ||
        trimmed.startsWith('[CULTURE') ||
        trimmed.startsWith('[MICROBIOLOGY') ||
        trimmed.includes('\n') ||
        Boolean(detectSpecializedClinicalForm(testObj));
      if (!isStructuredPayload) return trimmed;
      return 'التفاصيل الكاملة مرفقة في التقرير المصوّر أدناه';
    };

    // Build Clinical Results Summary Lines (respecting requestedTestIds, hidePrevious & includePrevious)
    const clinicalLines: WaTestLine[] = [];
    tests.forEach((t: any) => {
      const valStr = t.resultValue != null ? String(t.resultValue).trim() : '';
      if (!valStr) return;

      const displaySummaryVal = sanitizeValueForWhatsAppSummary(valStr, t.test || t);
      const isStructuredSummary = displaySummaryVal !== valStr;
      const evalNum = isStructuredSummary ? null : classifyResultRange(valStr, t.test || t, patientContext);
      const evalClinical = isStructuredSummary ? null : evaluateClinicalResult(valStr, t.test || t, patientContext);
      const effectiveFlag =
        evalNum?.isAbnormal
          ? evalNum.flag
          : evalClinical?.isAbnormal
            ? (evalClinical.status === 'LOW' ? 'LOW' : 'HIGH')
            : undefined;
      const testName = t.test?.name || t.name || t.testCode || 'Test';
      const testUnit = isStructuredSummary ? '' : (t.test?.unit || t.unit || '');

      let previous: { value: string; date: string } | undefined = undefined;
      const allowPrevious =
        !hidePrevious &&
        t.includePrevious !== false &&
        !isStructuredSummary &&
        t.previousValue &&
        String(t.previousValue).trim() !== '';
      if (allowPrevious) {
        previous = {
          value: String(t.previousValue),
          date: t.previousDate ? formatEnglishDate(t.previousDate) : '',
        };
      }

      clinicalLines.push({
        name: testName,
        value: displaySummaryVal,
        unit: testUnit,
        flag: effectiveFlag,
        previous,
      });
    });

    const ageLabel = formatClinicalAge(patient as any);
    const genderLabel =
      patient.gender === 'MALE' || patient.gender === 'ذكر'
        ? 'ذكر'
        : patient.gender === 'FEMALE' || patient.gender === 'أنثى' || patient.gender === 'انثى'
          ? 'أنثى'
          : '';
    const patientMeta = [ageLabel && ageLabel !== '-' ? ageLabel : '', genderLabel].filter(Boolean).join(' • ');

    const defaultGreeting = isDoctorRecipient
      ? buildDoctorResultWhatsAppMessage({
          labName,
          doctorName: resolvedDoctorName,
          patientName: patient.name,
          patientMeta,
          sampleNumber: sample.sampleNumber,
          date: sample.createdAt ? formatEnglishDate(sample.createdAt) : undefined,
          lines: clinicalLines,
        })
      : buildArabicWhatsAppClinicalMessage({
          labName,
          patientName: patient.name,
          sampleNumber: sample.sampleNumber,
          date: sample.createdAt ? formatEnglishDate(sample.createdAt) : undefined,
          lines: clinicalLines,
        });

    const formsWithCaptions = activeForms.map((f, idx) => ({
      ...f,
      caption: totalForms === 1
        ? defaultGreeting
        : `📄 صورة (${idx + 1}/${totalForms}): تقرير ${f.titleArabic} - عينة #${sample.sampleNumber}\nالمريض: ${patient.name}\n${labName}`,
    }));

    // Clean phone number for wa.me format (Iraqi 07x -> 9647x)
    let cleanPhone = patientPhone.replace(/[^0-9]/g, '');
    if (cleanPhone.startsWith('07') && cleanPhone.length === 11) {
      cleanPhone = '964' + cleanPhone.substring(1);
    } else if (cleanPhone.startsWith('7') && cleanPhone.length === 10) {
      cleanPhone = '964' + cleanPhone;
    }

    const waLink = cleanPhone ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(defaultGreeting)}` : null;

    // Active Server Dispatch via Built-in WhatsApp Web Engine (Baileys)
    if (body.autoSend === true || body.directSend === true) {
      const autoSendEnabled = (settings as any).whatsappAutoSendEnabled === true;
      const isForceSend = body.forceSend === true;
      const isManualDirectSend =
        isForceSend || (body.directSend === true && body.autoSend !== true);
      const isAutoSendTrigger = body.autoSend === true && !isForceSend;
      const isAuthorizedManualOperator =
        authGuard.via === 'SESSION' ||
        authGuard.via === 'LOOPBACK_SINGLE_USER' ||
        authGuard.via === 'LAN_DEVICE_SINGLE_USER';

      if (body.autoSend === true && isDoctorRecipient) {
        return NextResponse.json(
          {
            success: false,
            delivered: false,
            message: 'إرسال النتائج للطبيب المحيل متاح بالإرسال اليدوي المباشر فقط.',
          },
          { status: 403 }
        );
      }

      if (isAutoSendTrigger && !autoSendEnabled) {
        return NextResponse.json(
          {
            success: false,
            delivered: false,
            message: 'الإرسال التلقائي عبر واتساب معطل من الإعدادات. يرجى تفعيله من الإعدادات أولاً.',
          },
          { status: 403 }
        );
      }

      if (isManualDirectSend && !isAuthorizedManualOperator) {
        return NextResponse.json(
          {
            success: false,
            delivered: false,
            message:
              'الإرسال المباشر عبر واتساب غير مسموح إلا لمستخدم مسجل أو من الجهاز الرئيسي أو جهاز فرعي مقترن ومصرّح له.',
          },
          { status: 403 }
        );
      }

      if (!cleanPhone || cleanPhone.length < 8 || cleanPhone.length > 15) {
        return NextResponse.json(
          {
            success: false,
            delivered: false,
            message: isDoctorRecipient
              ? 'رقم هاتف الطبيب المحيل غير متوفر أو غير صالح للإرسال عبر واتساب.'
              : 'رقم هاتف المريض غير متوفر أو غير صالح للإرسال عبر واتساب.',
          },
          { status: 400 }
        );
      }

      // Proactively wake an idle/sleeping Baileys session with saved credentials on manual direct send
      // so it breaks out of the 5-minute slow recovery cooldown immediately without blocking or starting QR pairing.
      if (isManualDirectSend) {
        try {
          const waStatus = whatsappWebEngine.getStatus();
          if (!waStatus.connected && waStatus.hasSavedSession && !waStatus.conflictBlocked) {
            void Promise.resolve(whatsappWebEngine.wakeIfNeeded('manual_send')).catch(() => {});
          }
        } catch {
          // Best-effort non-blocking wake; outbox dispatch proceeds normally
        }
      }

      try {
        const safeArabicPatient = (patient.name || 'مريض').replace(/[\\/:*?"<>|\s]/g, '_');
        const customCaption = body.caption || defaultGreeting;

        let sendResult: any;
        let imagesSentCount = 0;
        let fellBackToPdf = false;
        const outboxItems: OutboxMediaItem[] = [];

        if (requestedFormat === 'pdf') {
          // Explicit PDF document mode via WhatsApp Web (Baileys)
          const pdfBuffer = body.pdfBase64
            ? Buffer.from(body.pdfBase64.includes(',') ? body.pdfBase64.split(',')[1] : body.pdfBase64, 'base64')
            : await generatePuppeteerPdf(sample.id, request.url, {
                section: body.section,
                paperSize: requestedPaperSize,
                hidePrevious,
                testIds: requestedTestIds.length > 0 ? requestedTestIds : undefined,
              });

          if (pdfBuffer.length > 100 * 1024 * 1024) {
            throw new Error('حجم ملف التقرير يتجاوز الحد المسموح به في واتساب');
          }

          imagesSentCount = 1;
          const pdfFileName = `تقرير_طبي_عينة_${sample.sampleNumber}_${safeArabicPatient}.pdf`;
          outboxItems.push({
            type: 'document',
            mediaBase64: toOutboxMediaBase64(pdfBuffer),
            fileName: pdfFileName,
            mimetype: 'application/pdf',
            caption: customCaption,
          });
        } else if (body.imagesBase64 && Array.isArray(body.imagesBase64) && body.imagesBase64.length > 0) {
          // Prepare array of separate report images
          const totalImg = body.imagesBase64.length;
          imagesSentCount = totalImg;
          for (let i = 0; i < totalImg; i++) {
            const rawBase64 = body.imagesBase64[i];
            const isFirst = i === 0;
            const imgCaption = totalImg === 1
              ? customCaption
              : isFirst
              ? `${customCaption}\n\n📄 (صورة 1 من ${totalImg}) - تقرير التحاليل الطبية المعتمد`
              : `📄 صورة (${i + 1} من ${totalImg}): تقرير التحاليل الطبية المعتمد - عينة #${sample.sampleNumber}\nالمريض: ${patient.name}\n${labName}`;

            const isJpeg = typeof rawBase64 === 'string' && rawBase64.startsWith('data:image/jpeg');
            const ext = isJpeg ? 'jpg' : 'png';
            const mime = isJpeg ? 'image/jpeg' : 'image/png';
            const imgFileName = `تقرير_طبي_عينة_${sample.sampleNumber}_صفحة_${i + 1}_${safeArabicPatient}.${ext}`;
            outboxItems.push({
              type: 'image',
              mediaBase64: toOutboxMediaBase64(rawBase64),
              fileName: imgFileName,
              mimetype: mime,
              caption: imgCaption,
            });
          }
        } else if (body.imageBase64 && typeof body.imageBase64 === 'string') {
          // Prepare high-resolution report image directly
          imagesSentCount = 1;
          const isJpeg = body.imageBase64.startsWith('data:image/jpeg');
          const imgFileName = `تقرير_طبي_عينة_${sample.sampleNumber}_${safeArabicPatient}.${isJpeg ? 'jpg' : 'png'}`;
          outboxItems.push({
            type: 'image',
            mediaBase64: toOutboxMediaBase64(body.imageBase64),
            fileName: imgFileName,
            mimetype: isJpeg ? 'image/jpeg' : 'image/png',
            caption: customCaption,
          });
        } else {
          // Automatically generate separate images for each page/card (e.g. Chemistry/Sugar + CBC + Urine/GUE)
          try {
            const reportImages = await generateReportImages(sample.id, request.url, {
              section: body.section,
              format: 'jpeg',
              paperSize: requestedPaperSize,
              hidePrevious,
              testIds: requestedTestIds.length > 0 ? requestedTestIds : undefined,
            });
            const totalImg = reportImages.length;
            imagesSentCount = totalImg;

            for (let i = 0; i < totalImg; i++) {
              const img = reportImages[i];
              const isFirst = i === 0;
              const imgCaption = totalImg === 1
                ? customCaption
                : isFirst
                ? `${customCaption}\n\n📄 (صورة 1 من ${totalImg}) - تقرير التحاليل الطبية المعتمد`
                : `📄 صورة (${i + 1} من ${totalImg}): تقرير التحاليل الطبية المعتمد - عينة #${sample.sampleNumber}\nالمريض: ${patient.name}\n${labName}`;

              const imgFileName = `تقرير_طبي_عينة_${sample.sampleNumber}_صفحة_${i + 1}_${safeArabicPatient}.jpg`;
              outboxItems.push({
                type: 'image',
                mediaBase64: toOutboxMediaBase64(img.buffer),
                fileName: imgFileName,
                mimetype: 'image/jpeg',
                caption: imgCaption,
              });
            }
          } catch (imgErr) {
            console.warn('[WhatsAppDispatch] Multi-image generation failed, falling back to PDF document:', imgErr);
            fellBackToPdf = true;
            // Fallback: Generate authentic Puppeteer PDF report matching the exact print template and logo
            const pdfBuffer = body.pdfBase64
              ? Buffer.from(body.pdfBase64.includes(',') ? body.pdfBase64.split(',')[1] : body.pdfBase64, 'base64')
              : await generatePuppeteerPdf(sample.id, request.url, {
                  section: body.section,
                  paperSize: requestedPaperSize,
                  hidePrevious,
                  testIds: requestedTestIds.length > 0 ? requestedTestIds : undefined,
                });

            if (pdfBuffer.length > 100 * 1024 * 1024) {
              throw new Error('حجم ملف التقرير يتجاوز الحد المسموح به في واتساب');
            }

            imagesSentCount = 1;
            const pdfFileName = `تقرير_طبي_عينة_${sample.sampleNumber}_${safeArabicPatient}.pdf`;
            outboxItems.push({
              type: 'document',
              mediaBase64: toOutboxMediaBase64(pdfBuffer),
              fileName: pdfFileName,
              mimetype: 'application/pdf',
              caption: customCaption,
            });
          }
        }

        if (isSqlitePrimaryEnabled()) {
          const allowManualResend = Boolean(body.forceSend) && !body.idempotencyKey;
          const outcome = await enqueueAndTryDispatchOutbox({
            channel: 'WHATSAPP_RESULT',
            sampleId: sample.id,
            idempotencyKey: body.idempotencyKey,
            allowResend: allowManualResend,
            waitForSocketMs: 10000,
            payload: {
              kind: 'WHATSAPP_RESULT',
              phone: cleanPhone,
              sampleId: sample.id,
              sampleNumber: sample.sampleNumber,
              patientName: patient.name,
              recipientRole,
              ...(isDoctorRecipient && resolvedDoctorName ? { doctorName: resolvedDoctorName } : {}),
              items: outboxItems,
              markDeliveredOnSuccess: shouldMarkDelivered,
            },
          });

          if (outcome.delivered) {
            if (!outcome.deduplicated) {
              if (shouldMarkDelivered) {
                await withAuditActor(request, () =>
                  markSampleDeliveredSql(sample.id, { channel: 'WHATSAPP_WEB', recipient: cleanPhone })
                );
                broadcastEvent('SAMPLE', 'UPDATE', sample.id, { status: 'DELIVERED' });
              } else if (isDoctorRecipient) {
                await withAuditActor(request, () =>
                  recordAuditLogSql({
                    action: 'DOCTOR_RESULT_SENT',
                    entity: 'SAMPLE',
                    entityId: sample.id,
                    details: `إرسال يدوي لتقرير العينة #${sample.sampleNumber} (${patient.name}) عبر واتساب إلى الطبيب المحيل ${doctorDisplayLabel} (${cleanPhone}) — ${outcome.imagesSentCount ?? imagesSentCount} مرفق (${requestedFormat.toUpperCase()}) بدون تغيير حالة تسليم المريض`,
                  })
                );
              }
            }

            const deliveredCount = outcome.imagesSentCount ?? imagesSentCount;
            const targetRecipientText = isDoctorRecipient
              ? `واتساب ${doctorDisplayLabel}`
              : `واتساب المريض (${patient.name})`;
            const successMsg = outcome.deduplicated
              ? `تم إرسال نفس التقرير الطبي مسبقاً إلى ${targetRecipientText} — لإعادة الإرسال يدوياً اضغط زر الإرسال.`
              : requestedFormat === 'pdf'
                ? `تم إرسال ملف PDF للتقرير الطبي إلى ${targetRecipientText} بنجاح ✓`
                : fellBackToPdf
                  ? `تعذر توليد صور التقرير مؤقتاً؛ تم إرسال ملف PDF للتقرير الطبي إلى ${targetRecipientText} بنجاح ✓`
                  : deliveredCount > 1
                    ? `تم إرسال ${deliveredCount} صور منفصلة للتقرير الطبي إلى ${targetRecipientText} بنجاح ✓`
                    : isDoctorRecipient
                      ? `تم إرسال التقرير الطبي إلى ${targetRecipientText} بنجاح ✓`
                      : `تم إرسال التقرير الطبي تلقائياً إلى ${targetRecipientText} بنجاح ✓`;

            return NextResponse.json({
              success: true,
              delivered: true,
              queued: false,
              jobId: outcome.jobId,
              deduplicated: outcome.deduplicated,
              messageId: outcome.messageId,
              sampleId: sample.id,
              sampleNumber: sample.sampleNumber,
              patientName: patient.name,
              patientPhone,
              cleanPhone,
              recipientRole,
              ...(isDoctorRecipient && resolvedDoctorName ? { doctorName: resolvedDoctorName } : {}),
              markedDelivered: shouldMarkDelivered,
              totalForms,
              imagesSentCount: deliveredCount,
              message: successMsg,
            });
          }

          if (outcome.queued) {
            return NextResponse.json(
              {
                success: true,
                delivered: false,
                queued: true,
                jobId: outcome.jobId,
                status: outcome.status,
                nextRetryAt: outcome.nextRetryAt,
                lastError: outcome.lastError || undefined,
                deduplicated: outcome.deduplicated,
                sampleId: sample.id,
                sampleNumber: sample.sampleNumber,
                patientName: patient.name,
                patientPhone,
                cleanPhone,
                recipientRole,
                ...(isDoctorRecipient && resolvedDoctorName ? { doctorName: resolvedDoctorName } : {}),
                markedDelivered: shouldMarkDelivered,
                totalForms,
                imagesSentCount,
                message: isDoctorRecipient
                  ? `تمت جدولة إرسال التقرير الطبي إلى ${doctorDisplayLabel} في صندوق الصادر (Outbox) وسيُرسل تلقائياً عند اتصال واتساب.`
                  : 'تمت جدولة إرسال التقرير الطبي في صندوق الصادر (Outbox) وسيُرسل تلقائياً عند اتصال واتساب.',
              },
              { status: 202 }
            );
          }

          return NextResponse.json(
            {
              success: false,
              delivered: false,
              queued: false,
              jobId: outcome.jobId,
              status: outcome.status,
              message: outcome.lastError || 'تعذر إرسال التقرير عبر جلسة واتساب ويب.',
            },
            { status: 500 }
          );
        }

        for (let i = 0; i < outboxItems.length; i++) {
          const item = outboxItems[i];
          sendResult = await whatsappWebEngine.sendMedia({
            phone: cleanPhone,
            type: item.type,
            mediaBuffer: item.mediaBase64,
            fileName: item.fileName,
            mimetype: item.mimetype,
            caption: item.caption,
          });
          if (i < outboxItems.length - 1) {
            await new Promise((r) => setTimeout(r, 350));
          }
        }

        // Mark sample as delivered in store ONLY when target is patient (never for referring doctor shares)
        if (shouldMarkDelivered) {
          await withAuditActor(request, () =>
            markSampleDeliveredSql(sample.id, { channel: 'WHATSAPP_WEB', recipient: cleanPhone })
          );
        } else if (isDoctorRecipient) {
          await withAuditActor(request, () =>
            recordAuditLogSql({
              action: 'DOCTOR_RESULT_SENT',
              entity: 'SAMPLE',
              entityId: sample.id,
              details: `إرسال يدوي لتقرير العينة #${sample.sampleNumber} (${patient.name}) عبر واتساب إلى الطبيب المحيل ${doctorDisplayLabel} (${cleanPhone}) — ${imagesSentCount} مرفق (${requestedFormat.toUpperCase()}) بدون تغيير حالة تسليم المريض`,
            })
          );
        }

        const targetRecipientText = isDoctorRecipient
          ? `واتساب ${doctorDisplayLabel}`
          : `واتساب المريض (${patient.name})`;
        const successMsg =
          requestedFormat === 'pdf'
            ? `تم إرسال ملف PDF للتقرير الطبي إلى ${targetRecipientText} بنجاح ✓`
            : fellBackToPdf
              ? `تعذر توليد صور التقرير مؤقتاً؛ تم إرسال ملف PDF للتقرير الطبي إلى ${targetRecipientText} بنجاح ✓`
              : imagesSentCount > 1
                ? `تم إرسال ${imagesSentCount} صور منفصلة للتقرير الطبي إلى ${targetRecipientText} بنجاح ✓`
                : isDoctorRecipient
                  ? `تم إرسال التقرير الطبي إلى ${targetRecipientText} بنجاح ✓`
                  : `تم إرسال التقرير الطبي تلقائياً إلى ${targetRecipientText} بنجاح ✓`;

        return NextResponse.json({
          success: true,
          delivered: true,
          messageId: sendResult?.messageId,
          sampleId: sample.id,
          sampleNumber: sample.sampleNumber,
          patientName: patient.name,
          patientPhone,
          cleanPhone,
          recipientRole,
          ...(isDoctorRecipient && resolvedDoctorName ? { doctorName: resolvedDoctorName } : {}),
          markedDelivered: shouldMarkDelivered,
          totalForms,
          imagesSentCount,
          message: successMsg,
        });
      } catch (fErr: any) {
        console.error('[WhatsAppDispatch] Error:', fErr);
        return NextResponse.json(
          {
            success: false,
            delivered: false,
            message: fErr?.message || 'تعذر إرسال التقرير عبر جلسة واتساب ويب.',
          },
          { status: 500 }
        );
      }
    }

    return NextResponse.json({
      success: true,
      delivered: false,
      sampleId: sample.id,
      sampleNumber: sample.sampleNumber,
      patientName: patient.name,
      patientPhone,
      cleanPhone,
      totalForms,
      forms: formsWithCaptions,
      defaultGreeting,
      waLink,
      message: `تم تجهيز ${totalForms} صور للفورمات الطبية للإرسال عبر واتساب بنجاح.`,
    });
  } catch (err: any) {
    console.error('[WhatsAppDispatch] Error:', err);
    return safeApiErrorResponse(err, 'فشل تجهيز إرسال الواتساب', { logTag: 'whatsapp_send_result' });
  }
}
