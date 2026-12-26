import { useEffect, useRef, useState } from 'react';
import {
  Download,
  Loader2,
  X,
  Check,
  SlidersHorizontal,
  Scissors,
  Eraser,
  Sparkles,
  Maximize2,
  ArrowLeftRight,
} from 'lucide-react';
import {
  ActiveImage,
  BgExportState,
  ConvertFormat,
  ConverterExportState,
  EditorExportSnapshot,
  EnhancerExportState,
  Language,
  ResizerExportState,
  WatermarkExportState,
} from '../types/studio';
import { enhanceImageLocally } from '../utils/freeAiEnhance';
import {
  convertImage,
  formatBytes,
  stripExtension,
  triggerBlobDownload,
} from '../utils/imageEncoding';

interface ExportHubModalProps {
  lang: Language;
  doc: ActiveImage;
  editorSnap: EditorExportSnapshot | null;
  watermarkState?: WatermarkExportState | null;
  bgState: BgExportState | null;
  enhancerState: EnhancerExportState | null;
  resizerState: ResizerExportState | null;
  converterState: ConverterExportState | null;
  onClose: () => void;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image stage'));
    img.src = src;
  });
}

function drawAlphaMaskOntoCanvas(
  baseCanvas: HTMLCanvasElement,
  bg: BgExportState
): HTMLCanvasElement {
  if (!bg.mask || bg.maskWidth <= 0 || bg.maskHeight <= 0) return baseCanvas;

  const w = baseCanvas.width;
  const h = baseCanvas.height;

  // Build mask canvas at its native resolution so it scales smoothly to any edited/cropped size
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = bg.maskWidth;
  maskCanvas.height = bg.maskHeight;
  const mctx = maskCanvas.getContext('2d');
  if (!mctx) return baseCanvas;

  const maskImg = mctx.createImageData(bg.maskWidth, bg.maskHeight);
  const dst = maskImg.data;
  for (let i = 0; i < bg.mask.length; i++) {
    const p = i * 4;
    dst[p] = 255;
    dst[p + 1] = 255;
    dst[p + 2] = 255;
    dst[p + 3] = bg.mask[i];
  }
  mctx.putImageData(maskImg, 0, 0);

  // Apply mask via destination-in compositing (preserves all Edit Photo colors/strokes/text!)
  const masked = document.createElement('canvas');
  masked.width = w;
  masked.height = h;
  const ctx = masked.getContext('2d');
  if (!ctx) return baseCanvas;

  ctx.drawImage(baseCanvas, 0, 0, w, h);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(maskCanvas, 0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';

  if (bg.backdrop === 'transparent') {
    return masked;
  }

  // Paint chosen solid backdrop behind the cutout
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const octx = out.getContext('2d');
  if (!octx) return masked;

  octx.fillStyle =
    bg.backdrop === 'white'
      ? '#ffffff'
      : bg.backdrop === 'black'
        ? '#000000'
        : bg.backdrop === 'charcoal'
          ? '#181b21'
          : bg.customColor;
  octx.fillRect(0, 0, w, h);
  octx.drawImage(masked, 0, 0, w, h);
  return out;
}

function applyResizeOntoCanvas(
  sourceCanvas: HTMLCanvasElement,
  r: ResizerExportState
): HTMLCanvasElement {
  const w = Math.max(16, Math.round(r.targetW));
  const h = Math.max(16, Math.round(r.targetH));
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  if (!ctx) return sourceCanvas;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const srcW = sourceCanvas.width || 1;
  const srcH = sourceCanvas.height || 1;

  if (r.fitMode === 'stretch') {
    ctx.drawImage(sourceCanvas, 0, 0, w, h);
    return out;
  }

  if (r.fitMode === 'cover') {
    const scale = Math.max(w / srcW, h / srcH);
    const dw = srcW * scale;
    const dh = srcH * scale;
    ctx.drawImage(sourceCanvas, (w - dw) / 2, (h - dh) / 2, dw, dh);
    return out;
  }

  // Smart no-crop mode
  if (r.backdropMode === 'blur') {
    const bgScale = Math.max(w / srcW, h / srcH) * 1.15;
    const bw = srcW * bgScale;
    const bh = srcH * bgScale;
    ctx.save();
    ctx.filter = `blur(${Math.max(22, Math.round(Math.min(w, h) * 0.042))}px) brightness(0.76) saturate(1.12)`;
    ctx.drawImage(sourceCanvas, (w - bw) / 2, (h - bh) / 2, bw, bh);
    ctx.restore();
    const vig = ctx.createRadialGradient(
      w / 2,
      h / 2,
      Math.min(w, h) * 0.25,
      w / 2,
      h / 2,
      Math.max(w, h) * 0.75
    );
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,0,0.28)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
  } else {
    ctx.fillStyle =
      r.backdropMode === 'white'
        ? '#ffffff'
        : r.backdropMode === 'black'
          ? '#000000'
          : r.backdropMode === 'charcoal'
            ? '#181b21'
            : r.customBg;
    ctx.fillRect(0, 0, w, h);
  }

  const fitScale = Math.min(w / srcW, h / srcH);
  const fw = srcW * fitScale;
  const fh = srcH * fitScale;
  const fx = (w - fw) / 2;
  const fy = (h - fh) / 2;

  ctx.save();
  if (fw < w - 2 || fh < h - 2) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = Math.max(12, Math.round(Math.min(w, h) * 0.028));
    ctx.shadowOffsetY = Math.max(4, Math.round(Math.min(w, h) * 0.008));
  }
  ctx.drawImage(sourceCanvas, fx, fy, fw, fh);
  ctx.restore();
  return out;
}

const FORMAT_OPTIONS: { id: ConvertFormat; label: string }[] = [
  { id: 'png', label: 'PNG' },
  { id: 'jpeg', label: 'JPG' },
  { id: 'webp', label: 'WEBP' },
  { id: 'bmp', label: 'BMP' },
  { id: 'ico', label: 'ICO' },
  { id: 'pdf', label: 'PDF' },
  { id: 'svg', label: 'SVG' },
];

export default function ExportHubModal({
  lang,
  doc,
  editorSnap,
  watermarkState = null,
  bgState,
  enhancerState,
  resizerState,
  converterState,
  onClose,
}: ExportHubModalProps) {
  const isFa = lang === 'fa';

  const hasEditor = Boolean(editorSnap);
  const hasWatermark = Boolean(watermarkState?.hasChanges && watermarkState.dataUrl);
  const hasBg = Boolean(bgState?.hasChanges && bgState.mask);
  const hasEnhance = Boolean(enhancerState?.hasChanges);
  const hasResize = Boolean(resizerState?.hasChanges);
  const hasConvert = Boolean(converterState?.hasChanges);

  const [useEditor, setUseEditor] = useState(hasEditor);
  const [useWatermark, setUseWatermark] = useState(hasWatermark);
  const [useBg, setUseBg] = useState(hasBg);
  const [useEnhance, setUseEnhance] = useState(hasEnhance);
  const [useResize, setUseResize] = useState(hasResize);

  const defaultFormat: ConvertFormat = hasConvert
    ? converterState!.format
    : hasBg && bgState?.backdrop === 'transparent'
      ? 'png'
      : hasResize
        ? resizerState!.format
        : 'png';

  const [outFormat, setOutFormat] = useState<ConvertFormat>(defaultFormat);
  const [outQuality, setOutQuality] = useState<number>(
    hasConvert ? converterState!.quality : hasResize ? resizerState!.quality : 0.92
  );

  const [building, setBuilding] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [finalResult, setFinalResult] = useState<{
    blob: Blob;
    previewUrl: string;
    outputName: string;
    width: number;
    height: number;
    sizeBytes: number;
    isImagePreview: boolean;
  } | null>(null);

  const previewUrlRef = useRef<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    };
  }, []);

  // Build real combined output whenever toggles/format/quality change
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setBuilding(true);
      setErrorMsg(null);
      try {
        // 1. Base source: Watermark-cleaned composite (already derived from effective editor doc) else Edit Photo snapshot else original doc
        const baseSrc =
          useWatermark && watermarkState?.hasChanges && watermarkState.dataUrl
            ? watermarkState.dataUrl
            : useEditor && editorSnap
              ? editorSnap.dataUrl
              : doc.dataUrl;
        const baseImg = await loadImage(baseSrc);
        let workCanvas = document.createElement('canvas');
        workCanvas.width = baseImg.naturalWidth || doc.width;
        workCanvas.height = baseImg.naturalHeight || doc.height;
        const bctx = workCanvas.getContext('2d');
        if (!bctx) throw new Error('Canvas unavailable');
        bctx.drawImage(baseImg, 0, 0, workCanvas.width, workCanvas.height);

        // 2. Apply Background Remover mask & backdrop while keeping Edit Photo changes
        if (useBg && bgState?.mask) {
          workCanvas = drawAlphaMaskOntoCanvas(workCanvas, bgState);
        }

        // 3. Apply AI Enhancer stage onto the combined image
        if (useEnhance && enhancerState) {
          if (enhancerState.upscaledUrl && !enhancerState.upscaledIsLocal && !useEditor && !useBg) {
            const upImg = await loadImage(enhancerState.upscaledUrl);
            const upCanvas = document.createElement('canvas');
            upCanvas.width = upImg.naturalWidth || workCanvas.width;
            upCanvas.height = upImg.naturalHeight || workCanvas.height;
            const uctx = upCanvas.getContext('2d');
            if (uctx) {
              uctx.drawImage(upImg, 0, 0, upCanvas.width, upCanvas.height);
              workCanvas = upCanvas;
            }
          } else {
            const currentUrl = workCanvas.toDataURL('image/png');
            const enhanced = await enhanceImageLocally(currentUrl, {
              scale: enhancerState.scale,
              strength: enhancerState.strength,
              autoTone: enhancerState.autoTone,
              denoise: enhancerState.denoise,
            });
            try {
              const enhImg = await loadImage(enhanced.objectUrl);
              const enhCanvas = document.createElement('canvas');
              enhCanvas.width = enhImg.naturalWidth || enhanced.width;
              enhCanvas.height = enhImg.naturalHeight || enhanced.height;
              const ectx = enhCanvas.getContext('2d');
              if (ectx) {
                ectx.drawImage(enhImg, 0, 0, enhCanvas.width, enhCanvas.height);
                workCanvas = enhCanvas;
              }
            } finally {
              URL.revokeObjectURL(enhanced.objectUrl);
            }
          }
        }

        // 4. Apply Resizer preset/dimensions/fit/backdrop
        if (useResize && resizerState) {
          workCanvas = applyResizeOntoCanvas(workCanvas, resizerState);
        }

        // 5. Encode using Converter / selected final format
        const combinedDataUrl = workCanvas.toDataURL('image/png');
        const out = await convertImage(
          combinedDataUrl,
          `${stripExtension(doc.name)}-final.png`,
          {
            format: outFormat,
            quality: outQuality,
            bgColor: converterState?.bgColor || '#ffffff',
            pdfPageMode: converterState?.pdfPageMode || 'fit',
            svgMode: converterState?.svgMode || 'vectorize',
            vectorPreset: converterState?.vectorPreset || 'balanced',
          }
        );

        if (cancelled) return;

        if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
        const isImgPreview = outFormat !== 'pdf' && outFormat !== 'ico';
        const nextPreviewUrl = isImgPreview
          ? URL.createObjectURL(out.blob)
          : combinedDataUrl;
        if (isImgPreview) {
          previewUrlRef.current = nextPreviewUrl;
        } else {
          previewUrlRef.current = null;
        }

        setFinalResult({
          blob: out.blob,
          previewUrl: nextPreviewUrl,
          outputName: out.outputName,
          width: out.width,
          height: out.height,
          sizeBytes: out.blob.size,
          isImagePreview: isImgPreview,
        });
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(
            err instanceof Error ? err.message : isFa ? 'خطا در ترکیب خروجی نهایی.' : 'Failed to build final export.'
          );
        }
      } finally {
        if (!cancelled) setBuilding(false);
      }
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    doc,
    editorSnap,
    watermarkState,
    bgState,
    enhancerState,
    resizerState,
    converterState,
    useEditor,
    useWatermark,
    useBg,
    useEnhance,
    useResize,
    outFormat,
    outQuality,
    isFa,
  ]);

  const handleDownloadFinal = () => {
    if (!finalResult) return;
    triggerBlobDownload(finalResult.blob, finalResult.outputName);
  };

  const stages = [
    {
      id: 'editor',
      title: isFa ? 'ویرایش عکس' : 'Edit Photo',
      icon: SlidersHorizontal,
      applied: hasEditor,
      checked: useEditor,
      toggle: () => setUseEditor((v) => !v),
      detail: hasEditor
        ? isFa
          ? `نور، لایه‌ها و طراحی‌های اعمال‌شده (${editorSnap!.width}×${editorSnap!.height})`
          : `Adjustments, layers & strokes (${editorSnap!.width}×${editorSnap!.height})`
        : isFa
          ? 'تغییری اعمال نشده'
          : 'No changes yet',
    },
    {
      id: 'watermark',
      title: isFa ? 'حذف واترمارک' : 'Watermark Remover',
      icon: Eraser,
      applied: hasWatermark,
      checked: useWatermark,
      toggle: () => setUseWatermark((v) => !v),
      detail: hasWatermark
        ? isFa
          ? `${watermarkState!.removedAreas} ناحیه پاکسازی شده (${watermarkState!.width}×${watermarkState!.height})`
          : `${watermarkState!.removedAreas} areas cleaned (${watermarkState!.width}×${watermarkState!.height})`
        : isFa
          ? 'تغییری اعمال نشده'
          : 'No changes yet',
    },
    {
      id: 'bg',
      title: isFa ? 'حذف پس‌زمینه' : 'Background Remover',
      icon: Scissors,
      applied: hasBg,
      checked: useBg,
      toggle: () => setUseBg((v) => !v),
      detail: hasBg
        ? isFa
          ? `${bgState!.removedPct}% پس‌زمینه حذف شده (${bgState!.backdrop === 'transparent' ? 'شفاف' : 'رنگ جایگزین'})`
          : `${bgState!.removedPct}% removed (${bgState!.backdrop})`
        : isFa
          ? 'تغییری اعمال نشده'
          : 'No changes yet',
    },
    {
      id: 'enhance',
      title: isFa ? 'افزایش کیفیت' : 'AI Enhancer',
      icon: Sparkles,
      applied: hasEnhance,
      checked: useEnhance,
      toggle: () => setUseEnhance((v) => !v),
      detail: hasEnhance
        ? isFa
          ? `بزرگ‌نمایی و شفاف‌سازی ${enhancerState!.scale}× (${enhancerState!.strength === 'strong' ? 'قوی' : enhancerState!.strength === 'subtle' ? 'ملایم' : 'متعادل'})`
          : `${enhancerState!.scale}× enhance (${enhancerState!.strength})`
        : isFa
          ? 'تغییری اعمال نشده'
          : 'No changes yet',
    },
    {
      id: 'resize',
      title: isFa ? 'تغییر سایز' : 'Resizer',
      icon: Maximize2,
      applied: hasResize,
      checked: useResize,
      toggle: () => setUseResize((v) => !v),
      detail: hasResize
        ? `${resizerState!.presetLabel ? `${resizerState!.presetLabel} · ` : ''}${resizerState!.targetW}×${resizerState!.targetH} px`
        : isFa
          ? 'تغییری اعمال نشده'
          : 'No changes yet',
    },
  ];

  const activeCount = [useEditor, useWatermark, useBg, useEnhance, useResize].filter(Boolean).length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isFa ? 'دانلود نهایی با همه تغییرات' : 'Final Export with All Changes'}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl max-h-[90vh] rounded-xl bg-[#171a20] border border-[#2c313b] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#252830] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-[#f3f4f6]">
              {isFa
                ? 'دانلود نهایی عکس با تمام تغییرات اعمال‌شده'
                : 'Final Export — All Applied Changes'}
            </h2>
            <p className="text-xs text-[#9ca3af] mt-0.5 truncate" dir="ltr">
              {doc.name} · {activeCount}{' '}
              {isFa ? 'مرحله فعال در خروجی نهایی' : 'active stages combined'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isFa ? 'بستن' : 'Close'}
            className="p-1.5 rounded text-[#9ca3af] hover:text-[#f3f4f6] hover:bg-[#22262e] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Live Final Preview */}
          <div className="lg:col-span-7 space-y-3">
            <div className="checker-bg rounded-xl border border-[#252830] min-h-[280px] max-h-[52vh] p-4 flex items-center justify-center relative overflow-hidden">
              {building && (
                <div className="absolute inset-0 z-10 bg-black/45 backdrop-blur-[1px] flex flex-col items-center justify-center gap-2 text-xs text-[#f3f4f6]">
                  <Loader2 className="w-6 h-6 animate-spin text-[#f0a43b]" aria-hidden="true" />
                  <span>
                    {isFa ? 'در حال ترکیب همه تغییرات...' : 'Combining all changes...'}
                  </span>
                </div>
              )}
              {finalResult ? (
                <img
                  src={finalResult.previewUrl}
                  alt={finalResult.outputName}
                  className="max-w-full max-h-[46vh] object-contain rounded shadow-2xl"
                />
              ) : (
                <div className="text-xs text-[#8b929f]">
                  {isFa ? 'در حال آماده‌سازی پیش‌نمایش...' : 'Preparing preview...'}
                </div>
              )}
            </div>

            {errorMsg && (
              <div className="p-3 rounded-lg bg-[#dc2626]/10 border border-[#dc2626]/35 text-xs text-[#fca5a5]">
                {errorMsg}
              </div>
            )}

            <div className="grid grid-cols-3 gap-3 text-xs pt-1">
              <div className="rounded-lg bg-[#121316] border border-[#252830] p-3">
                <p className="text-[11px] text-[#8b929f] mb-0.5">
                  {isFa ? 'ابعاد نهایی' : 'Dimensions'}
                </p>
                <p className="font-mono tabular-nums text-[#f3f4f6] font-semibold" dir="ltr">
                  {finalResult
                    ? outFormat === 'ico'
                      ? '16–64 px'
                      : `${finalResult.width} × ${finalResult.height}`
                    : '—'}
                </p>
              </div>
              <div className="rounded-lg bg-[#121316] border border-[#252830] p-3">
                <p className="text-[11px] text-[#8b929f] mb-0.5">
                  {isFa ? 'حجم فایل نهایی' : 'File Size'}
                </p>
                <p className="font-mono tabular-nums text-[#f0a43b] font-semibold">
                  {finalResult ? formatBytes(finalResult.sizeBytes) : '—'}
                </p>
              </div>
              <div className="rounded-lg bg-[#121316] border border-[#252830] p-3">
                <p className="text-[11px] text-[#8b929f] mb-0.5">
                  {isFa ? 'فرمت خروجی' : 'Format'}
                </p>
                <p className="font-mono uppercase text-[#f3f4f6] font-semibold">
                  {outFormat === 'jpeg' ? 'JPG' : outFormat.toUpperCase()}
                </p>
              </div>
            </div>
          </div>

          {/* Checklist of All Stages + Format */}
          <div className="lg:col-span-5 space-y-5">
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#f3f4f6]">
                {isFa ? 'تغییرات اعمال‌شده در بخش‌ها' : 'Applied Section Changes'}
              </p>
              <div className="divide-y divide-[#252830] rounded-lg border border-[#252830] bg-[#121316] overflow-hidden">
                {stages.map((st) => {
                  const Icon = st.icon;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      disabled={!st.applied}
                      onClick={st.toggle}
                      className={`w-full p-3 flex items-center justify-between gap-3 text-start transition-colors ${
                        st.applied
                          ? 'hover:bg-[#1a1d24] cursor-pointer'
                          : 'opacity-45 cursor-default'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <Icon
                          className={`w-4 h-4 mt-0.5 shrink-0 ${
                            st.checked ? 'text-[#f0a43b]' : 'text-[#6b7280]'
                          }`}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#f3f4f6]">{st.title}</p>
                          <p className="text-[11px] text-[#9ca3af] truncate mt-0.5">{st.detail}</p>
                        </div>
                      </div>
                      <span
                        className={`w-5 h-5 rounded border flex items-center justify-center shrink-0 ${
                          st.checked
                            ? 'bg-[#f0a43b] border-[#f0a43b] text-[#121316]'
                            : 'border-[#3c424f] text-transparent'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Final Output Format & Quality */}
            <div className="space-y-3 pt-2 border-t border-[#252830]">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#f3f4f6]">
                <ArrowLeftRight className="w-3.5 h-3.5 text-[#f0a43b]" aria-hidden="true" />
                <span>{isFa ? 'فرمت خروجی نهایی' : 'Output Format'}</span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {FORMAT_OPTIONS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setOutFormat(f.id)}
                    className={`py-1.5 rounded text-xs font-mono font-semibold border cursor-pointer transition-colors ${
                      outFormat === f.id
                        ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                        : 'bg-[#121316] border-[#2c313b] text-[#d1d5db] hover:border-[#4b5563]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              {(outFormat === 'jpeg' || outFormat === 'webp' || outFormat === 'pdf') && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#9ca3af]">{isFa ? 'کیفیت' : 'Quality'}</span>
                    <span className="font-mono tabular-nums text-[#f3f4f6]">
                      {Math.round(outQuality * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.2}
                    max={1}
                    step={0.02}
                    value={outQuality}
                    onChange={(e) => setOutQuality(Number(e.target.value))}
                    className="w-full studio-slider"
                  />
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={building || !finalResult}
              onClick={handleDownloadFinal}
              className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-semibold text-[#121316] bg-[#f0a43b] hover:bg-[#f5b357] rounded-md transition-colors cursor-pointer disabled:opacity-50"
            >
              {building ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="w-4 h-4" aria-hidden="true" />
              )}
              <span>
                {isFa
                  ? 'دانلود عکس نهایی با همه تغییرات'
                  : 'Download Final Image'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
