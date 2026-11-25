import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const helper = require('../../apps/desktop/services/displayScaleHelper');

function runTests() {
  // 1. Standard / Large Displays (>= 1440x820) must stay at 1.0 (zero change)
  assert.equal(helper.computeAdaptiveZoomFactor(1920, 1008), 1.0, '1080p @ 100% stays 1.0');
  assert.equal(helper.computeAdaptiveZoomFactor(2560, 1368), 1.0, '2K @ 100% stays 1.0');
  assert.equal(helper.computeAdaptiveZoomFactor(1600, 828), 1.0, '1600x900 @ 100% stays 1.0');
  assert.equal(helper.computeAdaptiveZoomFactor(1440, 820), 1.0, 'Reference 1440x820 stays 1.0');

  // 2. High-DPI Laptops & Compact Screens scale smoothly to expose full 1440x820 workspace
  // 1920x1080 @ 150% Windows scale -> logical ~1280x648
  const zoom1080At150 = helper.computeAdaptiveZoomFactor(1280, 648);
  assert.equal(zoom1080At150, 0.79, '1080p @ 150% -> 0.79 zoom');
  assert.ok(1280 / zoom1080At150 >= 1440, 'Effective width >= 1440 on 1080p @ 150%');
  assert.ok(648 / zoom1080At150 >= 815, 'Effective height >= 815 on 1080p @ 150%');

  // 1366x768 @ 100% -> logical ~1366x696
  const zoom768At100 = helper.computeAdaptiveZoomFactor(1366, 696);
  assert.equal(zoom768At100, 0.85, '1366x768 @ 100% -> 0.85 zoom');
  assert.ok(1366 / zoom768At100 >= 1440, 'Effective width >= 1440 on 1366x768');
  assert.ok(696 / zoom768At100 >= 815, 'Effective height >= 815 on 1366x768');

  // 1366x768 @ 125% -> logical ~1092x544
  const zoom768At125 = helper.computeAdaptiveZoomFactor(1092, 544);
  assert.equal(zoom768At125, 0.66, '1366x768 @ 125% -> 0.66 zoom');
  assert.ok(1092 / zoom768At125 >= 1440, 'Effective width >= 1440 on 1366x768 @ 125%');
  assert.ok(544 / zoom768At125 >= 815, 'Effective height >= 815 on 1366x768 @ 125%');

  // 1024x768 @ 100% -> logical ~1024x696
  const zoom1024 = helper.computeAdaptiveZoomFactor(1024, 696);
  assert.equal(zoom1024, 0.71, '1024x768 -> 0.71 zoom');
  assert.ok(1024 / zoom1024 >= 1440, 'Effective width >= 1440 on 1024x768');

  // Extreme tiny display clamps safely to MIN_AUTO_ZOOM (0.65)
  assert.equal(helper.computeAdaptiveZoomFactor(800, 480), helper.MIN_AUTO_ZOOM);

  // Invalid inputs safely fallback to 1.0
  assert.equal(helper.computeAdaptiveZoomFactor(0, 0), 1.0);
  assert.equal(helper.computeAdaptiveZoomFactor(NaN, 800), 1.0);

  // 3. Manual zoom stepping and override resolution
  assert.equal(helper.stepManualZoom(1.0, 1), 1.05);
  assert.equal(helper.stepManualZoom(1.0, -1), 0.95);
  assert.equal(helper.stepManualZoom(0.6, -1), 0.6, 'Clamps at MIN_MANUAL_ZOOM');
  assert.equal(helper.stepManualZoom(1.5, 1), 1.5, 'Clamps at MAX_MANUAL_ZOOM');

  assert.equal(
    helper.resolveEffectiveZoom({ availWidth: 1280, availHeight: 648, userZoomOverride: 0.9 }),
    0.9,
    'Respects valid manual override'
  );
  assert.equal(
    helper.resolveEffectiveZoom({ availWidth: 1280, availHeight: 648, userZoomOverride: null }),
    0.79,
    'Falls back to auto zoom when override is null'
  );

  // 4. Safe BrowserWindow bounds never exceed compact workArea
  const smallBounds = helper.computeSafeWindowBounds(1092, 576);
  assert.ok(smallBounds.width <= 1092, 'Window width <= workArea width');
  assert.ok(smallBounds.height <= 576, 'Window height <= workArea height');
  assert.ok(smallBounds.minWidth <= 800 && smallBounds.minWidth < 1092);
  assert.ok(smallBounds.minHeight <= 500 && smallBounds.minHeight < 576);

  const largeBounds = helper.computeSafeWindowBounds(1920, 1040);
  assert.equal(largeBounds.width, 1360);
  assert.equal(largeBounds.height, 860);
  assert.equal(largeBounds.minWidth, 800);
  assert.equal(largeBounds.minHeight, 500);

  // 5. Persistence round-trip (isolated in os.tmpdir)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-zoom-test-'));
  const prefFile = path.join(tmpDir, 'display-zoom.json');
  try {
    assert.deepEqual(helper.loadZoomPreference(prefFile), { mode: 'auto', zoomFactor: null });

    assert.equal(helper.saveZoomPreference(prefFile, { mode: 'manual', zoomFactor: 0.85 }), true);
    assert.deepEqual(helper.loadZoomPreference(prefFile), { mode: 'manual', zoomFactor: 0.85 });

    assert.equal(helper.saveZoomPreference(prefFile, { mode: 'auto', zoomFactor: null }), true);
    assert.deepEqual(helper.loadZoomPreference(prefFile), { mode: 'auto', zoomFactor: null });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log('✅ displayScaleHelper.test.ts: All adaptive display scaling assertions passed!');
}

runTests();
