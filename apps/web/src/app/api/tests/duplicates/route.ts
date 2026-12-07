import { NextResponse } from 'next/server';
import {
  getTestUsageCountsSql,
  isSqlitePrimaryEnabled,
  listCatalogTestsSql,
  scanAndMergeDuplicateTestsSql,
} from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

const KNOWN_CLINICAL_SYNONYMS = [
  { label: 'Hemoglobin / Hb / HGB', keywords: ['hb', 'hgb', 'hemoglobin', 'خضاب الدم', 'الهيموغلوبين'] },
  { label: 'Hematocrit / PCV / HCT', keywords: ['hct', 'pcv', 'hematocrit', 'مكداس الدم'] },
  { label: 'CK-MB / Creatine Kinase-MB', keywords: ['ckmb', 'ck-mb', 'creatine kinase-mb'] },
  { label: 'Blood Urea / BUN', keywords: ['urea', 'bun', 'يوريا الدم'] },
  { label: 'Blood Sugar / Glucose / FBS', keywords: ['fbs', 'fasting blood sugar', 'fasting glucose', 'سكر الدم الصائم'] },
];

function computeFuzzyMatches(tests: any[], usageCount: Record<string, any>) {
  const fuzzyGroups: any[] = [];
  for (const cluster of KNOWN_CLINICAL_SYNONYMS) {
    const matched = tests.filter((t) => {
      const combined = `${t.name || ''} ${t.code || ''} ${t.arabicName || ''}`.toLowerCase();
      return cluster.keywords.some((k) => combined.includes(k.toLowerCase()));
    });
    if (matched.length > 1) {
      fuzzyGroups.push({
        clusterLabel: cluster.label,
        tests: matched.map((m) => ({
          id: m.id,
          code: m.code,
          name: m.name,
          arabicName: m.arabicName,
          price: m.price,
          usageCount: usageCount[m.id]?.total || 0,
        })),
      });
    }
  }
  return fuzzyGroups;
}

export async function GET(req: Request) {
  const rbacGuard = await enforceApiRbac(req, { routePath: '/api/tests/duplicates', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { searchParams } = new URL(req.url);
    const action = searchParams.get('action'); // 'dry-run' (default) or 'merge'

    const testsBefore = (await listCatalogTestsSql()).filter((t: any) => t.active !== false);
    const countBefore = testsBefore.length;
    const usageCount = await getTestUsageCountsSql();
    const fuzzyGroups = computeFuzzyMatches(testsBefore, usageCount);

    const outcome = await withAuditActor(req, () =>
      scanAndMergeDuplicateTestsSql({ dryRun: action !== 'merge' })
    );

    const exactDuplicateGroups = (outcome.groups || []).map((g) => ({
      normalizedKey: g.key,
      primaryTest: g.keeper,
      duplicateTests: g.duplicates,
      keeper: g.keeper,
      duplicates: g.duplicates,
    }));

    if (action !== 'merge') {
      return NextResponse.json({
        success: true,
        mode: 'dry-run',
        countBefore,
        exactDuplicateGroupsCount: exactDuplicateGroups.length,
        exactDuplicateGroups,
        fuzzyMatchesForReview: fuzzyGroups,
      });
    }

    if (isSqlitePrimaryEnabled() && outcome.mergedCount > 0) {
      broadcastEvent('SETTING', 'UPDATE', 'tests_catalog');
    }

    const testsAfter = (await listCatalogTestsSql()).filter((t: any) => t.active !== false);
    const mergedDetails = exactDuplicateGroups.flatMap((g) =>
      g.duplicateTests.map((dup) => ({
        mergedId: dup.id,
        mergedName: dup.name,
        targetId: g.primaryTest.id,
        targetName: g.primaryTest.name,
      }))
    );

    return NextResponse.json({
      success: true,
      mode: 'merge',
      countBefore,
      removedCount: outcome.mergedCount,
      reassignedSamples: outcome.reassignedSamples,
      countAfter: testsAfter.length,
      mergedDetails,
      fuzzyMatchesForReview: fuzzyGroups,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل فحص أو دمج الفحوصات المكررة', { logTag: 'tests_duplicates' });
  }
}
