import { GroupBucket, GroupableTest, groupTests } from '@lab-manager/domain';

export interface ResultsGridGroupedView<T extends GroupableTest> {
  sections: GroupBucket<T>[];
  orderedVisibleTests: T[];
  orderedVisibleTestIds: string[];
}

/**
 * Builds the hierarchical clinical section view for `ResultsGridPanel` (`groupTests(..., 'specialty')`)
 * and guarantees that 100% of `selectedTests` appear in visual render order across BOTH
 * `sec.groups[].tests` and `sec.directTests` (including `categoryUserEdited: true` tests such as
 * UREA / CREAT / Lipid / VITD / CRP / custom lab-created tests, and ungrouped tests).
 */
export function buildResultsGridGroupedView<T extends GroupableTest>(
  selectedTests: T[],
  groupingMode: 'category' | 'specialty' = 'specialty'
): ResultsGridGroupedView<T> {
  if (!Array.isArray(selectedTests) || selectedTests.length === 0) {
    return {
      sections: [],
      orderedVisibleTests: [],
      orderedVisibleTestIds: [],
    };
  }

  const effectiveMode = groupingMode === 'category' ? 'category' : 'specialty';
  const grouped = groupTests(selectedTests, effectiveMode);
  const sections: GroupBucket<T>[] = grouped.sections.map((sec) => ({
    ...sec,
    groups: Array.isArray(sec.groups) ? sec.groups : [],
    directTests: Array.isArray(sec.directTests) ? sec.directTests : [],
  }));

  const seenIds = new Set<string>();
  const orderedVisibleTests: T[] = [];

  for (const sec of sections) {
    for (const grp of sec.groups) {
      for (const test of grp.tests) {
        if (!seenIds.has(test.id)) {
          seenIds.add(test.id);
          orderedVisibleTests.push(test);
        }
      }
    }
    for (const test of sec.directTests) {
      if (!seenIds.has(test.id)) {
        seenIds.add(test.id);
        orderedVisibleTests.push(test);
      }
    }
  }

  // Defensive zero-drop invariant: if any selected test was ever omitted by grouping,
  // append it to a fallback General section so an input row can never silently vanish.
  const missingTests = selectedTests.filter((t) => !seenIds.has(t.id));
  if (missingTests.length > 0) {
    sections.push({
      id: 'fallback-unassigned',
      nameEn: 'General & Miscellaneous',
      nameAr: null,
      sortOrder: 999999,
      isOther: true,
      groups: [],
      directTests: missingTests,
      allTests: missingTests,
    });
    for (const test of missingTests) {
      seenIds.add(test.id);
      orderedVisibleTests.push(test);
    }
  }

  return {
    sections,
    orderedVisibleTests,
    orderedVisibleTestIds: orderedVisibleTests.map((t) => t.id),
  };
}
