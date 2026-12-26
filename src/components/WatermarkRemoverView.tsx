import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  Sparkles,
  Brush,
  SquareDashed,
  Eraser,
  Hand,
  Undo2,
  Redo2,
  RotateCcw,
  Eye,
  EyeOff,
  Download,
  SlidersHorizontal,
  ArrowLeftRight,
  Trash2,
  Loader2,
  ZoomIn,
  ZoomOut,
  Maximize,
  ScanSearch,
  CheckCircle2,
  AlertCircle,
  SplitSquareHorizontal,
} from 'lucide-react';
import { ActiveImage, Language, WatermarkExportState } from '../types/studio';
import {
  ensureApiFriendlyDataUrl,
  loadImageElement,
  stripExtension,
} from '../utils/imageEncoding';
import {
  InpaintMethod,
  InpaintQuality,
  removeWatermarkFromImageData,
} from '../utils/watermarkInpaint';
import FileMenuGuideButton from './FileMenuGuideButton';

interface DetectedBox {
  id: string;
  x: number; // 0..1000
  y: number; // 0..1000
  width: number; // 0..1000
  height: number; // 0..1000
  kind: string;
  label: string;
}

interface HistorySnapshot {
  pixels: Uint8ClampedArray;
  mask: Uint8Array;
  removedAreas: number;
}

type ToolMode = 'brush' | 'box' | 'erase' | 'pan';

interface WatermarkRemoverViewProps {
  lang: Language;
  activeImage: ActiveImage | null;
  onGoToEditor: () => void;
  onGuideToFileMenu?: () => void;
  onSendImageToWorkspace: (
    dataUrl: string,
    name: string,
    mimeType: string,
    width: number,
    height: number,
    sizeBytes: number,
    target: 'editor' | 'enhancer' | 'converter'
  ) => Promise<void>;
  isActive?: boolean;
  onRegisterWatermarkState?: (getter: (() => WatermarkExportState | null) | null) => void;
}

const MAX_WORKING_SIDE = 1400;
const MAX_HISTORY = 14;

export default function WatermarkRemoverView({
  lang,
  activeImage,
  onGoToEditor,
  onGuideToFileMenu,
  onSendImageToWorkspace,
  isActive = true,
  onRegisterWatermarkState,
}: WatermarkRemoverViewProps) {
  const isFa = lang === 'fa';

  // Canvas refs
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageWrapperRef = useRef<HTMLDivElement | null>(null);

  // Image / Mask buffers
  const workSizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  const origPixelsRef = useRef<Uint8ClampedArray | null>(null);
  const currentPixelsRef = useRef<Uint8ClampedArray | null>(null);
  const maskRef = useRef<Uint8Array | null>(null);
  const undoStackRef = useRef<HistorySnapshot[]>([]);
  const redoStackRef = useRef<HistorySnapshot[]>([]);

  // Interaction refs
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const strokeAnchorRef = useRef<{ x: number; y: number } | null>(null);
  const boxStartRef = useRef<{ x: number; y: number } | null>(null);
  const boxCurrentRef = useRef<{ x: number; y: number } | null>(null);
  const panStartRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const spaceDownRef = useRef(false);
  const activeDocKeyRef = useRef<string>('');

  // UI state
  const [imgDims, setImgDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [tool, setTool] = useState<ToolMode>('brush');
  const [brushSize, setBrushSize] = useState(34);
  const [method, setMethod] = useState<InpaintMethod>('adaptive');
  const [quality, setQuality] = useState<InpaintQuality>('balanced');
  const [expandPx, setExpandPx] = useState(4);
  const [featherPx, setFeatherPx] = useState(3);
  const [grainMatch, setGrainMatch] = useState(35);
  const [overlayVisible, setOverlayVisible] = useState(true);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [comparing, setComparing] = useState(false);

  const [hasSelection, setHasSelection] = useState(false);
  const [selectionPct, setSelectionPct] = useState(0);
  const [removedAreas, setRemovedAreas] = useState(0);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [processing, setProcessing] = useState(false);

  const [aiBusy, setAiBusy] = useState(false);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [detectedBoxes, setDetectedBoxes] = useState<DetectedBox[]>([]);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const [cursorPos, setCursorPos] = useState<{
    x: number;
    y: number;
    scale: number;
    visible: boolean;
  }>({
    x: 0,
    y: 0,
    scale: 1,
    visible: false,
  });

  // Flash helper
  const noticeTimerRef = useRef<number | null>(null);
  const showNotice = useCallback((msg: string) => {
    setStatusNotice(msg);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setStatusNotice(null), 3200);
  }, []);

  // Recompute mask coverage indicator
  const refreshMaskStats = useCallback(() => {
    const mask = maskRef.current;
    if (!mask || mask.length === 0) {
      setHasSelection(false);
      setSelectionPct(0);
      return;
    }
    let count = 0;
    for (let i = 0; i < mask.length; i++) {
      if (mask[i] > 0) count++;
    }
    setHasSelection(count > 0);
    setSelectionPct(count > 0 ? Math.max(0.1, Number(((count / mask.length) * 100).toFixed(1))) : 0);
  }, []);

  // Render working image + optional mask overlay + active box preview
  const renderCanvas = useCallback(
    (showOriginal = false) => {
      const canvas = displayCanvasRef.current;
      const { w, h } = workSizeRef.current;
      if (!canvas || w <= 0 || h <= 0) return;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const sourcePixels = showOriginal ? origPixelsRef.current : currentPixelsRef.current;
      if (!sourcePixels) return;

      const out = new Uint8ClampedArray(sourcePixels);
      const mask = maskRef.current;

      if (!showOriginal && overlayVisible && mask) {
        // Warm translucent ruby/amber selection tint so watermark beneath stays clearly visible
        for (let i = 0; i < mask.length; i++) {
          if (mask[i] === 0) continue;
          const p = i * 4;
          out[p] = Math.round(out[p] * 0.45 + 240 * 0.55);
          out[p + 1] = Math.round(out[p + 1] * 0.45 + 90 * 0.55);
          out[p + 2] = Math.round(out[p + 2] * 0.45 + 59 * 0.55);
        }
      }

      const imgData = new ImageData(out, w, h);
      ctx.putImageData(imgData, 0, 0);

      // Draw active box selection preview outline
      if (!showOriginal && boxStartRef.current && boxCurrentRef.current) {
        const x1 = Math.min(boxStartRef.current.x, boxCurrentRef.current.x);
        const y1 = Math.min(boxStartRef.current.y, boxCurrentRef.current.y);
        const bw = Math.abs(boxCurrentRef.current.x - boxStartRef.current.x);
        const bh = Math.abs(boxCurrentRef.current.y - boxStartRef.current.y);
        ctx.save();
        ctx.fillStyle = 'rgba(240, 164, 59, 0.22)';
        ctx.strokeStyle = '#f0a43b';
        ctx.lineWidth = Math.max(1.5, Math.min(w, h) * 0.003);
        ctx.setLineDash([6, 4]);
        ctx.fillRect(x1, y1, bw, bh);
        ctx.strokeRect(x1, y1, bw, bh);
        ctx.restore();
      }
    },
    [overlayVisible]
  );

  // Sync undo/redo UI buttons
  const syncHistoryFlags = useCallback(() => {
    setCanUndo(undoStackRef.current.length > 0);
    setCanRedo(redoStackRef.current.length > 0);
  }, []);

  // Push snapshot before mutating pixels or mask
  const pushUndoSnapshot = useCallback(() => {
    const px = currentPixelsRef.current;
    const mk = maskRef.current;
    if (!px || !mk) return;
    undoStackRef.current.push({
      pixels: new Uint8ClampedArray(px),
      mask: new Uint8Array(mk),
      removedAreas,
    });
    if (undoStackRef.current.length > MAX_HISTORY) {
      undoStackRef.current.shift();
    }
    redoStackRef.current = [];
    syncHistoryFlags();
  }, [removedAreas, syncHistoryFlags]);

  // Export clean PNG data URL (without mask overlay)
  const buildCleanDataUrl = useCallback((): string | null => {
    const { w, h } = workSizeRef.current;
    const px = currentPixelsRef.current;
    if (!px || w <= 0 || h <= 0) return null;
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const ctx = off.getContext('2d');
    if (!ctx) return null;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(px), w, h), 0, 0);
    return off.toDataURL('image/png');
  }, []);

  // Load image into working buffers whenever activeImage changes
  useEffect(() => {
    if (!activeImage) {
      workSizeRef.current = { w: 0, h: 0 };
      origPixelsRef.current = null;
      currentPixelsRef.current = null;
      maskRef.current = null;
      undoStackRef.current = [];
      redoStackRef.current = [];
      activeDocKeyRef.current = '';
      setImgDims({ w: 0, h: 0 });
      setDetectedBoxes([]);
      setAiSummary(null);
      setAiError(null);
      setRemovedAreas(0);
      setHasSelection(false);
      setSelectionPct(0);
      syncHistoryFlags();
      return;
    }

    const docKey = `${activeImage.id}:${activeImage.dataUrl.slice(0, 64)}:${activeImage.dataUrl.length}`;
    if (docKey === activeDocKeyRef.current) return;
    activeDocKeyRef.current = docKey;

    let cancelled = false;
    void loadImageElement(activeImage.dataUrl).then((img) => {
      if (cancelled) return;
      const srcW = img.naturalWidth || activeImage.width || 1;
      const srcH = img.naturalHeight || activeImage.height || 1;
      const maxSide = Math.max(srcW, srcH);
      const scale = maxSide > MAX_WORKING_SIDE ? MAX_WORKING_SIDE / maxSide : 1;
      const w = Math.max(1, Math.round(srcW * scale));
      const h = Math.max(1, Math.round(srcH * scale));

      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const ctx = off.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, w, h);
      const imgData = ctx.getImageData(0, 0, w, h);

      workSizeRef.current = { w, h };
      origPixelsRef.current = new Uint8ClampedArray(imgData.data);
      currentPixelsRef.current = new Uint8ClampedArray(imgData.data);
      maskRef.current = new Uint8Array(w * h);
      undoStackRef.current = [];
      redoStackRef.current = [];

      setImgDims({ w, h });
      setZoom(1);
      setPan({ x: 0, y: 0 });
      setRemovedAreas(0);
      setDetectedBoxes([]);
      setAiSummary(null);
      setAiError(null);
      setHasSelection(false);
      setSelectionPct(0);
      syncHistoryFlags();
      renderCanvas(false);
    });

    return () => {
      cancelled = true;
    };
  }, [activeImage, renderCanvas, syncHistoryFlags]);

  // Re-render when overlay visibility or comparing mode toggles
  useEffect(() => {
    renderCanvas(comparing);
  }, [comparing, overlayVisible, renderCanvas]);

  // Register state getter for unified Final Export Hub
  useEffect(() => {
    if (!onRegisterWatermarkState) return;
    onRegisterWatermarkState(() => {
      if (!activeImage || removedAreas <= 0) return null;
      const dataUrl = buildCleanDataUrl();
      if (!dataUrl) return null;
      return {
        hasChanges: true,
        dataUrl,
        width: workSizeRef.current.w,
        height: workSizeRef.current.h,
        removedAreas,
      };
    });
    return () => onRegisterWatermarkState(null);
  }, [activeImage, buildCleanDataUrl, onRegisterWatermarkState, removedAreas]);

  // Convert client pointer position to working canvas coordinates
  const getCanvasCoords = (clientX: number, clientY: number) => {
    const canvas = displayCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = ((clientX - rect.left) / rect.width) * workSizeRef.current.w;
    const y = ((clientY - rect.top) / rect.height) * workSizeRef.current.h;
    return {
      x: Math.max(0, Math.min(workSizeRef.current.w - 1, x)),
      y: Math.max(0, Math.min(workSizeRef.current.h - 1, y)),
    };
  };

  // Stamp circular brush onto mask along segment (x0,y0) -> (x1,y1)
  const paintMaskSegment = useCallback(
    (x0: number, y0: number, x1: number, y1: number, mode: 'add' | 'erase') => {
      const mask = maskRef.current;
      const { w, h } = workSizeRef.current;
      if (!mask || w <= 0 || h <= 0) return;

      const radius = Math.max(2, brushSize / 2);
      const r2 = radius * radius;
      const dist = Math.hypot(x1 - x0, y1 - y0);
      const steps = Math.max(1, Math.ceil(dist / Math.max(1, radius * 0.28)));
      const value = mode === 'add' ? 255 : 0;

      for (let s = 0; s <= steps; s++) {
        const t = steps === 0 ? 1 : s / steps;
        const cx = x0 + (x1 - x0) * t;
        const cy = y0 + (y1 - y0) * t;
        const minX = Math.max(0, Math.floor(cx - radius));
        const maxX = Math.min(w - 1, Math.ceil(cx + radius));
        const minY = Math.max(0, Math.floor(cy - radius));
        const maxY = Math.min(h - 1, Math.ceil(cy + radius));
        for (let py = minY; py <= maxY; py++) {
          const dy = py - cy;
          const row = py * w;
          for (let px = minX; px <= maxX; px++) {
            const dx = px - cx;
            if (dx * dx + dy * dy <= r2) {
              mask[row + px] = value;
            }
          }
        }
      }
    },
    [brushSize]
  );

  // Fill rectangle into mask
  const fillMaskRect = useCallback(
    (x1: number, y1: number, x2: number, y2: number, val = 255) => {
      const mask = maskRef.current;
      const { w, h } = workSizeRef.current;
      if (!mask || w <= 0 || h <= 0) return;
      const minX = Math.max(0, Math.floor(Math.min(x1, x2)));
      const maxX = Math.min(w - 1, Math.ceil(Math.max(x1, x2)));
      const minY = Math.max(0, Math.floor(Math.min(y1, y2)));
      const maxY = Math.min(h - 1, Math.ceil(Math.max(y1, y2)));
      for (let y = minY; y <= maxY; y++) {
        const row = y * w;
        for (let x = minX; x <= maxX; x++) {
          mask[row + x] = val;
        }
      }
    },
    []
  );

  // Add normalized (0..1000) boxes into mask with gentle padding
  const applyBoxesToMask = useCallback((boxes: DetectedBox[], clearExisting = false) => {
    const mask = maskRef.current;
    const { w, h } = workSizeRef.current;
    if (!mask || w <= 0 || h <= 0) return;
    if (clearExisting) mask.fill(0);

    const padX = Math.max(2, Math.round(w * 0.004));
    const padY = Math.max(2, Math.round(h * 0.004));
    for (const b of boxes) {
      const x1 = (b.x / 1000) * w - padX;
      const y1 = (b.y / 1000) * h - padY;
      const x2 = ((b.x + b.width) / 1000) * w + padX;
      const y2 = ((b.y + b.height) / 1000) * h + padY;
      fillMaskRect(x1, y1, x2, y2, 255);
    }
    refreshMaskStats();
    renderCanvas(false);
  }, [fillMaskRect, refreshMaskStats, renderCanvas]);

  // Run real client-side inpainting on the current mask
  const runInpaint = useCallback(
    async (customMask?: Uint8Array, incrementCount = 1) => {
      const { w, h } = workSizeRef.current;
      const px = currentPixelsRef.current;
      const mk = customMask || maskRef.current;
      if (!px || !mk || w <= 0 || h <= 0) return;

      let hasAny = false;
      for (let i = 0; i < mk.length; i++) {
        if (mk[i] > 0) {
          hasAny = true;
          break;
        }
      }
      if (!hasAny) {
        showNotice(
          isFa
            ? 'ابتدا ناحیه واترمارک را با قلم، کادر یا هوش مصنوعی انتخاب کنید.'
            : 'Select a watermark region with Brush, Box, or AI first.'
        );
        return;
      }

      setProcessing(true);
      // Let spinner render before heavy synchronous pixel math
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
      await new Promise<void>((resolve) => window.setTimeout(resolve, 16));

      try {
        pushUndoSnapshot();
        const sourceData = new ImageData(new Uint8ClampedArray(px), w, h);
        const cleaned = removeWatermarkFromImageData(sourceData, mk, {
          method,
          quality,
          expandPx,
          featherPx,
          grainMatch,
        });
        currentPixelsRef.current = new Uint8ClampedArray(cleaned.data);
        if (maskRef.current) {
          maskRef.current.fill(0);
        }
        setRemovedAreas((prev) => prev + Math.max(1, incrementCount));
        refreshMaskStats();
        renderCanvas(false);
        showNotice(
          isFa
            ? 'واترمارک با موفقیت حذف و تصویر بازسازی شد.'
            : 'Watermark removed and image reconstructed cleanly.'
        );
      } finally {
        setProcessing(false);
      }
    },
    [
      expandPx,
      featherPx,
      grainMatch,
      isFa,
      method,
      pushUndoSnapshot,
      quality,
      refreshMaskStats,
      renderCanvas,
      showNotice,
    ]
  );

  // Free Gemini Vision AI watermark detection (+ optional 1-click auto-remove)
  const handleAiDetect = useCallback(
    async (autoRemove: boolean) => {
      if (!activeImage || !currentPixelsRef.current) return;
      const currentDataUrl = buildCleanDataUrl();
      if (!currentDataUrl) return;

      setAiBusy(true);
      setAiError(null);
      setAiSummary(null);

      try {
        const apiImage = await ensureApiFriendlyDataUrl(currentDataUrl, 1400);
        const res = await fetch('/api/ai/detect-watermark', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image: apiImage, lang }),
        });

        const payload = (await res.json()) as {
          error?: string;
          message?: string;
          summary?: string;
          boxes?: Array<{
            x: number;
            y: number;
            width: number;
            height: number;
            kind: string;
            label: string;
          }>;
        };

        if (!res.ok) {
          throw new Error(
            payload.message ||
              (isFa
                ? 'تشخیص هوشمند واترمارک با خطا مواجه شد.'
                : 'AI watermark detection failed.')
          );
        }

        const boxes: DetectedBox[] = (payload.boxes || []).map((b, idx) => ({
          id: `wm-${Date.now()}-${idx}`,
          ...b,
        }));

        setDetectedBoxes(boxes);
        setAiSummary(
          payload.summary ||
            (boxes.length > 0
              ? isFa
                ? `${boxes.length} ناحیه واترمارک شناسایی شد.`
                : `${boxes.length} watermark region(s) detected.`
              : isFa
                ? 'واترمارک مشخصی در این تصویر تشخیص داده نشد. می‌توانید دستی با قلم یا کادر انتخاب کنید.'
                : 'No obvious watermark detected. You can still select manually with Brush or Box.')
        );

        if (boxes.length > 0) {
          pushUndoSnapshot();
          applyBoxesToMask(boxes, true);
          if (autoRemove) {
            await runInpaint(maskRef.current || undefined, boxes.length);
          } else {
            showNotice(
              isFa
                ? `${boxes.length} ناحیه با هوش مصنوعی انتخاب شد — برای حذف روی «حذف واترمارک» بزنید.`
                : `${boxes.length} region(s) selected by AI — click Remove Watermark to clean.`
            );
          }
        }
      } catch (err) {
        setAiError(
          err instanceof Error
            ? err.message
            : isFa
              ? 'ارتباط با سرویس هوش مصنوعی برقرار نشد.'
              : 'Could not reach the AI service.'
        );
      } finally {
        setAiBusy(false);
      }
    },
    [
      activeImage,
      applyBoxesToMask,
      buildCleanDataUrl,
      isFa,
      lang,
      pushUndoSnapshot,
      runInpaint,
      showNotice,
    ]
  );

  // Undo / Redo / Clear Mask / Reset
  const handleUndo = useCallback(() => {
    const snap = undoStackRef.current.pop();
    if (!snap || !currentPixelsRef.current || !maskRef.current) return;
    redoStackRef.current.push({
      pixels: new Uint8ClampedArray(currentPixelsRef.current),
      mask: new Uint8Array(maskRef.current),
      removedAreas,
    });
    currentPixelsRef.current = snap.pixels;
    maskRef.current = snap.mask;
    setRemovedAreas(snap.removedAreas);
    refreshMaskStats();
    syncHistoryFlags();
    renderCanvas(false);
  }, [refreshMaskStats, removedAreas, renderCanvas, syncHistoryFlags]);

  const handleRedo = useCallback(() => {
    const snap = redoStackRef.current.pop();
    if (!snap || !currentPixelsRef.current || !maskRef.current) return;
    undoStackRef.current.push({
      pixels: new Uint8ClampedArray(currentPixelsRef.current),
      mask: new Uint8Array(maskRef.current),
      removedAreas,
    });
    currentPixelsRef.current = snap.pixels;
    maskRef.current = snap.mask;
    setRemovedAreas(snap.removedAreas);
    refreshMaskStats();
    syncHistoryFlags();
    renderCanvas(false);
  }, [refreshMaskStats, removedAreas, renderCanvas, syncHistoryFlags]);

  const handleClearMask = useCallback(() => {
    if (!maskRef.current || !hasSelection) return;
    pushUndoSnapshot();
    maskRef.current.fill(0);
    refreshMaskStats();
    renderCanvas(false);
  }, [hasSelection, pushUndoSnapshot, refreshMaskStats, renderCanvas]);

  const handleResetAll = useCallback(() => {
    if (!origPixelsRef.current || !maskRef.current) return;
    pushUndoSnapshot();
    currentPixelsRef.current = new Uint8ClampedArray(origPixelsRef.current);
    maskRef.current.fill(0);
    setRemovedAreas(0);
    setDetectedBoxes([]);
    setAiSummary(null);
    setAiError(null);
    refreshMaskStats();
    renderCanvas(false);
    showNotice(isFa ? 'تصویر به حالت اولیه بازگردانده شد.' : 'Image reset to original.');
  }, [isFa, pushUndoSnapshot, refreshMaskStats, renderCanvas, showNotice]);

  // Keyboard shortcuts (only when this workspace is active)
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (e.code === 'Space' && !spaceDownRef.current) {
        spaceDownRef.current = true;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (e.key === 'Delete') {
        e.preventDefault();
        if (hasSelection) {
          handleClearMask();
        } else if (canUndo) {
          handleUndo();
        }
      }
      if (e.key === '[') setBrushSize((s) => Math.max(6, s - 6));
      if (e.key === ']') setBrushSize((s) => Math.min(140, s + 6));
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') spaceDownRef.current = false;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [canUndo, handleClearMask, handleRedo, handleUndo, hasSelection, isActive]);

  // Wheel zoom strictly over the photo viewport
  useEffect(() => {
    const el = stageWrapperRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!activeImage) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      setZoom((prev) => Math.max(0.35, Math.min(5, Number((prev * factor).toFixed(2)))));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [activeImage]);

  // Pointer handlers for painting / box marquee / panning
  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!activeImage) return;
    const effectivePan = tool === 'pan' || spaceDownRef.current || e.button === 1;
    if (effectivePan) {
      e.preventDefault();
      drawingRef.current = true;
      panStartRef.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    const pt = getCanvasCoords(e.clientX, e.clientY);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;

    if (tool === 'box') {
      boxStartRef.current = pt;
      boxCurrentRef.current = pt;
      renderCanvas(false);
      return;
    }

    pushUndoSnapshot();
    const mode = tool === 'erase' ? 'erase' : 'add';
    if (e.shiftKey && lastPointRef.current) {
      // Shift+Click draws a straight line segment from the previous point
      paintMaskSegment(lastPointRef.current.x, lastPointRef.current.y, pt.x, pt.y, mode);
    } else {
      paintMaskSegment(pt.x, pt.y, pt.x, pt.y, mode);
    }
    lastPointRef.current = pt;
    strokeAnchorRef.current = pt;
    refreshMaskStats();
    renderCanvas(false);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const rect = stageWrapperRef.current?.getBoundingClientRect();
    const canvasRect = displayCanvasRef.current?.getBoundingClientRect();
    if (rect) {
      const displayScale =
        canvasRect && workSizeRef.current.w > 0
          ? canvasRect.width / workSizeRef.current.w
          : zoom;
      setCursorPos({
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
        scale: displayScale,
        visible: true,
      });
    }

    if (!drawingRef.current) return;
    if (panStartRef.current) {
      setPan({
        x: panStartRef.current.px + (e.clientX - panStartRef.current.x),
        y: panStartRef.current.py + (e.clientY - panStartRef.current.y),
      });
      return;
    }

    const pt = getCanvasCoords(e.clientX, e.clientY);
    if (!pt) return;

    if (tool === 'box' && boxStartRef.current) {
      let nextPt = pt;
      if (e.shiftKey) {
        // Hold Shift to constrain marquee selection to a square
        const dx = pt.x - boxStartRef.current.x;
        const dy = pt.y - boxStartRef.current.y;
        const side = Math.max(Math.abs(dx), Math.abs(dy));
        nextPt = {
          x: boxStartRef.current.x + (dx >= 0 ? side : -side),
          y: boxStartRef.current.y + (dy >= 0 ? side : -side),
        };
      }
      boxCurrentRef.current = nextPt;
      renderCanvas(false);
      return;
    }

    let nextPt = pt;
    if (e.shiftKey && strokeAnchorRef.current) {
      // Shift+Drag locks brush straight along dominant horizontal or vertical axis
      const dx = Math.abs(pt.x - strokeAnchorRef.current.x);
      const dy = Math.abs(pt.y - strokeAnchorRef.current.y);
      nextPt =
        dx >= dy
          ? { x: pt.x, y: strokeAnchorRef.current.y }
          : { x: strokeAnchorRef.current.x, y: pt.y };
    }

    const prev = lastPointRef.current || nextPt;
    paintMaskSegment(prev.x, prev.y, nextPt.x, nextPt.y, tool === 'erase' ? 'erase' : 'add');
    lastPointRef.current = nextPt;
    renderCanvas(false);
  };

  const handlePointerUp = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;

    if (panStartRef.current) {
      panStartRef.current = null;
      return;
    }

    if (tool === 'box' && boxStartRef.current && boxCurrentRef.current) {
      const x1 = boxStartRef.current.x;
      const y1 = boxStartRef.current.y;
      const x2 = boxCurrentRef.current.x;
      const y2 = boxCurrentRef.current.y;
      boxStartRef.current = null;
      boxCurrentRef.current = null;
      if (Math.abs(x2 - x1) >= 4 && Math.abs(y2 - y1) >= 4) {
        pushUndoSnapshot();
        fillMaskRect(x1, y1, x2, y2, 255);
      }
    }

    strokeAnchorRef.current = null;
    refreshMaskStats();
    renderCanvas(false);
  };

  const handleSendTo = async (target: 'editor' | 'converter') => {
    const dataUrl = buildCleanDataUrl();
    if (!dataUrl || !activeImage) return;
    const blob = await (await fetch(dataUrl)).blob();
    await onSendImageToWorkspace(
      dataUrl,
      `${stripExtension(activeImage.name)}-clean.png`,
      'image/png',
      workSizeRef.current.w,
      workSizeRef.current.h,
      blob.size,
      target
    );
  };

  const handleBoxClick = (box: DetectedBox, e: ReactMouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    pushUndoSnapshot();
    applyBoxesToMask([box], false);
    showNotice(
      isFa
        ? `ناحیه «${box.label}» به انتخاب اضافه شد.`
        : `Added "${box.label}" to selection.`
    );
  };

  const handleRemoveBoxFromList = (id: string) => {
    setDetectedBoxes((prev) => prev.filter((b) => b.id !== id));
  };

  if (!activeImage) {
    return (
      <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center p-6">
        <div className="max-w-md w-full text-center p-8 rounded-xl bg-[#171a20] border border-[#252830] space-y-4">
          <div className="w-12 h-12 rounded-lg bg-[#22262e] mx-auto flex items-center justify-center text-[#f0a43b]">
            <Eraser className="w-6 h-6" aria-hidden="true" />
          </div>
          <h2 className="text-lg font-semibold text-[#f3f4f6]">
            {isFa ? 'ابتدا یک عکس باز کنید' : 'Open an image first'}
          </h2>
          <p className="text-sm text-[#9ca3af] leading-relaxed">
            {isFa
              ? 'برای آپلود و باز کردن عکس یا ساخت فایل جدید، فقط از منوی «فایل‌ها» در نوار بالای برنامه استفاده کنید (Ctrl+O / Ctrl+Alt+N).'
              : 'Upload, open an image, or create a new file exclusively from the Files menu in the top bar (Ctrl+O / Ctrl+Alt+N).'}
          </p>
          {onGuideToFileMenu && (
            <div className="pt-2">
              <FileMenuGuideButton lang={lang} onGuideToFileMenu={onGuideToFileMenu} />
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-6.5rem)] grid grid-cols-1 lg:grid-cols-12 pb-20 lg:pb-0">
      {/* Main Interactive Canvas Viewport */}
      <div className="lg:col-span-8 xl:col-span-9 flex flex-col bg-[#0f1115] border-b lg:border-b-0 lg:border-e border-[#252830]">
        {/* Compact Toolbar */}
        <div className="px-3 md:px-4 py-2.5 bg-[#15171c] border-b border-[#252830] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'brush', label: isFa ? 'قلم انتخاب' : 'Brush', icon: Brush },
                { id: 'box', label: isFa ? 'کادر مستطیل' : 'Box', icon: SquareDashed },
                { id: 'erase', label: isFa ? 'پاک‌کن انتخاب' : 'Erase Mask', icon: Eraser },
                { id: 'pan', label: isFa ? 'جابه‌جایی' : 'Pan', icon: Hand },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = tool === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTool(item.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                      : 'bg-[#1c1f26] border-[#2c313b] text-[#d1d5db] hover:border-[#4b5563]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!canUndo}
              onClick={handleUndo}
              title={isFa ? 'برگشت (Ctrl+Z)' : 'Undo (Ctrl+Z)'}
              className="p-1.5 rounded bg-[#1c1f26] border border-[#2c313b] text-[#d1d5db] hover:text-[#f3f4f6] disabled:opacity-40 cursor-pointer"
            >
              <Undo2 className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={handleRedo}
              title={isFa ? 'انجام دوباره (Ctrl+Shift+Z)' : 'Redo'}
              className="p-1.5 rounded bg-[#1c1f26] border border-[#2c313b] text-[#d1d5db] hover:text-[#f3f4f6] disabled:opacity-40 cursor-pointer"
            >
              <Redo2 className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setOverlayVisible((v) => !v)}
              title={isFa ? 'نمایش / مخفی کردن انتخاب' : 'Toggle Selection Overlay'}
              className={`p-1.5 rounded border cursor-pointer ${
                overlayVisible
                  ? 'bg-[#1c1f26] border-[#2c313b] text-[#f0a43b]'
                  : 'bg-[#1c1f26] border-[#2c313b] text-[#6b7280]'
              }`}
            >
              {overlayVisible ? (
                <Eye className="w-4 h-4" aria-hidden="true" />
              ) : (
                <EyeOff className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onPointerDown={() => setComparing(true)}
              onPointerUp={() => setComparing(false)}
              onPointerLeave={() => setComparing(false)}
              title={isFa ? 'نگه دارید تا عکس اصلی نمایش داده شود' : 'Hold to compare original'}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium border cursor-pointer transition-colors ${
                comparing
                  ? 'bg-[#38bdf8]/20 border-[#38bdf8] text-[#38bdf8]'
                  : 'bg-[#1c1f26] border-[#2c313b] text-[#d1d5db] hover:border-[#4b5563]'
              }`}
            >
              <SplitSquareHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{isFa ? 'مقایسه' : 'Compare'}</span>
            </button>
          </div>
        </div>

        {/* Interactive Canvas Area */}
        <div
          ref={stageWrapperRef}
          onMouseLeave={() => setCursorPos((p) => ({ ...p, visible: false }))}
          className="relative flex-1 min-h-[420px] lg:min-h-[600px] overflow-hidden flex items-center justify-center p-6 select-none"
        >
          <div
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: 'center center',
            }}
            className="relative shadow-2xl rounded-sm ring-1 ring-white/10"
          >
            <canvas
              ref={displayCanvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className={`max-w-[78vw] lg:max-w-[62vw] max-h-[70vh] w-auto h-auto block ${
                tool === 'pan' || spaceDownRef.current
                  ? 'cursor-grab active:cursor-grabbing'
                  : tool === 'box'
                    ? 'cursor-crosshair'
                    : 'cursor-none'
              }`}
              style={{ touchAction: 'none' }}
            />
          </div>

          {/* Live brush preview ring */}
          {cursorPos.visible && (tool === 'brush' || tool === 'erase') && !spaceDownRef.current && (
            <div
              className={`pointer-events-none absolute rounded-full border ${
                tool === 'erase'
                  ? 'border-[#38bdf8] bg-[#38bdf8]/10'
                  : 'border-[#f0a43b] bg-[#f0a43b]/15'
              }`}
              style={{
                width: Math.max(6, brushSize * cursorPos.scale),
                height: Math.max(6, brushSize * cursorPos.scale),
                left: cursorPos.x,
                top: cursorPos.y,
                transform: 'translate(-50%, -50%)',
              }}
            />
          )}

          {/* Processing Overlay */}
          {(processing || aiBusy) && (
            <div className="absolute inset-0 z-20 bg-black/55 backdrop-blur-[2px] flex flex-col items-center justify-center gap-3 text-sm text-[#f3f4f6]">
              <Loader2 className="w-7 h-7 animate-spin text-[#f0a43b]" aria-hidden="true" />
              <span className="font-medium">
                {aiBusy
                  ? isFa
                    ? 'هوش مصنوعی در حال شناسایی واترمارک‌ها...'
                    : 'AI is scanning for watermarks...'
                  : isFa
                    ? 'در حال حذف واترمارک و بازسازی بافت تصویر...'
                    : 'Removing watermark & reconstructing texture...'}
              </span>
            </div>
          )}

          {/* Comparing Pill */}
          {comparing && (
            <div className="absolute top-4 start-4 z-10 px-3 py-1 rounded-md bg-black/75 border border-[#38bdf8]/60 text-xs font-semibold text-[#38bdf8]">
              {isFa ? 'تصویر اصلی (قبل از حذف)' : 'Original (Before)'}
            </div>
          )}

          {/* Status Feedback Banner */}
          {statusNotice && (
            <div className="absolute bottom-14 start-1/2 -translate-x-1/2 z-10 px-4 py-2 rounded-lg bg-[#1c1f26]/95 border border-[#f0a43b]/55 text-xs font-medium text-[#f3f4f6] shadow-xl whitespace-nowrap max-w-[92%] truncate">
              {statusNotice}
            </div>
          )}

          {/* Compact Zoom Footer */}
          <div className="absolute bottom-3 inset-x-3 flex items-center justify-between text-[11px] pointer-events-none">
            <div className="pointer-events-auto inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-[#16181d]/90 border border-[#2c313b] text-[#9ca3af] font-mono tabular-nums">
              <span dir="ltr">
                {imgDims.w}×{imgDims.h} px
              </span>
              {hasSelection && (
                <>
                  <span>·</span>
                  <span className="text-[#f0a43b] font-sans">
                    {isFa ? `انتخاب: ${selectionPct}%` : `Mask: ${selectionPct}%`}
                  </span>
                </>
              )}
              {removedAreas > 0 && (
                <>
                  <span>·</span>
                  <span className="text-[#34d399] font-sans">
                    {isFa ? `پاک‌شده: ${removedAreas}` : `Cleaned: ${removedAreas}`}
                  </span>
                </>
              )}
            </div>

            <div className="pointer-events-auto inline-flex items-center gap-1 p-1 rounded-md bg-[#16181d]/90 border border-[#2c313b]">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.35, Number((z - 0.2).toFixed(2))))}
                aria-label="Zoom out"
                className="p-1 text-[#d1d5db] hover:text-[#f3f4f6] cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <span className="px-1.5 font-mono tabular-nums text-[#f3f4f6]">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(5, Number((z + 0.2).toFixed(2))))}
                aria-label="Zoom in"
                className="p-1 text-[#d1d5db] hover:text-[#f3f4f6] cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                aria-label="Fit view"
                className="p-1 text-[#d1d5db] hover:text-[#f3f4f6] cursor-pointer"
              >
                <Maximize className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Right Control Sidebar */}
      <aside className="lg:col-span-4 xl:col-span-3 bg-[#171a20] p-4 space-y-5 overflow-y-auto max-h-none lg:max-h-[calc(100vh-6.5rem)]">
        {/* Free AI Watermark Detection Card */}
        <section className="space-y-3 pb-4 border-b border-[#252830]">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#f0a43b]" aria-hidden="true" />
            <h2 className="text-sm font-bold text-[#f3f4f6]">
              {isFa ? 'حذف واترمارک با هوش مصنوعی (رایگان)' : 'AI Watermark Remover (Free)'}
            </h2>
          </div>
          <p className="text-xs text-[#9ca3af] leading-relaxed">
            {isFa
              ? 'هوش مصنوعی محل متن، لوگو، برچسب گوشه و تاریخ روی عکس را به‌صورت خودکار تشخیص می‌دهد و بدون افت کیفیت اصلی بازسازی می‌کند.'
              : 'AI automatically locates text, logos, corner stamps, and date imprints and reconstructs them seamlessly.'}
          </p>

          <button
            type="button"
            disabled={aiBusy || processing}
            onClick={() => void handleAiDetect(true)}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-3 text-xs font-bold text-[#121316] bg-[#f0a43b] hover:bg-[#f5b357] rounded-md transition-colors cursor-pointer disabled:opacity-50"
          >
            {aiBusy ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="w-4 h-4" aria-hidden="true" />
            )}
            <span>
              {isFa ? 'تشخیص و حذف خودکار با هوش مصنوعی' : 'AI Detect & Auto-Remove'}
            </span>
          </button>

          <button
            type="button"
            disabled={aiBusy || processing}
            onClick={() => void handleAiDetect(false)}
            className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 text-xs font-semibold text-[#f3f4f6] bg-[#1c1f26] hover:bg-[#252932] border border-[#2c313b] rounded-md transition-colors cursor-pointer disabled:opacity-50"
          >
            <ScanSearch className="w-3.5 h-3.5 text-[#f0a43b]" aria-hidden="true" />
            <span>
              {isFa ? 'فقط تشخیص و انتخاب نواحی' : 'Detect & Highlight Only'}
            </span>
          </button>

          {aiError && (
            <div className="p-2.5 rounded-lg bg-[#dc2626]/10 border border-[#dc2626]/35 flex items-start gap-2 text-xs text-[#fca5a5]">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{aiError}</span>
            </div>
          )}

          {aiSummary && (
            <div className="p-2.5 rounded-lg bg-[#121316] border border-[#252830] space-y-2 text-xs">
              <div className="flex items-start gap-2 text-[#d1d5db]">
                <CheckCircle2 className="w-4 h-4 text-[#34d399] shrink-0 mt-0.5" aria-hidden="true" />
                <span className="leading-relaxed">{aiSummary}</span>
              </div>
              {detectedBoxes.length > 0 && (
                <div className="space-y-1 pt-1">
                  {detectedBoxes.map((b) => (
                    <div
                      key={b.id}
                      className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#1a1d24] border border-[#252830]"
                    >
                      <button
                        type="button"
                        onClick={(e) => handleBoxClick(b, e)}
                        className="text-start truncate flex-1 text-[#f3f4f6] hover:text-[#f0a43b] cursor-pointer"
                      >
                        {b.label}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveBoxFromList(b.id)}
                        aria-label="Remove item"
                        className="text-[#6b7280] hover:text-[#f87171] cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Primary Manual Apply & Clear */}
        <section className="space-y-2 pb-4 border-b border-[#252830]">
          <button
            type="button"
            disabled={!hasSelection || processing || aiBusy}
            onClick={() => void runInpaint()}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-3 text-xs font-bold text-[#121316] bg-[#34d399] hover:bg-[#4ade80] rounded-md transition-colors cursor-pointer disabled:opacity-40"
          >
            <Eraser className="w-4 h-4" aria-hidden="true" />
            <span>
              {isFa ? 'حذف واترمارک (اجرای بازسازی)' : 'Remove Watermark'}
            </span>
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={!hasSelection}
              onClick={handleClearMask}
              className="py-1.5 px-2 rounded text-xs font-medium bg-[#1c1f26] border border-[#2c313b] text-[#d1d5db] hover:border-[#4b5563] disabled:opacity-40 cursor-pointer"
            >
              {isFa ? 'پاک کردن انتخاب' : 'Clear Mask'}
            </button>
            <button
              type="button"
              onClick={handleResetAll}
              className="inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded text-xs font-medium bg-[#1c1f26] border border-[#2c313b] text-[#d1d5db] hover:text-[#fca5a5] hover:border-[#dc2626]/40 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              <span>{isFa ? 'از نو' : 'Reset'}</span>
            </button>
          </div>
        </section>

        {/* Reconstruction Settings */}
        <section className="space-y-4 pb-4 border-b border-[#252830]">
          <h3 className="text-xs font-bold text-[#f3f4f6]">
            {isFa ? 'تنظیمات بازسازی و حذف' : 'Removal & Repair Settings'}
          </h3>

          {/* Method */}
          <div className="space-y-1.5">
            <label className="text-[11px] text-[#9ca3af] block">
              {isFa ? 'روش بازسازی تصویر' : 'Inpainting Method'}
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'adaptive', label: isFa ? 'هوشمند' : 'Adaptive' },
                  { id: 'smooth', label: isFa ? 'نرم‌سازی' : 'Smooth' },
                  { id: 'texture', label: isFa ? 'بافت مجاور' : 'Texture' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMethod(m.id)}
                  className={`py-1.5 px-1 rounded text-[11px] font-semibold border cursor-pointer transition-colors ${
                    method === m.id
                      ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                      : 'bg-[#121316] border-[#2c313b] text-[#d1d5db] hover:border-[#4b5563]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {/* Quality */}
          <div className="space-y-1.5">
            <label className="text-[11px] text-[#9ca3af] block">
              {isFa ? 'دقت و کیفیت بازسازی' : 'Reconstruction Quality'}
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'fast', label: isFa ? 'سریع' : 'Fast' },
                  { id: 'balanced', label: isFa ? 'متعادل' : 'Balanced' },
                  { id: 'high', label: isFa ? 'دقیق' : 'High' },
                ] as const
              ).map((q) => (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => setQuality(q.id)}
                  className={`py-1.5 px-1 rounded text-[11px] font-semibold border cursor-pointer transition-colors ${
                    quality === q.id
                      ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                      : 'bg-[#121316] border-[#2c313b] text-[#d1d5db] hover:border-[#4b5563]'
                  }`}
                >
                  {q.label}
                </button>
              ))}
            </div>
          </div>

          {/* Brush Size */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#9ca3af]">{isFa ? 'اندازه قلم' : 'Brush Size'}</span>
              <span className="font-mono tabular-nums text-[#f3f4f6]">{brushSize} px</span>
            </div>
            <input
              type="range"
              min={6}
              max={140}
              value={brushSize}
              onChange={(e) => setBrushSize(Number(e.target.value))}
              className="w-full studio-slider"
            />
          </div>

          {/* Mask Expansion */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#9ca3af]">
                {isFa ? 'گسترش حاشیه انتخاب' : 'Mask Expansion'}
              </span>
              <span className="font-mono tabular-nums text-[#f3f4f6]">{expandPx} px</span>
            </div>
            <input
              type="range"
              min={0}
              max={16}
              value={expandPx}
              onChange={(e) => setExpandPx(Number(e.target.value))}
              className="w-full studio-slider"
            />
          </div>

          {/* Feather Blend */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#9ca3af]">
                {isFa ? 'نرمی لبه‌های بازسازی' : 'Edge Feather'}
              </span>
              <span className="font-mono tabular-nums text-[#f3f4f6]">{featherPx} px</span>
            </div>
            <input
              type="range"
              min={0}
              max={12}
              value={featherPx}
              onChange={(e) => setFeatherPx(Number(e.target.value))}
              className="w-full studio-slider"
            />
          </div>

          {/* Natural Grain Match */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#9ca3af]">
                {isFa ? 'تطبیق بافت و دانه‌بندی طبیعی' : 'Natural Grain Match'}
              </span>
              <span className="font-mono tabular-nums text-[#f3f4f6]">{grainMatch}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={grainMatch}
              onChange={(e) => setGrainMatch(Number(e.target.value))}
              className="w-full studio-slider"
            />
          </div>

          <p className="text-[11px] text-[#8b929f] leading-relaxed">
            {isFa
              ? 'راهنما: با نگه‌داشتن Shift هنگام کشیدن قلم خط صاف و با کادر مستطیل مربع دقیق رسم می‌شود. کلید Delete انتخاب را پاک می‌کند و تغییرات در «دانلود نهایی» لحاظ می‌شوند.'
              : 'Tip: Hold Shift for straight brush lines or square boxes. Press Delete to clear mask. Cleaned results are automatically included in Final Export.'}
          </p>
        </section>

        {/* Export / Send */}
        <section className="space-y-2">
          <p className="text-[11px] text-[#9ca3af] text-center py-1.5 px-2 rounded bg-[#121316] border border-[#252830]">
            {isFa
              ? 'برای ذخیره یا دانلود نتیجه از منوی «فایل‌ها» بالا استفاده کنید.'
              : 'Use the Files menu above to save or download this result.'}
          </p>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => void handleSendTo('editor')}
              className="inline-flex items-center justify-center gap-1 py-2 px-2 rounded text-xs font-medium bg-[#1c1f26] border border-[#2c313b] text-[#d1d5db] hover:border-[#4b5563] cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#f0a43b]" aria-hidden="true" />
              <span>{isFa ? 'ویرایش عکس' : 'Edit Photo'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleSendTo('converter')}
              className="inline-flex items-center justify-center gap-1 py-2 px-2 rounded text-xs font-medium bg-[#1c1f26] border border-[#2c313b] text-[#d1d5db] hover:border-[#4b5563] cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-[#f0a43b]" aria-hidden="true" />
              <span>{isFa ? 'تغییر فرمت' : 'Converter'}</span>
            </button>
          </div>
        </section>
      </aside>
    </div>
  );
}
