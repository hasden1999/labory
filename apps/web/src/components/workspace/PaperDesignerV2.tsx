'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Download,
  Eye,
  FileDown,
  Layout,
  Printer,
  Redo2,
  RefreshCw,
  RotateCcw,
  Search,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import {
  HEADER_STYLE_TO_TEMPLATE_MAP,
  TEMPLATE_TO_HEADER_STYLE_MAP,
  type ReportHeaderOption,
} from '@lab/domain';
import { useLab } from '../LabContext';
import { useToast } from '../Toast';
import { apiRequest } from '../../lib/api';
import PrintPreviewModal from '../common/PrintPreviewModal';
import {
  SUPPORTED_CURRENCIES,
  calculateConversionMultiplier,
  findCurrency,
} from '../../lib/currencies';
import { catalogCache } from '../../lib/catalogCache';
import {
  CBC_LAYOUT_TEMPLATES_LIST,
  buildResetDesignSnapshot,
  compressImageFileToDataUrl,
  createInitialSnapshot,
  hydrateSnapshotFromServerProfile,
  mergeImportedSnapshot,
  snapshotToSettingsPayload,
  type DesignerSnapshot,
} from './designer/designerState';
import type { UpdateDesignFn } from './designer/DesignerPrimitives';
import Step1TemplateColors from './designer/Step1TemplateColors';
import Step2LabIdentityLogo from './designer/Step2LabIdentityLogo';
import Step3PaperTable from './designer/Step3PaperTable';
import Step4SecurityReports from './designer/Step4SecurityReports';

export { HEADER_STYLE_TO_TEMPLATE_MAP, TEMPLATE_TO_HEADER_STYLE_MAP, CBC_LAYOUT_TEMPLATES_LIST };

type DesignerStepId = 'STEP1_TEMPLATE' | 'STEP2_IDENTITY' | 'STEP3_PAPER' | 'STEP4_SECURITY';
type PreviewSimMode = 'normal' | 'dense' | 'cbc' | 'blank' | 'unlined' | 'letterhead';
type PreviewZoomMode = 'fit-page' | 'fit' | 0.75 | 1;

const DESIGNER_STEPS: Array<{ id: DesignerStepId; num: number; label: string }> = [
  { id: 'STEP1_TEMPLATE', num: 1, label: 'القالب والألوان' },
  { id: 'STEP2_IDENTITY', num: 2, label: 'المختبر والشعار' },
  { id: 'STEP3_PAPER', num: 3, label: 'الورقة والجدول' },
  { id: 'STEP4_SECURITY', num: 4, label: 'الأمان والتقارير' },
];

const PREVIEW_SIMULATION_MODES: Array<{ id: PreviewSimMode; label: string; title: string }> = [
  { id: 'normal', label: 'عادي (5)', title: 'معاينة تقرير اعتيادي (5 فحوصات)' },
  { id: 'dense', label: 'كثيف (25+)', title: 'معاينة تقرير كثيف متعدد الصفحات' },
  { id: 'cbc', label: 'CBC', title: 'معاينة تقرير صورة الدم الشامل (CBC)' },
  { id: 'blank', label: 'مسطرة', title: 'فورمة فارغة مسطرة للكتابة اليدوية' },
  { id: 'unlined', label: 'بدون خطوط', title: 'فورمة فارغة بدون سطور مع شريط عناوين الجدول' },
  {
    id: 'letterhead',
    label: 'فورمة جاهزة (CBC)',
    title: 'ورقة مروّسة جاهزة بدون شريط الجدول وبيانات المريض — مثالية للطباعة المسبقة وطباعة نتائج CBC مباشرة عليها',
  },
];

const MAX_HISTORY_STEPS = 50;
const COALESCE_WINDOW_MS = 650;
const _previewHtmlCache = new Map<string, { html: string; pageCount: number }>();
const MAX_PREVIEW_HTML_CACHE = 16;

export default function PaperDesignerV2() {
  const toast = useToast();
  const { labProfile, isServerSynced, updateLabProfile, applyServerSettingsSnapshot } = useLab();

  // Unified Design State + Undo / Redo History Stack
  const [state, setState] = useState<DesignerSnapshot>(() => createInitialSnapshot(labProfile));
  const [history, setHistory] = useState<{ past: DesignerSnapshot[]; future: DesignerSnapshot[] }>({
    past: [],
    future: [],
  });
  const stateRef = useRef<DesignerSnapshot>(state);
  stateRef.current = state;
  const lastCoalesceRef = useRef<{ key: string | null; at: number }>({ key: null, at: 0 });

  // Active Step & Search
  const [activeStep, setActiveStep] = useState<DesignerStepId>('STEP1_TEMPLATE');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [moreMenuOpen, setMoreMenuOpen] = useState<boolean>(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  // JSON Export/Import Modal
  const [jsonModalMode, setJsonModalMode] = useState<'export' | 'import' | null>(null);
  const [jsonText, setJsonText] = useState<string>('');
  const jsonFileInputRef = useRef<HTMLInputElement>(null);

  // Hydration & Auto-save Guard (SQLite is the sole source of truth)
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [hydratedVersion, setHydratedVersion] = useState(0);
  const hasHydratedRef = useRef(false);
  const suppressAutoSaveRef = useRef(false);
  const [saving, setSaving] = useState(false);

  // Camera & Extracted Colors
  const [extractedColors, setExtractedColors] = useState<string[]>([]);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  // Currency Converter States
  const [selectedCurrencyCode, setSelectedCurrencyCode] = useState<string>(() => {
    const found = findCurrency(labProfile.currency || 'د.ع');
    return found ? found.code : 'IQD';
  });
  const [isCustomCurrency, setIsCustomCurrency] = useState<boolean>(false);
  const [customMultiplier, setCustomMultiplier] = useState<string>('');
  const [convertingPrices, setConvertingPrices] = useState<boolean>(false);
  const [resettingPrices, setResettingPrices] = useState<boolean>(false);
  const [conversionSuccessMsg, setConversionSuccessMsg] = useState<string | null>(null);

  // Live 1:1 Server Preview States
  const [previewSimulationMode, setPreviewSimulationMode] = useState<PreviewSimMode>('normal');
  const [previewZoom, setPreviewZoom] = useState<PreviewZoomMode>('fit-page');
  const [showMarginGuides, setShowMarginGuides] = useState<boolean>(false);
  const [laserBwPreview, setLaserBwPreview] = useState<boolean>(false);
  const [isExportingBlankPdf, setIsExportingBlankPdf] = useState<boolean>(false);
  const [livePreviewHtml, setLivePreviewHtml] = useState<string>('');
  const [livePreviewPageCount, setLivePreviewPageCount] = useState<number>(1);
  const [livePreviewLoading, setLivePreviewLoading] = useState<boolean>(false);
  const [livePreviewError, setLivePreviewError] = useState<string | null>(null);
  const [previewRetryTick, setPreviewRetryTick] = useState<number>(0);
  const [previewModalUrl, setPreviewModalUrl] = useState<string | null>(null);
  const previewContainerRef = useRef<HTMLDivElement>(null);
  const [previewContainerSize, setPreviewContainerSize] = useState<{ width: number; height: number }>({
    width: 560,
    height: 680,
  });

  const notify = useCallback(
    (type: 'success' | 'info' | 'warning' | 'error', msg: string, title?: string) => {
      if (type === 'success') toast.success(msg, title);
      else if (type === 'warning') toast.warning(msg, title);
      else if (type === 'error') toast.error(msg, title);
      else toast.info(msg, title);
    },
    [toast]
  );

  // History-aware state updater (powers crisp Undo / Redo across all 89 settings)
  const updateDesign: UpdateDesignFn = useCallback((updater, opts) => {
    const prev = stateRef.current;
    const next: DesignerSnapshot =
      typeof updater === 'function' ? updater(prev) : { ...prev, ...updater };

    const now = Date.now();
    const coalesceKey = opts?.coalesceKey ?? null;
    const shouldCoalesce =
      Boolean(coalesceKey) &&
      lastCoalesceRef.current.key === coalesceKey &&
      now - lastCoalesceRef.current.at < COALESCE_WINDOW_MS;

    lastCoalesceRef.current = { key: coalesceKey, at: now };

    if (!shouldCoalesce) {
      setHistory((h) => ({
        past: [...h.past.slice(-(MAX_HISTORY_STEPS - 1)), prev],
        future: [],
      }));
    }

    stateRef.current = next;
    setState(next);
  }, []);

  const handleUndo = useCallback(() => {
    lastCoalesceRef.current = { key: null, at: 0 };
    setHistory((h) => {
      if (h.past.length === 0) return h;
      const previous = h.past[h.past.length - 1];
      const current = stateRef.current;
      stateRef.current = previous;
      setState(previous);
      return {
        past: h.past.slice(0, -1),
        future: [current, ...h.future.slice(0, MAX_HISTORY_STEPS - 1)],
      };
    });
  }, []);

  const handleRedo = useCallback(() => {
    lastCoalesceRef.current = { key: null, at: 0 };
    setHistory((h) => {
      if (h.future.length === 0) return h;
      const next = h.future[0];
      const current = stateRef.current;
      stateRef.current = next;
      setState(next);
      return {
        past: [...h.past.slice(-(MAX_HISTORY_STEPS - 1)), current],
        future: h.future.slice(1),
      };
    });
  }, []);

  // Keyboard shortcuts for Undo (Ctrl+Z) & Redo (Ctrl+Y / Ctrl+Shift+Z)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) {
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        if (history.past.length > 0) {
          e.preventDefault();
          handleUndo();
          toast.info('تم التراجع خطوة ↶');
        }
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        if (history.future.length > 0) {
          e.preventDefault();
          handleRedo();
          toast.info('تم التقدم خطوة ↷');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo, history.past.length, history.future.length, toast]);

  // Close "More" dropdown when clicking outside
  useEffect(() => {
    if (!moreMenuOpen) return;
    const onClickOutside = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onClickOutside);
    return () => window.removeEventListener('mousedown', onClickOutside);
  }, [moreMenuOpen]);

  // Authoritative Server Hydration (runs once when server profile is synced)
  useEffect(() => {
    if (hasHydratedRef.current) return;
    if (!isServerSynced || !labProfile) return;

    hasHydratedRef.current = true;
    suppressAutoSaveRef.current = true;
    const hydrated = hydrateSnapshotFromServerProfile(labProfile, stateRef.current);
    stateRef.current = hydrated;
    setState(hydrated);
    setHistory({ past: [], future: [] });
    const foundCurr = findCurrency(hydrated.currency || 'د.ع');
    if (foundCurr) setSelectedCurrencyCode(foundCurr.code);
    setHydratedVersion((v) => v + 1);
  }, [labProfile, isServerSynced]);

  // Serialized payload memo for auto-save and 1:1 live preview
  const settingsPayload = useMemo(() => snapshotToSettingsPayload(state), [state]);
  const settingsPayloadJson = useMemo(() => JSON.stringify(settingsPayload), [settingsPayload]);
  const pendingAutoSaveRef = useRef<{ payload: Record<string, any>; json: string } | null>(null);
  const lastSavedPayloadJsonRef = useRef<string>('');

  // Flush any unsaved debounced designer edits immediately on page leave / unmount so
  // switching straight to printing never reads stale settings from SQLite.
  const flushPendingAutoSave = useCallback(() => {
    const pending = pendingAutoSaveRef.current;
    if (!pending || pending.json === lastSavedPayloadJsonRef.current) return;
    pendingAutoSaveRef.current = null;
    lastSavedPayloadJsonRef.current = pending.json;
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      try {
        const deviceToken = window.localStorage.getItem('labryo_device_token');
        if (deviceToken) headers['x-device-token'] = deviceToken;
      } catch {}
      void fetch('/api/settings', {
        method: 'POST',
        headers,
        body: pending.json,
        keepalive: true,
        credentials: 'same-origin',
      }).catch(() => {});
    } catch {}
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onLeave = () => flushPendingAutoSave();
    window.addEventListener('pagehide', onLeave);
    window.addEventListener('beforeunload', onLeave);
    return () => {
      window.removeEventListener('pagehide', onLeave);
      window.removeEventListener('beforeunload', onLeave);
      flushPendingAutoSave();
    };
  }, [flushPendingAutoSave]);

  // Debounced Auto-Save to SQLite (keeps server settings & preview 100% synced)
  useEffect(() => {
    if (!isServerSynced || hydratedVersion === 0) return;
    if (suppressAutoSaveRef.current) {
      suppressAutoSaveRef.current = false;
      lastSavedPayloadJsonRef.current = settingsPayloadJson;
      pendingAutoSaveRef.current = null;
      return;
    }

    pendingAutoSaveRef.current = { payload: settingsPayload, json: settingsPayloadJson };

    const timer = setTimeout(async () => {
      setAutoSaveStatus('saving');
      try {
        const saved = await apiRequest('/settings', 'POST', settingsPayload);
        lastSavedPayloadJsonRef.current = settingsPayloadJson;
        if (pendingAutoSaveRef.current?.json === settingsPayloadJson) {
          pendingAutoSaveRef.current = null;
        }
        if (saved && typeof saved === 'object') {
          applyServerSettingsSnapshot(saved);
        }
        setAutoSaveStatus('saved');
        setTimeout(() => {
          setAutoSaveStatus('idle');
        }, 2500);
      } catch (e) {
        console.warn('Auto-save error:', e);
        setAutoSaveStatus('idle');
      }
    }, 800);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsPayloadJson, isServerSynced, hydratedVersion]);

  // Measure live preview viewport width & height for exact 1:1 scaling
  useEffect(() => {
    const el = previewContainerRef.current;
    if (!el) return;
    const updateSize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 100 && h > 100) {
        setPreviewContainerSize({ width: w, height: h });
      }
    };
    updateSize();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateSize);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  // Fetch exact 1:1 server-rendered HTML preview whenever settings or simulation mode change
  useEffect(() => {
    const cacheKey = `${previewSimulationMode}::${settingsPayloadJson}`;
    const cached = _previewHtmlCache.get(cacheKey);
    if (cached && previewRetryTick === 0) {
      setLivePreviewHtml(cached.html);
      setLivePreviewPageCount(cached.pageCount);
      setLivePreviewError(null);
      setLivePreviewLoading(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLivePreviewLoading(true);
      setLivePreviewError(null);
      try {
        const res = await fetch('/api/templates/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            settings: settingsPayload,
            simulationMode: previewSimulationMode,
          }),
          signal: controller.signal,
        });
        if (!res.ok) {
          let errMsg = `فشل توليد المعاينة (${res.status})`;
          try {
            const errJson = await res.json();
            if (errJson?.message) errMsg = String(errJson.message);
          } catch {}
          throw new Error(errMsg);
        }
        const data = await res.json();
        if (!cancelled && data?.html) {
          const nextHtml = String(data.html);
          const nextPageCount = Number(data.pageCount) || 1;
          if (_previewHtmlCache.size >= MAX_PREVIEW_HTML_CACHE) {
            const oldestKey = _previewHtmlCache.keys().next().value;
            if (oldestKey !== undefined) _previewHtmlCache.delete(oldestKey);
          }
          _previewHtmlCache.set(cacheKey, { html: nextHtml, pageCount: nextPageCount });
          setLivePreviewHtml(nextHtml);
          setLivePreviewPageCount(nextPageCount);
          setLivePreviewError(null);
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          console.warn('WYSIWYG preview error:', err);
          if (!cancelled) {
            setLivePreviewError(err?.message || 'تعذر توليد المعاينة المطابقة للطباعة');
          }
        }
      } finally {
        if (!cancelled) setLivePreviewLoading(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewSimulationMode, settingsPayloadJson, previewRetryTick]);

  // Smart Canvas Logo Color Extractor
  const extractColorsFromImage = (imageSrc: string) => {
    try {
      const img = new Image();
      img.crossOrigin = 'Anonymous';
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        canvas.width = 64;
        canvas.height = 64;
        ctx.drawImage(img, 0, 0, 64, 64);
        const imgData = ctx.getImageData(0, 0, 64, 64).data;
        const colorCounts: Record<string, number> = {};
        for (let i = 0; i < imgData.length; i += 16) {
          const r = imgData[i];
          const g = imgData[i + 1];
          const b = imgData[i + 2];
          const a = imgData[i + 3];
          if (a < 128) continue;
          if (r > 240 && g > 240 && b > 240) continue;
          if (r < 25 && g < 25 && b < 25) continue;
          const qr = Math.round(r / 20) * 20;
          const qg = Math.round(g / 20) * 20;
          const qb = Math.round(b / 20) * 20;
          const hex = '#' + ((1 << 24) + (qr << 16) + (qg << 8) + qb).toString(16).slice(1);
          colorCounts[hex] = (colorCounts[hex] || 0) + 1;
        }
        const sorted = Object.keys(colorCounts).sort((a, b) => colorCounts[b] - colorCounts[a]);
        if (sorted.length > 0) setExtractedColors(sorted.slice(0, 3));
      };
      img.src = imageSrc;
    } catch (e) {
      console.warn('Could not extract colors from logo:', e);
    }
  };

  // Logo, Watermark & Letterhead File Upload Handlers
  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) {
      toast.error('حجم الشعار يجب ألا يتجاوز 6 ميجابايت', 'تنبيه');
      return;
    }
    try {
      const optimized = await compressImageFileToDataUrl(file, 800);
      updateDesign({ logoUrl: optimized, logoSource: 'upload' });
      extractColorsFromImage(optimized);
      toast.success('تم تحميل الشعار واستخراج ألوان الهوية بنجاح!', 'تم الشعار');
    } catch {
      toast.error('تعذر معالجة ملف الشعار المختار', 'خطأ');
    }
  };

  const handleWatermarkLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) {
      toast.error('حجم شعار العلامة المائية يجب ألا يتجاوز 6 ميجابايت', 'تنبيه');
      return;
    }
    try {
      const optimized = await compressImageFileToDataUrl(file, 1200);
      updateDesign((prev) => ({
        ...prev,
        watermarkImage: optimized,
        watermarkType: 'IMAGE',
        enableWatermark: true,
        watermarkAngle: prev.watermarkAngle === -30 ? 0 : prev.watermarkAngle,
        watermarkOpacity: prev.watermarkOpacity <= 0.08 ? 0.14 : prev.watermarkOpacity,
      }));
      toast.success('تم رفع صورة العلامة المائية وتفعيلها وسط الورقة بنجاح!', 'العلامة المائية');
    } catch {
      toast.error('تعذر معالجة صورة العلامة المائية المختارة', 'خطأ');
    }
  };

  const handleLetterheadUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      toast.error('حجم ملف الفورمة يجب ألا يتجاوز 8 ميجابايت', 'تنبيه الحجم');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        updateDesign({
          customLetterheadUrl: reader.result,
          useLetterheadBackground: true,
          letterheadMode: 'DIGITAL_BACKGROUND',
          headerMode: 'DIGITAL',
        });
        toast.success('تم رفع الفورمة المخصصة بنجاح وتفعيلها كخلفية رقمية!', 'تم الاعتماد');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveLogoWhiteBg = () => {
    if (!state.logoUrl) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const d = imgData.data;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i] > 235 && d[i + 1] > 235 && d[i + 2] > 235) {
            d[i + 3] = 0;
          }
        }
        ctx.putImageData(imgData, 0, 0);
        updateDesign({ logoUrl: canvas.toDataURL('image/png') });
        toast.success('تمت إزالة الخلفية البيضاء من الشعار محلياً بنجاح!', 'شعار شفاف');
      } catch {
        toast.warning('تعذر معالجة الشعار — يرجى رفع ملف PNG مباشر', 'تنبيه');
      }
    };
    img.src = state.logoUrl;
  };

  // Webcam Capture Handlers
  const startCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      setCameraStream(stream);
      setIsCameraOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play();
        }
      }, 200);
    } catch {
      toast.error('تعذر فتح الكاميرا. يرجى التأكد من توصيل الكاميرا ومنح الصلاحيات.', 'خطأ الكاميرا');
    }
  };

  const stopCamera = () => {
    if (cameraStream) {
      cameraStream.getTracks().forEach((track) => track.stop());
      setCameraStream(null);
    }
    setIsCameraOpen(false);
  };

  const capturePhoto = () => {
    if (!videoRef.current) return;
    const canvas = document.createElement('canvas');
    canvas.width = videoRef.current.videoWidth || 640;
    canvas.height = videoRef.current.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/png');
      updateDesign({ logoUrl: dataUrl, logoSource: 'upload' });
      extractColorsFromImage(dataUrl);
      toast.success('تم التقاط صورة الشعار واستخراج ألوان الهوية بنجاح!', 'تم الشعار');
    }
    stopCamera();
  };

  // Architectural Preset Selection
  const handleSelectArchitecturalPreset = (opt: ReportHeaderOption) => {
    updateDesign((prev) => ({
      ...prev,
      headerStyle: opt.id,
      reportTemplate: HEADER_STYLE_TO_TEMPLATE_MAP[opt.id] || prev.reportTemplate,
      headerMode: prev.headerMode === 'PREPRINTED' ? 'DIGITAL' : prev.headerMode,
      letterheadMode: prev.letterheadMode === 'PREPRINTED' ? 'DIGITAL_BACKGROUND' : prev.letterheadMode,
      ...(opt.recommendedPrimary
        ? {
            primaryColor: opt.recommendedPrimary,
            headerBgColor: opt.recommendedPrimary,
            labNameColor: opt.id === 'architect_diagonal_fold' ? '#ffffff' : opt.recommendedPrimary,
          }
        : {}),
      ...(opt.recommendedSecondary ? { secondaryColor: opt.recommendedSecondary } : {}),
      ...(opt.recommendedEmblem ? { emblemId: opt.recommendedEmblem } : {}),
      ...(opt.recommendedMotif ? { headerMotif: opt.recommendedMotif } : {}),
      ...(opt.recommendedPatientLayout ? { patientLayout: opt.recommendedPatientLayout } : {}),
      ...(opt.recommendedTableHead ? { tableHeadStyle: opt.recommendedTableHead } : {}),
      ...(opt.recommendedFooterContactStyle ? { footerContactStyle: opt.recommendedFooterContactStyle } : {}),
      ...(opt.recommendedOwnerCardStyle ? { ownerCardStyle: opt.recommendedOwnerCardStyle } : {}),
      showEdgeArt: true,
      contactPlacement: 'footer',
      ownerPlacement: 'footer',
      showContactInfo: true,
      showDoctorInfo: true,
      logoSource: prev.logoUrl ? 'upload' : 'library',
      topMarginMm: 10,
      bottomMarginMm: 12,
      rightMarginMm: 10,
      leftMarginMm: opt.id === 'swiss_vertical_spine' ? 14 : 10,
    }));
    toast.success(`تم تطبيق التصميم المعماري: ${opt.titleAr}`, 'تصميم متكامل');
  };

  // Currency Converter Handlers
  const handleSelectCurrency = (code: string) => {
    setSelectedCurrencyCode(code);
    setConversionSuccessMsg(null);
    if (code === 'CUSTOM') {
      setIsCustomCurrency(true);
    } else {
      setIsCustomCurrency(false);
      const currDef = SUPPORTED_CURRENCIES.find((c) => c.code === code);
      if (currDef) {
        updateDesign({ currency: currDef.symbol });
        const fromCurr = labProfile.currency || 'د.ع';
        const mult = calculateConversionMultiplier(fromCurr, currDef.code);
        setCustomMultiplier(
          String(
            mult < 0.001
              ? mult.toFixed(7)
              : mult < 0.01
                ? mult.toFixed(5)
                : mult < 1
                  ? mult.toFixed(4)
                  : mult.toFixed(2)
          )
        );
      }
    }
  };

  const handleConvertPrices = async () => {
    if (!state.currency.trim()) {
      toast.warning('يرجى تحديد رمز العملة أولاً', 'تنبيه');
      return;
    }
    setConvertingPrices(true);
    try {
      const multVal = customMultiplier ? Number(customMultiplier) : undefined;
      const res = await apiRequest('/tests/convert-currency', 'POST', {
        targetCurrency: state.currency.trim(),
        rate: multVal && multVal > 0 ? multVal : undefined,
      });
      if (res && res.success) {
        toast.success(
          `تم بنجاح تحويل وتعديل أسعار ${res.updatedTestsCount} فحصاً و ${res.updatedPanelsCount} باقة بالعملة الجديدة (${res.toCurrency})!`,
          'اكتمل التحويل'
        );
        setConversionSuccessMsg(`تم تحويل وتحديث أسعار كافة الفحوصات بالكتالوج لتناسب (${res.toCurrency})`);
        if (res.tests && res.panels) catalogCache.update(res.tests, res.panels);
        await updateLabProfile({ currency: res.toCurrency } as any);
      } else {
        throw new Error(res?.message || 'فشل التحويل');
      }
    } catch (err: any) {
      toast.error(err.message || 'فشل تحويل أسعار الفحوصات', 'خطأ');
    } finally {
      setConvertingPrices(false);
    }
  };

  const handleResetPricesToDefault = async () => {
    setResettingPrices(true);
    try {
      const res = await apiRequest('/tests/reset-prices', 'POST');
      if (res && res.success) {
        updateDesign({ currency: 'د.ع' });
        setSelectedCurrencyCode('IQD');
        setIsCustomCurrency(false);
        setCustomMultiplier('1');
        if (res.tests && res.panels) catalogCache.update(res.tests, res.panels);
        await updateLabProfile({ currency: 'د.ع' } as any);
        toast.success('تمت استعادة كافة أسعار الفحوصات بالدينار العراقي (د.ع) بنجاح!', 'تمت الاستعادة');
        setConversionSuccessMsg('تمت استعادة الكتالوج بالكامل إلى التسعير العراقي الأصلي المعتمد (د.ع)');
      }
    } catch (err: any) {
      toast.error(err.message || 'فشل استعادة الأسعار الأصلية', 'خطأ');
    } finally {
      setResettingPrices(false);
    }
  };

  // Master Save Handler
  const handleSave = async () => {
    setSaving(true);
    try {
      const payload = snapshotToSettingsPayload(stateRef.current);
      const payloadJson = JSON.stringify(payload);
      const saved = await apiRequest('/settings', 'POST', payload);
      lastSavedPayloadJsonRef.current = payloadJson;
      pendingAutoSaveRef.current = null;
      if (saved && typeof saved === 'object') {
        applyServerSettingsSnapshot(saved);
      }
      setAutoSaveStatus('saved');
      setTimeout(() => setAutoSaveStatus('idle'), 2500);
      toast.success('تم حفظ كافة إعدادات الفورمة وتنسيق النتائج والمظهر بنجاح!', 'حفظ التكوين');
    } catch (err: any) {
      toast.error(err?.message || 'فشل حفظ الإعدادات', 'خطأ');
    } finally {
      setSaving(false);
    }
  };

  const openLivePrintPreview = async (url: string) => {
    try {
      const payload = snapshotToSettingsPayload(stateRef.current);
      const saved = await apiRequest('/settings', 'POST', payload);
      if (saved && typeof saved === 'object') {
        applyServerSettingsSnapshot(saved);
      }
    } catch {
      // Proceed to preview even if background sync fails
    }
    setPreviewModalUrl(url);
  };

  const openSampleTestPrint = async (extraParams = '') => {
    const cur = stateRef.current;
    const resolvedTpl = HEADER_STYLE_TO_TEMPLATE_MAP[cur.headerStyle] || cur.reportTemplate;
    const baseQuery = `force=true&template=${encodeURIComponent(resolvedTpl)}&headerStyle=${encodeURIComponent(cur.headerStyle)}&paperSize=${cur.paperSize}${extraParams}&_t=${Date.now()}`;
    try {
      const payload = snapshotToSettingsPayload(cur);
      const saved = await apiRequest('/settings', 'POST', payload);
      if (saved && typeof saved === 'object') {
        applyServerSettingsSnapshot(saved);
      }
    } catch {}
    const wantsCbcSection = /section=cbc/i.test(extraParams);
    try {
      const res = await fetch(wantsCbcSection ? '/api/samples?limit=25' : '/api/samples?limit=1');
      if (res.ok) {
        const data = await res.json();
        const sampleList: any[] = Array.isArray(data) ? data : Array.isArray(data?.samples) ? data.samples : [];
        const targetSample = wantsCbcSection
          ? sampleList.find(
              (s) =>
                Array.isArray(s?.tests) &&
                s.tests.some((t: any) => {
                  const code = String(t?.test?.code || t?.code || '').toUpperCase();
                  const name = String(t?.test?.name || t?.name || '').toLowerCase();
                  const val = String(t?.resultValue || '');
                  return (
                    (code === 'CBC' || code === 'FBC' || name.includes('complete blood count') || val.includes('ERYTHROID:')) &&
                    val.trim().length > 0
                  );
                })
            )
          : sampleList[0];
        if (targetSample?.id) {
          setPreviewModalUrl(`/api/samples/${encodeURIComponent(String(targetSample.id))}/print?${baseQuery}`);
          return;
        }
      }
    } catch {}
    if (wantsCbcSection) {
      const explicitLayoutMatch = extraParams.match(/cbcLayout=([^&]+)/i);
      const fallbackLayout = explicitLayoutMatch ? decodeURIComponent(explicitLayoutMatch[1]) : cur.cbcLayoutTemplate;
      setPreviewModalUrl(
        `/api/templates/preview?simulationMode=cbc&cbcLayout=${encodeURIComponent(fallbackLayout)}&_t=${Date.now()}`
      );
      return;
    }
    setPreviewModalUrl(
      `/api/templates/blank/print?mode=sample&template=${encodeURIComponent(resolvedTpl)}&headerStyle=${encodeURIComponent(cur.headerStyle)}&paperSize=${cur.paperSize}&_t=${Date.now()}`
    );
  };

  const handleTriggerCurrentPrint = () => {
    const cur = stateRef.current;
    const tpl = HEADER_STYLE_TO_TEMPLATE_MAP[cur.headerStyle] || cur.reportTemplate;
    if (previewSimulationMode === 'letterhead') {
      void openLivePrintPreview(
        `/api/templates/blank/print?mode=letterhead&template=${tpl}&headerStyle=${cur.headerStyle}&paperSize=${cur.paperSize}&_t=${Date.now()}`
      );
    } else if (previewSimulationMode === 'blank') {
      void openLivePrintPreview(
        `/api/templates/blank/print?mode=blank&template=${tpl}&headerStyle=${cur.headerStyle}&paperSize=${cur.paperSize}&_t=${Date.now()}`
      );
    } else if (previewSimulationMode === 'unlined') {
      void openLivePrintPreview(
        `/api/templates/blank/print?mode=blank&unlined=1&template=${tpl}&headerStyle=${cur.headerStyle}&paperSize=${cur.paperSize}&_t=${Date.now()}`
      );
    } else if (previewSimulationMode === 'cbc') {
      void openSampleTestPrint(`&section=cbc&cbcLayout=${encodeURIComponent(cur.cbcLayoutTemplate)}`);
    } else {
      void openSampleTestPrint();
    }
  };

  const exportBlankFormPdf = async (mode: 'blank' | 'unlined' | 'letterhead') => {
    if (isExportingBlankPdf) return;
    setIsExportingBlankPdf(true);
    try {
      const cur = stateRef.current;
      try {
        const payload = snapshotToSettingsPayload(cur);
        const saved = await apiRequest('/settings', 'POST', payload);
        if (saved && typeof saved === 'object') {
          applyServerSettingsSnapshot(saved);
        }
      } catch {}
      const tpl = HEADER_STYLE_TO_TEMPLATE_MAP[cur.headerStyle] || cur.reportTemplate;
      const modeQuery =
        mode === 'letterhead'
          ? 'mode=letterhead'
          : mode === 'unlined'
            ? 'mode=blank&unlined=1'
            : 'mode=blank&lines=1';
      const url = `/api/templates/blank/print?${modeQuery}&template=${encodeURIComponent(tpl)}&headerStyle=${encodeURIComponent(cur.headerStyle)}&paperSize=${cur.paperSize}&format=pdf&download=1&_t=${Date.now()}`;
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(errText || `فشل تصدير ملف PDF (${res.status})`);
      }
      const blob = await res.blob();
      const safeLab =
        String(cur.labName || 'Labryo')
          .replace(/[\\/:*?"<>|\s]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 48) || 'Labryo';
      const prefix =
        mode === 'letterhead'
          ? 'فورمة_جاهزة_CBC'
          : mode === 'unlined'
            ? 'فورمة_بدون_خطوط'
            : 'فورمة_مسطرة';
      const fileName = `${prefix}_${safeLab}_${cur.paperSize}.pdf`;

      const objectUrl = URL.createObjectURL(blob);
      try {
        const a = document.createElement('a');
        a.href = objectUrl;
        a.download = fileName;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } finally {
        setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
      }
      toast.success(`تم تصدير الفورمة بنجاح (${fileName}) ✓`, 'تصدير PDF');
    } catch (err: any) {
      toast.error(err?.message || 'تعذر تصدير الفورمة كملف PDF', 'خطأ التصدير');
    } finally {
      setIsExportingBlankPdf(false);
    }
  };

  // Export / Import Design JSON Helpers
  const openExportJsonModal = () => {
    setMoreMenuOpen(false);
    setJsonText(JSON.stringify(stateRef.current, null, 2));
    setJsonModalMode('export');
  };

  const openImportJsonModal = () => {
    setMoreMenuOpen(false);
    setJsonText('');
    setJsonModalMode('import');
  };

  const handleDownloadJsonFile = () => {
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = `labryo-form-design-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
    toast.success('تم تنزيل ملف تصميم الفورمة (JSON) بنجاح ✓');
  };

  const handleApplyImportedJson = () => {
    try {
      const parsed = JSON.parse(jsonText);
      const merged = mergeImportedSnapshot(parsed, stateRef.current);
      if (!merged) {
        toast.error('الملف لا يحتوي على إعدادات فورمة صالحة');
        return;
      }
      updateDesign(() => merged);
      setJsonModalMode(null);
      toast.success('تم استيراد التصميم وتطبيقه بنجاح (يمكنك التراجع بـ ↶ تراجع)', 'استيراد تصميم');
    } catch {
      toast.error('صيغة JSON غير صحيحة — يرجى التأكد من صحة النص أو الملف');
    }
  };

  // Preview 1:1 Paper Geometry Calculation
  const isA5 = state.paperSize === 'A5';
  const pageWidthPx = isA5 ? 560 : 794;
  const pageHeightPx = isA5 ? 794 : 1123;
  const totalUnscaledHeight =
    Math.max(1, livePreviewPageCount) * pageHeightPx + Math.max(0, livePreviewPageCount - 1) * 16 + 24;
  const availW = Math.max(280, previewContainerSize.width - 28);
  const availH = Math.max(320, previewContainerSize.height - 28);
  const scale =
    previewZoom === 'fit-page'
      ? Math.min(1, availW / pageWidthPx, availH / pageHeightPx)
      : previewZoom === 'fit'
        ? Math.min(1, availW / pageWidthPx)
        : Number(previewZoom);
  const scaledWidth = Math.round(pageWidthPx * scale);
  const scaledHeight = Math.round(totalUnscaledHeight * scale);

  const isSearching = searchQuery.trim().length > 0;

  return (
    <div
      dir="rtl"
      className="labryo-designer-shell"
      style={{
        height: '100%',
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--bg-primary)',
        overflow: 'hidden',
      }}
    >
      {/* Scoped calm styling & responsive 50/50 split */}
      <style>{`
        .labryo-designer-split {
          flex: 1;
          min-height: 0;
          display: grid;
          grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
          overflow: hidden;
        }
        @media (max-width: 860px) {
          .labryo-designer-split {
            grid-template-columns: 1fr;
            overflow-y: auto;
          }
        }
        .designer-toggle-pill input:focus-visible + .designer-toggle-track {
          outline: 2px solid var(--accent-cyan);
          outline-offset: 2px;
        }
      `}</style>

      {/* ================================================================
          CALM SINGLE-ROW TOP BAR (Undo / Redo / More / Print / Save)
         ================================================================ */}
      <header
        style={{
          height: '56px',
          padding: '0 18px',
          background: 'var(--bg-card)',
          borderBottom: '1px solid var(--border-color)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexShrink: 0,
          zIndex: 40,
        }}
      >
        {/* Title + Fixed-width Non-Shifting Save Status */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
          <div
            style={{
              width: '34px',
              height: '34px',
              borderRadius: '10px',
              background: 'rgba(15, 118, 110, 0.14)',
              color: '#0f766e',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Layout size={18} />
          </div>
          <div style={{ minWidth: 0 }}>
            <h1 style={{ margin: 0, fontSize: '15px', fontWeight: 900, color: 'var(--text-main)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              تصميم فورمة المختبر
            </h1>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              شاشة مقسومة 50/50 مع معاينة مطابقة للطباعة 1:1
            </div>
          </div>

          {/* Non-shifting Auto-Save Badge */}
          <div
            style={{
              minWidth: '148px',
              height: '28px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '5px',
              padding: '0 10px',
              borderRadius: '999px',
              fontSize: '11px',
              fontWeight: 700,
              background:
                autoSaveStatus === 'saving'
                  ? 'rgba(6, 182, 212, 0.1)'
                  : autoSaveStatus === 'saved'
                    ? 'rgba(16, 185, 129, 0.12)'
                    : 'transparent',
              border:
                autoSaveStatus === 'saving'
                  ? '1px solid rgba(6, 182, 212, 0.28)'
                  : autoSaveStatus === 'saved'
                    ? '1px solid rgba(16, 185, 129, 0.28)'
                    : '1px solid transparent',
              opacity: autoSaveStatus === 'idle' ? 0 : 1,
              transition: 'opacity 0.2s ease',
              pointerEvents: 'none',
              userSelect: 'none',
              flexShrink: 0,
            }}
          >
            {autoSaveStatus === 'saving' && (
              <>
                <RefreshCw size={12} className="animate-spin" color="var(--accent-cyan)" />
                <span style={{ color: 'var(--accent-cyan)' }}>جاري الحفظ التلقائي...</span>
              </>
            )}
            {autoSaveStatus === 'saved' && (
              <>
                <CheckCircle2 size={12} color="#10b981" />
                <span style={{ color: '#10b981' }}>تم الحفظ تلقائياً</span>
              </>
            )}
          </div>
        </div>

        {/* Actions: Undo, Redo, More Menu, Print Preview, Save */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '7px', flexShrink: 0 }}>
          {/* Undo & Redo Step Controls */}
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              background: 'var(--bg-input-deep)',
              border: '1px solid var(--border-color)',
              borderRadius: '9px',
              padding: '2px',
              gap: '2px',
            }}
          >
            <button
              type="button"
              onClick={handleUndo}
              disabled={history.past.length === 0}
              title={`تراجع خطوة (Ctrl+Z) — ${history.past.length} خطوة متاحة`}
              style={{
                height: '30px',
                padding: '0 9px',
                borderRadius: '7px',
                border: 'none',
                background: 'transparent',
                color: history.past.length > 0 ? 'var(--text-main)' : 'var(--text-muted)',
                opacity: history.past.length > 0 ? 1 : 0.4,
                cursor: history.past.length > 0 ? 'pointer' : 'not-allowed',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '11.5px',
                fontWeight: 700,
              }}
            >
              <Undo2 size={14} />
              <span>تراجع</span>
            </button>
            <span style={{ width: '1px', height: '16px', background: 'var(--border-color)' }} />
            <button
              type="button"
              onClick={handleRedo}
              disabled={history.future.length === 0}
              title={`تقدم خطوة (Ctrl+Y) — ${history.future.length} خطوة متاحة`}
              style={{
                height: '30px',
                padding: '0 9px',
                borderRadius: '7px',
                border: 'none',
                background: 'transparent',
                color: history.future.length > 0 ? 'var(--text-main)' : 'var(--text-muted)',
                opacity: history.future.length > 0 ? 1 : 0.4,
                cursor: history.future.length > 0 ? 'pointer' : 'not-allowed',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '11.5px',
                fontWeight: 700,
              }}
            >
              <Redo2 size={14} />
              <span>إعادة</span>
            </button>
          </div>

          {/* More Actions Popover */}
          <div ref={moreMenuRef} style={{ position: 'relative' }}>
            <button
              type="button"
              onClick={() => setMoreMenuOpen((v) => !v)}
              className="btn-secondary"
              style={{
                height: '34px',
                padding: '0 11px',
                fontSize: '11.5px',
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              <span>المزيد</span>
              <ChevronDown size={13} />
            </button>
            {moreMenuOpen && (
              <div
                style={{
                  position: 'absolute',
                  top: 'calc(100% + 6px)',
                  left: 0,
                  minWidth: '220px',
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '11px',
                  boxShadow: '0 10px 28px rgba(15, 23, 42, 0.16)',
                  padding: '6px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '3px',
                  zIndex: 60,
                }}
              >
                <button
                  type="button"
                  onClick={openExportJsonModal}
                  style={{
                    width: '100%',
                    textAlign: 'right',
                    padding: '8px 10px',
                    borderRadius: '7px',
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--text-main)',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                >
                  <Download size={14} color="var(--accent-cyan)" />
                  <span>تصدير التصميم (JSON)</span>
                </button>
                <button
                  type="button"
                  onClick={openImportJsonModal}
                  style={{
                    width: '100%',
                    textAlign: 'right',
                    padding: '8px 10px',
                    borderRadius: '7px',
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--text-main)',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                >
                  <Upload size={14} color="var(--accent-cyan)" />
                  <span>استيراد تصميم (JSON)</span>
                </button>
                <div style={{ height: '1px', background: 'var(--border-color)', margin: '3px 4px' }} />
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setPreviewSimulationMode('blank');
                    const cur = stateRef.current;
                    const tpl = HEADER_STYLE_TO_TEMPLATE_MAP[cur.headerStyle] || cur.reportTemplate;
                    void openLivePrintPreview(
                      `/api/templates/blank/print?mode=blank&template=${tpl}&headerStyle=${cur.headerStyle}&paperSize=${cur.paperSize}&_t=${Date.now()}`
                    );
                  }}
                  style={{
                    width: '100%',
                    textAlign: 'right',
                    padding: '8px 10px',
                    borderRadius: '7px',
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--text-main)',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                >
                  <Printer size={14} color="var(--text-muted)" />
                  <span>طباعة فورمة فارغة مسطرة</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setPreviewSimulationMode('letterhead');
                    const cur = stateRef.current;
                    const tpl = HEADER_STYLE_TO_TEMPLATE_MAP[cur.headerStyle] || cur.reportTemplate;
                    void openLivePrintPreview(
                      `/api/templates/blank/print?mode=letterhead&template=${tpl}&headerStyle=${cur.headerStyle}&paperSize=${cur.paperSize}&_t=${Date.now()}`
                    );
                  }}
                  style={{
                    width: '100%',
                    textAlign: 'right',
                    padding: '8px 10px',
                    borderRadius: '7px',
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--text-main)',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                >
                  <FileDown size={14} color="var(--text-muted)" />
                  <span>طباعة فورمة جاهزة (CBC)</span>
                </button>
                <div style={{ height: '1px', background: 'var(--border-color)', margin: '3px 4px' }} />
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    updateDesign((prev) => buildResetDesignSnapshot(prev));
                    toast.info('تمت إعادة ضبط التصميم للوضع الافتراضي (يمكنك التراجع بـ ↶ تراجع)');
                  }}
                  style={{
                    width: '100%',
                    textAlign: 'right',
                    padding: '8px 10px',
                    borderRadius: '7px',
                    border: 'none',
                    background: 'transparent',
                    color: '#ef4444',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                >
                  <RotateCcw size={14} />
                  <span>إعادة ضبط الشكل الافتراضي</span>
                </button>
              </div>
            )}
          </div>

          {/* Print Preview Button */}
          <button
            type="button"
            onClick={handleTriggerCurrentPrint}
            className="btn-secondary"
            style={{
              height: '34px',
              padding: '0 12px',
              fontSize: '11.5px',
              fontWeight: 800,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
            }}
          >
            <Printer size={14} />
            <span>تجربة الطباعة</span>
          </button>

          {/* Primary Save Button */}
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="btn-cyan-primary"
            style={{
              height: '34px',
              padding: '0 16px',
              fontSize: '12px',
              fontWeight: 800,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              borderRadius: '9px',
              border: 'none',
              cursor: saving ? 'wait' : 'pointer',
            }}
          >
            <Check size={15} />
            <span>{saving ? 'جاري الحفظ...' : 'حفظ وتطبيق'}</span>
          </button>
        </div>
      </header>

      {/* ================================================================
          50% / 50% SPLIT WORKSPACE
          RIGHT HALF (50%): 4 Numbered Tabs + Search + Calm Settings Cards
          LEFT HALF  (50%): Clean 1:1 WYSIWYG Server-Rendered Preview
         ================================================================ */}
      <div className="labryo-designer-split">
        {/* RIGHT HALF (50%): CONTROLS */}
        <section
          aria-label="إعدادات التصميم"
          style={{
            display: 'flex',
            flexDirection: 'column',
            minHeight: 0,
            background: 'var(--bg-primary)',
            borderLeft: '1px solid var(--border-color)',
            overflow: 'hidden',
          }}
        >
          {/* 4 Numbered Horizontal Tabs (Non-color bottom border indicator) */}
          <div
            role="tablist"
            aria-label="أقسام تصميم الفورمة"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, 1fr)',
              background: 'var(--bg-card)',
              borderBottom: '1px solid var(--border-color)',
              padding: '0 10px',
              flexShrink: 0,
            }}
          >
            {DESIGNER_STEPS.map((step) => {
              const selected = !isSearching && activeStep === step.id;
              return (
                <button
                  key={step.id}
                  role="tab"
                  type="button"
                  aria-selected={selected}
                  onClick={() => {
                    setSearchQuery('');
                    setActiveStep(step.id);
                  }}
                  style={{
                    height: '46px',
                    border: 'none',
                    borderBottom: selected ? '2.5px solid var(--accent-cyan)' : '2.5px solid transparent',
                    background: 'transparent',
                    color: selected ? 'var(--accent-cyan)' : 'var(--text-muted)',
                    fontSize: '12px',
                    fontWeight: selected ? 800 : 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '7px',
                    transition: 'color 0.15s ease, border-color 0.15s ease',
                    whiteSpace: 'nowrap',
                    padding: '0 6px',
                  }}
                >
                  <span
                    style={{
                      width: '20px',
                      height: '20px',
                      borderRadius: '999px',
                      background: selected ? 'var(--accent-cyan)' : 'var(--bg-input-deep)',
                      color: selected ? '#ffffff' : 'var(--text-muted)',
                      border: selected ? 'none' : '1px solid var(--border-color)',
                      fontSize: '10.5px',
                      fontWeight: 900,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    {step.num}
                  </span>
                  <span>{step.label}</span>
                </button>
              );
            })}
          </div>

          {/* Instant Search Bar across ALL 4 tabs */}
          <div
            style={{
              padding: '10px 16px 8px 16px',
              background: 'var(--bg-primary)',
              flexShrink: 0,
            }}
          >
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <Search
                size={15}
                color="var(--text-muted)"
                style={{ position: 'absolute', right: '11px', pointerEvents: 'none' }}
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث في جميع الإعدادات (مثال: شعار، هوامش، خط، CBC، علامة مائية، باركود، عملة)..."
                className="input-control"
                style={{
                  width: '100%',
                  height: '36px',
                  paddingRight: '34px',
                  paddingLeft: searchQuery ? '32px' : '12px',
                  fontSize: '12px',
                  borderRadius: '10px',
                }}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="مسح البحث"
                  style={{
                    position: 'absolute',
                    left: '8px',
                    background: 'none',
                    border: 'none',
                    color: 'var(--text-muted)',
                    cursor: 'pointer',
                    display: 'flex',
                    padding: '2px',
                  }}
                >
                  <X size={14} />
                </button>
              )}
            </div>
            {isSearching && (
              <div style={{ fontSize: '11px', color: 'var(--accent-cyan)', fontWeight: 700, marginTop: '5px' }}>
                نتائج البحث الفوري في جميع الأقسام عن «{searchQuery.trim()}»
              </div>
            )}
          </div>

          {/* Scrollable Settings Body */}
          <div
            className="custom-scrollbar"
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: 'auto',
              padding: '6px 16px 26px 16px',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
            }}
          >
            {(isSearching || activeStep === 'STEP1_TEMPLATE') && (
              <Step1TemplateColors
                state={state}
                update={updateDesign}
                searchQuery={searchQuery}
                extractedColors={extractedColors}
                onSelectArchitectural={handleSelectArchitecturalPreset}
                onLetterheadUpload={handleLetterheadUpload}
                onNotify={notify}
              />
            )}

            {(isSearching || activeStep === 'STEP2_IDENTITY') && (
              <Step2LabIdentityLogo
                state={state}
                update={updateDesign}
                searchQuery={searchQuery}
                onLogoUpload={handleLogoUpload}
                onRemoveLogoWhiteBg={handleRemoveLogoWhiteBg}
                isCameraOpen={isCameraOpen}
                videoRef={videoRef}
                onStartCamera={startCamera}
                onCapturePhoto={capturePhoto}
                onStopCamera={stopCamera}
                onNotify={notify}
              />
            )}

            {(isSearching || activeStep === 'STEP3_PAPER') && (
              <Step3PaperTable
                state={state}
                update={updateDesign}
                searchQuery={searchQuery}
                onPaperSizeChange={(nextSize) => {
                  updateDesign({ paperSize: nextSize });
                  updateLabProfile({ paperSize: nextSize }, true);
                  toast.success(`تم اعتماد حجم الورق الافتراضي: ${nextSize}`, 'حجم الورق');
                }}
                onEnsureNormalPreview={() => {
                  if (previewSimulationMode === 'letterhead') setPreviewSimulationMode('normal');
                }}
                onNotify={notify}
              />
            )}

            {(isSearching || activeStep === 'STEP4_SECURITY') && (
              <Step4SecurityReports
                state={state}
                update={updateDesign}
                searchQuery={searchQuery}
                currentSavedCurrency={labProfile.currency || 'د.ع'}
                onWatermarkLogoUpload={handleWatermarkLogoUpload}
                onOpenCbcTestPrint={(cbcId) =>
                  void openSampleTestPrint(`&section=cbc&cbcLayout=${encodeURIComponent(cbcId)}`)
                }
                onPreviewCbcLive={() => setPreviewSimulationMode('cbc')}
                selectedCurrencyCode={selectedCurrencyCode}
                isCustomCurrency={isCustomCurrency}
                customMultiplier={customMultiplier}
                convertingPrices={convertingPrices}
                resettingPrices={resettingPrices}
                conversionSuccessMsg={conversionSuccessMsg}
                onSelectCurrency={handleSelectCurrency}
                onChangeCustomMultiplier={setCustomMultiplier}
                onConvertPrices={handleConvertPrices}
                onResetPricesToDefault={handleResetPricesToDefault}
                onNotify={notify}
              />
            )}
          </div>
        </section>

        {/* LEFT HALF (50%): CLEAN 1:1 LIVE PREVIEW */}
        <section
          aria-label="المعاينة الحية المطابقة للطباعة"
          style={{
            display: 'flex',
            flexDirection: 'column',
            minHeight: 0,
            background: 'var(--bg-card-subtle)',
            overflow: 'hidden',
          }}
        >
          {/* Single Clean Preview Toolbar */}
          <div
            style={{
              minHeight: '46px',
              padding: '6px 14px',
              background: 'var(--bg-card)',
              borderBottom: '1px solid var(--border-color)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              flexWrap: 'wrap',
              flexShrink: 0,
            }}
          >
            {/* Simulation Mode Switcher */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '2px',
                background: 'var(--bg-input-deep)',
                padding: '3px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                flexWrap: 'wrap',
              }}
            >
              {PREVIEW_SIMULATION_MODES.map((sim) => {
                const active = previewSimulationMode === sim.id;
                return (
                  <button
                    key={sim.id}
                    type="button"
                    title={sim.title}
                    onClick={() => setPreviewSimulationMode(sim.id)}
                    style={{
                      padding: '4px 8px',
                      borderRadius: '6px',
                      border: 'none',
                      fontSize: '11px',
                      fontWeight: active ? 800 : 600,
                      background: active ? 'var(--accent-cyan)' : 'transparent',
                      color: active ? '#ffffff' : 'var(--text-muted)',
                      cursor: 'pointer',
                      transition: 'all 0.14s ease',
                    }}
                  >
                    {sim.label}
                  </button>
                );
              })}
            </div>

            {/* Preview Visual Helpers + Blank PDF Export */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setShowMarginGuides((v) => !v)}
                style={{
                  padding: '5px 9px',
                  fontSize: '11px',
                  fontWeight: 700,
                  borderRadius: '7px',
                  border: showMarginGuides ? '1.5px solid #f59e0b' : '1px solid var(--border-color)',
                  background: showMarginGuides ? 'rgba(245, 158, 11, 0.16)' : 'var(--bg-card)',
                  color: showMarginGuides ? '#d97706' : 'var(--text-main)',
                  cursor: 'pointer',
                }}
                title="عرض خطوط معايرة الهوامش الأربعة بالمليمتر"
              >
                📐 الهوامش
              </button>

              <button
                type="button"
                onClick={() => setLaserBwPreview((v) => !v)}
                style={{
                  padding: '5px 9px',
                  fontSize: '11px',
                  fontWeight: 700,
                  borderRadius: '7px',
                  border: laserBwPreview ? '1.5px solid #f59e0b' : '1px solid var(--border-color)',
                  background: laserBwPreview ? 'rgba(245, 158, 11, 0.16)' : 'var(--bg-card)',
                  color: laserBwPreview ? '#d97706' : 'var(--text-main)',
                  cursor: 'pointer',
                }}
                title="محاكاة طباعة الليزر أبيض وأسود"
              >
                🖨️ أبيض وأسود
              </button>

              {(previewSimulationMode === 'letterhead' ||
                previewSimulationMode === 'unlined' ||
                previewSimulationMode === 'blank') && (
                <button
                  type="button"
                  disabled={isExportingBlankPdf}
                  onClick={() => void exportBlankFormPdf(previewSimulationMode)}
                  style={{
                    padding: '5px 10px',
                    fontSize: '11px',
                    fontWeight: 800,
                    borderRadius: '7px',
                    border: 'none',
                    background: '#0f766e',
                    color: '#ffffff',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    cursor: isExportingBlankPdf ? 'wait' : 'pointer',
                    opacity: isExportingBlankPdf ? 0.75 : 1,
                  }}
                  title="تصدير وحفظ الفورمة الحالية كملف PDF جاهز للطباعة"
                >
                  {isExportingBlankPdf ? (
                    <RefreshCw size={12} className="animate-spin" />
                  ) : (
                    <FileDown size={12} />
                  )}
                  <span>{isExportingBlankPdf ? 'جاري التصدير...' : 'تصدير PDF'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Centered 1:1 Scaled Server-Rendered Paper Canvas */}
          <div
            ref={previewContainerRef}
            className="custom-scrollbar"
            style={{
              flex: 1,
              minHeight: 0,
              overflow: 'auto',
              padding: '14px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: previewZoom === 'fit-page' && livePreviewPageCount === 1 ? 'center' : 'flex-start',
              position: 'relative',
              background: 'rgba(15, 23, 42, 0.08)',
            }}
          >
            {livePreviewLoading && livePreviewHtml && (
              <div
                style={{
                  position: 'sticky',
                  top: '4px',
                  alignSelf: 'flex-end',
                  zIndex: 25,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '4px 10px',
                  borderRadius: '999px',
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                  fontSize: '10.5px',
                  fontWeight: 700,
                  color: 'var(--accent-cyan)',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.1)',
                  marginBottom: '-28px',
                }}
              >
                <RefreshCw size={11} className="animate-spin" />
                <span>تحديث المعاينة...</span>
              </div>
            )}

            {livePreviewHtml ? (
              <div
                style={{
                  width: `${scaledWidth}px`,
                  height: `${scaledHeight}px`,
                  position: 'relative',
                  direction: 'ltr',
                  flexShrink: 0,
                }}
              >
                <iframe
                  title="معاينة التقرير الحقيقية المطابقة للطباعة"
                  srcDoc={livePreviewHtml}
                  sandbox="allow-same-origin"
                  scrolling="no"
                  style={{
                    width: `${pageWidthPx}px`,
                    height: `${totalUnscaledHeight}px`,
                    border: 'none',
                    background: 'transparent',
                    transform: `scale(${scale})`,
                    transformOrigin: 'top left',
                    display: 'block',
                    pointerEvents: 'none',
                    filter: laserBwPreview ? 'grayscale(100%) contrast(1.12)' : 'none',
                  }}
                />
                {showMarginGuides && (
                  <div
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      top: `${Math.round((state.topMarginMm * 3.7795 + 6) * scale)}px`,
                      right: `${Math.round(state.rightMarginMm * 3.7795 * scale)}px`,
                      left: `${Math.round(state.leftMarginMm * 3.7795 * scale)}px`,
                      height: `${Math.round((pageHeightPx - (state.topMarginMm + state.bottomMarginMm) * 3.7795) * scale)}px`,
                      border: '1.5px dashed rgba(245, 158, 11, 0.92)',
                      pointerEvents: 'none',
                      zIndex: 15,
                    }}
                  >
                    <span
                      style={{
                        position: 'absolute',
                        top: '-15px',
                        left: '50%',
                        transform: 'translateX(-50%)',
                        background: '#f59e0b',
                        color: '#000000',
                        fontSize: '9.5px',
                        fontWeight: 900,
                        padding: '1px 6px',
                        borderRadius: '4px',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      T:{state.topMarginMm}mm • R:{state.rightMarginMm}mm • B:{state.bottomMarginMm}mm • L:{state.leftMarginMm}mm
                    </span>
                  </div>
                )}
              </div>
            ) : livePreviewError && !livePreviewLoading ? (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flex: 1,
                  gap: '12px',
                  padding: '24px',
                  textAlign: 'center',
                  color: '#dc2626',
                  fontSize: '12.5px',
                  fontWeight: 700,
                }}
              >
                <span>{livePreviewError}</span>
                <button
                  type="button"
                  onClick={() => setPreviewRetryTick((t) => t + 1)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '8px 16px',
                    borderRadius: '8px',
                    border: '1px solid rgba(220, 38, 38, 0.35)',
                    background: 'rgba(220, 38, 38, 0.08)',
                    color: '#dc2626',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  <RefreshCw size={14} />
                  <span>إعادة توليد المعاينة</span>
                </button>
              </div>
            ) : (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flex: 1,
                  gap: '10px',
                  color: 'var(--text-muted)',
                  fontSize: '12px',
                  fontWeight: 700,
                }}
              >
                <RefreshCw size={22} color="var(--accent-cyan)" className="animate-spin" />
                <span>جاري توليد المعاينة المطابقة للطباعة 1:1...</span>
              </div>
            )}
          </div>

          {/* Calm Bottom Preview Status & Zoom Bar */}
          <div
            style={{
              height: '40px',
              padding: '0 14px',
              background: 'var(--bg-card)',
              borderTop: '1px solid var(--border-color)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '11px', color: 'var(--text-muted)', fontWeight: 700 }}>
              <Eye size={13} color="var(--accent-cyan)" />
              <span>
                {state.paperSize} • {livePreviewPageCount} صفحة
              </span>
              <span style={{ color: '#059669' }}>✓ مطابقة 1:1 للطباعة</span>
            </div>

            {/* Zoom Controls */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '2px',
                background: 'var(--bg-input-deep)',
                padding: '2px',
                borderRadius: '7px',
                border: '1px solid var(--border-color)',
              }}
            >
              {([
                { id: 'fit-page', label: 'الصفحة كاملة' },
                { id: 'fit', label: 'ملء العرض' },
                { id: 0.75, label: '75%' },
                { id: 1, label: '100%' },
              ] as const).map((z) => {
                const active = previewZoom === z.id;
                return (
                  <button
                    key={String(z.id)}
                    type="button"
                    onClick={() => setPreviewZoom(z.id)}
                    style={{
                      padding: '3px 8px',
                      borderRadius: '5px',
                      border: 'none',
                      fontSize: '10.5px',
                      fontWeight: active ? 800 : 600,
                      background: active ? 'var(--accent-cyan-subtle)' : 'transparent',
                      color: active ? 'var(--accent-cyan)' : 'var(--text-muted)',
                      cursor: 'pointer',
                    }}
                  >
                    {z.label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      </div>

      {/* JSON Export / Import Modal */}
      {jsonModalMode && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
            zIndex: 100,
          }}
          onClick={() => setJsonModalMode(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '560px',
              background: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '14px',
              padding: '18px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              boxShadow: '0 20px 50px rgba(0,0,0,0.28)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: '14px', color: 'var(--text-main)' }}>
                {jsonModalMode === 'export' ? 'تصدير إعدادات التصميم (JSON)' : 'استيراد إعدادات تصميم (JSON)'}
              </strong>
              <button
                type="button"
                onClick={() => setJsonModalMode(null)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
              >
                <X size={17} />
              </button>
            </div>

            {jsonModalMode === 'import' && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                <span style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                  الصق محتوى ملف JSON أو اختر ملفاً من جهازك:
                </span>
                <label className="btn-secondary" style={{ padding: '5px 10px', fontSize: '11px', cursor: 'pointer' }}>
                  اختيار ملف JSON
                  <input
                    ref={jsonFileInputRef}
                    type="file"
                    accept=".json,application/json"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (!f) return;
                      const r = new FileReader();
                      r.onload = () => setJsonText(String(r.result || ''));
                      r.readAsText(f);
                    }}
                  />
                </label>
              </div>
            )}

            <textarea
              dir="ltr"
              rows={11}
              value={jsonText}
              readOnly={jsonModalMode === 'export'}
              onChange={(e) => setJsonText(e.target.value)}
              placeholder='{"headerStyle": "sana_editorial_sweep", ...}'
              className="input-control"
              style={{ fontFamily: 'monospace', fontSize: '11px', textAlign: 'left', resize: 'vertical' }}
            />

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="button" onClick={() => setJsonModalMode(null)} className="btn-secondary" style={{ padding: '7px 14px', fontSize: '12px' }}>
                إغلاق
              </button>
              {jsonModalMode === 'export' ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(jsonText);
                      toast.success('تم نسخ إعدادات التصميم إلى الحافظة ✓');
                    }}
                    className="btn-secondary"
                    style={{ padding: '7px 14px', fontSize: '12px' }}
                  >
                    نسخ النص
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadJsonFile}
                    className="btn-cyan-primary"
                    style={{ padding: '7px 14px', fontSize: '12px', border: 'none', borderRadius: '8px', cursor: 'pointer' }}
                  >
                    تنزيل كملف JSON
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={handleApplyImportedJson}
                  disabled={!jsonText.trim()}
                  className="btn-cyan-primary"
                  style={{ padding: '7px 16px', fontSize: '12px', border: 'none', borderRadius: '8px', cursor: 'pointer' }}
                >
                  تطبيق التصميم المستورد
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Official Print Preview Modal (1:1 Print Parity) */}
      <PrintPreviewModal
        previewUrl={previewModalUrl}
        onClose={() => setPreviewModalUrl(null)}
        onChangeUrl={setPreviewModalUrl}
        defaultPaperSize={state.paperSize}
      />
    </div>
  );
}
