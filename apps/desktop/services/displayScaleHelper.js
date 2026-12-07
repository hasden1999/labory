const fs = require('fs');
const path = require('path');
const { writeFileAtomicDurable } = require('./desktopFsGuard');

/**
 * Adaptive Display & Viewport Scaling Engine for Labryo Desktop (Electron 22 & 30).
 *
 * Reference logical viewport at 100% scale where every screen ('/' 3-column workbench,
 * '/patients' master-detail + results grid, action bars, and top banners) renders
 * with 100% of its details visible without clipping or text wrapping.
 */
const REF_WIDTH = 1440;
const REF_HEIGHT = 820;

const MIN_AUTO_ZOOM = 0.65;
const MAX_AUTO_ZOOM = 1.0;

const MIN_MANUAL_ZOOM = 0.6;
const MAX_MANUAL_ZOOM = 1.5;
const ZOOM_STEP = 0.05;

function roundZoom(value) {
  return Math.round(Number(value) * 100) / 100;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Computes the automatic zoom factor for the given available logical window area
 * (in DIP / CSS pixels, already accounting for Windows DPI display scaling).
 *
 * - Large/standard displays (>= 1440x820 logical): returns 1.0 (zero change).
 * - Compact laptops or High-DPI scaled displays (e.g. 1920x1080 @ 150% -> 1280x648,
 *   1366x768 @ 100% -> 1366x696, 1366x768 @ 125% -> 1092x544): returns a smooth
 *   zoom factor in [0.65, 1.0] so all UI details fit cleanly without clipping.
 */
function computeAdaptiveZoomFactor(availWidth, availHeight) {
  const w = Number(availWidth);
  const h = Number(availHeight);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return 1.0;
  }

  const widthRatio = w / REF_WIDTH;
  const heightRatio = h / REF_HEIGHT;
  const raw = Math.min(widthRatio, heightRatio);

  if (raw >= 0.99) {
    return 1.0;
  }

  return roundZoom(clamp(raw, MIN_AUTO_ZOOM, MAX_AUTO_ZOOM));
}

/**
 * Resolves the final effective zoom factor, honoring any saved manual user override
 * while falling back to automatic adaptive scaling in 'auto' mode.
 */
function resolveEffectiveZoom({ availWidth, availHeight, userZoomOverride }) {
  const override = Number(userZoomOverride);
  if (
    userZoomOverride !== null &&
    userZoomOverride !== undefined &&
    Number.isFinite(override) &&
    override >= MIN_MANUAL_ZOOM &&
    override <= MAX_MANUAL_ZOOM
  ) {
    return roundZoom(override);
  }
  return computeAdaptiveZoomFactor(availWidth, availHeight);
}

/**
 * Steps manual zoom up (+1) or down (-1) cleanly within [MIN_MANUAL_ZOOM, MAX_MANUAL_ZOOM].
 */
function stepManualZoom(currentZoom, direction) {
  const base = Number.isFinite(Number(currentZoom)) && Number(currentZoom) > 0 ? Number(currentZoom) : 1.0;
  const delta = direction > 0 ? ZOOM_STEP : direction < 0 ? -ZOOM_STEP : 0;
  return roundZoom(clamp(base + delta, MIN_MANUAL_ZOOM, MAX_MANUAL_ZOOM));
}

/**
 * Computes safe initial BrowserWindow dimensions & minimum bounds that never
 * overflow the current display's workArea (even on 1366x768 @ 125% -> 1092x576).
 */
function computeSafeWindowBounds(workAreaWidth, workAreaHeight) {
  const waW = Number.isFinite(Number(workAreaWidth)) && Number(workAreaWidth) > 0 ? Math.floor(Number(workAreaWidth)) : 1360;
  const waH = Number.isFinite(Number(workAreaHeight)) && Number(workAreaHeight) > 0 ? Math.floor(Number(workAreaHeight)) : 860;

  const width = Math.min(1360, waW);
  const height = Math.min(860, waH);
  const minWidth = Math.min(800, Math.max(640, waW - 20));
  const minHeight = Math.min(500, Math.max(420, waH - 20));

  return { width, height, minWidth, minHeight };
}

function loadZoomPreference(filePath) {
  if (!filePath) return { mode: 'auto', zoomFactor: null };
  try {
    if (!fs.existsSync(filePath)) {
      return { mode: 'auto', zoomFactor: null };
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    if (
      parsed &&
      parsed.mode === 'manual' &&
      Number.isFinite(Number(parsed.zoomFactor)) &&
      Number(parsed.zoomFactor) >= MIN_MANUAL_ZOOM &&
      Number(parsed.zoomFactor) <= MAX_MANUAL_ZOOM
    ) {
      return { mode: 'manual', zoomFactor: roundZoom(parsed.zoomFactor) };
    }
  } catch {}
  return { mode: 'auto', zoomFactor: null };
}

function saveZoomPreference(filePath, pref) {
  if (!filePath) return false;
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const payload =
      pref && pref.mode === 'manual' && Number.isFinite(Number(pref.zoomFactor))
        ? { mode: 'manual', zoomFactor: roundZoom(clamp(Number(pref.zoomFactor), MIN_MANUAL_ZOOM, MAX_MANUAL_ZOOM)) }
        : { mode: 'auto', zoomFactor: null };
    writeFileAtomicDurable(filePath, JSON.stringify(payload, null, 2), 'utf8');
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  REF_WIDTH,
  REF_HEIGHT,
  MIN_AUTO_ZOOM,
  MAX_AUTO_ZOOM,
  MIN_MANUAL_ZOOM,
  MAX_MANUAL_ZOOM,
  ZOOM_STEP,
  computeAdaptiveZoomFactor,
  resolveEffectiveZoom,
  stepManualZoom,
  computeSafeWindowBounds,
  loadZoomPreference,
  saveZoomPreference,
};
