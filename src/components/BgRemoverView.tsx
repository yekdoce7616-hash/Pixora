import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Scissors,
  Wand2,
  Eraser,
  Paintbrush,
  Undo2,
  Redo2,
  RotateCcw,
  Download,
  Upload,
  Sparkles,
  Loader2,
  AlertCircle,
  CheckCircle2,
  SlidersHorizontal,
  ArrowLeftRight,
  Eye,
  Hand,
  ZoomIn,
  ZoomOut,
  Maximize2,
} from 'lucide-react';
import { ActiveImage, BgExportState, Language } from '../types/studio';
import { getTranslations } from '../i18n/translations';
import {
  ensureApiFriendlyDataUrl,
  stripExtension,
} from '../utils/imageEncoding';
import FileMenuGuideButton from './FileMenuGuideButton';

interface BgRemoverViewProps {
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
    target: 'editor' | 'converter'
  ) => void;
  isActive?: boolean;
  onRegisterBgState?: (getter: (() => BgExportState | null) | null) => void;
}

type BgTool = 'wand' | 'erase' | 'restore' | 'pan';
type BackdropMode = 'transparent' | 'white' | 'black' | 'charcoal' | 'custom';

interface ServerAiStatus {
  replicateConfigured: boolean;
  geminiConfigured: boolean;
}

function colorDist(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number
): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/** Max perceptual Euclidean RGB distance (~441.6) */
const MAX_RGB_DIST = 441.67;

export default function BgRemoverView({
  lang,
  activeImage,
  onGoToEditor,
  onGuideToFileMenu,
  onSendImageToWorkspace,
  isActive = true,
  onRegisterBgState,
}: BgRemoverViewProps) {
  const t = getTranslations(lang);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imageWrapRef = useRef<HTMLDivElement | null>(null);
  const origCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const origDataRef = useRef<ImageData | null>(null);
  const alphaMaskRef = useRef<Uint8Array | null>(null);
  const undoStackRef = useRef<Uint8Array[]>([]);
  const redoStackRef = useRef<Uint8Array[]>([]);
  const paintingRef = useRef(false);
  const panningRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const spacePressedRef = useRef(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const lastPaintPtRef = useRef<{ x: number; y: number } | null>(null);
  const lastMaskStrokePtRef = useRef<{ x: number; y: number } | null>(null);
  const maskShiftOriginRef = useRef<{ x: number; y: number } | null>(null);
  const maskShiftAxisRef = useRef<'none' | 'h' | 'v'>('none');

  const [dims, setDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [tool, setTool] = useState<BgTool>('wand');
  const [tolerance, setTolerance] = useState(28);
  const [feather, setFeather] = useState(2);
  const [brushSize, setBrushSize] = useState(32);
  const [contiguous, setContiguous] = useState(true);
  const [backdrop, setBackdrop] = useState<BackdropMode>('transparent');
  const [customColor, setCustomColor] = useState('#2b3340');
  const [showOriginal, setShowOriginal] = useState(false);
  const [removedPct, setRemovedPct] = useState(0);
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // Free on-device AI segmentation state (@imgly/background-removal)
  const [aiLocalLoading, setAiLocalLoading] = useState(false);
  const [aiLocalProgress, setAiLocalProgress] = useState(0);
  const [aiLocalStage, setAiLocalStage] = useState<'download' | 'compute' | null>(null);
  const [aiLocalError, setAiLocalError] = useState<string | null>(null);

  // Cloud AI rembg status
  const [status, setStatus] = useState<ServerAiStatus | null>(null);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [cloudStatusText, setCloudStatusText] = useState<string | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/ai/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((d) => {
        if (active && d) setStatus(d as ServerAiStatus);
      })
      .catch(() => {
        // leave null
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!onRegisterBgState) return;
    onRegisterBgState(() => {
      const mask = alphaMaskRef.current;
      if (!activeImage || !mask || dims.w <= 0 || dims.h <= 0) return null;
      const hasChanges = undoCount > 0 || removedPct > 0 || backdrop !== 'transparent';
      return {
        hasChanges,
        removedPct,
        mask,
        maskWidth: dims.w,
        maskHeight: dims.h,
        backdrop,
        customColor,
      };
    });
    return () => onRegisterBgState(null);
  }, [onRegisterBgState, activeImage, dims.w, dims.h, undoCount, removedPct, backdrop, customColor]);

  const renderCanvas = useCallback(
    (forceOriginal = false) => {
      const canvas = canvasRef.current;
      const orig = origDataRef.current;
      const mask = alphaMaskRef.current;
      if (!canvas || !orig || !mask) return;

      if (canvas.width !== orig.width || canvas.height !== orig.height) {
        canvas.width = orig.width;
        canvas.height = orig.height;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      if (forceOriginal) {
        ctx.putImageData(orig, 0, 0);
        return;
      }

      const out = ctx.createImageData(orig.width, orig.height);
      const src = orig.data;
      const dst = out.data;
      const total = orig.width * orig.height;

      let bgR = 0;
      let bgG = 0;
      let bgB = 0;
      const hasSolidBg = backdrop !== 'transparent';
      if (backdrop === 'white') {
        bgR = 255; bgG = 255; bgB = 255;
      } else if (backdrop === 'black') {
        bgR = 0; bgG = 0; bgB = 0;
      } else if (backdrop === 'charcoal') {
        bgR = 24; bgG = 27; bgB = 33;
      } else if (backdrop === 'custom') {
        const hex = customColor.replace('#', '');
        bgR = parseInt(hex.slice(0, 2), 16) || 43;
        bgG = parseInt(hex.slice(2, 4), 16) || 51;
        bgB = parseInt(hex.slice(4, 6), 16) || 64;
      }

      let removed = 0;
      for (let i = 0; i < total; i++) {
        const p = i * 4;
        const a = (mask[i] * src[p + 3]) / 255;
        if (a < 16) removed++;

        if (hasSolidBg) {
          const alphaNorm = a / 255;
          dst[p] = Math.round(src[p] * alphaNorm + bgR * (1 - alphaNorm));
          dst[p + 1] = Math.round(src[p + 1] * alphaNorm + bgG * (1 - alphaNorm));
          dst[p + 2] = Math.round(src[p + 2] * alphaNorm + bgB * (1 - alphaNorm));
          dst[p + 3] = 255;
        } else {
          dst[p] = src[p];
          dst[p + 1] = src[p + 1];
          dst[p + 2] = src[p + 2];
          dst[p + 3] = Math.round(a);
        }
      }

      ctx.putImageData(out, 0, 0);
      setRemovedPct(total > 0 ? Math.round((removed / total) * 100) : 0);
    },
    [backdrop, customColor]
  );

  const fitZoomToStage = useCallback((w: number, h: number) => {
    const stage = stageRef.current;
    if (!stage || w <= 0 || h <= 0) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const pad = 28;
    const availW = Math.max(120, stage.clientWidth - pad);
    const availH = Math.max(120, stage.clientHeight - pad);
    const nextZoom = Math.min(1, availW / w, availH / h);
    setZoom(Number(Math.max(0.2, nextZoom).toFixed(3)));
    setPan({ x: 0, y: 0 });
  }, []);

  // Initialize working buffers cleanly whenever activeImage changes
  useEffect(() => {
    if (pollTimerRef.current) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    setCloudError(null);
    setCloudLoading(false);
    setCloudStatusText(null);
    setAiLocalError(null);
    setAiLocalLoading(false);
    setAiLocalProgress(0);
    setAiLocalStage(null);
    setShowOriginal(false);
    setPan({ x: 0, y: 0 });
    lastMaskStrokePtRef.current = null;
    maskShiftOriginRef.current = null;
    maskShiftAxisRef.current = 'none';

    if (!activeImage) {
      origDataRef.current = null;
      alphaMaskRef.current = null;
      undoStackRef.current = [];
      redoStackRef.current = [];
      setUndoCount(0);
      setRedoCount(0);
      setDims({ w: 0, h: 0 });
      setRemovedPct(0);
      setZoom(1);
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      // Cap working buffer to 1400px max side for snappy real-time flood fill & brushes
      const maxSide = 1400;
      const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));

      const off = origCanvasRef.current || document.createElement('canvas');
      origCanvasRef.current = off;
      off.width = w;
      off.height = h;
      const octx = off.getContext('2d', { willReadFrequently: true });
      if (!octx) return;
      octx.clearRect(0, 0, w, h);
      octx.drawImage(img, 0, 0, w, h);

      const data = octx.getImageData(0, 0, w, h);
      origDataRef.current = data;

      const mask = new Uint8Array(w * h);
      mask.fill(255);
      alphaMaskRef.current = mask;
      undoStackRef.current = [];
      redoStackRef.current = [];
      setUndoCount(0);
      setRedoCount(0);
      setDims({ w, h });
      renderCanvas(false);
      requestAnimationFrame(() => fitZoomToStage(w, h));
    };
    img.src = activeImage.dataUrl;

    return () => {
      cancelled = true;
    };
  }, [activeImage?.id, activeImage?.dataUrl, fitZoomToStage]);

  // Re-render when backdrop or compare toggle changes
  useEffect(() => {
    renderCanvas(showOriginal);
  }, [backdrop, customColor, showOriginal, renderCanvas]);

  const pushUndo = useCallback(() => {
    const mask = alphaMaskRef.current;
    if (!mask) return;
    undoStackRef.current.push(new Uint8Array(mask));
    if (undoStackRef.current.length > 20) undoStackRef.current.shift();
    redoStackRef.current = [];
    setUndoCount(undoStackRef.current.length);
    setRedoCount(0);
  }, []);

  const handleUndo = useCallback(() => {
    const current = alphaMaskRef.current;
    const prev = undoStackRef.current.pop();
    if (!prev) return;
    if (current) {
      redoStackRef.current.push(new Uint8Array(current));
      setRedoCount(redoStackRef.current.length);
    }
    alphaMaskRef.current = prev;
    setUndoCount(undoStackRef.current.length);
    renderCanvas(false);
  }, [renderCanvas]);

  const handleRedo = useCallback(() => {
    const current = alphaMaskRef.current;
    const next = redoStackRef.current.pop();
    if (!next) return;
    if (current) {
      undoStackRef.current.push(new Uint8Array(current));
      setUndoCount(undoStackRef.current.length);
    }
    alphaMaskRef.current = next;
    setRedoCount(redoStackRef.current.length);
    renderCanvas(false);
  }, [renderCanvas]);

  const handleResetMask = () => {
    const mask = alphaMaskRef.current;
    if (!mask) return;
    pushUndo();
    mask.fill(255);
    renderCanvas(false);
  };

  // Keyboard shortcuts for Undo, Redo, Pan (H / Space), Zoom (+ / - / 0)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT');
      if (inField || !isActive) return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (!spacePressedRef.current) {
          spacePressedRef.current = true;
          setSpaceHeld(true);
        }
      } else if ((e.metaKey || e.ctrlKey) && (e.code === 'KeyZ' || e.key.toLowerCase() === 'z')) {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.metaKey || e.ctrlKey) && (e.code === 'KeyY' || e.key.toLowerCase() === 'y')) {
        e.preventDefault();
        handleRedo();
      } else if (
        e.key === '+' ||
        e.key === '=' ||
        e.code === 'Equal' ||
        e.code === 'NumpadAdd'
      ) {
        e.preventDefault();
        setZoom((z) => Math.min(3.5, Number((z + 0.15).toFixed(2))));
      } else if (e.key === '-' || e.code === 'Minus' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        setZoom((z) => Math.max(0.2, Number((z - 0.15).toFixed(2))));
      } else if (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') {
        e.preventDefault();
        fitZoomToStage(dims.w, dims.h);
      } else if (e.code === 'KeyH' || e.key.toLowerCase() === 'h') {
        setTool('pan');
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        handleUndo();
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
  }, [handleUndo, handleRedo, fitZoomToStage, dims.w, dims.h, isActive]);

  // Attach wheel zoom strictly onto the image wrapper so scrolling outside the photo never zooms
  useEffect(() => {
    const el = imageWrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const delta = e.deltaY < 0 ? 0.12 : -0.12;
      setZoom((z) => Math.max(0.2, Math.min(3.5, Number((z + delta).toFixed(2)))));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [dims.w, dims.h, activeImage?.id]);

  const applyFeather = (mask: Uint8Array, w: number, h: number, radius: number) => {
    if (radius <= 0) return;
    const src = new Uint8Array(mask);
    const passes = Math.min(3, Math.max(1, Math.round(radius / 2)));
    for (let pass = 0; pass < passes; pass++) {
      for (let y = 1; y < h - 1; y++) {
        const row = y * w;
        for (let x = 1; x < w - 1; x++) {
          const i = row + x;
          // Only soften boundary pixels
          const val = src[i];
          const n1 = src[i - 1];
          const n2 = src[i + 1];
          const n3 = src[i - w];
          const n4 = src[i + w];
          if (val !== n1 || val !== n2 || val !== n3 || val !== n4) {
            mask[i] = Math.round((val * 2 + n1 + n2 + n3 + n4) / 6);
          }
        }
      }
      src.set(mask);
    }
  };

  const removeFromSeeds = (
    seeds: { x: number; y: number }[],
    targetColor?: [number, number, number]
  ) => {
    const orig = origDataRef.current;
    const mask = alphaMaskRef.current;
    if (!orig || !mask || seeds.length === 0) return;

    pushUndo();
    const { width: w, height: h, data } = orig;
    const thresh = (tolerance / 100) * MAX_RGB_DIST * 0.65;
    const softBand = Math.max(8, feather * 12);

    if (!contiguous && targetColor) {
      const [tr, tg, tb] = targetColor;
      const total = w * h;
      for (let i = 0; i < total; i++) {
        const p = i * 4;
        const d = colorDist(data[p], data[p + 1], data[p + 2], tr, tg, tb);
        if (d <= thresh) {
          mask[i] = 0;
        } else if (d <= thresh + softBand && mask[i] > 0) {
          const ratio = (d - thresh) / softBand;
          mask[i] = Math.min(mask[i], Math.round(ratio * 255));
        }
      }
      applyFeather(mask, w, h, feather);
      renderCanvas(false);
      return;
    }

    // BFS contiguous flood fill using typed queue for speed
    const visited = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    let head = 0;
    let tail = 0;

    // Group average color from first seed if not provided
    const first = seeds[0];
    const fIdx = (first.y * w + first.x) * 4;
    const refR = targetColor ? targetColor[0] : data[fIdx];
    const refG = targetColor ? targetColor[1] : data[fIdx + 1];
    const refB = targetColor ? targetColor[2] : data[fIdx + 2];

    for (const s of seeds) {
      const pos = s.y * w + s.x;
      if (s.x < 0 || s.x >= w || s.y < 0 || s.y >= h || visited[pos]) continue;
      const p = pos * 4;
      const d = colorDist(data[p], data[p + 1], data[p + 2], refR, refG, refB);
      if (d <= thresh * 1.15) {
        visited[pos] = 1;
        queue[tail++] = pos;
      }
    }

    while (head < tail) {
      const cur = queue[head++];
      mask[cur] = 0;
      const cx = cur % w;
      const cy = (cur - cx) / w;

      const neighbors: number[] = [];
      if (cx > 0) neighbors.push(cur - 1);
      if (cx < w - 1) neighbors.push(cur + 1);
      if (cy > 0) neighbors.push(cur - w);
      if (cy < h - 1) neighbors.push(cur + w);

      for (const n of neighbors) {
        if (visited[n]) continue;
        const p = n * 4;
        const d = colorDist(data[p], data[p + 1], data[p + 2], refR, refG, refB);
        if (d <= thresh) {
          visited[n] = 1;
          queue[tail++] = n;
        } else if (d <= thresh + softBand) {
          visited[n] = 1;
          const ratio = (d - thresh) / softBand;
          mask[n] = Math.min(mask[n], Math.round(ratio * 255));
        }
      }
    }

    applyFeather(mask, w, h, feather);
    renderCanvas(false);
  };

  /** Smart multi-cluster border sampling + adaptive flood fill + speck cleanup + feathering */
  const handleAutoSmartRemove = () => {
    const orig = origDataRef.current;
    const mask = alphaMaskRef.current;
    if (!orig || !mask) return;

    pushUndo();
    const { width: w, height: h, data } = orig;

    // 1. Collect border samples across all 4 perimeter strips
    const samples: [number, number, number][] = [];
    const stepX = Math.max(4, Math.floor(w / 32));
    const stepY = Math.max(4, Math.floor(h / 32));
    const pushSample = (x: number, y: number) => {
      const p = (y * w + x) * 4;
      if (data[p + 3] > 20) samples.push([data[p], data[p + 1], data[p + 2]]);
    };
    for (let x = 0; x < w; x += stepX) {
      pushSample(x, Math.min(h - 1, 2));
      pushSample(x, Math.max(0, h - 3));
    }
    for (let y = 0; y < h; y += stepY) {
      pushSample(Math.min(w - 1, 2), y);
      pushSample(Math.max(0, w - 3), y);
    }

    // 2. Cluster dominant background colors (up to 4 clusters to handle studio gradients)
    interface Cluster {
      r: number;
      g: number;
      b: number;
      count: number;
    }
    const clusters: Cluster[] = [];
    const clusterMergeDist = 36;
    for (const [r, g, b] of samples) {
      let best: Cluster | null = null;
      let bestD = Infinity;
      for (const c of clusters) {
        const d = colorDist(r, g, b, c.r, c.g, c.b);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      if (best && bestD <= clusterMergeDist) {
        const n = best.count + 1;
        best.r = (best.r * best.count + r) / n;
        best.g = (best.g * best.count + g) / n;
        best.b = (best.b * best.count + b) / n;
        best.count = n;
      } else {
        clusters.push({ r, g, b, count: 1 });
      }
    }
    clusters.sort((a, b) => b.count - a.count);
    const dominant = clusters.slice(0, 4);
    if (dominant.length === 0) {
      renderCanvas(false);
      return;
    }

    const baseThresh = Math.max(20, (tolerance / 100) * MAX_RGB_DIST * 0.58);
    const softBand = Math.max(12, Math.max(2, feather) * 14);
    const minDistToClusters = (r: number, g: number, b: number) => {
      let minD = Infinity;
      for (const c of dominant) {
        const d = colorDist(r, g, b, c.r, c.g, c.b);
        if (d < minD) minD = d;
      }
      return minD;
    };

    // 3. Multi-seed BFS flood fill from all 4 borders
    const visited = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    let head = 0;
    let tail = 0;

    const trySeed = (x: number, y: number) => {
      const pos = y * w + x;
      if (visited[pos]) return;
      const p = pos * 4;
      if (minDistToClusters(data[p], data[p + 1], data[p + 2]) <= baseThresh * 1.2) {
        visited[pos] = 1;
        queue[tail++] = pos;
      }
    };
    for (let x = 0; x < w; x++) {
      trySeed(x, 0);
      trySeed(x, h - 1);
    }
    for (let y = 0; y < h; y++) {
      trySeed(0, y);
      trySeed(w - 1, y);
    }

    while (head < tail) {
      const cur = queue[head++];
      mask[cur] = 0;
      const cx = cur % w;
      const cy = (cur - cx) / w;
      const cp = cur * 4;
      const cr = data[cp];
      const cg = data[cp + 1];
      const cb = data[cp + 2];

      const ns = [
        cx > 0 ? cur - 1 : -1,
        cx < w - 1 ? cur + 1 : -1,
        cy > 0 ? cur - w : -1,
        cy < h - 1 ? cur + w : -1,
      ];
      for (const n of ns) {
        if (n < 0 || visited[n]) continue;
        const np = n * 4;
        const clusterD = minDistToClusters(data[np], data[np + 1], data[np + 2]);
        const localD = colorDist(data[np], data[np + 1], data[np + 2], cr, cg, cb);
        // Allow gentle gradient stepping while still stopping at subject edges
        if (clusterD <= baseThresh || (localD <= 14 && clusterD <= baseThresh * 1.55)) {
          visited[n] = 1;
          queue[tail++] = n;
        } else if (clusterD <= baseThresh + softBand) {
          visited[n] = 1;
          const ratio = (clusterD - baseThresh) / softBand;
          mask[n] = Math.min(mask[n], Math.round(ratio * 255));
        }
      }
    }

    // 4. Remove isolated 1-pixel opaque specks left inside transparent borders
    const copy = new Uint8Array(mask);
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const i = row + x;
        if (copy[i] > 200) {
          const emptyNeighbors =
            (copy[i - 1] < 20 ? 1 : 0) +
            (copy[i + 1] < 20 ? 1 : 0) +
            (copy[i - w] < 20 ? 1 : 0) +
            (copy[i + w] < 20 ? 1 : 0);
          if (emptyNeighbors >= 3) mask[i] = 0;
        }
      }
    }

    applyFeather(mask, w, h, Math.max(1, feather));
    renderCanvas(false);
  };

  /** Free on-device neural network background removal (no API key, no cost) */
  const handleRunFreeAi = async () => {
    if (!activeImage || aiLocalLoading) return;
    const orig = origDataRef.current;
    const currentMask = alphaMaskRef.current;
    if (!orig || !currentMask) return;

    setAiLocalError(null);
    setAiLocalLoading(true);
    setAiLocalProgress(2);
    setAiLocalStage('download');

    try {
      const { removeBackground } = await import('@imgly/background-removal');
      const res = await fetch(activeImage.dataUrl);
      const srcBlob = await res.blob();

      const resultBlob = await removeBackground(srcBlob, {
        model: 'isnet_quint8',
        device: 'cpu',
        proxyToWorker: false,
        output: { format: 'image/png', quality: 0.95 },
        progress: (key, current, total) => {
          if (total > 0) {
            const pct = Math.max(0, Math.min(100, Math.round((current / total) * 100)));
            setAiLocalProgress(pct);
          }
          if (key.toLowerCase().includes('fetch')) {
            setAiLocalStage('download');
          } else {
            setAiLocalStage('compute');
          }
        },
      });

      const objUrl = URL.createObjectURL(resultBlob);
      try {
        await new Promise<void>((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            try {
              const tmp = document.createElement('canvas');
              tmp.width = orig.width;
              tmp.height = orig.height;
              const tctx = tmp.getContext('2d', { willReadFrequently: true });
              if (!tctx) {
                reject(new Error('Canvas context unavailable'));
                return;
              }
              tctx.drawImage(img, 0, 0, orig.width, orig.height);
              const segData = tctx.getImageData(0, 0, orig.width, orig.height).data;
              pushUndo();
              const nextMask = new Uint8Array(orig.width * orig.height);
              for (let i = 0; i < nextMask.length; i++) {
                nextMask[i] = segData[i * 4 + 3];
              }
              alphaMaskRef.current = nextMask;
              renderCanvas(false);
              resolve();
            } catch (err) {
              reject(err);
            }
          };
          img.onerror = () => reject(new Error('Failed to decode AI mask'));
          img.src = objUrl;
        });
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : lang === 'fa'
            ? 'اجرای هوش مصنوعی رایگان ناموفق بود. اتصال اینترنت را برای بار اول بررسی کنید یا از حذف سریع رنگی استفاده کنید.'
            : 'Free on-device AI failed. Check your connection for first-time model download or use Fast Color Cutout.';
      setAiLocalError(msg);
    } finally {
      setAiLocalLoading(false);
      setAiLocalStage(null);
      setAiLocalProgress(0);
    }
  };

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.max(
        0,
        Math.min(canvas.width - 1, Math.round(((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width))
      ),
      y: Math.max(
        0,
        Math.min(canvas.height - 1, Math.round(((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height))
      ),
    };
  };

  const paintBrushDot = (cx: number, cy: number, mode: 'erase' | 'restore') => {
    const mask = alphaMaskRef.current;
    const orig = origDataRef.current;
    if (!mask || !orig) return;
    const { width: w, height: h } = orig;
    const r = Math.max(4, Math.round(brushSize * Math.max(1, w / 900)));
    const rSq = r * r;
    const targetVal = mode === 'erase' ? 0 : 255;

    const minX = Math.max(0, cx - r);
    const maxX = Math.min(w - 1, cx + r);
    const minY = Math.max(0, cy - r);
    const maxY = Math.min(h - 1, cy + r);

    for (let y = minY; y <= maxY; y++) {
      const dy = y - cy;
      const row = y * w;
      for (let x = minX; x <= maxX; x++) {
        const dx = x - cx;
        const dSq = dx * dx + dy * dy;
        if (dSq > rSq) continue;
        const distNorm = Math.sqrt(dSq) / r;
        const softness = Math.min(1, (1 - distNorm) * 2.2);
        const i = row + x;
        mask[i] = Math.round(mask[i] * (1 - softness) + targetVal * softness);
      }
    }
  };

  const paintSegment = (
    p1: { x: number; y: number },
    p2: { x: number; y: number },
    mode: 'erase' | 'restore'
  ) => {
    const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const steps = Math.max(1, Math.ceil(dist / Math.max(2, brushSize * 0.25)));
    for (let s = 0; s <= steps; s++) {
      const tVal = s / steps;
      paintBrushDot(
        Math.round(p1.x + (p2.x - p1.x) * tVal),
        Math.round(p1.y + (p2.y - p1.y) * tVal),
        mode
      );
    }
    renderCanvas(false);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const orig = origDataRef.current;
    if (!orig) return;

    if (tool === 'pan' || spacePressedRef.current || e.button === 1) {
      panningRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        origX: pan.x,
        origY: pan.y,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    const pt = getCanvasPoint(e);

    if (tool === 'wand') {
      const p = (pt.y * orig.width + pt.x) * 4;
      const col: [number, number, number] = [
        orig.data[p],
        orig.data[p + 1],
        orig.data[p + 2],
      ];
      removeFromSeeds([pt], col);
      return;
    }

    pushUndo();
    e.currentTarget.setPointerCapture(e.pointerId);

    if (e.shiftKey && lastMaskStrokePtRef.current) {
      paintSegment(lastMaskStrokePtRef.current, pt, tool);
      paintingRef.current = true;
      lastPaintPtRef.current = pt;
      lastMaskStrokePtRef.current = pt;
      maskShiftOriginRef.current = lastMaskStrokePtRef.current;
      maskShiftAxisRef.current = 'none';
      return;
    }

    paintingRef.current = true;
    lastPaintPtRef.current = pt;
    lastMaskStrokePtRef.current = pt;
    maskShiftOriginRef.current = pt;
    maskShiftAxisRef.current = 'none';
    paintBrushDot(pt.x, pt.y, tool);
    renderCanvas(false);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (panningRef.current) {
      setPan({
        x: panningRef.current.origX + (e.clientX - panningRef.current.startX),
        y: panningRef.current.origY + (e.clientY - panningRef.current.startY),
      });
      return;
    }
    if (!paintingRef.current || (tool !== 'erase' && tool !== 'restore')) return;
    const rawPt = getCanvasPoint(e);
    let pt = rawPt;
    if (e.shiftKey && maskShiftOriginRef.current) {
      const origin = maskShiftOriginRef.current;
      const dx = rawPt.x - origin.x;
      const dy = rawPt.y - origin.y;
      if (maskShiftAxisRef.current === 'none' && Math.hypot(dx, dy) >= 4) {
        maskShiftAxisRef.current = Math.abs(dx) >= Math.abs(dy) ? 'h' : 'v';
      }
      if (maskShiftAxisRef.current === 'h') {
        pt = { x: rawPt.x, y: origin.y };
      } else if (maskShiftAxisRef.current === 'v') {
        pt = { x: origin.x, y: rawPt.y };
      }
    } else {
      maskShiftAxisRef.current = 'none';
    }
    if (lastPaintPtRef.current) {
      paintSegment(lastPaintPtRef.current, pt, tool);
    }
    lastPaintPtRef.current = pt;
    lastMaskStrokePtRef.current = pt;
  };

  const handlePointerUp = () => {
    panningRef.current = null;
    paintingRef.current = false;
    lastPaintPtRef.current = null;
    maskShiftOriginRef.current = null;
    maskShiftAxisRef.current = 'none';
  };

  const exportCurrentPngBlob = (): Promise<Blob | null> => {
    return new Promise((resolve) => {
      renderCanvas(false);
      const canvas = canvasRef.current;
      if (!canvas) {
        resolve(null);
        return;
      }
      canvas.toBlob((blob) => resolve(blob), 'image/png');
    });
  };

  const handleSendTo = async (target: 'editor' | 'converter') => {
    if (!activeImage) return;
    const blob = await exportCurrentPngBlob();
    if (!blob) return;
    const dataUrl = await new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.readAsDataURL(blob);
    });
    onSendImageToWorkspace(
      dataUrl,
      `${stripExtension(activeImage.name)}-nobg.png`,
      'image/png',
      dims.w,
      dims.h,
      blob.size,
      target
    );
  };

  const pollCloudResult = (id: string, attempt = 0) => {
    if (attempt > 60) {
      setCloudLoading(false);
      setCloudError('Background removal timed out.');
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
          setCloudLoading(false);
          setCloudError(data.message || 'Polling failed.');
          return;
        }
        setCloudStatusText(data.status || 'processing');
        if (data.status === 'succeeded' && data.output) {
          // Load returned transparent PNG onto our working mask directly
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            const off = origCanvasRef.current || document.createElement('canvas');
            origCanvasRef.current = off;
            off.width = dims.w || img.naturalWidth;
            off.height = dims.h || img.naturalHeight;
            const octx = off.getContext('2d', { willReadFrequently: true });
            if (octx) {
              octx.clearRect(0, 0, off.width, off.height);
              octx.drawImage(img, 0, 0, off.width, off.height);
              const nextOrig = octx.getImageData(0, 0, off.width, off.height);
              origDataRef.current = nextOrig;
              const nextMask = new Uint8Array(off.width * off.height);
              for (let i = 0; i < nextMask.length; i++) {
                nextMask[i] = nextOrig.data[i * 4 + 3];
              }
              alphaMaskRef.current = nextMask;
              renderCanvas(false);
            }
            setCloudLoading(false);
            setCloudStatusText(null);
          };
          img.onerror = () => {
            setCloudLoading(false);
            setCloudError('Failed to decode cloud output image.');
          };
          img.src = data.output;
          return;
        }
        if (data.status === 'failed' || data.status === 'canceled') {
          setCloudLoading(false);
          setCloudError(data.error || `Job ended with status: ${data.status}`);
          return;
        }
        pollCloudResult(id, attempt + 1);
      } catch {
        setCloudLoading(false);
        setCloudError('Network error while checking status.');
      }
    }, 1800);
  };

  const handleRunCloud = async () => {
    if (!activeImage) return;
    setCloudError(null);
    setCloudLoading(true);
    setCloudStatusText('starting');
    try {
      const apiImage = await ensureApiFriendlyDataUrl(activeImage.dataUrl, 1600);
      const res = await fetch('/api/ai/remove-bg', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: apiImage }),
      });
      const data = (await res.json()) as {
        id?: string;
        status?: string;
        output?: string | null;
        message?: string;
      };
      if (!res.ok) {
        setCloudLoading(false);
        setCloudStatusText(null);
        setCloudError(data.message || 'Unable to start background removal.');
        return;
      }
      if (data.id) {
        setCloudStatusText(data.status || 'processing');
        pollCloudResult(data.id);
      } else {
        setCloudLoading(false);
        setCloudError('Unexpected server response.');
      }
    } catch {
      setCloudLoading(false);
      setCloudStatusText(null);
      setCloudError('Network error contacting /api/ai/remove-bg.');
    }
  };

  if (!activeImage) {
    return (
      <div className="max-w-xl mx-auto px-4 py-24 text-center space-y-4">
        <div className="w-14 h-14 mx-auto rounded-xl bg-[#1a1d24] border border-[#2c313b] flex items-center justify-center text-[#f0a43b]">
          <Scissors className="w-6 h-6" aria-hidden="true" />
        </div>
        <h2 className="text-xl font-semibold text-[#f3f4f6]">{t.bgremover.noImageTitle}</h2>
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

  return (
    <div className="max-w-[1280px] mx-auto px-4 md:px-8 pt-8 pb-24 md:pb-14 space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#252830] pb-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-[#f3f4f6]">{t.bgremover.title}</h1>
          <p className="text-xs text-[#9ca3af] mt-1">{t.bgremover.subtitle}</p>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            disabled={undoCount === 0}
            onClick={handleUndo}
            title={`${t.bgremover.undo} (Ctrl+Z / Delete)`}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-[#d1d5db] bg-[#1c1f26] border border-[#2c313b] rounded hover:bg-[#252932] disabled:opacity-35 cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t.bgremover.undo}</span>
          </button>
          <button
            type="button"
            disabled={redoCount === 0}
            onClick={handleRedo}
            title={`${t.bgremover.redo} (Ctrl+Shift+Z)`}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-[#d1d5db] bg-[#1c1f26] border border-[#2c313b] rounded hover:bg-[#252932] disabled:opacity-35 cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t.bgremover.redo}</span>
          </button>
          <button
            type="button"
            onClick={handleResetMask}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-[#d1d5db] bg-[#1c1f26] border border-[#2c313b] rounded hover:bg-[#252932] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t.bgremover.resetMask}</span>
          </button>
          <button
            type="button"
            onPointerDown={() => setShowOriginal(true)}
            onPointerUp={() => setShowOriginal(false)}
            onPointerLeave={() => setShowOriginal(false)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-[#d1d5db] bg-[#1c1f26] border border-[#2c313b] rounded hover:bg-[#252932] cursor-pointer select-none"
          >
            <Eye className="w-3.5 h-3.5 text-[#f0a43b]" aria-hidden="true" />
            <span>{t.bgremover.showOriginal}</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Interactive Mask Canvas */}
        <div className="lg:col-span-8 space-y-3">
          {/* Zoom & Pan toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[#16181d] border border-[#252830]">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.2, Number((z - 0.15).toFixed(2))))}
                title={`${t.bgremover.zoomOut} (-)`}
                aria-label={t.bgremover.zoomOut}
                className="p-1.5 rounded text-[#d1d5db] hover:bg-[#22262e] cursor-pointer"
              >
                <ZoomOut className="w-4 h-4" aria-hidden="true" />
              </button>
              <span className="w-12 text-center text-[11px] font-mono tabular-nums text-[#d1d5db]">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(3.5, Number((z + 0.15).toFixed(2))))}
                title={`${t.bgremover.zoomIn} (+)`}
                aria-label={t.bgremover.zoomIn}
                className="p-1.5 rounded text-[#d1d5db] hover:bg-[#22262e] cursor-pointer"
              >
                <ZoomIn className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => fitZoomToStage(dims.w, dims.h)}
                title={`${t.bgremover.zoomFit} (0)`}
                className="inline-flex items-center gap-1 px-2 py-1 ms-1 rounded text-[11px] text-[#d1d5db] hover:bg-[#22262e] cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t.bgremover.zoomFit}</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => setTool((cur) => (cur === 'pan' ? 'wand' : 'pan'))}
              title={`${t.bgremover.toolPan} (Space / H)`}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium border cursor-pointer transition-colors ${
                tool === 'pan' || spaceHeld
                  ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                  : 'border-[#2c313b] text-[#d1d5db] hover:bg-[#22262e]'
              }`}
            >
              <Hand className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t.bgremover.toolPan}</span>
            </button>
          </div>

          <div
            ref={stageRef}
            className="rounded-xl overflow-hidden border border-[#252830] bg-[#0d0e11] flex items-center justify-center min-h-[360px] h-[62vh] p-3 relative"
          >
            <div
              ref={imageWrapRef}
              className="checker-bg shadow-2xl shrink-0"
              style={{
                width: dims.w > 0 ? dims.w * zoom : 'auto',
                height: dims.h > 0 ? dims.h * zoom : 'auto',
                transform: `translate(${pan.x}px, ${pan.y}px)`,
              }}
            >
              <canvas
                ref={canvasRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className={`w-full h-full block touch-none ${
                  tool === 'pan' || spaceHeld
                    ? 'cursor-grab active:cursor-grabbing'
                    : 'cursor-crosshair'
                }`}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#9ca3af]">
            <span>
              {tool === 'pan'
                ? t.bgremover.hintPan
                : tool === 'wand'
                  ? t.bgremover.hintWand
                  : t.bgremover.hintBrush}
            </span>
            <span className="font-mono tabular-nums" dir="ltr">
              {dims.w} × {dims.h} px · {t.bgremover.removedPct}: {removedPct}%
            </span>
          </div>
        </div>

        {/* Right Controls */}
        <div className="lg:col-span-4 space-y-6">
          {/* Local Studio Tools */}
          <div className="rounded-xl bg-[#171a20] border border-[#252830] p-5 space-y-5">
            <div className="space-y-3">
              <div className="space-y-1.5">
                <button
                  type="button"
                  disabled={aiLocalLoading}
                  onClick={() => void handleRunFreeAi()}
                  className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 text-xs font-semibold text-[#121316] bg-[#f0a43b] hover:bg-[#f5b357] rounded-md transition-colors cursor-pointer disabled:opacity-60"
                >
                  {aiLocalLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>
                    {aiLocalLoading
                      ? aiLocalStage === 'download'
                        ? t.bgremover.autoAiDownloading
                        : t.bgremover.autoAiRunning
                      : t.bgremover.autoAiRemove}
                  </span>
                </button>
                {aiLocalLoading && (
                  <div className="space-y-1 pt-0.5">
                    <div className="h-1.5 w-full rounded-full bg-[#121316] overflow-hidden border border-[#252830]">
                      <div
                        className="h-full bg-[#f0a43b] transition-all duration-200"
                        style={{ width: `${Math.max(4, aiLocalProgress)}%` }}
                      />
                    </div>
                    <p className="text-[10px] font-mono tabular-nums text-[#9ca3af] text-center">
                      {aiLocalProgress}%
                    </p>
                  </div>
                )}
                {aiLocalError && (
                  <div className="p-2.5 rounded-lg bg-[#dc2626]/10 border border-[#dc2626]/35 text-[11px] text-[#fca5a5] leading-relaxed">
                    {aiLocalError}
                  </div>
                )}
                <p className="text-[11px] text-[#8b929f] leading-relaxed text-center">
                  {t.bgremover.autoAiHint}
                </p>
              </div>

              <div className="space-y-1">
                <button
                  type="button"
                  disabled={aiLocalLoading}
                  onClick={handleAutoSmartRemove}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-medium text-[#f3f4f6] bg-[#1c1f26] hover:bg-[#252932] border border-[#2c313b] rounded-md transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Wand2 className="w-3.5 h-3.5 text-[#f0a43b]" aria-hidden="true" />
                  <span>{t.bgremover.autoRemove}</span>
                </button>
                <p className="text-[10px] text-[#6b7280] leading-relaxed text-center">
                  {t.bgremover.autoSmartHint}
                </p>
              </div>
            </div>

            {/* Tool Selector */}
            <div className="grid grid-cols-4 gap-1.5">
              {([
                { id: 'wand', label: t.bgremover.toolWand, icon: Wand2 },
                { id: 'erase', label: t.bgremover.toolErase, icon: Eraser },
                { id: 'restore', label: t.bgremover.toolRestore, icon: Paintbrush },
                { id: 'pan', label: t.bgremover.toolPan, icon: Hand },
              ] as const).map((item) => {
                const Icon = item.icon;
                const active = tool === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTool(item.id)}
                    className={`flex flex-col items-center gap-1 py-2.5 px-1 rounded-md text-[10px] font-medium border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                        : 'bg-[#121316] border-[#2c313b] text-[#d1d5db]'
                    }`}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                    <span className="truncate max-w-full">{item.label}</span>
                  </button>
                );
              })}
            </div>

            {tool === 'wand' || tool === 'pan' ? (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#c5cad3]">{t.bgremover.tolerance}</span>
                    <span className="font-mono tabular-nums text-[#f3f4f6]">{tolerance}%</span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={85}
                    value={tolerance}
                    onChange={(e) => setTolerance(Number(e.target.value))}
                    className="w-full studio-slider"
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#c5cad3]">{t.bgremover.feather}</span>
                    <span className="font-mono tabular-nums text-[#f3f4f6]">{feather}px</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={8}
                    value={feather}
                    onChange={(e) => setFeather(Number(e.target.value))}
                    className="w-full studio-slider"
                  />
                </div>
                <label className="flex items-center justify-between gap-2 text-xs text-[#d1d5db] cursor-pointer">
                  <span>{t.bgremover.contiguous}</span>
                  <input
                    type="checkbox"
                    checked={contiguous}
                    onChange={(e) => setContiguous(e.target.checked)}
                    className="w-4 h-4 accent-[#f0a43b]"
                  />
                </label>
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#c5cad3]">{t.bgremover.brushSize}</span>
                  <span className="font-mono tabular-nums text-[#f3f4f6]">{brushSize}px</span>
                </div>
                <input
                  type="range"
                  min={8}
                  max={120}
                  value={brushSize}
                  onChange={(e) => setBrushSize(Number(e.target.value))}
                  className="w-full studio-slider"
                />
              </div>
            )}

            {/* Replacement Backdrop */}
            <div className="space-y-2.5 pt-3 border-t border-[#252830]">
              <label className="block text-xs font-medium text-[#c5cad3]">
                {t.bgremover.backdrop}
              </label>
              <div className="grid grid-cols-5 gap-2">
                {([
                  { id: 'transparent', label: t.bgremover.transparent, cls: 'checker-bg' },
                  { id: 'white', label: t.bgremover.white, cls: 'bg-white' },
                  { id: 'charcoal', label: t.bgremover.charcoal, cls: 'bg-[#181b21]' },
                  { id: 'black', label: t.bgremover.black, cls: 'bg-black' },
                ] as const).map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    title={b.label}
                    aria-label={b.label}
                    onClick={() => setBackdrop(b.id)}
                    className={`h-8 rounded border cursor-pointer ${b.cls} ${
                      backdrop === b.id ? 'border-[#f0a43b] ring-1 ring-[#f0a43b]' : 'border-[#3c424f]'
                    }`}
                  />
                ))}
                <label
                  title={t.bgremover.customColor}
                  className={`h-8 rounded border overflow-hidden cursor-pointer flex items-center justify-center ${
                    backdrop === 'custom'
                      ? 'border-[#f0a43b] ring-1 ring-[#f0a43b]'
                      : 'border-[#3c424f]'
                  }`}
                  style={{ backgroundColor: customColor }}
                >
                  <input
                    type="color"
                    value={customColor}
                    onChange={(e) => {
                      setCustomColor(e.target.value);
                      setBackdrop('custom');
                    }}
                    className="opacity-0 w-full h-full cursor-pointer"
                  />
                </label>
              </div>
            </div>

            {/* Export / Send */}
            <div className="space-y-2 pt-3 border-t border-[#252830]">
              <p className="text-[11px] text-[#9ca3af] text-center py-1.5 px-2 rounded bg-[#121316] border border-[#252830]">
                {lang === 'fa'
                  ? 'برای ذخیره یا دانلود نتیجه از منوی «فایل‌ها» بالا استفاده کنید.'
                  : 'Use the Files menu above to save or download this result.'}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handleSendTo('editor')}
                  className="inline-flex items-center justify-center gap-1.5 py-2 px-2 text-xs text-[#d1d5db] bg-[#1c1f26] hover:bg-[#252932] border border-[#2c313b] rounded cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#f0a43b]" aria-hidden="true" />
                  <span className="truncate">{t.bgremover.sendToEditor}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSendTo('converter')}
                  className="inline-flex items-center justify-center gap-1.5 py-2 px-2 text-xs text-[#d1d5db] bg-[#1c1f26] hover:bg-[#252932] border border-[#2c313b] rounded cursor-pointer"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5 text-[#f0a43b]" aria-hidden="true" />
                  <span className="truncate">{t.bgremover.sendToConverter}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Cloud AI rembg section */}
          <div className="rounded-xl bg-[#171a20] border border-[#252830] p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[#f3f4f6]">{t.bgremover.cloudTitle}</h2>
            {status && (
              <div className="flex items-start gap-2 text-xs">
                {status.replicateConfigured ? (
                  <>
                    <CheckCircle2
                      className="w-4 h-4 text-[#4ade80] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span className="text-[#86efac]">{t.bgremover.cloudConnected}</span>
                  </>
                ) : (
                  <>
                    <AlertCircle
                      className="w-4 h-4 text-[#fbbf24] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="space-y-1">
                      <p className="text-[#fcd34d] font-medium">{t.bgremover.cloudMissing}</p>
                      <p className="text-[11px] text-[#9ca3af] leading-relaxed">
                        {t.bgremover.cloudMissingHelp}
                      </p>
                    </div>
                  </>
                )}
              </div>
            )}

            {cloudError && (
              <div className="p-3 rounded-lg bg-[#dc2626]/10 border border-[#dc2626]/35 text-xs text-[#fca5a5]">
                {cloudError}
              </div>
            )}

            {cloudStatusText && cloudLoading && (
              <p className="text-xs font-mono text-[#d1d5db]">{cloudStatusText}</p>
            )}

            <button
              type="button"
              disabled={cloudLoading || status?.replicateConfigured === false}
              onClick={() => void handleRunCloud()}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-medium text-[#f3f4f6] bg-[#1c1f26] hover:bg-[#252932] border border-[#2c313b] rounded-md transition-colors cursor-pointer disabled:opacity-45"
            >
              {cloudLoading ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#f0a43b]" aria-hidden="true" />
              ) : (
                <Sparkles className="w-4 h-4 text-[#f0a43b]" aria-hidden="true" />
              )}
              <span>
                {cloudLoading ? t.bgremover.cloudProcessing : t.bgremover.runCloud}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
