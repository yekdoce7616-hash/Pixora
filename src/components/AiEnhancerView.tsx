import { useEffect, useRef, useState } from 'react';
import {
  Sparkles,
  Upload,
  Download,
  Loader2,
  SlidersHorizontal,
  MoveHorizontal,
  AlertCircle,
  CheckCircle2,
  ArrowRight,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Hand,
  Trash2,
} from 'lucide-react';
import {
  ActiveImage,
  Adjustments,
  AiAnalysisResult,
  EnhancerExportState,
  Language,
} from '../types/studio';
import { getTranslations } from '../i18n/translations';
import {
  computeAspectRatioLabel,
  ensureApiFriendlyDataUrl,
  estimateReplicateCost,
  formatBytes,
} from '../utils/imageEncoding';
import {
  enhanceImageLocally,
  type EnhanceStrength,
} from '../utils/freeAiEnhance';
import FileMenuGuideButton from './FileMenuGuideButton';

interface AiEnhancerViewProps {
  lang: Language;
  activeImage: ActiveImage | null;
  onGoToEditor: () => void;
  onGuideToFileMenu?: () => void;
  onApplySuggestionsToEditor: (adj: Partial<Adjustments>) => void;
  isActive?: boolean;
  onRegisterEnhanceState?: (getter: (() => EnhancerExportState | null) | null) => void;
}

interface ServerAiStatus {
  replicateConfigured: boolean;
  replicateTokenValid?: boolean;
  geminiConfigured: boolean;
  model: string;
}

export default function AiEnhancerView({
  lang,
  activeImage,
  onGoToEditor,
  onGuideToFileMenu,
  onApplySuggestionsToEditor,
  isActive = true,
  onRegisterEnhanceState,
}: AiEnhancerViewProps) {
  const t = getTranslations(lang);
  const [status, setStatus] = useState<ServerAiStatus | null>(null);

  const [scale, setScale] = useState<2 | 4>(2);
  const [faceEnhance, setFaceEnhance] = useState(false);

  // Comparison view state
  const [compareMode, setCompareMode] = useState<'split' | 'side'>('split');
  const [splitPct, setSplitPct] = useState(50);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [panMode, setPanMode] = useState(false);
  const sliderBoxRef = useRef<HTMLDivElement | null>(null);
  const draggingSplitRef = useRef(false);
  const panningRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const spacePressedRef = useRef(false);
  const [spaceHeld, setSpaceHeld] = useState(false);

  // Free local enhance state
  const [freeLoading, setFreeLoading] = useState(false);
  const [freeStrength, setFreeStrength] = useState<EnhanceStrength>('balanced');
  const [autoTone, setAutoTone] = useState(true);
  const [denoise, setDenoise] = useState(true);
  const [upscaledIsLocal, setUpscaledIsLocal] = useState(false);
  const localObjectUrlRef = useRef<string | null>(null);

  // Replicate prediction state
  const [upscaleLoading, setUpscaleLoading] = useState(false);
  const [jobStatus, setJobStatus] = useState<string | null>(null);
  const [upscaledUrl, setUpscaledUrl] = useState<string | null>(null);
  const [upscaleError, setUpscaleError] = useState<string | null>(null);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [cloudTokenInvalid, setCloudTokenInvalid] = useState(false);
  const [upscaledMeta, setUpscaledMeta] = useState<{
    width: number;
    height: number;
    sizeBytes: number | null;
    estimated: boolean;
  } | null>(null);
  const [measuringUpscaled, setMeasuringUpscaled] = useState(false);

  // Gemini Vision Smart Advisor state
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<AiAnalysisResult | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  const pollTimerRef = useRef<number | null>(null);

  // Check server configuration status (booleans only)
  useEffect(() => {
    let active = true;
    fetch('/api/ai/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data) setStatus(data as ServerAiStatus);
      })
      .catch(() => {
        // leave null
      });
    return () => {
      active = false;
    };
  }, []);

  // Reset workspace state cleanly when activeImage changes
  useEffect(() => {
    if (pollTimerRef.current) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (localObjectUrlRef.current) {
      URL.revokeObjectURL(localObjectUrlRef.current);
      localObjectUrlRef.current = null;
    }
    setUpscaledUrl(null);
    setUpscaledIsLocal(false);
    setFreeLoading(false);
    setUpscaledMeta(null);
    setMeasuringUpscaled(false);
    setUpscaleError(null);
    setCloudError(null);
    setUpscaleLoading(false);
    setJobStatus(null);
    setAnalysis(null);
    setAnalysisError(null);
    setSplitPct(50);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setPanMode(false);
  }, [activeImage?.id]);

  useEffect(() => {
    if (!onRegisterEnhanceState) return;
    onRegisterEnhanceState(() => {
      if (!activeImage) return null;
      return {
        hasChanges: Boolean(upscaledUrl),
        scale,
        strength: freeStrength,
        denoise,
        autoTone,
        upscaledUrl,
        upscaledIsLocal,
      };
    });
    return () => onRegisterEnhanceState(null);
  }, [
    onRegisterEnhanceState,
    activeImage,
    upscaledUrl,
    upscaledIsLocal,
    scale,
    freeStrength,
    denoise,
    autoTone,
  ]);

  // Keyboard shortcuts for zoom & pan on comparison stage (works in Persian & English layouts)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        !isActive ||
        (target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT'))
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        if (!spacePressedRef.current) {
          spacePressedRef.current = true;
          setSpaceHeld(true);
        }
      } else if (
        e.key === '+' ||
        e.key === '=' ||
        e.code === 'Equal' ||
        e.code === 'NumpadAdd'
      ) {
        e.preventDefault();
        setZoom((z) => Math.min(4, Number((z + 0.2).toFixed(2))));
      } else if (e.key === '-' || e.code === 'Minus' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        setZoom((z) => Math.max(1, Number((z - 0.2).toFixed(2))));
      } else if (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') {
        e.preventDefault();
        setZoom(1);
        setPan({ x: 0, y: 0 });
      } else if (e.code === 'KeyH' || e.key.toLowerCase() === 'h') {
        setPanMode((p) => !p);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (localObjectUrlRef.current) {
          URL.revokeObjectURL(localObjectUrlRef.current);
          localObjectUrlRef.current = null;
        }
        setUpscaledUrl((cur) => {
          if (!cur) return cur;
          e.preventDefault();
          setUpscaledIsLocal(false);
          setUpscaledMeta(null);
          setMeasuringUpscaled(false);
          setUpscaleError(null);
          return null;
        });
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spacePressedRef.current = false;
        setSpaceHeld(false);
      }
    };
    const onBlur = () => {
      spacePressedRef.current = false;
      setSpaceHeld(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [isActive]);

  // Measure real upscaled output dimensions & byte size whenever upscaledUrl arrives
  useEffect(() => {
    if (!upscaledUrl || !activeImage) {
      setUpscaledMeta(null);
      setMeasuringUpscaled(false);
      return;
    }
    // Local free enhance already measured exact width, height, and byte size
    if (upscaledIsLocal) {
      return;
    }

    let cancelled = false;
    setMeasuringUpscaled(true);

    const img = new Image();
    img.crossOrigin = 'anonymous';
    const fallbackBytes = Math.round(activeImage.sizeBytes * scale * scale * 0.72);

    const finish = (width: number, height: number, sizeBytes: number | null, estimated: boolean) => {
      if (cancelled) return;
      setUpscaledMeta({ width, height, sizeBytes, estimated });
      setMeasuringUpscaled(false);
    };

    img.onload = async () => {
      const w = img.naturalWidth || activeImage.width * scale;
      const h = img.naturalHeight || activeImage.height * scale;
      try {
        const res = await fetch(upscaledUrl);
        if (!res.ok) throw new Error('status');
        const blob = await res.blob();
        finish(w, h, blob.size, false);
      } catch {
        // Fallback when remote CDN blocks CORS blob reads
        finish(w, h, fallbackBytes, true);
      }
    };
    img.onerror = () => {
      finish(activeImage.width * scale, activeImage.height * scale, fallbackBytes, true);
    };
    img.src = upscaledUrl;

    return () => {
      cancelled = true;
    };
  }, [upscaledUrl, activeImage, scale, upscaledIsLocal]);

  // Cleanup polling timer and local blob URL on unmount
  useEffect(() => {
    return () => {
      if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current);
      if (localObjectUrlRef.current) URL.revokeObjectURL(localObjectUrlRef.current);
    };
  }, []);

  const updateSplitFromClientX = (clientX: number) => {
    const box = sliderBoxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const pct = ((clientX - rect.left) / Math.max(1, rect.width)) * 100;
    setSplitPct(Math.max(2, Math.min(98, pct)));
  };

  const pollPrediction = (id: string, attempt = 0) => {
    if (attempt > 60) {
      setUpscaleLoading(false);
      setUpscaleError('Upscaling timed out. Please try again.');
      return;
    }

    pollTimerRef.current = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/ai/predictions/${encodeURIComponent(id)}`);
        const data = (await res.json()) as {
          status?: string;
          output?: string | null;
          error?: string | null;
          message?: string;
        };

        if (!res.ok) {
          setUpscaleLoading(false);
          setUpscaleError(data.message || 'Polling failed.');
          return;
        }

        setJobStatus(data.status || 'processing');

        if (data.status === 'succeeded' && data.output) {
          setUpscaledUrl(data.output);
          setUpscaleLoading(false);
          return;
        }

        if (data.status === 'failed' || data.status === 'canceled') {
          setUpscaleLoading(false);
          setUpscaleError(data.error || `Job ended with status: ${data.status}`);
          return;
        }

        pollPrediction(id, attempt + 1);
      } catch {
        setUpscaleLoading(false);
        setUpscaleError('Network error while checking job status.');
      }
    }, 1800);
  };

  const handleRunFreeEnhance = async () => {
    if (!activeImage || freeLoading) return;
    setUpscaleError(null);
    setFreeLoading(true);
    try {
      const result = await enhanceImageLocally(activeImage.dataUrl, {
        scale,
        strength: freeStrength,
        autoTone,
        denoise,
      });
      if (localObjectUrlRef.current) {
        URL.revokeObjectURL(localObjectUrlRef.current);
      }
      localObjectUrlRef.current = result.objectUrl;
      setUpscaledIsLocal(true);
      setUpscaledUrl(result.objectUrl);
      setUpscaledMeta({
        width: result.width,
        height: result.height,
        sizeBytes: result.sizeBytes,
        estimated: false,
      });
      setMeasuringUpscaled(false);
    } catch (err) {
      setUpscaleError(
        err instanceof Error ? err.message : 'Local enhancement failed.'
      );
    } finally {
      setFreeLoading(false);
    }
  };

  const handleRunUpscale = async () => {
    if (!activeImage) return;
    setCloudError(null);
    setCloudTokenInvalid(false);
    setUpscaleError(null);
    setUpscaledIsLocal(false);
    setUpscaledUrl(null);
    setUpscaleLoading(true);
    setJobStatus('starting');

    try {
      const apiImage = await ensureApiFriendlyDataUrl(activeImage.dataUrl, 1600);
      const res = await fetch('/api/ai/enhance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image: apiImage,
          scale,
          faceEnhance,
        }),
      });
      const data = (await res.json()) as {
        id?: string;
        status?: string;
        output?: string | null;
        error?: string;
        message?: string;
      };

      if (!res.ok) {
        setUpscaleLoading(false);
        setJobStatus(null);
        const isInvalidAuth =
          res.status === 401 ||
          res.status === 403 ||
          data.error === 'REPLICATE_INVALID_TOKEN' ||
          /authentication token/i.test(data.message || '');
        if (isInvalidAuth) {
          setCloudTokenInvalid(true);
          setStatus((prev) => (prev ? { ...prev, replicateTokenValid: false } : prev));
          setCloudError(
            lang === 'fa'
              ? 'کلید سرویس ابری (REPLICATE_API_TOKEN) نامعتبر یا منقضی است. می‌توانید همین الان از دکمه افزایش کیفیت رایگان استفاده کنید، یا کلید معتبر را در Settings > Secrets وارد نمایید.'
              : 'REPLICATE_API_TOKEN is invalid or expired. Update it in Settings > Secrets, or use the free unlimited enhancer instead.'
          );
        } else {
          setCloudError(data.message || 'Unable to start upscaling job.');
        }
        return;
      }

      if (data.output) {
        setUpscaledUrl(data.output);
        setJobStatus('succeeded');
        setUpscaleLoading(false);
        return;
      }

      if (data.id) {
        setJobStatus(data.status || 'processing');
        pollPrediction(data.id);
      } else {
        setUpscaleLoading(false);
        setUpscaleError('Unexpected response from server.');
      }
    } catch {
      setUpscaleLoading(false);
      setJobStatus(null);
      setUpscaleError('Network error contacting /api/ai/enhance.');
    }
  };

  const handleRunAdvisor = async () => {
    if (!activeImage) return;
    setAnalysisError(null);
    setAnalyzing(true);
    try {
      const apiImage = await ensureApiFriendlyDataUrl(activeImage.dataUrl, 1280);
      const res = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: apiImage, lang }),
      });
      const data = (await res.json()) as AiAnalysisResult & { message?: string };
      if (!res.ok) {
        setAnalysisError(data.message || 'Image analysis failed.');
        return;
      }
      setAnalysis(data);
      if (data.recommendedScale === 2 || data.recommendedScale === 4) {
        setScale(data.recommendedScale);
      }
      setFaceEnhance(Boolean(data.recommendedFaceEnhance));
    } catch {
      setAnalysisError('Network error contacting /api/ai/analyze.');
    } finally {
      setAnalyzing(false);
    }
  };

  if (!activeImage) {
    return (
      <div className="max-w-xl mx-auto px-4 py-24 text-center space-y-4">
        <div className="w-14 h-14 mx-auto rounded-xl bg-[#1a1d24] border border-[#2c313b] flex items-center justify-center text-[#f0a43b]">
          <Sparkles className="w-6 h-6" aria-hidden="true" />
        </div>
        <h2 className="text-xl font-semibold text-[#f3f4f6]">{t.enhancer.noImageTitle}</h2>
        <p className="text-sm text-[#9ca3af] leading-relaxed">
          {lang === 'fa'
            ? 'برای آپلود و باز کردن عکس یا ساخت فایل جدید، فقط از منوی «فایل‌ها» در نوار بالای برنامه استفاده کنید (Ctrl+O / Ctrl+Alt+N).'
            : 'Upload, open an image, or create a new file exclusively from the Files menu in the top bar (Ctrl+O / Ctrl+Alt+N).'}
        </p>
        {onGuideToFileMenu && (
          <div className="pt-2">
            <FileMenuGuideButton lang={lang} onGuideToFileMenu={onGuideToFileMenu} />
          </div>
        )}
      </div>
    );
  }

  const mp = (activeImage.width * activeImage.height) / 1_000_000;
  const projW = activeImage.width * scale;
  const projH = activeImage.height * scale;
  const estOutputBytes = Math.round(activeImage.sizeBytes * scale * scale * 0.72);
  const afterW = upscaledMeta ? upscaledMeta.width : projW;
  const afterH = upscaledMeta ? upscaledMeta.height : projH;
  const afterMp = (afterW * afterH) / 1_000_000;
  const afterBytes = upscaledMeta?.sizeBytes ?? estOutputBytes;
  const afterIsEstimated = !upscaledMeta || upscaledMeta.estimated;
  const sizeRatio = activeImage.sizeBytes > 0 ? afterBytes / activeImage.sizeBytes : 1;
  const sizePctDelta =
    activeImage.sizeBytes > 0
      ? Math.round(((afterBytes - activeImage.sizeBytes) / activeImage.sizeBytes) * 100)
      : 0;
  const estCost = estimateReplicateCost(activeImage.width, activeImage.height, scale);
  const formatShort = activeImage.mimeType.replace('image/', '').toUpperCase();

  return (
    <div className="max-w-[1280px] mx-auto px-4 md:px-8 pt-8 pb-24 md:pb-14 space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#252830] pb-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-[#f3f4f6]">{t.nav.enhancer}</h1>
          <p className="text-xs font-mono tabular-nums text-[#9ca3af] mt-1 truncate" dir="ltr">
            {activeImage.name} · {activeImage.width} × {activeImage.height} px ·{' '}
            {formatBytes(activeImage.sizeBytes)}
          </p>
        </div>

        {/* Comparison view switch */}
        <div className="inline-flex items-center gap-1 p-1 rounded-md bg-[#171a20] border border-[#252830]">
          <button
            type="button"
            onClick={() => setCompareMode('split')}
            className={`px-3 py-1.5 rounded text-xs font-medium transition-colors cursor-pointer ${
              compareMode === 'split'
                ? 'bg-[#252932] text-[#f3f4f6]'
                : 'text-[#9ca3af] hover:text-[#f3f4f6]'
            }`}
          >
            {t.enhancer.splitView}
          </button>
          <button
            type="button"
            onClick={() => setCompareMode('side')}
            className={`px-3 py-1.5 rounded text-xs font-medium transition-colors cursor-pointer ${
              compareMode === 'side'
                ? 'bg-[#252932] text-[#f3f4f6]'
                : 'text-[#9ca3af] hover:text-[#f3f4f6]'
            }`}
          >
            {t.enhancer.sideView}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Comparison Stage */}
        <div className="lg:col-span-7 space-y-5">
          {/* Zoom & Pan toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[#16181d] border border-[#252830]">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(1, Number((z - 0.2).toFixed(2))))}
                title={`${t.editor.zoomOut} (-)`}
                aria-label={t.editor.zoomOut}
                className="p-1.5 rounded text-[#d1d5db] hover:bg-[#22262e] cursor-pointer"
              >
                <ZoomOut className="w-4 h-4" aria-hidden="true" />
              </button>
              <span className="w-12 text-center text-[11px] font-mono tabular-nums text-[#d1d5db]">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(4, Number((z + 0.2).toFixed(2))))}
                title={`${t.editor.zoomIn} (+)`}
                aria-label={t.editor.zoomIn}
                className="p-1.5 rounded text-[#d1d5db] hover:bg-[#22262e] cursor-pointer"
              >
                <ZoomIn className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                title={`${t.editor.fit} (0)`}
                className="inline-flex items-center gap-1 px-2 py-1 ms-1 rounded text-[11px] text-[#d1d5db] hover:bg-[#22262e] cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t.editor.fit}</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => setPanMode((p) => !p)}
              title={`${t.editor.tools.pan}`}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium border cursor-pointer transition-colors ${
                panMode || spaceHeld
                  ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                  : 'border-[#2c313b] text-[#d1d5db] hover:bg-[#22262e]'
              }`}
            >
              <Hand className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t.bgremover.toolPan}</span>
            </button>
          </div>

          {compareMode === 'split' ? (
            <div
              ref={sliderBoxRef}
              onWheel={(e) => {
                e.preventDefault();
                const delta = e.deltaY < 0 ? 0.2 : -0.2;
                setZoom((z) => {
                  const next = Math.max(1, Math.min(4, Number((z + delta).toFixed(2))));
                  if (next === 1) setPan({ x: 0, y: 0 });
                  return next;
                });
              }}
              onPointerDown={(e) => {
                if (panMode || spacePressedRef.current || e.button === 1) {
                  panningRef.current = {
                    startX: e.clientX,
                    startY: e.clientY,
                    origX: pan.x,
                    origY: pan.y,
                  };
                  e.currentTarget.setPointerCapture(e.pointerId);
                  return;
                }
                draggingSplitRef.current = true;
                e.currentTarget.setPointerCapture(e.pointerId);
                updateSplitFromClientX(e.clientX);
              }}
              onPointerMove={(e) => {
                if (panningRef.current) {
                  setPan({
                    x: panningRef.current.origX + (e.clientX - panningRef.current.startX),
                    y: panningRef.current.origY + (e.clientY - panningRef.current.startY),
                  });
                  return;
                }
                if (!draggingSplitRef.current) return;
                updateSplitFromClientX(e.clientX);
              }}
              onPointerUp={() => {
                panningRef.current = null;
                draggingSplitRef.current = false;
              }}
              className={`relative aspect-[4/3] w-full rounded-xl overflow-hidden bg-[#0d0e11] border border-[#252830] select-none touch-none ${
                panMode || spaceHeld ? 'cursor-grab active:cursor-grabbing' : 'cursor-ew-resize'
              }`}
            >
              {/* After layer (base full) */}
              <div
                className="absolute inset-0 origin-center"
                style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
              >
                <img
                  src={upscaledUrl || activeImage.dataUrl}
                  alt={t.enhancer.after}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain pointer-events-none"
                />
              </div>
              {/* Before layer (clipped) */}
              <div
                className="absolute inset-0 overflow-hidden"
                style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
              >
                <div
                  className="absolute inset-0 origin-center"
                  style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
                >
                  <img
                    src={activeImage.dataUrl}
                    alt={t.enhancer.before}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain pointer-events-none"
                  />
                </div>
              </div>

              {/* Divider handle */}
              <div
                className="absolute inset-y-0 w-[2px] bg-[#f0a43b]"
                style={{ left: `${splitPct}%` }}
              >
                <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-[#121316] border-2 border-[#f0a43b] flex items-center justify-center text-[#f0a43b]">
                  <MoveHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                </div>
              </div>

              {/* Minimal unboxed corner labels with measured contrast scrim */}
              <span className="absolute bottom-3 left-3 text-[11px] font-medium text-[#f3f4f6] bg-black/65 px-2.5 py-1 rounded">
                {t.enhancer.before}
              </span>
              <span className="absolute bottom-3 right-3 text-[11px] font-medium text-[#f3f4f6] bg-black/65 px-2.5 py-1 rounded">
                {upscaledUrl ? `${t.enhancer.after} (${scale}×)` : t.enhancer.before}
              </span>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <div
                  onWheel={(e) => {
                    e.preventDefault();
                    const delta = e.deltaY < 0 ? 0.2 : -0.2;
                    setZoom((z) => {
                      const next = Math.max(1, Math.min(4, Number((z + delta).toFixed(2))));
                      if (next === 1) setPan({ x: 0, y: 0 });
                      return next;
                    });
                  }}
                  onPointerDown={(e) => {
                    if (!panMode && !spacePressedRef.current && zoom === 1) return;
                    panningRef.current = {
                      startX: e.clientX,
                      startY: e.clientY,
                      origX: pan.x,
                      origY: pan.y,
                    };
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  onPointerMove={(e) => {
                    if (!panningRef.current) return;
                    setPan({
                      x: panningRef.current.origX + (e.clientX - panningRef.current.startX),
                      y: panningRef.current.origY + (e.clientY - panningRef.current.startY),
                    });
                  }}
                  onPointerUp={() => {
                    panningRef.current = null;
                  }}
                  className={`aspect-[4/3] rounded-lg overflow-hidden bg-[#0d0e11] border border-[#252830] ${
                    panMode || spaceHeld || zoom > 1 ? 'cursor-grab active:cursor-grabbing' : ''
                  }`}
                >
                  <img
                    src={activeImage.dataUrl}
                    alt={t.enhancer.before}
                    referrerPolicy="no-referrer"
                    style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
                    className="w-full h-full object-contain pointer-events-none origin-center"
                  />
                </div>
                <p className="text-xs text-[#9ca3af]">{t.enhancer.before}</p>
              </div>
              <div className="space-y-2">
                <div
                  onWheel={(e) => {
                    e.preventDefault();
                    const delta = e.deltaY < 0 ? 0.2 : -0.2;
                    setZoom((z) => {
                      const next = Math.max(1, Math.min(4, Number((z + delta).toFixed(2))));
                      if (next === 1) setPan({ x: 0, y: 0 });
                      return next;
                    });
                  }}
                  onPointerDown={(e) => {
                    if (!panMode && !spacePressedRef.current && zoom === 1) return;
                    panningRef.current = {
                      startX: e.clientX,
                      startY: e.clientY,
                      origX: pan.x,
                      origY: pan.y,
                    };
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  onPointerMove={(e) => {
                    if (!panningRef.current) return;
                    setPan({
                      x: panningRef.current.origX + (e.clientX - panningRef.current.startX),
                      y: panningRef.current.origY + (e.clientY - panningRef.current.startY),
                    });
                  }}
                  onPointerUp={() => {
                    panningRef.current = null;
                  }}
                  className={`aspect-[4/3] rounded-lg overflow-hidden bg-[#0d0e11] border border-[#252830] flex items-center justify-center ${
                    panMode || spaceHeld || zoom > 1 ? 'cursor-grab active:cursor-grabbing' : ''
                  }`}
                >
                  {upscaledUrl ? (
                    <img
                      src={upscaledUrl}
                      alt={t.enhancer.after}
                      referrerPolicy="no-referrer"
                      style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
                      className="w-full h-full object-contain pointer-events-none origin-center"
                    />
                  ) : (
                    <span className="text-xs text-[#6b7280] px-4 text-center">
                      {t.enhancer.after}
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#9ca3af]">{t.enhancer.after}</p>
              </div>
            </div>
          )}

          {/* Before -> After Size & Dimensions Comparison */}
          <div className="rounded-xl bg-[#171a20] border border-[#252830] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#f3f4f6]">
                {t.enhancer.beforeAfterTitle}
              </h2>
              <span className="text-[11px] font-medium text-[#9ca3af]">
                {upscaledUrl
                  ? measuringUpscaled
                    ? t.enhancer.measuring
                    : afterIsEstimated
                      ? t.enhancer.estimated
                      : t.enhancer.actual
                  : t.enhancer.waitingResult}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] gap-3 items-stretch">
              {/* Before card */}
              <div className="rounded-lg bg-[#121316] border border-[#252830] p-3.5 space-y-2.5">
                <p className="text-[11px] font-medium text-[#9ca3af]">
                  {t.enhancer.beforeStats}
                </p>
                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#8b929f]">{t.enhancer.beforeDim}</span>
                    <span className="font-mono tabular-nums text-[#f3f4f6] font-medium" dir="ltr">
                      {activeImage.width} × {activeImage.height} px
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#8b929f]">{t.enhancer.beforeSize}</span>
                    <span className="font-mono tabular-nums text-[#f3f4f6] font-semibold">
                      {formatBytes(activeImage.sizeBytes)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#8b929f]">{t.enhancer.megapixels}</span>
                    <span className="font-mono tabular-nums text-[#c5cad3]">
                      {mp.toFixed(2)} MP
                    </span>
                  </div>
                </div>
              </div>

              {/* Arrow separator */}
              <div className="hidden sm:flex items-center justify-center text-[#f0a43b]">
                <ArrowRight
                  className={`w-4 h-4 ${lang === 'fa' ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </div>

              {/* After card */}
              <div className="rounded-lg bg-[#121316] border border-[#f0a43b]/40 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-medium text-[#f0a43b]">
                    {t.enhancer.afterStats} ({scale}×)
                  </p>
                  <span className="text-[10px] text-[#9ca3af]">
                    {afterIsEstimated ? t.enhancer.estimated : t.enhancer.actual}
                  </span>
                </div>
                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#8b929f]">{t.enhancer.afterDim}</span>
                    <span className="font-mono tabular-nums text-[#f3f4f6] font-medium" dir="ltr">
                      {afterW} × {afterH} px
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#8b929f]">{t.enhancer.afterSize}</span>
                    <span className="font-mono tabular-nums text-[#f0a43b] font-semibold">
                      {afterIsEstimated ? '~' : ''}
                      {formatBytes(afterBytes)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#8b929f]">{t.enhancer.megapixels}</span>
                    <span className="font-mono tabular-nums text-[#c5cad3]">
                      {afterMp.toFixed(2)} MP
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Delta summary strip */}
            <div className="pt-3 border-t border-[#252830] grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <p className="text-[#8b929f] mb-0.5">{t.enhancer.format}</p>
                <p className="font-mono text-[#f3f4f6] font-medium">{formatShort}</p>
              </div>
              <div>
                <p className="text-[#8b929f] mb-0.5">{t.enhancer.aspect}</p>
                <p className="font-mono tabular-nums text-[#f3f4f6] font-medium" dir="ltr">
                  {computeAspectRatioLabel(activeImage.width, activeImage.height)}
                </p>
              </div>
              <div>
                <p className="text-[#8b929f] mb-0.5">{t.enhancer.sizeChange}</p>
                <p className="font-mono tabular-nums text-[#f0a43b] font-medium" dir="ltr">
                  {afterIsEstimated ? '~' : ''}
                  {sizePctDelta >= 0 ? `+${sizePctDelta}%` : `${sizePctDelta}%`} ({sizeRatio.toFixed(1)}×)
                </p>
              </div>
              <div>
                <p className="text-[#8b929f] mb-0.5">{t.enhancer.estimatedCost}</p>
                <p className="font-mono tabular-nums text-[#4ade80] font-semibold">
                  {t.enhancer.costFree}
                </p>
              </div>
            </div>
            <p className="text-[11px] text-[#8b929f]">{t.enhancer.costNote}</p>
          </div>
        </div>

        {/* Right Column: Free Local Enhance + Free Gemini Advisor + Optional Cloud */}
        <div className="lg:col-span-5 space-y-6">
          {/* Free Unlimited On-Device Enhance Panel */}
          <div className="rounded-xl bg-[#171a20] border border-[#f0a43b]/40 p-5 space-y-4">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#f3f4f6]">
                  {t.enhancer.freeTitle}
                </h2>
                <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#4ade80]">
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t.enhancer.freeReadyTag}</span>
                </span>
              </div>
              <p className="text-xs text-[#9ca3af] leading-relaxed">
                {t.enhancer.freeDesc}
              </p>
            </div>

            <div className="space-y-2">
              <label className="block text-xs text-[#c5cad3]">
                {t.enhancer.scaleLabel}
              </label>
              <div className="grid grid-cols-2 gap-2">
                {([2, 4] as const).map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    onClick={() => setScale(sc)}
                    className={`py-2 rounded-md text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                      scale === sc
                        ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                        : 'bg-[#121316] border-[#2c313b] text-[#d1d5db]'
                    }`}
                  >
                    {sc}× ({Math.min(3840, activeImage.width * sc)}×{Math.min(3840, activeImage.height * sc)})
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs text-[#c5cad3]">
                {t.enhancer.freeStrength}
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {([
                  { id: 'subtle', label: t.enhancer.strengthSubtle },
                  { id: 'balanced', label: t.enhancer.strengthBalanced },
                  { id: 'strong', label: t.enhancer.strengthStrong },
                ] as const).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setFreeStrength(item.id)}
                    className={`py-1.5 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
                      freeStrength === item.id
                        ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                        : 'bg-[#121316] border-[#2c313b] text-[#d1d5db]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <label className="flex items-center justify-between gap-3 text-xs text-[#d1d5db] cursor-pointer">
                <span>{t.enhancer.denoiseLabel}</span>
                <input
                  type="checkbox"
                  checked={denoise}
                  onChange={(e) => setDenoise(e.target.checked)}
                  className="w-4 h-4 accent-[#f0a43b]"
                />
              </label>
              <label className="flex items-center justify-between gap-3 text-xs text-[#d1d5db] cursor-pointer">
                <span>{t.enhancer.autoToneLabel}</span>
                <input
                  type="checkbox"
                  checked={autoTone}
                  onChange={(e) => setAutoTone(e.target.checked)}
                  className="w-4 h-4 accent-[#f0a43b]"
                />
              </label>
            </div>

            {upscaleError && (
              <div className="p-3 rounded-lg bg-[#dc2626]/10 border border-[#dc2626]/35 text-xs text-[#fca5a5] leading-relaxed">
                {upscaleError}
              </div>
            )}

            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                disabled={freeLoading || upscaleLoading}
                onClick={() => void handleRunFreeEnhance()}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-semibold text-[#121316] bg-[#f0a43b] hover:bg-[#f5b357] rounded-md transition-colors cursor-pointer disabled:opacity-50"
              >
                {freeLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="w-4 h-4" aria-hidden="true" />
                )}
                <span>{freeLoading ? t.enhancer.freeUpscaling : t.enhancer.runFreeUpscale}</span>
              </button>

              {upscaledUrl && (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (localObjectUrlRef.current) {
                        URL.revokeObjectURL(localObjectUrlRef.current);
                        localObjectUrlRef.current = null;
                      }
                      setUpscaledUrl(null);
                      setUpscaledIsLocal(false);
                      setUpscaledMeta(null);
                      setMeasuringUpscaled(false);
                    }}
                    title={lang === 'fa' ? 'حذف نتیجه (Delete)' : 'Delete result (Delete)'}
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium text-[#fca5a5] bg-[#dc2626]/10 hover:bg-[#dc2626]/20 border border-[#dc2626]/35 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{lang === 'fa' ? 'حذف' : 'Delete'}</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Server-Side Free Gemini Vision Image Advisor */}
          <div className="rounded-xl bg-[#171a20] border border-[#252830] p-5 space-y-4">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#f3f4f6]">
                  {t.enhancer.advisorTitle}
                </h2>
                {status?.geminiConfigured && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#4ade80]">
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t.enhancer.freeReadyTag}</span>
                  </span>
                )}
              </div>
              <p className="text-xs text-[#9ca3af] leading-relaxed">
                {t.enhancer.advisorDesc}
              </p>
            </div>

            {analysisError && (
              <div className="p-3 rounded-lg bg-[#dc2626]/10 border border-[#dc2626]/35 text-xs text-[#fca5a5]">
                {analysisError}
              </div>
            )}

            <button
              type="button"
              disabled={analyzing}
              onClick={handleRunAdvisor}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-medium text-[#f3f4f6] bg-[#1c1f26] hover:bg-[#252932] border border-[#2c313b] rounded-md transition-colors cursor-pointer disabled:opacity-50"
            >
              {analyzing ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#f0a43b]" aria-hidden="true" />
              ) : (
                <SlidersHorizontal className="w-4 h-4 text-[#f0a43b]" aria-hidden="true" />
              )}
              <span>{analyzing ? t.enhancer.analyzing : t.enhancer.runAdvisor}</span>
            </button>

            {analysis && (
              <div className="space-y-4 pt-3 border-t border-[#252830]">
                <p className="text-xs leading-relaxed text-[#d1d5db]">{analysis.summary}</p>

                {analysis.issues.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-[#9ca3af]">
                      {t.enhancer.issuesLabel}
                    </p>
                    <ul className="space-y-1 text-xs text-[#c5cad3] list-disc ps-4">
                      {analysis.issues.map((issue, idx) => (
                        <li key={idx}>{issue}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3 text-xs pt-2 border-t border-[#22262e]">
                  <div>
                    <p className="text-[#8b929f]">{t.enhancer.recommendedScale}</p>
                    <p className="font-mono text-[#f3f4f6] font-medium">
                      {analysis.recommendedScale}×
                    </p>
                  </div>
                  <div>
                    <p className="text-[#8b929f]">{t.enhancer.recommendedFormat}</p>
                    <p className="font-mono uppercase text-[#f3f4f6] font-medium">
                      {analysis.recommendedFormat}
                    </p>
                  </div>
                </div>

                {/* Suggested slider numbers */}
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[11px] text-[#9ca3af] font-mono tabular-nums pt-2 border-t border-[#22262e]">
                  {Object.entries(analysis.adjustments).map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between">
                      <span className="font-sans text-[#9ca3af]">
                        {t.editor.adjustments[k as keyof typeof t.editor.adjustments] || k}
                      </span>
                      <span className={v === 0 ? 'text-[#6b7280]' : 'text-[#f0a43b]'}>
                        {v > 0 ? `+${v}` : v}
                      </span>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => onApplySuggestionsToEditor(analysis.adjustments)}
                  className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-xs font-semibold text-[#121316] bg-[#f0a43b] hover:bg-[#f5b357] rounded-md transition-colors cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t.enhancer.applyToEditor}</span>
                </button>
              </div>
            )}
          </div>

          {/* Optional Cloud Real-ESRGAN Panel */}
          <div className="rounded-xl bg-[#171a20] border border-[#252830] p-5 space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#f3f4f6]">
                  {t.enhancer.replicateTitle}
                </h2>
                <span className="text-[10px] font-mono text-[#9ca3af]">~{estCost}</span>
              </div>
              {status && (
                <div className="flex items-start gap-2 text-xs pt-0.5">
                  {status.replicateConfigured && status.replicateTokenValid !== false && !cloudTokenInvalid ? (
                    <>
                      <CheckCircle2
                        className="w-4 h-4 text-[#4ade80] shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span className="text-[#86efac]">{t.enhancer.replicateConnected}</span>
                    </>
                  ) : status.replicateConfigured && (status.replicateTokenValid === false || cloudTokenInvalid) ? (
                    <>
                      <AlertCircle
                        className="w-4 h-4 text-[#f87171] shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <div className="space-y-1">
                        <p className="text-[#fca5a5] font-medium">
                          {lang === 'fa'
                            ? 'کلید سرویس ابری نامعتبر یا منقضی است'
                            : 'Cloud API token is invalid or expired'}
                        </p>
                        <p className="text-[11px] text-[#9ca3af] leading-relaxed">
                          {lang === 'fa'
                            ? 'مقدار REPLICATE_API_TOKEN در Settings > Secrets معتبر نیست. تا زمان اصلاح کلید، از افزایش کیفیت رایگان بالا استفاده کنید.'
                            : 'Update REPLICATE_API_TOKEN in Settings > Secrets, or use the free enhancer above.'}
                        </p>
                      </div>
                    </>
                  ) : (
                    <>
                      <AlertCircle
                        className="w-4 h-4 text-[#fbbf24] shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <div className="space-y-1">
                        <p className="text-[#fcd34d] font-medium">
                          {t.enhancer.replicateMissing}
                        </p>
                        <p className="text-[11px] text-[#9ca3af] leading-relaxed">
                          {t.enhancer.replicateMissingHelp}
                        </p>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            <label className="flex items-center justify-between gap-3 text-xs text-[#d1d5db] cursor-pointer">
              <span>{t.enhancer.faceEnhance}</span>
              <input
                type="checkbox"
                checked={faceEnhance}
                onChange={(e) => setFaceEnhance(e.target.checked)}
                className="w-4 h-4 accent-[#f0a43b]"
              />
            </label>

            {cloudError && (
              <div className="p-3 rounded-lg bg-[#dc2626]/10 border border-[#dc2626]/35 space-y-2.5 text-xs text-[#fca5a5] leading-relaxed">
                <p>{cloudError}</p>
                <button
                  type="button"
                  disabled={freeLoading}
                  onClick={() => {
                    setCloudError(null);
                    void handleRunFreeEnhance();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#f0a43b] hover:bg-[#f5b357] text-[#121316] text-[11px] font-semibold cursor-pointer transition-colors disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {lang === 'fa'
                      ? 'افزایش کیفیت رایگان الان انجام شود'
                      : 'Run Free Enhancer Instead'}
                  </span>
                </button>
              </div>
            )}

            {jobStatus && upscaleLoading && (
              <div className="text-xs text-[#d1d5db] font-mono">
                {t.enhancer.pollingStatus}: {jobStatus}
              </div>
            )}

            <button
              type="button"
              disabled={
                upscaleLoading ||
                freeLoading ||
                status?.replicateConfigured === false ||
                status?.replicateTokenValid === false ||
                cloudTokenInvalid
              }
              onClick={handleRunUpscale}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-medium text-[#f3f4f6] bg-[#1c1f26] hover:bg-[#252932] border border-[#2c313b] rounded-md transition-colors cursor-pointer disabled:opacity-45"
            >
              {upscaleLoading ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#f0a43b]" aria-hidden="true" />
              ) : (
                <Sparkles className="w-4 h-4 text-[#f0a43b]" aria-hidden="true" />
              )}
              <span>{upscaleLoading ? t.enhancer.upscaling : t.enhancer.runUpscale}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
