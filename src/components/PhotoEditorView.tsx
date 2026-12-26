import { useCallback, useEffect, useRef, useState } from 'react';
import {
  MousePointer2,
  Crop,
  Brush,
  Eraser,
  Square,
  Circle,
  Minus,
  MoveUpRight,
  Type,
  Undo2,
  Redo2,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  RotateCw,
  FlipHorizontal2,
  FlipVertical2,
  Download,
  Eye,
  EyeOff,
  Trash2,
  ArrowUp,
  ArrowDown,
  Copy,
  Layers,
  ImagePlus,
  Sparkles,
  ArrowLeftRight,
  Maximize2,
  Check,
  X,
  Upload,
  Hand,
  Palette,
  PenTool,
  BoxSelect,
  Lasso,
  PaintBucket,
  Scissors,
  Crop as CropIcon,
  Layers as LayersIcon,
  CircleDashed,
  Pipette,
} from 'lucide-react';
import {
  ActiveImage,
  Adjustments,
  BrushStyle,
  DEFAULT_ADJUSTMENTS,
  DrawPoint,
  DrawStroke,
  EditorLayer,
  EditorStateSnapshot,
  Language,
  SelectionShape,
  ShapeKind,
  ToolId,
} from '../types/studio';
import { getTranslations } from '../i18n/translations';
import {
  cloneSnapshot,
  createInitialSnapshot,
  getLayerBounds,
  getOrientedDimensions,
  renderEditorComposite,
  traceSelectionPath,
} from '../utils/canvasRender';
import { readFileAsDataUrl } from '../utils/imageEncoding';
import FileMenuGuideButton from './FileMenuGuideButton';

interface PhotoEditorViewProps {
  lang: Language;
  activeImage: ActiveImage | null;
  pendingAdjustments: Partial<Adjustments> | null;
  onClearPendingAdjustments: () => void;
  onImportClick: () => void;
  onGuideToFileMenu?: () => void;
  onSendImageToWorkspace: (
    dataUrl: string,
    name: string,
    mimeType: string,
    width: number,
    height: number,
    sizeBytes: number,
    target: 'enhancer' | 'converter'
  ) => void;
  compact?: boolean;
  isActivePane?: boolean;
  onRegisterCompositeGetter?: (
    getter:
      | (() => {
          dataUrl: string;
          width: number;
          height: number;
          sizeBytes: number;
          signature: string;
        } | null)
      | null
  ) => void;
  onRegisterAddLayerTrigger?: (trigger: (() => void) | null) => void;
}

type InspectorTab = 'adjust' | 'layers' | 'transform';
type AspectPreset = 'free' | '1:1' | '4:3' | '16:9' | '3:4';

interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const MAX_HISTORY = 28;
const LAYER_TAG_SWATCHES = [
  '#f0a43b',
  '#38bdf8',
  '#4ade80',
  '#f472b6',
  '#a78bfa',
  '#f87171',
];
const BLEND_MODES: GlobalCompositeOperation[] = [
  'source-over',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
];

const PAINT_SWATCHES = [
  '#f0a43b',
  '#ef4444',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#06b6d4',
  '#3b82f6',
  '#a855f7',
  '#ec4899',
  '#ffffff',
  '#000000',
];

function getSelectionBounds(
  sel: SelectionShape,
  maxW: number,
  maxH: number
): CropRect | null {
  if (sel.kind === 'rect' || sel.kind === 'ellipse') {
    const x = Math.max(0, Math.min(maxW, Math.round(sel.x)));
    const y = Math.max(0, Math.min(maxH, Math.round(sel.y)));
    const w = Math.min(maxW - x, Math.round(sel.w));
    const h = Math.min(maxH - y, Math.round(sel.h));
    if (w < 4 || h < 4) return null;
    return { x, y, w, h };
  }
  if (sel.points.length < 3) return null;
  let minX = maxW;
  let minY = maxH;
  let maxX = 0;
  let maxY = 0;
  for (const p of sel.points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const x = Math.max(0, Math.floor(minX));
  const y = Math.max(0, Math.floor(minY));
  const w = Math.min(maxW - x, Math.ceil(maxX - minX));
  const h = Math.min(maxH - y, Math.ceil(maxY - minY));
  if (w < 4 || h < 4) return null;
  return { x, y, w, h };
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export default function PhotoEditorView({
  lang,
  activeImage,
  pendingAdjustments,
  onClearPendingAdjustments,
  onImportClick,
  onGuideToFileMenu,
  onSendImageToWorkspace,
  compact = false,
  isActivePane = true,
  onRegisterCompositeGetter,
  onRegisterAddLayerTrigger,
}: PhotoEditorViewProps) {
  const t = getTranslations(lang);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const baseImgRef = useRef<HTMLImageElement | null>(null);
  const overlayCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const addLayerInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!onRegisterAddLayerTrigger) return;
    onRegisterAddLayerTrigger(() => {
      addLayerInputRef.current?.click();
    });
    return () => onRegisterAddLayerTrigger(null);
  }, [onRegisterAddLayerTrigger]);

  // History stack — fully reset whenever activeImage.id changes
  const [history, setHistory] = useState<EditorStateSnapshot[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [workingSnapshot, setWorkingSnapshot] = useState<EditorStateSnapshot | null>(null);

  const [tool, setTool] = useState<ToolId>('select');
  const [tab, setTab] = useState<InspectorTab>('adjust');
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);

  // Tool options
  const [strokeColor, setStrokeColor] = useState('#f0a43b');
  const [fillColor, setFillColor] = useState('#f0a43b');
  const [shapeFilled, setShapeFilled] = useState(false);
  const [strokeSize, setStrokeSize] = useState(6);
  const [toolOpacity, setToolOpacity] = useState(1);
  const [brushStyle, setBrushStyle] = useState<BrushStyle>('solid');
  const [brushHardness, setBrushHardness] = useState(90);
  const [bucketTolerance, setBucketTolerance] = useState(32);
  const [bucketContiguous, setBucketContiguous] = useState(true);
  const [cursorPos, setCursorPos] = useState<DrawPoint | null>(null);
  const [sampledHex, setSampledHex] = useState<string | null>(null);
  const [textDraft, setTextDraft] = useState(t.editor.textPlaceholder);
  const [textSize, setTextSize] = useState(52);
  const [textBold, setTextBold] = useState(true);

  // Photoshop-style active selection (Marquee / Lasso)
  const [selection, setSelection] = useState<SelectionShape | null>(null);

  // Crop overlay state
  const [cropRect, setCropRect] = useState<CropRect | null>(null);
  const [cropAspect, setCropAspect] = useState<AspectPreset>('free');

  // Interactive pointer drag refs
  const activeStrokeRef = useRef<DrawStroke | null>(null);
  const lastBrushPtRef = useRef<DrawPoint | null>(null);
  const shiftLineModeRef = useRef<'none' | 'connect' | 'axis'>('none');
  const shiftAxisRef = useRef<'none' | 'h' | 'v'>('none');
  const interactionRef = useRef<
    | { mode: 'none' }
    | { mode: 'pan'; startX: number; startY: number; origPanX: number; origPanY: number }
    | { mode: 'draw' }
    | { mode: 'marquee'; startX: number; startY: number }
    | { mode: 'ellipseSelect'; startX: number; startY: number }
    | { mode: 'lasso'; points: DrawPoint[] }
    | { mode: 'shape'; layerId: string; startX: number; startY: number }
    | { mode: 'move'; layerId: string; startX: number; startY: number; origSnapshot: EditorStateSnapshot }
    | {
        mode: 'resize-layer';
        layerId: string;
        corner: 'nw' | 'ne' | 'sw' | 'se';
        startX: number;
        startY: number;
        origBox: { x: number; y: number; w: number; h: number };
        origSnapshot: EditorStateSnapshot;
      }
    | { mode: 'crop-new'; startX: number; startY: number }
    | { mode: 'crop-move'; startX: number; startY: number; orig: CropRect }
    | {
        mode: 'crop-resize';
        handle: 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
        startX: number;
        startY: number;
        orig: CropRect;
      }
  >({ mode: 'none' });

  const [imgVersion, setImgVersion] = useState(0);
  const spacePressedRef = useRef(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const imageWrapRef = useRef<HTMLDivElement | null>(null);

  const oriented = workingSnapshot
    ? getOrientedDimensions(
        workingSnapshot.baseWidth,
        workingSnapshot.baseHeight,
        workingSnapshot.rotation
      )
    : { width: 0, height: 0 };

  const fitZoomToStage = useCallback((w: number, h: number) => {
    const stage = stageRef.current;
    if (!stage || w <= 0 || h <= 0) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const pad = 48;
    const availW = Math.max(120, stage.clientWidth - pad);
    const availH = Math.max(120, stage.clientHeight - pad);
    const nextZoom = Math.min(1, availW / w, availH / h);
    setZoom(Number(nextZoom.toFixed(3)));
    setPan({ x: 0, y: 0 });
  }, []);

  // Complete Workspace Reset whenever a new image is loaded
  useEffect(() => {
    if (!activeImage) {
      setHistory([]);
      setHistoryIdx(-1);
      setWorkingSnapshot(null);
      baseImgRef.current = null;
      overlayCacheRef.current.clear();
      setSelectedLayerId(null);
      setSelection(null);
      setCropRect(null);
      lastBrushPtRef.current = null;
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      baseImgRef.current = img;
      overlayCacheRef.current.clear();
      const initial = createInitialSnapshot(
        activeImage.dataUrl,
        img.naturalWidth,
        img.naturalHeight
      );
      setHistory([initial]);
      setHistoryIdx(0);
      setWorkingSnapshot(initial);
      setSelectedLayerId(null);
      setSelection(null);
      lastBrushPtRef.current = null;
      setTool('select');
      setTab('adjust');
      setCropRect(null);
      setCropAspect('free');
      setImgVersion((v) => v + 1);
      requestAnimationFrame(() => fitZoomToStage(img.naturalWidth, img.naturalHeight));
    };
    img.src = activeImage.dataUrl;

    return () => {
      cancelled = true;
    };
  }, [activeImage?.id, activeImage?.dataUrl, fitZoomToStage]);

  // Apply AI Advisor suggested adjustments cleanly if passed from Enhancer
  useEffect(() => {
    if (!pendingAdjustments || !workingSnapshot) return;
    const next = cloneSnapshot(workingSnapshot);
    next.adjustments = {
      ...next.adjustments,
      ...pendingAdjustments,
    };
    setWorkingSnapshot(next);
    setHistory((prev) => {
      const sliced = prev.slice(0, historyIdx + 1);
      const updated = [...sliced, next].slice(-MAX_HISTORY);
      setHistoryIdx(updated.length - 1);
      return updated;
    });
    setTab('adjust');
    onClearPendingAdjustments();
  }, [pendingAdjustments, workingSnapshot, historyIdx, onClearPendingAdjustments]);

  const commitSnapshot = useCallback(
    (next: EditorStateSnapshot) => {
      const cloned = cloneSnapshot(next);
      setWorkingSnapshot(cloned);
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIdx + 1);
        const updated = [...sliced, cloned].slice(-MAX_HISTORY);
        setHistoryIdx(updated.length - 1);
        return updated;
      });
    },
    [historyIdx]
  );

  // Sync base image element when snapshot.baseImageUrl changes (e.g., after crop or flatten)
  useEffect(() => {
    if (!workingSnapshot) return;
    if (baseImgRef.current?.src === workingSnapshot.baseImageUrl) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      baseImgRef.current = img;
      setImgVersion((v) => v + 1);
    };
    img.src = workingSnapshot.baseImageUrl;
  }, [workingSnapshot?.baseImageUrl]);

  // Draw canvas whenever snapshot / selection / image cache changes
  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const baseImg = baseImgRef.current;
    if (!canvas || !baseImg || !workingSnapshot) return;
    renderEditorComposite(
      canvas,
      baseImg,
      workingSnapshot,
      overlayCacheRef.current,
      activeStrokeRef.current,
      tool === 'crop' ? null : selectedLayerId,
      tool !== 'crop',
      1
    );
  }, [workingSnapshot, selectedLayerId, tool, imgVersion]);

  useEffect(() => {
    redraw();
  }, [redraw]);

  // Ensure crop box exists when entering crop tool
  useEffect(() => {
    if (tool === 'crop' && workingSnapshot && !cropRect) {
      const padX = oriented.width * 0.1;
      const padY = oriented.height * 0.1;
      setCropRect({
        x: Math.round(padX),
        y: Math.round(padY),
        w: Math.max(40, Math.round(oriented.width * 0.8)),
        h: Math.max(40, Math.round(oriented.height * 0.8)),
      });
    } else if (tool !== 'crop' && cropRect) {
      setCropRect(null);
    }
  }, [tool, workingSnapshot, oriented.width, oriented.height]);

  // Keyboard shortcuts
  const canUndo = historyIdx > 0;
  const canRedo = historyIdx >= 0 && historyIdx < history.length - 1;

  const handleUndo = useCallback(() => {
    if (historyIdx <= 0) return;
    const nextIdx = historyIdx - 1;
    setHistoryIdx(nextIdx);
    setWorkingSnapshot(cloneSnapshot(history[nextIdx]));
  }, [historyIdx, history]);

  const handleRedo = useCallback(() => {
    if (historyIdx >= history.length - 1) return;
    const nextIdx = historyIdx + 1;
    setHistoryIdx(nextIdx);
    setWorkingSnapshot(cloneSnapshot(history[nextIdx]));
  }, [historyIdx, history]);

  const handleSmartDeleteRef = useRef<() => void>(() => {});

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT');

      if (e.code === 'Space' && !inField) {
        e.preventDefault();
        if (!spacePressedRef.current) {
          spacePressedRef.current = true;
          setSpaceHeld(true);
        }
        return;
      }
      if (inField || !isActivePane) return;
      const isUndo = (e.metaKey || e.ctrlKey) && (e.code === 'KeyZ' || e.key.toLowerCase() === 'z');
      const isRedoY = (e.metaKey || e.ctrlKey) && (e.code === 'KeyY' || e.key.toLowerCase() === 'y');
      const isCopyLayer = (e.metaKey || e.ctrlKey) && (e.code === 'KeyJ' || e.key.toLowerCase() === 'j');
      const isDeselect = (e.metaKey || e.ctrlKey) && (e.code === 'KeyD' || e.key.toLowerCase() === 'd');
      const isSelectAll = (e.metaKey || e.ctrlKey) && (e.code === 'KeyA' || e.key.toLowerCase() === 'a');
      if (isUndo) {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if (isRedoY) {
        e.preventDefault();
        handleRedo();
      } else if (isSelectAll && oriented.width > 0 && oriented.height > 0) {
        e.preventDefault();
        setSelection({ kind: 'rect', x: 0, y: 0, w: oriented.width, h: oriented.height });
      } else if (isDeselect || e.key === 'Escape') {
        if (selection) {
          e.preventDefault();
          setSelection(null);
        }
      } else if (isCopyLayer && selection) {
        e.preventDefault();
        handleCopySelectionToLayer();
      } else if (
        e.key === '+' ||
        e.key === '=' ||
        e.code === 'Equal' ||
        e.code === 'NumpadAdd'
      ) {
        e.preventDefault();
        setZoom((z) => Math.min(3, Number((z + 0.15).toFixed(2))));
      } else if (
        e.key === '-' ||
        e.code === 'Minus' ||
        e.code === 'NumpadSubtract'
      ) {
        e.preventDefault();
        setZoom((z) => Math.max(0.15, Number((z - 0.15).toFixed(2))));
      } else if (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') {
        e.preventDefault();
        fitZoomToStage(oriented.width, oriented.height);
      } else if (e.code === 'KeyH' || e.key.toLowerCase() === 'h') {
        setTool('pan');
      } else if (e.code === 'KeyV' || e.key.toLowerCase() === 'v') {
        setTool('select');
      } else if (e.code === 'KeyM' || e.key.toLowerCase() === 'm') {
        setTool('marquee');
      } else if (e.code === 'KeyO' || e.key.toLowerCase() === 'o') {
        setTool('ellipseSelect');
      } else if (e.code === 'KeyL' || e.key.toLowerCase() === 'l') {
        setTool('lasso');
      } else if (e.code === 'KeyG' || e.key.toLowerCase() === 'g') {
        setTool('bucket');
      } else if (e.code === 'KeyB' || e.key.toLowerCase() === 'b') {
        setTool('brush');
      } else if (e.code === 'KeyE' || e.key.toLowerCase() === 'e') {
        setTool('eraser');
      } else if (e.code === 'KeyC' || e.key.toLowerCase() === 'c') {
        setTool('crop');
      } else if (e.code === 'KeyI' || e.key.toLowerCase() === 'i') {
        setTool('eyedropper');
      } else if (e.code === 'KeyT' || e.key.toLowerCase() === 't') {
        setTool('text');
      } else if (e.code === 'KeyU' || e.key.toLowerCase() === 'u') {
        setTool('rect');
      } else if (e.key === '[') {
        e.preventDefault();
        setStrokeSize((s) => Math.max(1, s - (s > 16 ? 4 : 2)));
      } else if (e.key === ']') {
        e.preventDefault();
        setStrokeSize((s) => Math.min(120, s + (s >= 16 ? 4 : 2)));
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        handleSmartDeleteRef.current();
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
  }, [
    handleUndo,
    handleRedo,
    selectedLayerId,
    workingSnapshot,
    commitSnapshot,
    fitZoomToStage,
    oriented.width,
    oriented.height,
    selection,
    isActivePane,
  ]);

  // Attach non-passive wheel listener ONLY on the image/canvas wrapper so scrolling outside the image never zooms
  useEffect(() => {
    const el = imageWrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const delta = e.deltaY < 0 ? 0.12 : -0.12;
      setZoom((z) => Math.max(0.15, Math.min(3, Number((z + delta).toFixed(2)))));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [workingSnapshot?.baseImageUrl]);

  // Helper: map client pointer coordinates to canvas image coordinates
  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!workingSnapshot || !canvasRef.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);

    if (tool === 'pan' || spacePressedRef.current || e.button === 1) {
      interactionRef.current = {
        mode: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        origPanX: pan.x,
        origPanY: pan.y,
      };
      return;
    }

    const pt = getCanvasPoint(e);

    const sampleCanvasHexAt = (p: DrawPoint): string | null => {
      const c = canvasRef.current;
      if (!c) return null;
      const ctx = c.getContext('2d');
      if (!ctx) return null;
      const px = Math.max(0, Math.min(c.width - 1, Math.round(p.x)));
      const py = Math.max(0, Math.min(c.height - 1, Math.round(p.y)));
      const d = ctx.getImageData(px, py, 1, 1).data;
      const toHex = (n: number) => n.toString(16).padStart(2, '0');
      return `#${toHex(d[0])}${toHex(d[1])}${toHex(d[2])}`;
    };

    if (tool === 'eyedropper') {
      const hex = sampleCanvasHexAt(pt);
      if (hex) {
        setStrokeColor(hex);
        setFillColor(hex);
        setSampledHex(hex);
      }
      return;
    }

    if (tool === 'crop') {
      if (cropRect) {
        const hitPad = 14 / Math.max(0.2, zoom);
        const cx1 = cropRect.x;
        const cy1 = cropRect.y;
        const cx2 = cropRect.x + cropRect.w;
        const cy2 = cropRect.y + cropRect.h;
        const mx = (cx1 + cx2) / 2;
        const my = (cy1 + cy2) / 2;
        const handles: { id: 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'; hx: number; hy: number }[] = [
          { id: 'nw', hx: cx1, hy: cy1 },
          { id: 'ne', hx: cx2, hy: cy1 },
          { id: 'sw', hx: cx1, hy: cy2 },
          { id: 'se', hx: cx2, hy: cy2 },
          { id: 'n', hx: mx, hy: cy1 },
          { id: 's', hx: mx, hy: cy2 },
          { id: 'w', hx: cx1, hy: my },
          { id: 'e', hx: cx2, hy: my },
        ];
        const hit = handles.find((h) => Math.hypot(pt.x - h.hx, pt.y - h.hy) <= hitPad);
        if (hit) {
          interactionRef.current = {
            mode: 'crop-resize',
            handle: hit.id,
            startX: pt.x,
            startY: pt.y,
            orig: { ...cropRect },
          };
          return;
        }
        if (pt.x >= cx1 && pt.x <= cx2 && pt.y >= cy1 && pt.y <= cy2) {
          interactionRef.current = {
            mode: 'crop-move',
            startX: pt.x,
            startY: pt.y,
            orig: { ...cropRect },
          };
          return;
        }
      }
      interactionRef.current = { mode: 'crop-new', startX: pt.x, startY: pt.y };
      setCropRect({ x: pt.x, y: pt.y, w: 1, h: 1 });
      return;
    }

    if (tool === 'marquee') {
      interactionRef.current = { mode: 'marquee', startX: pt.x, startY: pt.y };
      setSelection({ kind: 'rect', x: pt.x, y: pt.y, w: 1, h: 1 });
      return;
    }

    if (tool === 'ellipseSelect') {
      interactionRef.current = { mode: 'ellipseSelect', startX: pt.x, startY: pt.y };
      setSelection({ kind: 'ellipse', x: pt.x, y: pt.y, w: 1, h: 1 });
      return;
    }

    if (tool === 'lasso') {
      interactionRef.current = { mode: 'lasso', points: [pt] };
      setSelection({ kind: 'lasso', points: [pt] });
      return;
    }

    if (tool === 'bucket') {
      handlePaintBucketAt(pt);
      return;
    }

    if (tool === 'brush' || tool === 'eraser') {
      const isShiftConnect = Boolean(e.shiftKey && lastBrushPtRef.current);
      const startPts: DrawPoint[] = isShiftConnect
        ? [lastBrushPtRef.current!, pt]
        : [pt];
      shiftLineModeRef.current = isShiftConnect ? 'connect' : 'none';
      shiftAxisRef.current = 'none';
      activeStrokeRef.current = {
        points: startPts,
        color: strokeColor,
        size: strokeSize * Math.max(1, oriented.width / 800),
        opacity: toolOpacity,
        eraser: tool === 'eraser',
        brushStyle: tool === 'brush' ? brushStyle : 'solid',
        hardness:
          tool === 'brush' && brushStyle === 'soft'
            ? Math.min(brushHardness, 40)
            : brushHardness,
        clipSelection: selection
          ? selection.kind === 'rect' || selection.kind === 'ellipse'
            ? { ...selection }
            : { kind: 'lasso', points: selection.points.map((p) => ({ ...p })) }
          : null,
      };
      lastBrushPtRef.current = pt;
      interactionRef.current = { mode: 'draw' };
      redraw();
      return;
    }

    if (tool === 'rect' || tool === 'ellipse' || tool === 'line' || tool === 'arrow') {
      const id = `shape-${Date.now()}`;
      const newLayer: EditorLayer = {
        id,
        name: t.editor.tools[tool],
        kind: 'shape',
        shape: tool as ShapeKind,
        x1: pt.x,
        y1: pt.y,
        x2: pt.x + 1,
        y2: pt.y + 1,
        strokeColor,
        fillColor,
        strokeWidth: Math.max(2, Math.round(strokeSize * Math.max(1, oriented.width / 900))),
        filled: shapeFilled,
        visible: true,
        opacity: toolOpacity,
      };
      const next = cloneSnapshot(workingSnapshot);
      next.layers.push(newLayer);
      setWorkingSnapshot(next);
      setSelectedLayerId(id);
      interactionRef.current = { mode: 'shape', layerId: id, startX: pt.x, startY: pt.y };
      return;
    }

    if (tool === 'text') {
      const id = `text-${Date.now()}`;
      const content = textDraft.trim() || t.editor.textPlaceholder;
      const scaledFont = Math.max(20, Math.round(textSize * Math.max(1, oriented.width / 1000)));
      const newLayer: EditorLayer = {
        id,
        name: content.slice(0, 18),
        kind: 'text',
        text: content,
        x: Math.max(16, Math.round(pt.x)),
        y: Math.max(16, Math.round(pt.y)),
        fontSize: scaledFont,
        fontFamily: lang === 'fa' ? 'Vazirmatn' : 'Manrope',
        color: strokeColor,
        bold: textBold,
        visible: true,
        opacity: toolOpacity,
      };
      const next = cloneSnapshot(workingSnapshot);
      next.layers.push(newLayer);
      setSelectedLayerId(id);
      commitSnapshot(next);
      setTool('select');
      setTab('layers');
      return;
    }

    // Check corner resize handles on currently selected layer first (Photoshop Ctrl+T feel)
    const ctx = canvasRef.current.getContext('2d');
    if (selectedLayerId) {
      const selLayer = workingSnapshot.layers.find((l) => l.id === selectedLayerId);
      if (
        selLayer &&
        selLayer.visible &&
        (selLayer.kind === 'image' || selLayer.kind === 'text' || selLayer.kind === 'shape')
      ) {
        const box = getLayerBounds(selLayer, ctx);
        if (box) {
          const hitPad = 14 / Math.max(0.2, zoom);
          const corners: { id: 'nw' | 'ne' | 'sw' | 'se'; cx: number; cy: number }[] = [
            { id: 'nw', cx: box.x - 6, cy: box.y - 6 },
            { id: 'ne', cx: box.x + box.w + 6, cy: box.y - 6 },
            { id: 'sw', cx: box.x - 6, cy: box.y + box.h + 6 },
            { id: 'se', cx: box.x + box.w + 6, cy: box.y + box.h + 6 },
          ];
          const hitCorner = corners.find((c) => Math.hypot(pt.x - c.cx, pt.y - c.cy) <= hitPad);
          if (hitCorner) {
            interactionRef.current = {
              mode: 'resize-layer',
              layerId: selLayer.id,
              corner: hitCorner.id,
              startX: pt.x,
              startY: pt.y,
              origBox: { ...box },
              origSnapshot: cloneSnapshot(workingSnapshot),
            };
            return;
          }
        }
      }
    }

    // Select & move existing overlay layer (top-most first)
    for (let i = workingSnapshot.layers.length - 1; i >= 0; i--) {
      const layer = workingSnapshot.layers[i];
      if (!layer.visible || layer.kind === 'drawing' || layer.kind === 'fill') continue;
      const box = getLayerBounds(layer, ctx);
      if (
        box &&
        pt.x >= box.x - 10 &&
        pt.x <= box.x + box.w + 10 &&
        pt.y >= box.y - 10 &&
        pt.y <= box.y + box.h + 10
      ) {
        setSelectedLayerId(layer.id);
        interactionRef.current = {
          mode: 'move',
          layerId: layer.id,
          startX: pt.x,
          startY: pt.y,
          origSnapshot: cloneSnapshot(workingSnapshot),
        };
        return;
      }
    }
    setSelectedLayerId(null);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = getCanvasPoint(e);
    setCursorPos({
      x: Math.max(0, Math.min(oriented.width, Math.round(pt.x))),
      y: Math.max(0, Math.min(oriented.height, Math.round(pt.y))),
    });

    // Live Eyedropper hex preview while hovering
    if (tool === 'eyedropper' && canvasRef.current) {
      const ctx = canvasRef.current.getContext('2d');
      if (ctx) {
        const px = Math.max(0, Math.min(canvasRef.current.width - 1, Math.round(pt.x)));
        const py = Math.max(0, Math.min(canvasRef.current.height - 1, Math.round(pt.y)));
        const d = ctx.getImageData(px, py, 1, 1).data;
        const toHex = (n: number) => n.toString(16).padStart(2, '0');
        setSampledHex(`#${toHex(d[0])}${toHex(d[1])}${toHex(d[2])}`);
      }
    }

    const inter = interactionRef.current;
    if (inter.mode === 'none' || !workingSnapshot) return;

    if (inter.mode === 'pan') {
      setPan({
        x: inter.origPanX + (e.clientX - inter.startX),
        y: inter.origPanY + (e.clientY - inter.startY),
      });
      return;
    }

    if (inter.mode === 'marquee' || inter.mode === 'ellipseSelect') {
      let rawW = Math.abs(pt.x - inter.startX);
      let rawH = Math.abs(pt.y - inter.startY);
      if (e.shiftKey) {
        const side = Math.max(rawW, rawH);
        rawW = side;
        rawH = side;
      }
      const x = Math.max(0, pt.x >= inter.startX ? inter.startX : inter.startX - rawW);
      const y = Math.max(0, pt.y >= inter.startY ? inter.startY : inter.startY - rawH);
      const w = Math.min(oriented.width - x, rawW);
      const h = Math.min(oriented.height - y, rawH);
      setSelection({
        kind: inter.mode === 'ellipseSelect' ? 'ellipse' : 'rect',
        x,
        y,
        w,
        h,
      });
      return;
    }

    if (inter.mode === 'lasso') {
      const last = inter.points[inter.points.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 2.5) {
        inter.points.push({
          x: Math.max(0, Math.min(oriented.width, pt.x)),
          y: Math.max(0, Math.min(oriented.height, pt.y)),
        });
        setSelection({ kind: 'lasso', points: [...inter.points] });
      }
      return;
    }

    if (inter.mode === 'draw' && activeStrokeRef.current) {
      const stroke = activeStrokeRef.current;
      const startPt = stroke.points[0];
      if (shiftLineModeRef.current === 'connect' && startPt) {
        stroke.points = [startPt, pt];
        lastBrushPtRef.current = pt;
      } else if (e.shiftKey && startPt) {
        const dx = pt.x - startPt.x;
        const dy = pt.y - startPt.y;
        if (shiftAxisRef.current === 'none' && Math.hypot(dx, dy) >= 4) {
          shiftAxisRef.current = Math.abs(dx) >= Math.abs(dy) ? 'h' : 'v';
        }
        const snapped: DrawPoint =
          shiftAxisRef.current === 'h'
            ? { x: pt.x, y: startPt.y }
            : shiftAxisRef.current === 'v'
              ? { x: startPt.x, y: pt.y }
              : pt;
        stroke.points = [startPt, snapped];
        lastBrushPtRef.current = snapped;
      } else {
        shiftAxisRef.current = 'none';
        stroke.points.push(pt);
        lastBrushPtRef.current = pt;
      }
      redraw();
      return;
    }

    if (inter.mode === 'crop-move') {
      const nx = Math.max(0, Math.min(oriented.width - inter.orig.w, inter.orig.x + (pt.x - inter.startX)));
      const ny = Math.max(0, Math.min(oriented.height - inter.orig.h, inter.orig.y + (pt.y - inter.startY)));
      setCropRect({ ...inter.orig, x: Math.round(nx), y: Math.round(ny) });
      return;
    }

    if (inter.mode === 'crop-resize') {
      let x1 = inter.orig.x;
      let y1 = inter.orig.y;
      let x2 = inter.orig.x + inter.orig.w;
      let y2 = inter.orig.y + inter.orig.h;
      const h = inter.handle;
      if (h.includes('w')) x1 = Math.max(0, Math.min(x2 - 16, pt.x));
      if (h.includes('e')) x2 = Math.min(oriented.width, Math.max(x1 + 16, pt.x));
      if (h.includes('n')) y1 = Math.max(0, Math.min(y2 - 16, pt.y));
      if (h.includes('s')) y2 = Math.min(oriented.height, Math.max(y1 + 16, pt.y));

      let w = x2 - x1;
      let ht = y2 - y1;
      if (cropAspect !== 'free') {
        const [arW, arH] = cropAspect.split(':').map(Number);
        const ratio = arW / arH;
        ht = Math.min(oriented.height - y1, Math.max(16, w / ratio));
        w = ht * ratio;
      }
      setCropRect({
        x: Math.round(x1),
        y: Math.round(y1),
        w: Math.max(16, Math.min(oriented.width - Math.round(x1), Math.round(w))),
        h: Math.max(16, Math.min(oriented.height - Math.round(y1), Math.round(ht))),
      });
      return;
    }

    if (inter.mode === 'crop-new') {
      let w = Math.abs(pt.x - inter.startX);
      let h = Math.abs(pt.y - inter.startY);
      if (cropAspect !== 'free') {
        const [arW, arH] = cropAspect.split(':').map(Number);
        const ratio = arW / arH;
        h = w / ratio;
      }
      const x = pt.x >= inter.startX ? inter.startX : inter.startX - w;
      const y = pt.y >= inter.startY ? inter.startY : inter.startY - h;
      setCropRect({
        x: Math.max(0, Math.round(x)),
        y: Math.max(0, Math.round(y)),
        w: Math.max(16, Math.min(oriented.width - Math.max(0, x), Math.round(w))),
        h: Math.max(16, Math.min(oriented.height - Math.max(0, y), Math.round(h))),
      });
      return;
    }

    if (inter.mode === 'shape') {
      setWorkingSnapshot((prev) => {
        if (!prev) return prev;
        const next = cloneSnapshot(prev);
        const target = next.layers.find((l) => l.id === inter.layerId);
        if (target && target.kind === 'shape') {
          let endX = pt.x;
          let endY = pt.y;
          if (e.shiftKey) {
            const dx = pt.x - inter.startX;
            const dy = pt.y - inter.startY;
            if (target.shape === 'line' || target.shape === 'arrow') {
              const dist = Math.hypot(dx, dy);
              const snappedAngle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
              endX = inter.startX + Math.cos(snappedAngle) * dist;
              endY = inter.startY + Math.sin(snappedAngle) * dist;
            } else {
              const side = Math.max(Math.abs(dx), Math.abs(dy));
              endX = inter.startX + (dx >= 0 ? side : -side);
              endY = inter.startY + (dy >= 0 ? side : -side);
            }
          }
          target.x2 = endX;
          target.y2 = endY;
        }
        return next;
      });
      return;
    }

    if (inter.mode === 'resize-layer') {
      const dx = pt.x - inter.startX;
      const dy = pt.y - inter.startY;
      const ob = inter.origBox;
      const next = cloneSnapshot(inter.origSnapshot);
      const target = next.layers.find((l) => l.id === inter.layerId);
      if (target) {
        if (target.kind === 'image') {
          let nx = ob.x;
          let ny = ob.y;
          let nw = ob.w;
          let nh = ob.h;
          if (inter.corner.includes('e')) nw = Math.max(20, ob.w + dx);
          if (inter.corner.includes('s')) nh = Math.max(20, ob.h + dy);
          if (inter.corner.includes('w')) {
            nw = Math.max(20, ob.w - dx);
            nx = ob.x + (ob.w - nw);
          }
          if (inter.corner.includes('n')) {
            nh = Math.max(20, ob.h - dy);
            ny = ob.y + (ob.h - nh);
          }
          if (e.shiftKey && ob.h > 0) {
            const ar = ob.w / ob.h;
            nh = Math.max(20, nw / ar);
            if (inter.corner.includes('n')) ny = ob.y + (ob.h - nh);
          }
          target.x = nx;
          target.y = ny;
          target.width = nw;
          target.height = nh;
        } else if (target.kind === 'text') {
          const factor = inter.corner.includes('e') || inter.corner.includes('s')
            ? Math.max(0.3, (ob.w + dx) / Math.max(20, ob.w))
            : Math.max(0.3, (ob.w - dx) / Math.max(20, ob.w));
          const origLayer = inter.origSnapshot.layers.find((l) => l.id === inter.layerId);
          if (origLayer && origLayer.kind === 'text') {
            target.fontSize = Math.max(12, Math.min(320, Math.round(origLayer.fontSize * factor)));
          }
        } else if (target.kind === 'shape') {
          const origLayer = inter.origSnapshot.layers.find((l) => l.id === inter.layerId);
          if (origLayer && origLayer.kind === 'shape') {
            target.x2 = origLayer.x2 + dx;
            target.y2 = origLayer.y2 + dy;
          }
        }
      }
      setWorkingSnapshot(next);
      return;
    }

    if (inter.mode === 'move') {
      const dx = pt.x - inter.startX;
      const dy = pt.y - inter.startY;
      const next = cloneSnapshot(inter.origSnapshot);
      const target = next.layers.find((l) => l.id === inter.layerId);
      if (target) {
        if (target.kind === 'text' || target.kind === 'image') {
          target.x += dx;
          target.y += dy;
        } else if (target.kind === 'shape') {
          target.x1 += dx;
          target.y1 += dy;
          target.x2 += dx;
          target.y2 += dy;
        }
      }
      setWorkingSnapshot(next);
    }
  };

  const handlePointerUp = () => {
    const inter = interactionRef.current;
    interactionRef.current = { mode: 'none' };
    if (!workingSnapshot) return;

    if (inter.mode === 'draw' && activeStrokeRef.current) {
      const stroke = activeStrokeRef.current;
      activeStrokeRef.current = null;
      shiftLineModeRef.current = 'none';
      shiftAxisRef.current = 'none';
      if (stroke.points.length > 0) {
        lastBrushPtRef.current = stroke.points[stroke.points.length - 1];
      }
      if (stroke.points.length >= 1) {
        const next = cloneSnapshot(workingSnapshot);
        let drawLayer =
          next.layers.find((l) => l.id === selectedLayerId && l.kind === 'drawing') ||
          [...next.layers].reverse().find((l) => l.kind === 'drawing');
        if (!drawLayer || drawLayer.kind !== 'drawing') {
          drawLayer = {
            id: `draw-${Date.now()}`,
            name: t.editor.drawLayerName,
            kind: 'drawing',
            visible: true,
            opacity: 1,
            tagColor: '#f0a43b',
            strokes: [],
          };
          next.layers.push(drawLayer);
        }
        drawLayer.strokes.push(stroke);
        setSelectedLayerId(drawLayer.id);
        commitSnapshot(next);
      }
      return;
    }

    if (inter.mode === 'marquee' || inter.mode === 'ellipseSelect') {
      setSelection((prev) => {
        if (!prev || (prev.kind !== 'rect' && prev.kind !== 'ellipse')) return null;
        return prev.w >= 6 && prev.h >= 6 ? prev : null;
      });
      return;
    }

    if (inter.mode === 'lasso') {
      setSelection(inter.points.length >= 3 ? { kind: 'lasso', points: inter.points } : null);
      return;
    }

    if (inter.mode === 'shape' || inter.mode === 'move' || inter.mode === 'resize-layer') {
      commitSnapshot(workingSnapshot);
    }
  };

  // --- Selection & Paint Bucket Operations ---
  const renderCleanCompositeCanvas = () => {
    if (!workingSnapshot || !baseImgRef.current) return null;
    const off = document.createElement('canvas');
    renderEditorComposite(
      off,
      baseImgRef.current,
      workingSnapshot,
      overlayCacheRef.current,
      null,
      null,
      false,
      1
    );
    return off;
  };

  // Cache last flattened composite sent to other tabs so switching is instant
  const lastCompositeCacheRef = useRef<{
    signature: string;
    result: {
      dataUrl: string;
      width: number;
      height: number;
      sizeBytes: number;
      signature: string;
    };
  } | null>(null);

  useEffect(() => {
    lastCompositeCacheRef.current = null;
  }, [activeImage?.id]);

  useEffect(() => {
    if (!onRegisterCompositeGetter) return;
    const getter = () => {
      if (!workingSnapshot || !baseImgRef.current || !activeImage) return null;
      const adjDirty = Object.keys(DEFAULT_ADJUSTMENTS).some(
        (k) =>
          workingSnapshot.adjustments[k as keyof Adjustments] !==
          DEFAULT_ADJUSTMENTS[k as keyof Adjustments]
      );
      const isDirty =
        historyIdx > 0 ||
        adjDirty ||
        workingSnapshot.layers.length > 0 ||
        workingSnapshot.rotation !== 0 ||
        workingSnapshot.flipH ||
        workingSnapshot.flipV ||
        workingSnapshot.baseImageUrl !== activeImage.dataUrl;

      if (!isDirty) return null;

      const sig = [
        activeImage.id,
        historyIdx,
        workingSnapshot.rotation,
        workingSnapshot.flipH ? 1 : 0,
        workingSnapshot.flipV ? 1 : 0,
        workingSnapshot.baseWidth,
        workingSnapshot.baseHeight,
        workingSnapshot.baseImageUrl.length,
        JSON.stringify(workingSnapshot.adjustments),
        JSON.stringify(
          workingSnapshot.layers.map((l) =>
            l.kind === 'drawing'
              ? { id: l.id, v: l.visible, o: l.opacity, n: l.strokes.length, b: l.blendMode }
              : l
          )
        ),
      ].join('|');

      if (lastCompositeCacheRef.current?.signature === sig) {
        return lastCompositeCacheRef.current.result;
      }

      const comp = renderCleanCompositeCanvas();
      if (!comp) return null;
      const dataUrl = comp.toDataURL('image/png');
      const base64Part = dataUrl.split(',')[1] || '';
      const sizeBytes = Math.round((base64Part.length * 3) / 4);
      const result = {
        dataUrl,
        width: comp.width,
        height: comp.height,
        sizeBytes,
        signature: sig,
      };
      lastCompositeCacheRef.current = { signature: sig, result };
      return result;
    };

    onRegisterCompositeGetter(getter);
    return () => {
      onRegisterCompositeGetter(null);
    };
  }, [onRegisterCompositeGetter, workingSnapshot, historyIdx, activeImage]);

  const handleCopySelectionToLayer = () => {
    if (!selection || !workingSnapshot) return;
    const bounds = getSelectionBounds(selection, oriented.width, oriented.height);
    if (!bounds) return;
    const comp = renderCleanCompositeCanvas();
    if (!comp) return;

    const cut = document.createElement('canvas');
    cut.width = bounds.w;
    cut.height = bounds.h;
    const cctx = cut.getContext('2d');
    if (!cctx) return;

    cctx.save();
    cctx.translate(-bounds.x, -bounds.y);
    traceSelectionPath(cctx, selection);
    cctx.clip();
    cctx.drawImage(comp, 0, 0);
    cctx.restore();

    const dataUrl = cut.toDataURL('image/png');
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      overlayCacheRef.current.set(dataUrl, img);
      setImgVersion((v) => v + 1);
    };
    img.src = dataUrl;

    const id = `sel-${Date.now()}`;
    const next = cloneSnapshot(workingSnapshot);
    next.layers.push({
      id,
      name: t.editor.selection.layerName,
      kind: 'image',
      src: dataUrl,
      x: bounds.x,
      y: bounds.y,
      width: bounds.w,
      height: bounds.h,
      visible: true,
      opacity: 1,
      tagColor: '#38bdf8',
    });
    setSelectedLayerId(id);
    setSelection(null);
    setTool('select');
    setTab('layers');
    commitSnapshot(next);
  };

  const handleFillSelection = () => {
    if (!selection || !workingSnapshot) return;
    const bounds = getSelectionBounds(selection, oriented.width, oriented.height);
    if (!bounds) return;

    const cut = document.createElement('canvas');
    cut.width = bounds.w;
    cut.height = bounds.h;
    const cctx = cut.getContext('2d');
    if (!cctx) return;

    cctx.save();
    cctx.translate(-bounds.x, -bounds.y);
    traceSelectionPath(cctx, selection);
    cctx.fillStyle = strokeColor;
    cctx.globalAlpha = toolOpacity;
    cctx.fill();
    cctx.restore();

    const dataUrl = cut.toDataURL('image/png');
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      overlayCacheRef.current.set(dataUrl, img);
      setImgVersion((v) => v + 1);
    };
    img.src = dataUrl;

    const id = `paint-${Date.now()}`;
    const next = cloneSnapshot(workingSnapshot);
    next.layers.push({
      id,
      name: t.editor.selection.fill,
      kind: 'image',
      src: dataUrl,
      x: bounds.x,
      y: bounds.y,
      width: bounds.w,
      height: bounds.h,
      visible: true,
      opacity: 1,
      tagColor: strokeColor,
      blendMode: 'source-over',
    });
    setSelectedLayerId(id);
    commitSnapshot(next);
  };

  const handleEraseInsideSelection = () => {
    if (!selection || !workingSnapshot) return;
    const comp = renderCleanCompositeCanvas();
    if (!comp) return;
    const ctx = comp.getContext('2d');
    if (!ctx) return;

    ctx.save();
    traceSelectionPath(ctx, selection);
    ctx.clip();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, comp.width, comp.height);
    ctx.restore();

    const nextUrl = comp.toDataURL('image/png');
    const nextSnap = createInitialSnapshot(nextUrl, comp.width, comp.height);
    setSelectedLayerId(null);
    setSelection(null);
    commitSnapshot(nextSnap);
  };

  const canSmartDelete = Boolean(selectedLayerId || selection || canUndo);
  const smartDeleteLabel = selectedLayerId
    ? lang === 'fa'
      ? 'حذف لایه'
      : 'Delete layer'
    : selection
      ? lang === 'fa'
        ? 'حذف انتخاب'
        : 'Delete selection'
      : lang === 'fa'
        ? 'حذف دستور'
        : 'Delete';

  const handleSmartDelete = () => {
    if (selectedLayerId && workingSnapshot) {
      const next = cloneSnapshot(workingSnapshot);
      next.layers = next.layers.filter((l) => l.id !== selectedLayerId);
      setSelectedLayerId(null);
      commitSnapshot(next);
      return;
    }
    if (selection && workingSnapshot) {
      handleEraseInsideSelection();
      return;
    }
    if (canUndo) {
      handleUndo();
    }
  };
  handleSmartDeleteRef.current = handleSmartDelete;

  const handleCropToSelection = () => {
    if (!selection || !workingSnapshot) return;
    const bounds = getSelectionBounds(selection, oriented.width, oriented.height);
    if (!bounds) return;
    const comp = renderCleanCompositeCanvas();
    if (!comp) return;

    const out = document.createElement('canvas');
    out.width = bounds.w;
    out.height = bounds.h;
    const octx = out.getContext('2d');
    if (!octx) return;

    octx.save();
    octx.translate(-bounds.x, -bounds.y);
    traceSelectionPath(octx, selection);
    octx.clip();
    octx.drawImage(comp, 0, 0);
    octx.restore();

    const nextUrl = out.toDataURL('image/png');
    const nextSnap = createInitialSnapshot(nextUrl, out.width, out.height);
    setSelectedLayerId(null);
    setSelection(null);
    setTool('select');
    commitSnapshot(nextSnap);
    requestAnimationFrame(() => fitZoomToStage(out.width, out.height));
  };

  const handlePaintBucketAt = (pt: DrawPoint) => {
    if (!workingSnapshot) return;
    // If there is an active selection, fill strictly inside it
    if (selection) {
      handleFillSelection();
      return;
    }

    const comp = renderCleanCompositeCanvas();
    if (!comp) return;

    // High-resolution flood-fill (up to 1400px) with anti-aliased edge falloff & contiguous/global mode
    const maxDim = 1400;
    const ratio = Math.min(1, maxDim / Math.max(comp.width, comp.height));
    const w = Math.max(1, Math.round(comp.width * ratio));
    const h = Math.max(1, Math.round(comp.height * ratio));
    const sx = Math.max(0, Math.min(w - 1, Math.floor(pt.x * ratio)));
    const sy = Math.max(0, Math.min(h - 1, Math.floor(pt.y * ratio)));

    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = w;
    sampleCanvas.height = h;
    const sctx = sampleCanvas.getContext('2d');
    if (!sctx) return;
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(comp, 0, 0, w, h);

    const imgData = sctx.getImageData(0, 0, w, h);
    const data = imgData.data;
    const startIdx = (sy * w + sx) * 4;
    const sr = data[startIdx];
    const sg = data[startIdx + 1];
    const sb = data[startIdx + 2];
    const sa = data[startIdx + 3];

    const outCanvas = document.createElement('canvas');
    outCanvas.width = w;
    outCanvas.height = h;
    const octx = outCanvas.getContext('2d');
    if (!octx) return;
    const outImg = octx.createImageData(w, h);
    const outData = outImg.data;
    const [fr, fg, fb] = hexToRgb(strokeColor);
    const fa = Math.round(Math.max(0.05, Math.min(1, toolOpacity)) * 255);
    const tolDist = bucketTolerance * 2.15;
    const softBand = Math.max(8, tolDist * 0.22);
    const outerTol = tolDist + softBand;

    const colorDist = (idx4: number) => {
      const dr = data[idx4] - sr;
      const dg = data[idx4 + 1] - sg;
      const db = data[idx4 + 2] - sb;
      const da = data[idx4 + 3] - sa;
      return Math.sqrt(dr * dr + dg * dg + db * db + da * da);
    };

    if (bucketContiguous) {
      const visited = new Uint8Array(w * h);
      const queue = new Int32Array(w * h);
      let head = 0;
      let tail = 0;
      const startPos = sy * w + sx;
      visited[startPos] = 1;
      queue[tail++] = startPos;

      while (head < tail) {
        const pos = queue[head++];
        const i4 = pos * 4;
        const dist = colorDist(i4);
        const alphaWeight = dist <= tolDist ? 1 : Math.max(0, 1 - (dist - tolDist) / softBand);
        outData[i4] = fr;
        outData[i4 + 1] = fg;
        outData[i4 + 2] = fb;
        outData[i4 + 3] = Math.round(fa * alphaWeight);

        if (dist > tolDist) continue;

        const x = pos % w;
        const y = (pos - x) / w;
        const neighbors = [
          x > 0 ? pos - 1 : -1,
          x < w - 1 ? pos + 1 : -1,
          y > 0 ? pos - w : -1,
          y < h - 1 ? pos + w : -1,
        ];
        for (let n = 0; n < 4; n++) {
          const np = neighbors[n];
          if (np < 0 || visited[np]) continue;
          if (colorDist(np * 4) <= outerTol) {
            visited[np] = 1;
            queue[tail++] = np;
          }
        }
      }
    } else {
      const total = w * h;
      for (let pos = 0; pos < total; pos++) {
        const i4 = pos * 4;
        const dist = colorDist(i4);
        if (dist <= outerTol) {
          const alphaWeight = dist <= tolDist ? 1 : Math.max(0, 1 - (dist - tolDist) / softBand);
          outData[i4] = fr;
          outData[i4 + 1] = fg;
          outData[i4 + 2] = fb;
          outData[i4 + 3] = Math.round(fa * alphaWeight);
        }
      }
    }

    octx.putImageData(outImg, 0, 0);

    // Upscale cleanly to full oriented dimensions as a separate editable layer
    const full = document.createElement('canvas');
    full.width = comp.width;
    full.height = comp.height;
    const fctx = full.getContext('2d');
    if (!fctx) return;
    fctx.imageSmoothingEnabled = true;
    fctx.imageSmoothingQuality = 'high';
    fctx.drawImage(outCanvas, 0, 0, comp.width, comp.height);

    const dataUrl = full.toDataURL('image/png');
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      overlayCacheRef.current.set(dataUrl, img);
      setImgVersion((v) => v + 1);
    };
    img.src = dataUrl;

    const id = `bucket-${Date.now()}`;
    const next = cloneSnapshot(workingSnapshot);
    next.layers.push({
      id,
      name: t.editor.tools.bucket,
      kind: 'image',
      src: dataUrl,
      x: 0,
      y: 0,
      width: comp.width,
      height: comp.height,
      visible: true,
      opacity: 1,
      tagColor: strokeColor,
      blendMode: 'source-over',
    });
    setSelectedLayerId(id);
    commitSnapshot(next);
  };

  // Apply crop destructively to a flattened base image and push to Undo history
  const handleApplyCrop = () => {
    if (!workingSnapshot || !cropRect || !baseImgRef.current) return;
    if (cropRect.w < 16 || cropRect.h < 16) return;

    const fullCanvas = document.createElement('canvas');
    renderEditorComposite(
      fullCanvas,
      baseImgRef.current,
      workingSnapshot,
      overlayCacheRef.current,
      null,
      null,
      false,
      1
    );

    const outCanvas = document.createElement('canvas');
    outCanvas.width = Math.round(cropRect.w);
    outCanvas.height = Math.round(cropRect.h);
    const octx = outCanvas.getContext('2d');
    if (!octx) return;

    octx.drawImage(
      fullCanvas,
      cropRect.x,
      cropRect.y,
      cropRect.w,
      cropRect.h,
      0,
      0,
      outCanvas.width,
      outCanvas.height
    );

    const nextUrl = outCanvas.toDataURL('image/png');
    const nextSnap = createInitialSnapshot(nextUrl, outCanvas.width, outCanvas.height);
    setCropRect(null);
    setSelectedLayerId(null);
    setTool('select');
    commitSnapshot(nextSnap);
    requestAnimationFrame(() => fitZoomToStage(outCanvas.width, outCanvas.height));
  };

  const applyAspectToCrop = (preset: AspectPreset) => {
    setCropAspect(preset);
    if (!workingSnapshot) return;
    if (preset === 'free') return;
    const [arW, arH] = preset.split(':').map(Number);
    const ratio = arW / arH;
    let cw = oriented.width * 0.85;
    let ch = cw / ratio;
    if (ch > oriented.height * 0.85) {
      ch = oriented.height * 0.85;
      cw = ch * ratio;
    }
    setCropRect({
      x: Math.round((oriented.width - cw) / 2),
      y: Math.round((oriented.height - ch) / 2),
      w: Math.max(24, Math.round(cw)),
      h: Math.max(24, Math.round(ch)),
    });
  };

  const handleFlattenAll = () => {
    if (!workingSnapshot || !baseImgRef.current) return;
    const off = document.createElement('canvas');
    renderEditorComposite(
      off,
      baseImgRef.current,
      workingSnapshot,
      overlayCacheRef.current,
      null,
      null,
      false,
      1
    );
    const url = off.toDataURL('image/png');
    const next = createInitialSnapshot(url, off.width, off.height);
    setSelectedLayerId(null);
    commitSnapshot(next);
  };

  const handleAddImageLayer = async (file: File) => {
    if (!workingSnapshot) return;
    const loaded = await readFileAsDataUrl(file);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((res) => {
      img.onload = () => res();
      img.src = loaded.dataUrl;
    });
    overlayCacheRef.current.set(loaded.dataUrl, img);

    const maxW = oriented.width * 0.45;
    const scale = Math.min(1, maxW / loaded.width);
    const w = Math.max(40, Math.round(loaded.width * scale));
    const h = Math.max(40, Math.round(loaded.height * scale));
    const id = `img-${Date.now()}`;
    const next = cloneSnapshot(workingSnapshot);
    next.layers.push({
      id,
      name: file.name.slice(0, 18),
      kind: 'image',
      src: loaded.dataUrl,
      x: Math.round((oriented.width - w) / 2),
      y: Math.round((oriented.height - h) / 2),
      width: w,
      height: h,
      visible: true,
      opacity: 1,
      tagColor: '#38bdf8',
    });
    setSelectedLayerId(id);
    commitSnapshot(next);
    setTab('layers');
  };

  const handleAddFillLayer = () => {
    if (!workingSnapshot) return;
    const id = `fill-${Date.now()}`;
    const count = workingSnapshot.layers.filter((l) => l.kind === 'fill').length + 1;
    const next = cloneSnapshot(workingSnapshot);
    next.layers.push({
      id,
      name: `${t.editor.fillLayerName} ${count}`,
      kind: 'fill',
      color: strokeColor,
      visible: true,
      opacity: 0.45,
      tagColor: strokeColor,
      blendMode: 'source-over',
    });
    setSelectedLayerId(id);
    commitSnapshot(next);
    setTab('layers');
  };

  const handleAddDrawingLayer = () => {
    if (!workingSnapshot) return;
    const id = `draw-${Date.now()}`;
    const count = workingSnapshot.layers.filter((l) => l.kind === 'drawing').length + 1;
    const next = cloneSnapshot(workingSnapshot);
    next.layers.push({
      id,
      name: `${t.editor.drawLayerName} ${count}`,
      kind: 'drawing',
      strokes: [],
      visible: true,
      opacity: 1,
      tagColor: '#4ade80',
      blendMode: 'source-over',
    });
    setSelectedLayerId(id);
    commitSnapshot(next);
    setTool('brush');
    setTab('layers');
  };

  const updateAdjustmentLive = (key: keyof Adjustments, value: number) => {
    setWorkingSnapshot((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        adjustments: { ...prev.adjustments, [key]: value },
      };
    });
  };

  const applyPreset = (preset: 'natural' | 'warmFilm' | 'bw' | 'coolMatte') => {
    if (!workingSnapshot) return;
    const next = cloneSnapshot(workingSnapshot);
    if (preset === 'natural') {
      next.adjustments = { ...DEFAULT_ADJUSTMENTS };
    } else if (preset === 'warmFilm') {
      next.adjustments = {
        ...DEFAULT_ADJUSTMENTS,
        contrast: 12,
        exposure: 6,
        temperature: 22,
        saturation: -6,
        vignette: 20,
      };
    } else if (preset === 'bw') {
      next.adjustments = {
        ...DEFAULT_ADJUSTMENTS,
        grayscale: 100,
        contrast: 26,
        brightness: 4,
        sharpen: 18,
        vignette: 24,
      };
    } else if (preset === 'coolMatte') {
      next.adjustments = {
        ...DEFAULT_ADJUSTMENTS,
        contrast: -8,
        brightness: 8,
        saturation: -16,
        temperature: -20,
      };
    }
    commitSnapshot(next);
  };

  const renderExportBlob = useCallback(
    async (
      format: 'png' | 'jpeg' | 'webp',
      quality: number,
      scale: number,
      targetSize?: { width: number; height: number }
    ): Promise<Blob | null> => {
      if (!workingSnapshot || !baseImgRef.current) return null;
      const off = document.createElement('canvas');
      renderEditorComposite(
        off,
        baseImgRef.current,
        workingSnapshot,
        overlayCacheRef.current,
        null,
        null,
        false,
        targetSize ? 1 : scale
      );

      let outCanvas = off;
      if (
        targetSize &&
        targetSize.width > 0 &&
        targetSize.height > 0 &&
        (targetSize.width !== off.width || targetSize.height !== off.height)
      ) {
        const resized = document.createElement('canvas');
        resized.width = Math.max(1, Math.round(targetSize.width));
        resized.height = Math.max(1, Math.round(targetSize.height));
        const rctx = resized.getContext('2d');
        if (rctx) {
          rctx.imageSmoothingEnabled = true;
          rctx.imageSmoothingQuality = 'high';
          rctx.drawImage(off, 0, 0, resized.width, resized.height);
          outCanvas = resized;
        }
      }

      const mime =
        format === 'png' ? 'image/png' : format === 'webp' ? 'image/webp' : 'image/jpeg';
      return new Promise<Blob | null>((resolve) => {
        outCanvas.toBlob((blob) => resolve(blob), mime, format === 'png' ? undefined : quality);
      });
    },
    [workingSnapshot]
  );

  const handleSendTo = async (target: 'enhancer' | 'converter') => {
    if (!activeImage || !workingSnapshot || !baseImgRef.current) return;
    const blob = await renderExportBlob('png', 0.95, 1);
    if (!blob) return;
    const dataUrl = await new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.readAsDataURL(blob);
    });
    onSendImageToWorkspace(
      dataUrl,
      activeImage.name,
      'image/png',
      oriented.width,
      oriented.height,
      blob.size,
      target
    );
  };

  if (!activeImage || !workingSnapshot) {
    return (
      <div className="max-w-xl mx-auto px-4 py-24 text-center space-y-4">
        <div className="w-14 h-14 mx-auto rounded-xl bg-[#1a1d24] border border-[#2c313b] flex items-center justify-center text-[#f0a43b]">
          <Upload className="w-6 h-6" aria-hidden="true" />
        </div>
        <h2 className="text-xl font-semibold text-[#f3f4f6]">{t.editor.noImageTitle}</h2>
        <p className="text-sm text-[#9ca3af] leading-relaxed">
          {lang === 'fa'
            ? 'برای آپلود و باز کردن عکس یا ساخت فایل جدید، فقط از منوی «فایل‌ها» در نوار بالای برنامه استفاده کنید (Ctrl+O / Ctrl+Alt+N).'
            : 'Upload, open an image, or create a new canvas exclusively from the Files menu in the top bar (Ctrl+O / Ctrl+Alt+N).'}
        </p>
        {onGuideToFileMenu && (
          <div className="pt-2">
            <FileMenuGuideButton lang={lang} onGuideToFileMenu={onGuideToFileMenu} />
          </div>
        )}
      </div>
    );
  }

  const toolsList: { id: ToolId; label: string; icon: typeof MousePointer2 }[] = [
    { id: 'select', label: t.editor.tools.select, icon: MousePointer2 },
    { id: 'marquee', label: t.editor.tools.marquee, icon: BoxSelect },
    { id: 'ellipseSelect', label: t.editor.tools.ellipseSelect, icon: CircleDashed },
    { id: 'lasso', label: t.editor.tools.lasso, icon: Lasso },
    { id: 'pan', label: t.editor.tools.pan, icon: Hand },
    { id: 'crop', label: t.editor.tools.crop, icon: Crop },
    { id: 'brush', label: t.editor.tools.brush, icon: Brush },
    { id: 'bucket', label: t.editor.tools.bucket, icon: PaintBucket },
    { id: 'eraser', label: t.editor.tools.eraser, icon: Eraser },
    { id: 'eyedropper', label: t.editor.tools.eyedropper, icon: Pipette },
    { id: 'rect', label: t.editor.tools.rect, icon: Square },
    { id: 'ellipse', label: t.editor.tools.ellipse, icon: Circle },
    { id: 'line', label: t.editor.tools.line, icon: Minus },
    { id: 'arrow', label: t.editor.tools.arrow, icon: MoveUpRight },
    { id: 'text', label: t.editor.tools.text, icon: Type },
  ];

  const sliderConfigs: {
    key: keyof Adjustments;
    label: string;
    min: number;
    max: number;
  }[] = [
    { key: 'brightness', label: t.editor.adjustments.brightness, min: -60, max: 60 },
    { key: 'contrast', label: t.editor.adjustments.contrast, min: -60, max: 80 },
    { key: 'exposure', label: t.editor.adjustments.exposure, min: -50, max: 50 },
    { key: 'saturation', label: t.editor.adjustments.saturation, min: -100, max: 100 },
    { key: 'temperature', label: t.editor.adjustments.temperature, min: -80, max: 80 },
    { key: 'sharpen', label: t.editor.adjustments.sharpen, min: 0, max: 80 },
    { key: 'blur', label: t.editor.adjustments.blur, min: 0, max: 16 },
    { key: 'grayscale', label: t.editor.adjustments.grayscale, min: 0, max: 100 },
    { key: 'sepia', label: t.editor.adjustments.sepia, min: 0, max: 100 },
    { key: 'vignette', label: t.editor.adjustments.vignette, min: 0, max: 100 },
  ];

  const selectedLayer = workingSnapshot.layers.find((l) => l.id === selectedLayerId) || null;
  const showToolBarControls =
    tool === 'brush' ||
    tool === 'bucket' ||
    tool === 'eraser' ||
    tool === 'eyedropper' ||
    tool === 'rect' ||
    tool === 'ellipse' ||
    tool === 'line' ||
    tool === 'arrow' ||
    tool === 'text';

  const hasValidSelection =
    selection !== null && getSelectionBounds(selection, oriented.width, oriented.height) !== null;

  return (
    <div
      className={`flex flex-col bg-[#121316] overflow-hidden ${
        compact ? 'h-full min-h-[540px]' : 'h-[calc(100vh-4rem)] pb-14 md:pb-0'
      }`}
    >
      <input
        ref={addLayerInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void handleAddImageLayer(file);
            e.target.value = '';
          }
        }}
      />
      {/* Editor Secondary Toolbar */}
      <div className="min-h-12 px-3 md:px-4 py-1.5 bg-[#16181d] border-b border-[#252830] flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-medium text-[#d1d5db] truncate max-w-[160px]" dir="ltr">
            {activeImage.name}
          </span>
          <span className="text-[#4b5563]" aria-hidden="true">
            ·
          </span>
          <span className="text-[11px] font-mono tabular-nums text-[#9ca3af] whitespace-nowrap">
            {oriented.width} × {oriented.height}
          </span>
        </div>

        {/* Center Undo/Redo & Zoom */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!canUndo}
            onClick={handleUndo}
            title={`${t.editor.undo} (Ctrl+Z)`}
            aria-label={t.editor.undo}
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded text-xs text-[#d1d5db] hover:bg-[#22262e] disabled:opacity-35 cursor-pointer whitespace-nowrap"
          >
            <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden md:inline">{t.editor.undo}</span>
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={handleRedo}
            title={`${t.editor.redo} (Ctrl+Shift+Z)`}
            aria-label={t.editor.redo}
            className="p-1.5 rounded text-[#d1d5db] hover:bg-[#22262e] disabled:opacity-35 cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={!canSmartDelete}
            onClick={handleSmartDelete}
            title={`${smartDeleteLabel} (Delete)`}
            aria-label={smartDeleteLabel}
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded text-xs text-[#fca5a5] hover:bg-[#dc2626]/20 hover:text-[#fecaca] disabled:opacity-35 cursor-pointer whitespace-nowrap transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden md:inline">{smartDeleteLabel}</span>
          </button>
          <span className="w-px h-4 bg-[#2c313b] mx-1" aria-hidden="true" />
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.15, Number((z - 0.15).toFixed(2))))}
            title={`${t.editor.zoomOut} (-)`}
            aria-label={t.editor.zoomOut}
            className="p-1.5 rounded text-[#d1d5db] hover:bg-[#22262e] cursor-pointer"
          >
            <ZoomOut className="w-4 h-4" aria-hidden="true" />
          </button>
          <span className="w-11 text-center text-[11px] font-mono tabular-nums text-[#d1d5db]">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(3, Number((z + 0.15).toFixed(2))))}
            title={`${t.editor.zoomIn} (+)`}
            aria-label={t.editor.zoomIn}
            className="p-1.5 rounded text-[#d1d5db] hover:bg-[#22262e] cursor-pointer"
          >
            <ZoomIn className="w-4 h-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => fitZoomToStage(oriented.width, oriented.height)}
            title={`${t.editor.fit} (0)`}
            aria-label={t.editor.fit}
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded text-xs text-[#d1d5db] hover:bg-[#22262e] cursor-pointer whitespace-nowrap"
          >
            <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t.editor.fit}</span>
          </button>
          <button
            type="button"
            onClick={() => setTool((cur) => (cur === 'pan' ? 'select' : 'pan'))}
            title={t.editor.tools.pan}
            aria-label={t.editor.tools.pan}
            className={`inline-flex items-center gap-1 px-2 py-1.5 rounded text-xs cursor-pointer transition-colors whitespace-nowrap ${
              tool === 'pan' || spaceHeld
                ? 'bg-[#f0a43b]/20 text-[#f0a43b]'
                : 'text-[#d1d5db] hover:bg-[#22262e]'
            }`}
          >
            <Hand className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{lang === 'fa' ? 'جابه‌جایی' : 'Pan'}</span>
          </button>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleSendTo('enhancer')}
            title={t.editor.sendToEnhancer}
            className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-[#d1d5db] hover:text-[#f3f4f6] bg-[#1c1f26] border border-[#2c313b] rounded cursor-pointer whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#f0a43b]" aria-hidden="true" />
            <span>{t.nav.enhancer}</span>
          </button>
          <button
            type="button"
            onClick={() => handleSendTo('converter')}
            title={t.editor.sendToConverter}
            className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-[#d1d5db] hover:text-[#f3f4f6] bg-[#1c1f26] border border-[#2c313b] rounded cursor-pointer whitespace-nowrap"
          >
            <ArrowLeftRight className="w-3.5 h-3.5 text-[#f0a43b]" aria-hidden="true" />
            <span>{t.nav.converter}</span>
          </button>
        </div>
      </div>

      {/* Main 3-column Studio Body */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        {/* Left/Top Tool Rail */}
        <aside className="lg:w-14 bg-[#16181d] border-b lg:border-b-0 lg:border-e border-[#252830] flex lg:flex-col items-center gap-1 p-1.5 overflow-x-auto lg:overflow-y-auto shrink-0">
          {toolsList.map((item) => {
            const Icon = item.icon;
            const active = tool === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTool(item.id)}
                title={item.label}
                aria-label={item.label}
                className={`w-10 h-10 shrink-0 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#f0a43b] text-[#121316]'
                    : 'text-[#9ca3af] hover:bg-[#22262e] hover:text-[#f3f4f6]'
                }`}
              >
                <Icon className="w-4 h-4" aria-hidden="true" />
              </button>
            );
          })}
        </aside>

        {/* Center Canvas Stage */}
        <div
          ref={stageRef}
          className="flex-1 relative bg-[#0d0e11] overflow-hidden flex items-center justify-center min-h-[300px]"
        >
          {/* Floating Selection Action Bar (Photoshop-style Marquee / Lasso) */}
          {hasValidSelection && tool !== 'crop' && (
            <div className="absolute top-3 z-20 max-w-[96%] flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#181b21]/95 border border-[#f0a43b]/60 shadow-xl overflow-x-auto text-xs">
              <button
                type="button"
                onClick={handleCopySelectionToLayer}
                title="Ctrl+J"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#f0a43b] hover:bg-[#f5b357] text-[#121316] font-semibold cursor-pointer whitespace-nowrap"
              >
                <LayersIcon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t.editor.selection.copyToLayer}</span>
              </button>
              <button
                type="button"
                onClick={handleFillSelection}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#22262e] hover:bg-[#2c313b] text-[#f3f4f6] cursor-pointer whitespace-nowrap"
              >
                <PaintBucket className="w-3.5 h-3.5 text-[#f0a43b]" aria-hidden="true" />
                <span>{t.editor.selection.fill}</span>
              </button>
              <button
                type="button"
                onClick={handleEraseInsideSelection}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#22262e] hover:bg-[#2c313b] text-[#f3f4f6] cursor-pointer whitespace-nowrap"
              >
                <Scissors className="w-3.5 h-3.5 text-[#f87171]" aria-hidden="true" />
                <span>{t.editor.selection.erase}</span>
              </button>
              <button
                type="button"
                onClick={handleCropToSelection}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#22262e] hover:bg-[#2c313b] text-[#f3f4f6] cursor-pointer whitespace-nowrap"
              >
                <CropIcon className="w-3.5 h-3.5 text-[#38bdf8]" aria-hidden="true" />
                <span>{t.editor.selection.crop}</span>
              </button>
              <button
                type="button"
                onClick={() => setSelection(null)}
                title="Esc / Ctrl+D"
                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[#9ca3af] hover:text-[#f3f4f6] cursor-pointer whitespace-nowrap"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t.editor.selection.clear}</span>
              </button>
            </div>
          )}

          {/* Subtle hint + Select All button for selection tools */}
          {!hasValidSelection &&
            (tool === 'marquee' || tool === 'ellipseSelect' || tool === 'lasso') && (
              <div className="absolute top-3 z-20 flex items-center gap-2.5 px-3 py-1.5 rounded-lg bg-[#181b21]/92 border border-[#2c313b] text-[11px] text-[#d1d5db]">
                <span className="pointer-events-none">
                  {tool === 'marquee'
                    ? t.editor.selection.hintMarquee
                    : tool === 'ellipseSelect'
                      ? t.editor.selection.hintEllipse
                      : t.editor.selection.hintLasso}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSelection({
                      kind: 'rect',
                      x: 0,
                      y: 0,
                      w: oriented.width,
                      h: oriented.height,
                    })
                  }
                  className="px-2 py-0.5 rounded bg-[#22262e] hover:bg-[#2c313b] text-[#f0a43b] font-medium cursor-pointer whitespace-nowrap"
                >
                  {t.editor.selection.selectAll}
                </button>
              </div>
            )}

          {/* Floating contextual Crop Apply / Cancel bar */}
          {tool === 'crop' && cropRect && (
            <div className="absolute top-3 z-20 flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#181b21]/95 border border-[#2c313b]">
              <span className="text-[11px] font-mono tabular-nums text-[#d1d5db]">
                {cropRect.w} × {cropRect.h}
              </span>
              <button
                type="button"
                onClick={handleApplyCrop}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#121316] bg-[#f0a43b] hover:bg-[#f5b357] rounded cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t.editor.applyCrop}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCropRect(null);
                  setTool('select');
                }}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs text-[#9ca3af] hover:text-[#f3f4f6] rounded cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t.actions.cancel}</span>
              </button>
            </div>
          )}

          {/* Contextual Tool Settings Bar (Brush / Bucket / Shapes / Text) */}
          {showToolBarControls && (
            <div className="absolute bottom-3 sm:bottom-8 z-20 max-w-[96%] flex items-center gap-2.5 px-3 py-2 rounded-lg bg-[#181b21]/95 border border-[#2c313b] overflow-x-auto text-xs">
              {tool !== 'eraser' && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <div className="hidden sm:flex items-center gap-1">
                    {PAINT_SWATCHES.map((sw) => (
                      <button
                        key={sw}
                        type="button"
                        aria-label={sw}
                        onClick={() => setStrokeColor(sw)}
                        className={`w-4 h-4 rounded-full border cursor-pointer transition-transform ${
                          strokeColor.toLowerCase() === sw
                            ? 'border-white scale-115 ring-1 ring-[#f0a43b]'
                            : 'border-white/25 hover:scale-110'
                        }`}
                        style={{ backgroundColor: sw }}
                      />
                    ))}
                  </div>
                  <input
                    type="color"
                    value={strokeColor}
                    onChange={(e) => setStrokeColor(e.target.value)}
                    aria-label={t.editor.color}
                    className="w-6 h-6 rounded border border-[#2c313b] bg-transparent cursor-pointer shrink-0"
                  />
                </div>
              )}

              {tool === 'brush' && (
                <>
                  <div className="flex items-center gap-1 shrink-0 p-0.5 rounded bg-[#121316] border border-[#252830]">
                    {(['solid', 'soft', 'highlighter'] as BrushStyle[]).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setBrushStyle(st)}
                        className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer whitespace-nowrap transition-colors ${
                          brushStyle === st
                            ? 'bg-[#f0a43b] text-[#121316]'
                            : 'text-[#9ca3af] hover:text-[#f3f4f6]'
                        }`}
                      >
                        {t.editor.brushStyles[st]}
                      </button>
                    ))}
                  </div>
                </>
              )}

              {(tool === 'brush' || tool === 'eraser') && (
                <label className="flex items-center gap-2 shrink-0 text-[#9ca3af]">
                  <span>{lang === 'fa' ? 'سختی لبه' : 'Hardness'}</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={brushHardness}
                    onChange={(e) => setBrushHardness(Number(e.target.value))}
                    className="w-16 studio-slider"
                  />
                  <span className="font-mono tabular-nums text-[#f3f4f6] w-8">
                    {brushHardness}%
                  </span>
                </label>
              )}

              {tool === 'eyedropper' && (
                <div className="flex items-center gap-2 shrink-0 text-[#d1d5db]">
                  <span
                    className="w-4 h-4 rounded border border-white/40 shrink-0"
                    style={{ backgroundColor: sampledHex || strokeColor }}
                  />
                  <span className="font-mono text-[11px]" dir="ltr">
                    {(sampledHex || strokeColor).toUpperCase()}
                  </span>
                </div>
              )}

              {tool === 'bucket' && (
                <>
                  <label className="flex items-center gap-2 shrink-0 text-[#9ca3af]">
                    <span>{t.editor.selection.tolerance}</span>
                    <input
                      type="range"
                      min={2}
                      max={100}
                      value={bucketTolerance}
                      onChange={(e) => setBucketTolerance(Number(e.target.value))}
                      className="w-18 studio-slider"
                    />
                    <span className="font-mono tabular-nums text-[#f3f4f6] w-6">
                      {bucketTolerance}
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setBucketContiguous((v) => !v)}
                    className={`px-2 py-0.5 rounded text-[11px] border cursor-pointer whitespace-nowrap ${
                      bucketContiguous
                        ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                        : 'border-[#2c313b] text-[#9ca3af] hover:text-[#f3f4f6]'
                    }`}
                  >
                    {lang === 'fa'
                      ? bucketContiguous
                        ? 'پیوسته'
                        : 'کل تصویر'
                      : bucketContiguous
                        ? 'Contiguous'
                        : 'All Match'}
                  </button>
                </>
              )}

              {(tool === 'rect' || tool === 'ellipse') && (
                <>
                  <label className="flex items-center gap-1.5 shrink-0 text-[#9ca3af] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={shapeFilled}
                      onChange={(e) => setShapeFilled(e.target.checked)}
                      className="accent-[#f0a43b]"
                    />
                    <span>{t.editor.filled}</span>
                  </label>
                  {shapeFilled && (
                    <input
                      type="color"
                      value={fillColor}
                      onChange={(e) => setFillColor(e.target.value)}
                      aria-label={t.editor.fillColor}
                      className="w-6 h-6 rounded border border-[#2c313b] bg-transparent cursor-pointer"
                    />
                  )}
                </>
              )}

              {tool === 'text' ? (
                <>
                  <input
                    type="text"
                    value={textDraft}
                    onChange={(e) => setTextDraft(e.target.value)}
                    placeholder={t.editor.textPlaceholder}
                    className="px-2 py-1 rounded bg-[#121316] border border-[#2c313b] text-[#f3f4f6] text-xs w-36"
                  />
                  <label className="flex items-center gap-1.5 shrink-0 text-[#9ca3af]">
                    <span>{t.editor.fontSize}</span>
                    <input
                      type="number"
                      min={14}
                      max={180}
                      value={textSize}
                      onChange={(e) => setTextSize(Math.max(14, Number(e.target.value) || 40))}
                      className="w-14 px-1.5 py-1 rounded bg-[#121316] border border-[#2c313b] text-[#f3f4f6] font-mono tabular-nums"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => setTextBold((b) => !b)}
                    className={`px-2 py-1 rounded text-xs font-bold border cursor-pointer ${
                      textBold
                        ? 'bg-[#f0a43b]/20 border-[#f0a43b] text-[#f0a43b]'
                        : 'border-[#2c313b] text-[#9ca3af]'
                    }`}
                  >
                    B
                  </button>
                </>
              ) : (
                tool !== 'bucket' && (
                  <label className="flex items-center gap-2 shrink-0 text-[#9ca3af]">
                    <span>{t.editor.strokeSize}</span>
                    <input
                      type="range"
                      min={1}
                      max={120}
                      value={strokeSize}
                      onChange={(e) => setStrokeSize(Number(e.target.value))}
                      className="w-18 studio-slider"
                    />
                    <span className="font-mono tabular-nums text-[#f3f4f6] w-7">{strokeSize}</span>
                  </label>
                )
              )}

              <label className="flex items-center gap-2 shrink-0 text-[#9ca3af]">
                <span>{t.editor.opacity}</span>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={toolOpacity}
                  onChange={(e) => setToolOpacity(Number(e.target.value))}
                  className="w-16 studio-slider"
                />
                <span className="font-mono tabular-nums text-[#f3f4f6] w-8">
                  {Math.round(toolOpacity * 100)}%
                </span>
              </label>
            </div>
          )}

          {/* Transformed Canvas Wrapper */}
          <div
            ref={imageWrapRef}
            className="relative checker-bg shadow-2xl touch-none"
            style={{
              width: oriented.width * zoom,
              height: oriented.height * zoom,
              transform: `translate(${pan.x}px, ${pan.y}px)`,
            }}
          >
            <canvas
              ref={canvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onPointerLeave={() => setCursorPos(null)}
              className={`w-full h-full block ${
                tool === 'pan' || spaceHeld
                  ? 'cursor-grab active:cursor-grabbing'
                  : tool === 'brush' || tool === 'eraser'
                    ? 'cursor-none'
                    : tool === 'crop' ||
                        tool === 'marquee' ||
                        tool === 'ellipseSelect' ||
                        tool === 'lasso' ||
                        tool === 'bucket' ||
                        tool === 'eyedropper'
                      ? 'cursor-crosshair'
                      : tool === 'text'
                        ? 'cursor-text'
                        : 'cursor-default'
              }`}
            />

            {/* Exact-Size Dual-Contrast Live Brush / Eraser Preview Ring */}
            {cursorPos && (tool === 'brush' || tool === 'eraser') && !spaceHeld && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute rounded-full"
                style={{
                  left: cursorPos.x * zoom,
                  top: cursorPos.y * zoom,
                  width: Math.max(4, strokeSize * Math.max(1, oriented.width / 800) * zoom),
                  height: Math.max(4, strokeSize * Math.max(1, oriented.width / 800) * zoom),
                  transform: 'translate(-50%, -50%)',
                  border:
                    tool === 'eraser'
                      ? '1.5px solid #f87171'
                      : `1.5px solid ${strokeColor}`,
                  boxShadow:
                    '0 0 0 1px rgba(0,0,0,0.85), inset 0 0 0 1px rgba(255,255,255,0.75)',
                }}
              />
            )}

            {/* Photoshop-style Marching Ants Selection Overlay */}
            {selection && tool !== 'crop' && oriented.width > 0 && oriented.height > 0 && (
              <svg
                viewBox={`0 0 ${oriented.width} ${oriented.height}`}
                className="pointer-events-none absolute inset-0 w-full h-full"
                preserveAspectRatio="none"
              >
                {selection.kind === 'rect' ? (
                  <>
                    <rect
                      x={selection.x}
                      y={selection.y}
                      width={selection.w}
                      height={selection.h}
                      fill="rgba(240,164,59,0.08)"
                      stroke="#000000"
                      strokeWidth={1.6 / Math.max(0.15, zoom)}
                    />
                    <rect
                      x={selection.x}
                      y={selection.y}
                      width={selection.w}
                      height={selection.h}
                      fill="none"
                      stroke="#ffffff"
                      strokeWidth={1.6 / Math.max(0.15, zoom)}
                      strokeDasharray={`${5 / Math.max(0.15, zoom)} ${5 / Math.max(0.15, zoom)}`}
                      className="marching-ants"
                    />
                  </>
                ) : selection.kind === 'ellipse' ? (
                  <>
                    <ellipse
                      cx={selection.x + selection.w / 2}
                      cy={selection.y + selection.h / 2}
                      rx={Math.max(1, selection.w / 2)}
                      ry={Math.max(1, selection.h / 2)}
                      fill="rgba(240,164,59,0.08)"
                      stroke="#000000"
                      strokeWidth={1.6 / Math.max(0.15, zoom)}
                    />
                    <ellipse
                      cx={selection.x + selection.w / 2}
                      cy={selection.y + selection.h / 2}
                      rx={Math.max(1, selection.w / 2)}
                      ry={Math.max(1, selection.h / 2)}
                      fill="none"
                      stroke="#ffffff"
                      strokeWidth={1.6 / Math.max(0.15, zoom)}
                      strokeDasharray={`${5 / Math.max(0.15, zoom)} ${5 / Math.max(0.15, zoom)}`}
                      className="marching-ants"
                    />
                  </>
                ) : (
                  selection.points.length >= 2 && (
                    <>
                      <polygon
                        points={selection.points.map((p) => `${p.x},${p.y}`).join(' ')}
                        fill="rgba(240,164,59,0.08)"
                        stroke="#000000"
                        strokeWidth={1.6 / Math.max(0.15, zoom)}
                      />
                      <polygon
                        points={selection.points.map((p) => `${p.x},${p.y}`).join(' ')}
                        fill="none"
                        stroke="#ffffff"
                        strokeWidth={1.6 / Math.max(0.15, zoom)}
                        strokeDasharray={`${5 / Math.max(0.15, zoom)} ${5 / Math.max(0.15, zoom)}`}
                        className="marching-ants"
                      />
                    </>
                  )
                )}
              </svg>
            )}

            {/* Visual Resizable 8-Handle Crop Overlay */}
            {tool === 'crop' && cropRect && (
              <div
                className="pointer-events-none absolute inset-0"
                style={{ overflow: 'hidden' }}
              >
                <div
                  className="absolute border-2 border-[#f0a43b]"
                  style={{
                    left: cropRect.x * zoom,
                    top: cropRect.y * zoom,
                    width: cropRect.w * zoom,
                    height: cropRect.h * zoom,
                    boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.58)',
                  }}
                >
                  {/* Rule-of-thirds grid lines */}
                  <div className="absolute inset-y-0 left-1/3 w-px bg-white/30" />
                  <div className="absolute inset-y-0 left-2/3 w-px bg-white/30" />
                  <div className="absolute inset-x-0 top-1/3 h-px bg-white/30" />
                  <div className="absolute inset-x-0 top-2/3 h-px bg-white/30" />
                  {/* Crisp 8-point crop resize handles */}
                  <div className="absolute -top-1.5 -left-1.5 w-3 h-3 bg-white border-2 border-[#f0a43b] rounded-[2px]" />
                  <div className="absolute -top-1.5 -right-1.5 w-3 h-3 bg-white border-2 border-[#f0a43b] rounded-[2px]" />
                  <div className="absolute -bottom-1.5 -left-1.5 w-3 h-3 bg-white border-2 border-[#f0a43b] rounded-[2px]" />
                  <div className="absolute -bottom-1.5 -right-1.5 w-3 h-3 bg-white border-2 border-[#f0a43b] rounded-[2px]" />
                  <div className="absolute -top-1 left-1/2 -translate-x-1/2 w-5 h-2 bg-[#f0a43b] rounded-sm" />
                  <div className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-5 h-2 bg-[#f0a43b] rounded-sm" />
                  <div className="absolute top-1/2 -left-1 -translate-y-1/2 w-2 h-5 bg-[#f0a43b] rounded-sm" />
                  <div className="absolute top-1/2 -right-1 -translate-y-1/2 w-2 h-5 bg-[#f0a43b] rounded-sm" />
                  {/* Exact crop pixel readout */}
                  <div
                    dir="ltr"
                    className="absolute -top-7 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded bg-[#121316]/90 border border-[#f0a43b]/70 text-[10px] font-mono text-[#f8fafc] whitespace-nowrap"
                  >
                    {Math.round(cropRect.w)} × {Math.round(cropRect.h)} px
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Slim Photoshop-Style Live Coordinate & Status Strip */}
          <div
            dir="ltr"
            className="hidden sm:flex absolute bottom-0 left-0 right-0 h-6 px-3 bg-[#14171d]/92 border-t border-[#252830] items-center justify-between text-[10px] font-mono text-[#9ca3af] z-10 pointer-events-auto"
          >
            <div className="flex items-center gap-3">
              <span>
                {oriented.width} × {oriented.height} px
              </span>
              {cursorPos && (
                <span className="text-[#d1d5db]">
                  X: {cursorPos.x} · Y: {cursorPos.y}
                </span>
              )}
              {hasValidSelection && selection && (() => {
                const sb = getSelectionBounds(selection, oriented.width, oriented.height);
                return sb ? (
                  <span className="text-[#f0a43b]">
                    Sel: {sb.w} × {sb.h} px
                  </span>
                ) : null;
              })()}
              {sampledHex && (
                <span className="inline-flex items-center gap-1 text-[#d1d5db]">
                  <span
                    className="w-2.5 h-2.5 rounded-sm border border-white/40"
                    style={{ backgroundColor: sampledHex }}
                  />
                  {sampledHex.toUpperCase()}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => fitZoomToStage(oriented.width, oriented.height)}
                className="hover:text-[#f0a43b] cursor-pointer"
              >
                Fit
              </button>
              <button
                type="button"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                className="hover:text-[#f0a43b] cursor-pointer"
              >
                100%
              </button>
              <button
                type="button"
                onClick={() => setZoom(2)}
                className="hover:text-[#f0a43b] cursor-pointer"
              >
                200%
              </button>
              <span className="text-[#f3f4f6] w-10 text-right">
                {Math.round(zoom * 100)}%
              </span>
            </div>
          </div>
        </div>

        {/* Right Inspector Panel */}
        <aside
          className={`bg-[#16181d] border-t border-[#252830] flex flex-col shrink-0 overflow-hidden ${
            compact
              ? 'w-full lg:w-[230px] lg:border-t-0 lg:border-s max-h-[38vh] lg:max-h-none'
              : 'lg:w-[300px] lg:border-t-0 lg:border-s max-h-[42vh] lg:max-h-none'
          }`}
        >
          {/* Segmented Tabs */}
          <div className="grid grid-cols-3 p-1.5 gap-1 border-b border-[#252830]">
            {(['adjust', 'layers', 'transform'] as const).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`py-2 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                  tab === id
                    ? 'bg-[#252932] text-[#f3f4f6]'
                    : 'text-[#9ca3af] hover:text-[#f3f4f6]'
                }`}
              >
                {id === 'layers' && workingSnapshot.layers.length > 0
                  ? `${t.editor.tabs[id]} (${workingSnapshot.layers.length})`
                  : t.editor.tabs[id]}
              </button>
            ))}
          </div>

          {/* Tab Body */}
          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            {tab === 'adjust' && (
              <>
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#d1d5db]">
                      {t.editor.presetsTitle}
                    </span>
                    <button
                      type="button"
                      onClick={() => applyPreset('natural')}
                      className="text-[11px] text-[#f0a43b] hover:text-[#f5b357] cursor-pointer"
                    >
                      {t.actions.reset}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {(['natural', 'warmFilm', 'bw', 'coolMatte'] as const).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => applyPreset(preset)}
                        className="py-1.5 px-2.5 text-xs text-[#d1d5db] bg-[#1c1f26] hover:bg-[#252932] border border-[#2c313b] rounded transition-colors cursor-pointer truncate"
                      >
                        {t.editor.presets[preset]}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-4 pt-2 border-t border-[#252830]">
                  {sliderConfigs.map((cfg) => (
                    <div key={cfg.key} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[#c5cad3]">{cfg.label}</span>
                        <span className="font-mono tabular-nums text-[#9ca3af]">
                          {workingSnapshot.adjustments[cfg.key]}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={cfg.min}
                        max={cfg.max}
                        value={workingSnapshot.adjustments[cfg.key]}
                        onChange={(e) => updateAdjustmentLive(cfg.key, Number(e.target.value))}
                        onPointerUp={() => commitSnapshot(workingSnapshot)}
                        onKeyUp={() => commitSnapshot(workingSnapshot)}
                        className="w-full studio-slider"
                      />
                    </div>
                  ))}
                </div>
              </>
            )}

            {tab === 'layers' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-2">
                  <button
                    type="button"
                    onClick={() => setTool('text')}
                    className="flex items-center justify-center gap-1.5 py-2 px-2 text-xs text-[#d1d5db] bg-[#1c1f26] hover:bg-[#252932] border border-[#2c313b] rounded cursor-pointer"
                  >
                    <Type className="w-3.5 h-3.5 text-[#f0a43b]" aria-hidden="true" />
                    <span className="truncate">{t.editor.addText}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleAddFillLayer}
                    className="flex items-center justify-center gap-1.5 py-2 px-2 text-xs text-[#d1d5db] bg-[#1c1f26] hover:bg-[#252932] border border-[#2c313b] rounded cursor-pointer"
                  >
                    <Palette className="w-3.5 h-3.5 text-[#f0a43b]" aria-hidden="true" />
                    <span className="truncate">{t.editor.addFillLayer}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleAddDrawingLayer}
                    className="flex items-center justify-center gap-1.5 py-2 px-2 text-xs text-[#d1d5db] bg-[#1c1f26] hover:bg-[#252932] border border-[#2c313b] rounded cursor-pointer"
                  >
                    <PenTool className="w-3.5 h-3.5 text-[#f0a43b]" aria-hidden="true" />
                    <span className="truncate">{t.editor.addDrawingLayer}</span>
                  </button>
                </div>

                {/* Layers list (topmost first) */}
                <div className="space-y-2">
                  {[...workingSnapshot.layers].reverse().map((layer, revIdx) => {
                    const actualIdx = workingSnapshot.layers.length - 1 - revIdx;
                    const selected = selectedLayerId === layer.id;
                    const tag = layer.tagColor || '#4b5563';
                    return (
                      <div
                        key={layer.id}
                        onClick={() => setSelectedLayerId(layer.id)}
                        style={{
                          borderColor: selected ? tag : undefined,
                          backgroundColor: selected ? `${tag}14` : undefined,
                        }}
                        className={`p-2.5 rounded-md border transition-colors cursor-pointer space-y-2.5 ${
                          selected
                            ? 'bg-[#22262e]'
                            : 'bg-[#1c1f26] border-[#252830] hover:border-[#3c424f]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const next = cloneSnapshot(workingSnapshot);
                                const target = next.layers.find((l) => l.id === layer.id);
                                if (target) target.visible = !target.visible;
                                commitSnapshot(next);
                              }}
                              className="text-[#9ca3af] hover:text-[#f3f4f6] cursor-pointer shrink-0"
                              aria-label="Toggle visibility"
                            >
                              {layer.visible ? (
                                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                              ) : (
                                <EyeOff className="w-3.5 h-3.5 opacity-50" aria-hidden="true" />
                              )}
                            </button>
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/20"
                              style={{ backgroundColor: tag }}
                              aria-hidden="true"
                            />
                            {selected ? (
                              <input
                                type="text"
                                value={layer.name}
                                aria-label={t.editor.renameLayer}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setWorkingSnapshot((prev) => {
                                    if (!prev) return prev;
                                    const next = cloneSnapshot(prev);
                                    const tgt = next.layers.find((l) => l.id === layer.id);
                                    if (tgt) tgt.name = val;
                                    return next;
                                  });
                                }}
                                onBlur={() => commitSnapshot(workingSnapshot)}
                                className="min-w-0 flex-1 bg-[#121316]/80 border border-[#2c313b] rounded px-1.5 py-0.5 text-xs font-medium text-[#f3f4f6]"
                              />
                            ) : (
                              <span className="text-xs font-medium text-[#f3f4f6] truncate">
                                {layer.name}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              disabled={actualIdx === workingSnapshot.layers.length - 1}
                              onClick={(e) => {
                                e.stopPropagation();
                                const next = cloneSnapshot(workingSnapshot);
                                [next.layers[actualIdx], next.layers[actualIdx + 1]] = [
                                  next.layers[actualIdx + 1],
                                  next.layers[actualIdx],
                                ];
                                commitSnapshot(next);
                              }}
                              className="p-1 text-[#9ca3af] hover:text-[#f3f4f6] disabled:opacity-30 cursor-pointer"
                              aria-label="Move up"
                            >
                              <ArrowUp className="w-3 h-3" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              disabled={actualIdx === 0}
                              onClick={(e) => {
                                e.stopPropagation();
                                const next = cloneSnapshot(workingSnapshot);
                                [next.layers[actualIdx], next.layers[actualIdx - 1]] = [
                                  next.layers[actualIdx - 1],
                                  next.layers[actualIdx],
                                ];
                                commitSnapshot(next);
                              }}
                              className="p-1 text-[#9ca3af] hover:text-[#f3f4f6] disabled:opacity-30 cursor-pointer"
                              aria-label="Move down"
                            >
                              <ArrowDown className="w-3 h-3" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const next = cloneSnapshot(workingSnapshot);
                                const dup = cloneSnapshot({
                                  ...next,
                                  layers: [layer],
                                }).layers[0];
                                dup.id = `${layer.kind}-${Date.now()}`;
                                if (dup.kind === 'text' || dup.kind === 'image') {
                                  dup.x += 20;
                                  dup.y += 20;
                                } else if (dup.kind === 'shape') {
                                  dup.x1 += 20;
                                  dup.y1 += 20;
                                  dup.x2 += 20;
                                  dup.y2 += 20;
                                }
                                next.layers.push(dup);
                                setSelectedLayerId(dup.id);
                                commitSnapshot(next);
                              }}
                              className="p-1 text-[#9ca3af] hover:text-[#f3f4f6] cursor-pointer"
                              aria-label={t.editor.duplicate}
                            >
                              <Copy className="w-3 h-3" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const next = cloneSnapshot(workingSnapshot);
                                next.layers = next.layers.filter((l) => l.id !== layer.id);
                                if (selectedLayerId === layer.id) setSelectedLayerId(null);
                                commitSnapshot(next);
                              }}
                              className="p-1 text-[#9ca3af] hover:text-[#f87171] cursor-pointer"
                              aria-label={t.actions.delete}
                            >
                              <Trash2 className="w-3 h-3" aria-hidden="true" />
                            </button>
                          </div>
                        </div>

                        {selected && (
                          <div className="space-y-2.5 pt-1 border-t border-white/10">
                            {/* Opacity */}
                            <div className="flex items-center gap-2 text-[11px] text-[#9ca3af]">
                              <span>{t.editor.opacity}</span>
                              <input
                                type="range"
                                min={0.05}
                                max={1}
                                step={0.05}
                                value={layer.opacity}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => {
                                  const val = Number(e.target.value);
                                  setWorkingSnapshot((prev) => {
                                    if (!prev) return prev;
                                    const next = cloneSnapshot(prev);
                                    const tgt = next.layers.find((l) => l.id === layer.id);
                                    if (tgt) tgt.opacity = val;
                                    return next;
                                  });
                                }}
                                onPointerUp={() => commitSnapshot(workingSnapshot)}
                                className="flex-1 studio-slider"
                              />
                              <span className="font-mono tabular-nums text-[#f3f4f6]">
                                {Math.round(layer.opacity * 100)}%
                              </span>
                            </div>

                            {/* Custom Layer Color Tag */}
                            <div
                              className="flex items-center justify-between gap-2 text-[11px] text-[#9ca3af]"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <span className="shrink-0">{t.editor.layerColor}</span>
                              <div className="flex items-center gap-1">
                                {LAYER_TAG_SWATCHES.map((sw) => (
                                  <button
                                    key={sw}
                                    type="button"
                                    aria-label={sw}
                                    onClick={() => {
                                      const next = cloneSnapshot(workingSnapshot);
                                      const tgt = next.layers.find((l) => l.id === layer.id);
                                      if (tgt) tgt.tagColor = sw;
                                      commitSnapshot(next);
                                    }}
                                    className={`w-4 h-4 rounded-full cursor-pointer transition-transform ${
                                      layer.tagColor === sw
                                        ? 'ring-2 ring-white/80 scale-110'
                                        : 'opacity-80 hover:opacity-100'
                                    }`}
                                    style={{ backgroundColor: sw }}
                                  />
                                ))}
                                <input
                                  type="color"
                                  value={layer.tagColor || '#f0a43b'}
                                  aria-label={t.editor.layerColor}
                                  onChange={(e) => {
                                    const next = cloneSnapshot(workingSnapshot);
                                    const tgt = next.layers.find((l) => l.id === layer.id);
                                    if (tgt) tgt.tagColor = e.target.value;
                                    commitSnapshot(next);
                                  }}
                                  className="w-5 h-5 rounded bg-transparent border border-[#2c313b] cursor-pointer"
                                />
                              </div>
                            </div>

                            {/* Blend Mode */}
                            <div
                              className="flex items-center justify-between gap-2 text-[11px] text-[#9ca3af]"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <span className="shrink-0">{t.editor.blendMode}</span>
                              <select
                                value={layer.blendMode || 'source-over'}
                                onChange={(e) => {
                                  const next = cloneSnapshot(workingSnapshot);
                                  const tgt = next.layers.find((l) => l.id === layer.id);
                                  if (tgt) {
                                    tgt.blendMode = e.target.value as GlobalCompositeOperation;
                                  }
                                  commitSnapshot(next);
                                }}
                                className="bg-[#121316] border border-[#2c313b] rounded px-2 py-1 text-[11px] text-[#f3f4f6] cursor-pointer"
                              >
                                {BLEND_MODES.map((bm) => (
                                  <option key={bm} value={bm}>
                                    {t.editor.blendModes[bm as keyof typeof t.editor.blendModes] || bm}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {/* Background base layer row */}
                  <div className="p-2.5 rounded-md bg-[#121316] border border-[#252830] flex items-center gap-2 text-xs text-[#9ca3af]">
                    <Layers className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{t.editor.baseLayer}</span>
                  </div>
                </div>

                {/* Inline edit for selected Fill Color layer */}
                {selectedLayer && selectedLayer.kind === 'fill' && (
                  <div className="pt-3 border-t border-[#252830] flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#c5cad3]">{t.editor.fillLayerColor}</span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] text-[#9ca3af]" dir="ltr">
                        {selectedLayer.color.toUpperCase()}
                      </span>
                      <input
                        type="color"
                        value={selectedLayer.color}
                        onChange={(e) => {
                          const next = cloneSnapshot(workingSnapshot);
                          const tgt = next.layers.find((l) => l.id === selectedLayer.id);
                          if (tgt && tgt.kind === 'fill') tgt.color = e.target.value;
                          commitSnapshot(next);
                        }}
                        className="w-7 h-7 rounded bg-transparent border border-[#2c313b] cursor-pointer"
                      />
                    </div>
                  </div>
                )}

                {/* Inline edit for selected text layer */}
                {selectedLayer && selectedLayer.kind === 'text' && (
                  <div className="pt-3 border-t border-[#252830] space-y-2.5">
                    <textarea
                      rows={2}
                      value={selectedLayer.text}
                      onChange={(e) => {
                        const val = e.target.value;
                        setWorkingSnapshot((prev) => {
                          if (!prev) return prev;
                          const next = cloneSnapshot(prev);
                          const tgt = next.layers.find((l) => l.id === selectedLayer.id);
                          if (tgt && tgt.kind === 'text') {
                            tgt.text = val;
                            tgt.name = val.slice(0, 18) || t.editor.textPlaceholder;
                          }
                          return next;
                        });
                      }}
                      className="w-full p-2 rounded bg-[#121316] border border-[#2c313b] text-xs text-[#f3f4f6]"
                    />
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <input
                        type="color"
                        value={selectedLayer.color}
                        onChange={(e) => {
                          const next = cloneSnapshot(workingSnapshot);
                          const tgt = next.layers.find((l) => l.id === selectedLayer.id);
                          if (tgt && tgt.kind === 'text') tgt.color = e.target.value;
                          commitSnapshot(next);
                        }}
                        className="w-7 h-7 rounded bg-transparent border border-[#2c313b] cursor-pointer"
                      />
                      <input
                        type="range"
                        min={16}
                        max={180}
                        value={selectedLayer.fontSize}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setWorkingSnapshot((prev) => {
                            if (!prev) return prev;
                            const next = cloneSnapshot(prev);
                            const tgt = next.layers.find((l) => l.id === selectedLayer.id);
                            if (tgt && tgt.kind === 'text') tgt.fontSize = val;
                            return next;
                          });
                        }}
                        onPointerUp={() => commitSnapshot(workingSnapshot)}
                        className="flex-1 studio-slider"
                      />
                      <span className="font-mono tabular-nums text-[#f3f4f6] w-8">
                        {selectedLayer.fontSize}
                      </span>
                    </div>
                  </div>
                )}

                {workingSnapshot.layers.length > 0 && (
                  <button
                    type="button"
                    onClick={handleFlattenAll}
                    className="w-full py-2 text-xs text-[#d1d5db] hover:text-[#f3f4f6] bg-[#1c1f26] border border-[#2c313b] rounded cursor-pointer"
                  >
                    {t.editor.flattenLayers}
                  </button>
                )}

                <p className="text-[11px] text-[#8b929f] leading-relaxed">
                  {t.editor.layerHint}
                </p>
              </div>
            )}

            {tab === 'transform' && (
              <div className="space-y-5">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const next = cloneSnapshot(workingSnapshot);
                      next.rotation = (next.rotation + 270) % 360;
                      commitSnapshot(next);
                    }}
                    className="flex items-center justify-center gap-1.5 py-2.5 text-xs text-[#d1d5db] bg-[#1c1f26] hover:bg-[#252932] border border-[#2c313b] rounded cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t.editor.rotateLeft}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = cloneSnapshot(workingSnapshot);
                      next.rotation = (next.rotation + 90) % 360;
                      commitSnapshot(next);
                    }}
                    className="flex items-center justify-center gap-1.5 py-2.5 text-xs text-[#d1d5db] bg-[#1c1f26] hover:bg-[#252932] border border-[#2c313b] rounded cursor-pointer"
                  >
                    <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t.editor.rotateRight}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = cloneSnapshot(workingSnapshot);
                      next.flipH = !next.flipH;
                      commitSnapshot(next);
                    }}
                    className="flex items-center justify-center gap-1.5 py-2.5 text-xs text-[#d1d5db] bg-[#1c1f26] hover:bg-[#252932] border border-[#2c313b] rounded cursor-pointer"
                  >
                    <FlipHorizontal2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t.editor.flipH}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = cloneSnapshot(workingSnapshot);
                      next.flipV = !next.flipV;
                      commitSnapshot(next);
                    }}
                    className="flex items-center justify-center gap-1.5 py-2.5 text-xs text-[#d1d5db] bg-[#1c1f26] hover:bg-[#252932] border border-[#2c313b] rounded cursor-pointer"
                  >
                    <FlipVertical2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t.editor.flipV}</span>
                  </button>
                </div>

                <div className="pt-4 border-t border-[#252830] space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#d1d5db]">
                      {t.editor.aspectRatio}
                    </span>
                    <button
                      type="button"
                      onClick={() => setTool('crop')}
                      className="text-[11px] text-[#f0a43b] hover:text-[#f5b357] cursor-pointer"
                    >
                      {t.editor.tools.crop}
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {(['free', '1:1', '4:3', '16:9', '3:4'] as AspectPreset[]).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setTool('crop');
                          applyAspectToCrop(preset);
                        }}
                        className={`py-2 rounded text-xs font-mono border cursor-pointer transition-colors ${
                          cropAspect === preset && tool === 'crop'
                            ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                            : 'bg-[#1c1f26] border-[#2c313b] text-[#d1d5db] hover:border-[#4b5563]'
                        }`}
                      >
                        {preset === 'free' ? t.editor.free : preset}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-[#8b929f] leading-relaxed">
                    {t.editor.cropHint}
                  </p>
                  {tool === 'crop' && cropRect && (
                    <button
                      type="button"
                      onClick={handleApplyCrop}
                      className="w-full py-2 text-xs font-semibold text-[#121316] bg-[#f0a43b] hover:bg-[#f5b357] rounded cursor-pointer"
                    >
                      {t.editor.applyCrop}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>

    </div>
  );
}
