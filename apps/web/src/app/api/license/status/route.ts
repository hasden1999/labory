import { NextResponse } from 'next/server';
import {
  getLegacyHwid,
  getMachineHWID,
  verifyLicenseKey,
  createLicenseTamperSeal,
  verifyLicenseTamperSeal,
  type SignedRevocationManifest,
} from '../../../../lib/licensing';
import {
  applyVerifiedManifestToStore,
  DEFAULT_REVOCATION_MESSAGE,
  evaluateEffectiveRevocation,
  fetchVerifiedRevocationManifest,
  triggerRevocationSyncInBackground,
} from '../../../../lib/licenseRevocation';
import {
  findActiveSqlLicenses,
  getFirstInstallationTimestampSql,
  getLicenseStoreSql,
  getMaxHistoricalActivityTimeMsSql,
  recordLicenseRowSql,
  updateLicenseStoreSql,
} from '../../../../lib/repos';

export const dynamic = 'force-dynamic';

const CLOCK_CHECK_PERSIST_INTERVAL_MS = 30 * 60 * 1000; // Persist monotonic clock markers at most once every 30 minutes

function shouldPersistClockCheck(nowMs: number, lastClockCheckIso?: string | null, prevMonotonicIso?: string | null): boolean {
  if (!lastClockCheckIso || !prevMonotonicIso) return true;
  const lastMs = Date.parse(lastClockCheckIso);
  if (!Number.isFinite(lastMs)) return true;
  return nowMs - lastMs >= CLOCK_CHECK_PERSIST_INTERVAL_MS || nowMs < lastMs;
}

export async function GET(request: Request) {
  try {
    const hwid = getMachineHWID();
    const legacyHwid = getLegacyHwid();
    const license = await getLicenseStoreSql();
    let forceRevocationRefresh = false;
    try {
      const reqUrl = (request as Request | undefined)?.url;
      if (reqUrl) {
        const parsedUrl = new URL(reqUrl);
        forceRevocationRefresh = parsedUrl.searchParams.get('refreshRevocation') === '1';
      }
    } catch {
      forceRevocationRefresh = false;
    }

    const DEVELOPER_PHONE = '07764271130';
    const DEVELOPER_WHATSAPP = '9647764271130';
    const TRIAL_DAYS = 2; // Strict 2-day trial as requested

    const now = new Date();
    const nowMs = now.getTime();

    // -------------------------------------------------------------------------
    // 1. Monotonic Clock & Tamper Verification
    // -------------------------------------------------------------------------
    let maxHistoricalTimeMs = 0;

    // Check local KV/store monotonic marker
    if (license?.maxMonotonicTime) {
      const parsed = new Date(license.maxMonotonicTime).getTime();
      if (!isNaN(parsed) && parsed > maxHistoricalTimeMs) {
        maxHistoricalTimeMs = parsed;
      }
    }
    if (license?.lastClockCheck) {
      const parsed = new Date(license.lastClockCheck).getTime();
      if (!isNaN(parsed) && parsed > maxHistoricalTimeMs) {
        maxHistoricalTimeMs = parsed;
      }
    }

    // Cross-verify with SQLite database (latest sample / patient / audit log)
    try {
      const dbMaxTimeMs = await getMaxHistoricalActivityTimeMsSql();
      if (dbMaxTimeMs > maxHistoricalTimeMs) {
        maxHistoricalTimeMs = dbMaxTimeMs;
      }
    } catch {
      // Ignored if SQLite connection unavailable
    }

    // If system clock was rolled back more than 15 minutes before highest recorded time:
    let isClockTampered = false;
    if (maxHistoricalTimeMs > 0 && nowMs < (maxHistoricalTimeMs - 15 * 60 * 1000)) {
      isClockTampered = true;
    }

    if (isClockTampered) {
      return NextResponse.json({
        status: 'CLOCK_TAMPERED',
        hardwareId: hwid,
        isLicensed: false,
        isTrial: false,
        isExpired: true,
        isClockTampered: true,
        daysLeft: 0,
        hoursLeft: 0,
        developerPhone: DEVELOPER_PHONE,
        developerWhatsApp: DEVELOPER_WHATSAPP,
        message: 'تم اكتشاف تلاعب في ساعة النظام (تأخير التاريخ والوقت)! يرجى ضبط تاريخ ووقت الكمبيوتر بشكل دقيق لإعادة تنشيط البرنامج.',
      });
    }

    // -------------------------------------------------------------------------
    // 1.5. SQLite Auto-Recovery Fallback
    // If local store has no active license, check SQLite License rows for active key
    // -------------------------------------------------------------------------
    let activeLicense = license;
    if (!activeLicense || !activeLicense.isActivated || !activeLicense.licenseKey) {
      try {
        const allSqlLicenses = await findActiveSqlLicenses();
        const sqliteLicenses = allSqlLicenses.filter(
          (l) => l.tier !== 'TRIAL' && new Date(l.expiryDate).getTime() > nowMs
        );

        const tierWeights: Record<string, number> = {
          LIFETIME: 100,
          YEARLY: 80,
          MONTHLY: 60,
          WEEKLY: 40,
          TWO_DAYS: 20,
        };

        sqliteLicenses.sort((a, b) => {
          const weightA = tierWeights[a.tier?.toUpperCase() || ''] || 0;
          const weightB = tierWeights[b.tier?.toUpperCase() || ''] || 0;
          if (weightA !== weightB) return weightB - weightA;
          return new Date(b.expiryDate).getTime() - new Date(a.expiryDate).getTime();
        });

        for (const candidate of sqliteLicenses) {
          if (
            candidate.signature &&
            (candidate.signature.startsWith('LIC2-') || candidate.signature.startsWith('LIC-'))
          ) {
            const recoveryVerif = verifyLicenseKey(candidate.signature, hwid);
            if (recoveryVerif.valid && recoveryVerif.payload) {
              console.log('[License] Restored valid active license from SQLite database to local store.');
              const nowIso = now.toISOString();
              const seal = createLicenseTamperSeal({
                hardwareId: hwid,
                isActivated: true,
                licenseKey: candidate.signature,
                tier: recoveryVerif.payload.tier,
                trialExpiresAt: recoveryVerif.payload.expiryDate,
                maxMonotonicTime: nowIso,
              });
              activeLicense = await updateLicenseStoreSql({
                isActivated: true,
                hardwareId: hwid,
                licenseKey: candidate.signature,
                tier: recoveryVerif.payload.tier,
                expiryDate: recoveryVerif.payload.expiryDate,
                labName: recoveryVerif.payload.labName,
                activatedAt: nowIso,
                maxMonotonicTime: nowIso,
                tamperSeal: seal,
                isTampered: false,
                isClockTampered: false,
              });
              break;
            }
          }
        }
      } catch (e: any) {
        console.warn('[License] SQLite recovery fallback warning:', e?.message);
      }
    }

    // -------------------------------------------------------------------------
    // 1.75. Remote & Persisted Hardware-ID Revocation Check (Ed25519-Signed, Fail-Open)
    //       - 0ms latency impact on normal requests (non-blocking background refresh)
    //       - Never affects activated labs unless explicitly listed with valid Ed25519 signature
    // -------------------------------------------------------------------------
    const activeKeyVerification =
      activeLicense && activeLicense.isActivated && activeLicense.licenseKey
        ? verifyLicenseKey(activeLicense.licenseKey, hwid)
        : null;
    const verifiedLicenseIssuedAt =
      activeKeyVerification?.valid && activeKeyVerification.payload?.issuedAt
        ? activeKeyVerification.payload.issuedAt
        : null;

    let refreshedManifest: SignedRevocationManifest | null = null;
    if (forceRevocationRefresh) {
      refreshedManifest = await fetchVerifiedRevocationManifest({ force: true });
      if (refreshedManifest) {
        try {
          await applyVerifiedManifestToStore({
            manifest: refreshedManifest,
            hardwareId: hwid,
            legacyHardwareId: legacyHwid,
            currentLicense: activeLicense,
            verifiedLicenseIssuedAt,
            persistUpdate: updateLicenseStoreSql,
          });
          activeLicense = await getLicenseStoreSql();
        } catch {
          // Fail-open on transient SQLite errors
        }
      }
    } else {
      triggerRevocationSyncInBackground({
        hardwareId: hwid,
        legacyHardwareId: legacyHwid,
        currentLicense: activeLicense,
        verifiedLicenseIssuedAt,
        persistUpdate: updateLicenseStoreSql,
      });
    }

    const revocationState = evaluateEffectiveRevocation({
      hardwareId: hwid,
      legacyHardwareId: legacyHwid,
      license: activeLicense,
      verifiedLicenseIssuedAt,
      verifiedManifest: refreshedManifest,
    });

    if (revocationState.isRevoked) {
      return NextResponse.json({
        status: 'REVOKED',
        hardwareId: hwid,
        isLicensed: false,
        isTrial: false,
        isExpired: true,
        isRevoked: true,
        revokedAt: revocationState.revokedAt,
        revokedReason: revocationState.revokedReason || DEFAULT_REVOCATION_MESSAGE,
        isClockTampered: false,
        daysLeft: 0,
        hoursLeft: 0,
        developerPhone: DEVELOPER_PHONE,
        developerWhatsApp: DEVELOPER_WHATSAPP,
        message: revocationState.revokedReason || DEFAULT_REVOCATION_MESSAGE,
      });
    }

    // -------------------------------------------------------------------------
    // 2. Case 1: Activated with Paid / Assigned License Key
    // -------------------------------------------------------------------------
    if (activeLicense && activeLicense.isActivated && activeLicense.licenseKey) {
      const verification = activeKeyVerification || verifyLicenseKey(activeLicense.licenseKey, hwid);

      if (verification.valid && verification.payload) {
        const expiryDate = new Date(verification.payload.expiryDate);
        const diffMs = expiryDate.getTime() - nowMs;
        const daysLeft = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
        const isExpired = now > expiryDate || diffMs <= 0;

        // Advance monotonic timestamp in SQLite only when interval elapsed (keeps routine status checks read-only)
        const updatedMonotonic = nowMs > maxHistoricalTimeMs ? now.toISOString() : (activeLicense.maxMonotonicTime || now.toISOString());
        if (shouldPersistClockCheck(nowMs, activeLicense.lastClockCheck, activeLicense.maxMonotonicTime)) {
          await updateLicenseStoreSql({
            lastClockCheck: now.toISOString(),
            maxMonotonicTime: updatedMonotonic,
          });
        }

        let displayMessage = 'نسخة مرخصة ومدعومة رسمياً';
        const tier = verification.payload.tier;
        if (tier === 'LIFETIME') {
          displayMessage = 'نسخة مرخصة دائمية مدى الحياة (LIFETIME)';
        } else if (tier === 'TWO_DAYS') {
          displayMessage = isExpired 
            ? 'انتهت صلاحية باقة التفعيل ليومين، يرجى التجديد أو التفعيل الدائم' 
            : `الاشتراك نشط لمدة يومين (متبقي ${daysLeft} ${daysLeft === 1 ? 'يوم واحد' : 'يومين'})`;
        } else if (tier === 'WEEKLY') {
          displayMessage = isExpired 
            ? 'انتهت صلاحية باقة الأسبوع، يرجى التجديد أو التفعيل الدائم' 
            : `الاشتراك نشط لمدة أسبوع (متبقي ${daysLeft} أيام)`;
        } else {
          displayMessage = isExpired 
            ? `انتهت صلاحية الترخيص (${tier})، يرجى التجديد` 
            : `الاشتراك نشط ومفعل (متبقي ${daysLeft} يوماً)`;
        }

        return NextResponse.json({
          status: isExpired ? 'EXPIRED' : 'ACTIVE',
          hardwareId: hwid,
          isLicensed: !isExpired,
          isTrial: false,
          isExpired,
          isClockTampered: false,
          tier: verification.payload.tier,
          daysLeft,
          expiryDate: verification.payload.expiryDate,
          labName: verification.payload.labName,
          developerPhone: DEVELOPER_PHONE,
          developerWhatsApp: DEVELOPER_WHATSAPP,
          message: displayMessage,
        });
      }

      // DO NOT DESTROY/WIPE LICENSE ON TEMPORARY MISMATCH!
      return NextResponse.json({
        status: 'INVALID',
        hardwareId: hwid,
        isLicensed: false,
        isTrial: false,
        isExpired: true,
        isClockTampered: false,
        developerPhone: DEVELOPER_PHONE,
        developerWhatsApp: DEVELOPER_WHATSAPP,
        message: verification.message || 'مفتاح الترخيص غير صالح أو غير معتمد لهذا الجهاز.',
      });
    }

    // -------------------------------------------------------------------------
    // 3. Case 2: Free 2-Day Trial & Anti-Reset Inspection
    // -------------------------------------------------------------------------
    const currentLicense = await getLicenseStoreSql();
    let trialFirstRun = currentLicense?.firstRunDate;
    let trialExpiresAt = currentLicense?.trialExpiresAt;
    let trialFinished = !!currentLicense?.trialFinished;

    // Check File Integrity Seal if trial was previously initialized
    if (trialFirstRun && trialExpiresAt && currentLicense?.tamperSeal) {
      const isSealValid = verifyLicenseTamperSeal({
        hardwareId: hwid,
        firstRunDate: trialFirstRun,
        trialExpiresAt: trialExpiresAt,
        maxMonotonicTime: currentLicense.maxMonotonicTime,
        isActivated: false,
        licenseKey: '',
        tier: 'TRIAL',
      }, currentLicense.tamperSeal);

      if (!isSealValid) {
        return NextResponse.json({
          status: 'FILE_TAMPERED',
          hardwareId: hwid,
          isLicensed: false,
          isTrial: true,
          isExpired: true,
          isClockTampered: false,
          isTampered: true,
          developerPhone: DEVELOPER_PHONE,
          developerWhatsApp: DEVELOPER_WHATSAPP,
          message: 'تم رصد تعديل يدوي غير مصرح به على ملفات ترخيص النظام! يرجى التواصل مع المطور لتفعيل نسختك المعتمدة.',
        });
      }
    }

    // Anti-Reset Check: If KV store has no trial, check if SQLite has historical records
    if (!trialFirstRun || !trialExpiresAt) {
      let isPriorInstallation = false;
      let priorDate: string | null = null;

      try {
        const priorInstallMs = await getFirstInstallationTimestampSql();
        if (priorInstallMs && priorInstallMs > 0) {
          isPriorInstallation = true;
          priorDate = new Date(priorInstallMs).toISOString();
        }

        const allSqlLicenses = await findActiveSqlLicenses();
        const priorTrial = allSqlLicenses.find((l) => l.hardwareId === hwid);
        if (priorTrial) {
          isPriorInstallation = true;
          trialExpiresAt = priorTrial.expiryDate;
        }
      } catch {
        // Fallback
      }

      if (isPriorInstallation) {
        // Check if prior trial or oldest sample is still within the 48-hour (2-day) trial window
        let stillValid = false;
        if (trialExpiresAt && new Date(trialExpiresAt).getTime() > nowMs) {
          stillValid = true;
        } else if (priorDate && (nowMs - new Date(priorDate).getTime() < TRIAL_DAYS * 24 * 60 * 60 * 1000)) {
          const exp = new Date(new Date(priorDate).getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1000);
          if (exp.getTime() > nowMs) {
            trialExpiresAt = exp.toISOString();
            stillValid = true;
          }
        }

        if (stillValid) {
          trialFirstRun = priorDate || new Date(new Date(trialExpiresAt!).getTime() - TRIAL_DAYS * 24 * 60 * 60 * 1000).toISOString();
          trialFinished = false;
        } else {
          // File was deleted or 48-hour trial window legitimately lapsed! Deny fresh trial and force lock.
          trialFirstRun = priorDate || new Date(nowMs - (TRIAL_DAYS + 1) * 24 * 60 * 60 * 1000).toISOString();
          trialExpiresAt = trialExpiresAt || new Date(nowMs - 1000).toISOString();
          trialFinished = true;
        }
      } else {
        // Legitimate fresh first run: Initialize 2-Day Trial
        trialFirstRun = now.toISOString();
        const exp = new Date(nowMs + TRIAL_DAYS * 24 * 60 * 60 * 1000);
        trialExpiresAt = exp.toISOString();

        // Mirror initial trial record into SQLite
        try {
          await recordLicenseRowSql({
            hardwareId: hwid,
            signature: 'INITIAL_2_DAYS_FREE_TRIAL',
            expiryDate: exp,
            tier: 'TRIAL',
          });
        } catch {
          // Ignored
        }
      }

      // Generate HMAC seal for fresh trial
      const newSeal = createLicenseTamperSeal({
        hardwareId: hwid,
        firstRunDate: trialFirstRun,
        trialExpiresAt: trialExpiresAt,
        maxMonotonicTime: now.toISOString(),
        isActivated: false,
        licenseKey: '',
        tier: 'TRIAL',
      });

      await updateLicenseStoreSql({
        hardwareId: hwid,
        isActivated: false,
        firstRunDate: trialFirstRun,
        trialExpiresAt: trialExpiresAt,
        lastClockCheck: now.toISOString(),
        maxMonotonicTime: now.toISOString(),
        tamperSeal: newSeal,
        trialFinished,
      });
    }

    // Advance monotonic tracker and update seal only when interval elapsed (fresh trials already persisted above)
    if (
      currentLicense?.firstRunDate &&
      currentLicense?.trialExpiresAt &&
      shouldPersistClockCheck(nowMs, currentLicense.lastClockCheck, currentLicense.maxMonotonicTime)
    ) {
      const updatedMonotonic = nowMs > maxHistoricalTimeMs ? now.toISOString() : (currentLicense?.maxMonotonicTime || now.toISOString());
      const updatedSeal = createLicenseTamperSeal({
        hardwareId: hwid,
        firstRunDate: trialFirstRun || now.toISOString(),
        trialExpiresAt: trialExpiresAt || now.toISOString(),
        maxMonotonicTime: updatedMonotonic,
        isActivated: false,
        licenseKey: '',
        tier: 'TRIAL',
      });

      await updateLicenseStoreSql({
        lastClockCheck: now.toISOString(),
        maxMonotonicTime: updatedMonotonic,
        tamperSeal: updatedSeal,
      });
    }

    const trialExpDate = new Date(trialExpiresAt || now.toISOString());
    const trialDiffMs = trialExpDate.getTime() - nowMs;
    const maxTrialHours = TRIAL_DAYS * 24;
    const isTrialExpired = trialFinished || now > trialExpDate || trialDiffMs <= 0;
    const trialDaysLeft = isTrialExpired
      ? 0
      : Math.min(TRIAL_DAYS, Math.max(1, Math.ceil(trialDiffMs / (1000 * 60 * 60 * 24))));
    const trialHoursLeft = isTrialExpired
      ? 0
      : Math.min(maxTrialHours, Math.max(1, Math.ceil(trialDiffMs / (1000 * 60 * 60))));

    if (isTrialExpired) {
      if (!currentLicense?.trialFinished) {
        await updateLicenseStoreSql({ trialFinished: true });
      }

      return NextResponse.json({
        status: 'EXPIRED',
        hardwareId: hwid,
        isLicensed: false,
        isTrial: true,
        isExpired: true,
        isClockTampered: false,
        daysLeft: 0,
        hoursLeft: 0,
        expiryDate: trialExpiresAt,
        developerPhone: DEVELOPER_PHONE,
        developerWhatsApp: DEVELOPER_WHATSAPP,
        message: 'انتهت الفترة التجريبية المجانية (يومين). يرجى إرسال كود بصمة الجهاز إلى المطور لتفعيل البرنامج بشكل دائم أو مؤقت.',
      });
    }

    // Trial is ACTIVE! (Exact 48-hour free trial window: 1..48 hours)
    const timeRemainingMsg = `فترتك التجريبية المجانية نشطة — متبقي ${trialHoursLeft} ساعة`;

    return NextResponse.json({
      status: 'TRIAL',
      hardwareId: hwid,
      isLicensed: true,
      isTrial: true,
      isExpired: false,
      isClockTampered: false,
      tier: 'TRIAL',
      daysLeft: trialDaysLeft,
      hoursLeft: trialHoursLeft,
      expiryDate: trialExpiresAt,
      developerPhone: DEVELOPER_PHONE,
      developerWhatsApp: DEVELOPER_WHATSAPP,
      message: timeRemainingMsg,
    });

  } catch (err: any) {
    return NextResponse.json(
      {
        status: 'ERROR',
        hardwareId: 'LAB-ERROR-READING-HWID',
        isLicensed: false,
        message: 'حدث خطأ في فحص ترخيص النظام: ' + (err?.message || ''),
      },
      { status: 500 }
    );
  }
}
