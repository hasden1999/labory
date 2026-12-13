import { NextResponse } from 'next/server';
import {
  getLegacyHwid,
  getMachineHWID,
  verifyLicenseKey,
  createLicenseTamperSeal,
  isLicenseSupersedingRevocation,
} from '../../../../lib/licensing';
import { evaluateEffectiveRevocation } from '../../../../lib/licenseRevocation';
import { getLicenseStoreSql, recordLicenseRowSql, updateLicenseStoreSql } from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const licenseKey = body?.licenseKey?.trim() || '';

    if (!licenseKey) {
      return NextResponse.json({ message: 'يرجى إدخال كود التفعيل المستلم من الأدمن' }, { status: 400 });
    }

    const currentHwid = getMachineHWID();
    const legacyHwid = getLegacyHwid();
    const verification = verifyLicenseKey(licenseKey, currentHwid);

    if (!verification.valid || !verification.payload) {
      return NextResponse.json({ message: verification.message }, { status: 400 });
    }

    // Prevent bypassing an active remote/local revocation with an older license key,
    // while allowing instant offline unban via any freshly issued LIC2- key (issuedAt > revokedAt).
    const existingLicense = await getLicenseStoreSql();
    const currentRevocation = evaluateEffectiveRevocation({
      hardwareId: currentHwid,
      legacyHardwareId: legacyHwid,
      license: existingLicense,
      verifiedLicenseIssuedAt: null,
    });
    if (
      currentRevocation.isRevoked &&
      !isLicenseSupersedingRevocation(verification.payload.issuedAt, currentRevocation.revokedAt)
    ) {
      return NextResponse.json(
        {
          message:
            'هذه النسخة موقوفة حالياً من قِبل الإدارة. لإعادة التفعيل يلزم إدخال مفتاح تفعيل جديد صادر بعد تاريخ الإيقاف.',
        },
        { status: 403 }
      );
    }

    const nowIso = new Date().toISOString();
    const seal = createLicenseTamperSeal({
      hardwareId: currentHwid,
      isActivated: true,
      licenseKey,
      tier: verification.payload.tier,
      trialExpiresAt: verification.payload.expiryDate,
      maxMonotonicTime: nowIso,
    });

    // Save activated license to persistent store (KV + License table)
    const saved = await withAuditActor(request, () =>
      updateLicenseStoreSql({
        isActivated: true,
        hardwareId: currentHwid,
        licenseKey,
        tier: verification.payload!.tier,
        expiryDate: verification.payload!.expiryDate,
        labName: verification.payload!.labName,
        activatedAt: nowIso,
        maxMonotonicTime: nowIso,
        tamperSeal: seal,
        isTampered: false,
        isClockTampered: false,
        ...(currentRevocation.isRevoked
          ? {
              isRevoked: false,
              revokedAt: '',
              revokedReason: '',
              revocationSeal: '',
            }
          : {}),
      })
    );

    // Mirror to SQLite License table explicitly if available
    try {
      await recordLicenseRowSql({
        hardwareId: currentHwid,
        signature: licenseKey,
        expiryDate: verification.payload.expiryDate,
        tier: String(verification.payload.tier),
      });
    } catch {
      // Ignored if duplicate or non-fatal
    }

    return NextResponse.json({
      success: true,
      message: 'تم تفعيل ترخيص البرنامج بنجاح! شكراً لاختياركم نظام لابريو الطبي.',
      hardwareId: currentHwid,
      tier: saved.tier,
      expiryDate: saved.expiryDate,
    });
  } catch (err: any) {
    return NextResponse.json({ message: 'فشل تفعيل الترخيص: ' + (err?.message || 'خطأ غير معروف') }, { status: 500 });
  }
}
