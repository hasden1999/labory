import {
  partitionSampleTestsToTubes,
  type TubeClassificationOptions,
} from '@lab-manager/domain';
import { UnifiedCartItem, UnifiedTubeBadge } from '../model/types';
import { formatTestDisplayName } from '../../../lib/formatters';

/**
 * Derives required specimen collection tubes and containers from the selected cart items
 * using the unified `@lab-manager/domain` CLSI Order-of-Draw classifier so intake badges
 * match printed thermal barcode labels 100%.
 */
export function deriveTubeBadges(
  tests: UnifiedCartItem[],
  options: TubeClassificationOptions = {}
): UnifiedTubeBadge[] {
  if (!tests || !Array.isArray(tests) || tests.length === 0) {
    return [];
  }

  const planned = partitionSampleTestsToTubes(
    tests.map((t) => ({
      testId: t.id,
      code: t.code || t.id,
      name: formatTestDisplayName(t.name, t.code || t.id) || t.name || t.code || t.id,
      category: t.category,
      sampleType: t.sampleType,
      tubeType: t.tubeType,
      categoryUserEdited: Boolean(t.categoryUserEdited),
    })),
    options
  );

  // Aggregate counts when a tube type splits into multiple tubes (e.g., >10 chemistry tests)
  const byCode = new Map<string, UnifiedTubeBadge>();
  for (const plan of planned) {
    const existing = byCode.get(plan.tubeCode);
    const names = plan.tests.map((item) => item.name);
    const codes = plan.tests.map((item) => item.code);
    if (existing) {
      existing.count += 1;
      existing.testNames.push(...names);
      existing.testCodes = [...(existing.testCodes || []), ...codes];
    } else {
      const badgeColor = plan.tubeCode === 'SST' ? '#d28a00' : plan.colorHex;
      byCode.set(plan.tubeCode, {
        id: plan.tubeCode.toLowerCase(),
        name: plan.shortTagEn || plan.tubeCode,
        tubeType: plan.shortTagEn || plan.tubeCode,
        color: badgeColor,
        bg: plan.bgTint,
        dotColor: badgeColor,
        count: 1,
        testNames: [...names],
        testCodes: [...codes],
      });
    }
  }

  return Array.from(byCode.values());
}
