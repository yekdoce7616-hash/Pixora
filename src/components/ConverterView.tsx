import { useEffect, useRef, useState } from 'react';
import {
  Trash2,
  Eye,
  X,
  ArrowLeftRight,
  Loader2,
  ZoomIn,
  ZoomOut,
  Maximize2,
  SlidersHorizontal,
} from 'lucide-react';
import {
  ActiveImage,
  ConvertFormat,
  ConvertedItem,
  ConverterExportState,
  Language,
  QueueItem,
  SvgMode,
  VectorPreset,
} from '../types/studio';
import { getTranslations } from '../i18n/translations';
import {
  convertImage,
  formatBytes,
} from '../utils/imageEncoding';
import FileMenuGuideButton from './FileMenuGuideButton';

interface ConverterViewProps {
  lang: Language;
  activeImage: ActiveImage | null;
  openImages?: ActiveImage[];
  onGoToEditor: () => void;
  onGuideToFileMenu?: () => void;
  onRegisterConvertState?: (getter: (() => ConverterExportState | null) | null) => void;
}

type ResizeMode = 'none' | 'maxWidth' | 'custom';

export default function ConverterView({
  lang,
  activeImage,
  openImages = [],
  onGoToEditor,
  onGuideToFileMenu,
  onRegisterConvertState,
}: ConverterViewProps) {
  const t = getTranslations(lang);

  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [results, setResults] = useState<ConvertedItem[]>([]);

  // Conversion options
  const [format, setFormat] = useState<ConvertFormat>('webp');
  const [quality, setQuality] = useState(0.88);
  const [bgColor, setBgColor] = useState('#ffffff');
  const [resizeMode, setResizeMode] = useState<ResizeMode>('none');
  const [maxWidth, setMaxWidth] = useState(1600);
  const [customW, setCustomW] = useState(1200);
  const [customH, setCustomH] = useState(800);
  const [keepAspect, setKeepAspect] = useState(true);
  const [pdfPageMode, setPdfPageMode] = useState<'fit' | 'a4' | 'letter'>('fit');
  const [svgMode, setSvgMode] = useState<SvgMode>('vectorize');
  const [vectorPreset, setVectorPreset] = useState<VectorPreset>('balanced');

  const [converting, setConverting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewItem, setPreviewItem] = useState<ConvertedItem | null>(null);
  const [previewZoom, setPreviewZoom] = useState(1);
  const [previewPan, setPreviewPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const previewPanRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const previewUrlsRef = useRef<string[]>([]);
  const [formatTouched, setFormatTouched] = useState(false);

  useEffect(() => {
    if (!onRegisterConvertState) return;
    onRegisterConvertState(() => {
      if (!activeImage) return null;
      return {
        hasChanges: formatTouched || results.length > 0,
        format,
        quality,
        bgColor,
        pdfPageMode,
        svgMode,
        vectorPreset,
      };
    });
    return () => onRegisterConvertState(null);
  }, [
    onRegisterConvertState,
    activeImage,
    formatTouched,
    results.length,
    format,
    quality,
    bgColor,
    pdfPageMode,
    svgMode,
    vectorPreset,
  ]);

  // Seed and sync queue automatically from the shared photo(s) opened/edited in Edit Photo
  useEffect(() => {
    const sourceList = openImages.length > 0 ? openImages : activeImage ? [activeImage] : [];
    if (sourceList.length === 0) return;
    setQueue((prev) => {
      let changed = false;
      const sourceById = new Map(sourceList.map((img) => [img.id, img]));
      const updatedPrev = prev.map((q) => {
        const latest = sourceById.get(q.id);
        if (latest && latest.dataUrl !== q.dataUrl) {
          changed = true;
          return {
            ...q,
            name: latest.name,
            dataUrl: latest.dataUrl,
            mimeType: latest.mimeType,
            sizeBytes: latest.sizeBytes,
            width: latest.width,
            height: latest.height,
          };
        }
        return q;
      });
      const existing = new Set(prev.map((q) => q.id));
      const nextAdded = sourceList
        .filter((img) => !existing.has(img.id))
        .map((img) => ({
          id: img.id,
          name: img.name,
          dataUrl: img.dataUrl,
          mimeType: img.mimeType,
          sizeBytes: img.sizeBytes,
          width: img.width,
          height: img.height,
        }));
      if (nextAdded.length > 0) {
        return [...nextAdded, ...updatedPrev];
      }
      return changed ? updatedPrev : prev;
    });
  }, [activeImage, openImages]);

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      for (const u of previewUrlsRef.current) {
        URL.revokeObjectURL(u);
      }
      previewUrlsRef.current = [];
    };
  }, []);

  const handleConvertAll = async () => {
    if (queue.length === 0) return;
    setErrorMsg(null);
    setConverting(true);

    // Clear old preview URLs
    for (const u of previewUrlsRef.current) URL.revokeObjectURL(u);
    previewUrlsRef.current = [];
    const nextResults: ConvertedItem[] = [];

    try {
      for (const item of queue) {
        let tw: number | undefined;
        let th: number | undefined;
        if (resizeMode === 'maxWidth' && maxWidth > 0 && item.width > maxWidth) {
          tw = maxWidth;
          th = Math.round((item.height * maxWidth) / item.width);
        } else if (resizeMode === 'custom') {
          if (keepAspect) {
            const ratio = Math.min(customW / item.width, customH / item.height);
            tw = Math.max(1, Math.round(item.width * ratio));
            th = Math.max(1, Math.round(item.height * ratio));
          } else {
            tw = Math.max(1, customW);
            th = Math.max(1, customH);
          }
        }

        const out = await convertImage(item.dataUrl, item.name, {
          format,
          quality,
          bgColor,
          targetWidth: tw,
          targetHeight: th,
          pdfPageMode,
          svgMode,
          vectorPreset,
        });

        const previewUrl = URL.createObjectURL(out.blob);
        previewUrlsRef.current.push(previewUrl);

        nextResults.push({
          id: `res-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          sourceId: item.id,
          originalName: item.name,
          outputName: out.outputName,
          format,
          originalSize: item.sizeBytes,
          convertedSize: out.blob.size,
          width: out.width,
          height: out.height,
          blob: out.blob,
          previewUrl,
          svgString: out.svgString,
        });
      }
      setResults(nextResults);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Conversion failed.');
    } finally {
      setConverting(false);
    }
  };

  const formats: { id: ConvertFormat; label: string }[] = [
    { id: 'jpeg', label: 'JPG' },
    { id: 'png', label: 'PNG' },
    { id: 'webp', label: 'WEBP' },
    { id: 'bmp', label: 'BMP' },
    { id: 'ico', label: 'ICO' },
    { id: 'pdf', label: 'PDF' },
    { id: 'svg', label: 'SVG' },
  ];

  const renderDelta = (orig: number, next: number) => {
    if (orig <= 0) return '—';
    const pct = ((next - orig) / orig) * 100;
    const sign = pct > 0 ? '+' : '';
    const color = pct <= 0 ? 'text-[#4ade80]' : 'text-[#fbbf24]';
    return (
      <span className={`font-mono tabular-nums text-xs ${color}`} dir="ltr">
        {sign}
        {pct.toFixed(1)}%
      </span>
    );
  };

  return (
    <div className="max-w-[1280px] mx-auto px-4 md:px-8 pt-8 pb-24 md:pb-14 space-y-8">
      {/* Heading */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#252830] pb-5">
        <div>
          <h1 className="text-2xl font-bold text-[#f3f4f6]">{t.converter.title}</h1>
          <p className="text-sm text-[#9ca3af] mt-1">{t.converter.subtitle}</p>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-lg bg-[#dc2626]/10 border border-[#dc2626]/40 text-xs text-[#fca5a5]">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Queue Column */}
        <div className="lg:col-span-7 space-y-5">
          {queue.length === 0 && (
            <div className="p-8 rounded-xl border border-dashed border-[#333844] bg-[#171a20] text-center space-y-3">
              <ArrowLeftRight className="w-6 h-6 mx-auto text-[#f0a43b]" aria-hidden="true" />
              <p className="text-sm font-medium text-[#f3f4f6]">
                {lang === 'fa'
                  ? 'ابتدا عکس خود را از منوی «فایل‌ها ← باز کردن» آپلود کنید'
                  : 'Upload an image from Files → Open first'}
              </p>
              <p className="text-xs text-[#9ca3af]">
                {lang === 'fa'
                  ? 'باز کردن فایل جدید، ذخیره و دانلود خروجی فقط از منوی «فایل‌ها» در نوار بالا انجام می‌شود.'
                  : 'Opening, saving, and downloading files are handled solely in the Files menu above.'}
              </p>
              {onGuideToFileMenu && (
                <div className="pt-2">
                  <FileMenuGuideButton lang={lang} onGuideToFileMenu={onGuideToFileMenu} />
                </div>
              )}
            </div>
          )}

          {/* Queue list */}
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-[#9ca3af]">
              <span>
                {t.converter.queueTitle} ·{' '}
                <span className="font-mono tabular-nums text-[#f3f4f6]">{queue.length}</span>{' '}
                {t.converter.queueCount}
              </span>
              {queue.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setQueue([]);
                    setResults([]);
                  }}
                  className="hover:text-[#f87171] transition-colors cursor-pointer"
                >
                  {t.actions.clearAll}
                </button>
              )}
            </div>

            {queue.length === 0 ? (
              <div className="py-10 px-4 text-center rounded-lg border border-dashed border-[#2c313b] text-xs text-[#9ca3af]">
                {t.converter.emptyQueue}
              </div>
            ) : (
              <div className="divide-y divide-[#252830] rounded-lg border border-[#252830] bg-[#171a20] overflow-hidden">
                {queue.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 flex items-center justify-between gap-3 hover:bg-[#1c1f26] transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={item.dataUrl}
                        alt={item.name}
                        referrerPolicy="no-referrer"
                        className="w-11 h-11 rounded object-cover bg-[#0d0e11] shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#f3f4f6] truncate" dir="ltr">
                          {item.name}
                        </p>
                        <p className="text-[11px] font-mono tabular-nums text-[#9ca3af] mt-0.5">
                          {item.width} × {item.height} px · {formatBytes(item.sizeBytes)}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setQueue((prev) => prev.filter((q) => q.id !== item.id))}
                      aria-label={t.actions.delete}
                      className="p-2 text-[#8b929f] hover:text-[#f87171] rounded cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Settings Panel */}
        <div className="lg:col-span-5 rounded-xl bg-[#171a20] border border-[#252830] p-5 space-y-6">
          {/* Format Grid */}
          <div className="space-y-2.5">
            <label className="block text-xs font-semibold text-[#d1d5db]">
              {t.converter.targetFormat}
            </label>
            <div className="grid grid-cols-4 gap-2">
              {formats.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setFormat(f.id);
                    setFormatTouched(true);
                  }}
                  className={`py-2 rounded-md text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                    format === f.id
                      ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                      : 'bg-[#121316] border-[#2c313b] text-[#d1d5db] hover:border-[#4b5563]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            {format === 'ico' && (
              <p className="text-[11px] text-[#9ca3af] pt-1">{t.converter.icoNote}</p>
            )}
            {format === 'bmp' && (
              <p className="text-[11px] text-[#9ca3af] pt-1">{t.converter.bmpNote}</p>
            )}
          </div>

          {/* Quality slider */}
          {(format === 'jpeg' || format === 'webp' || format === 'pdf') && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#c5cad3]">{t.converter.quality}</span>
                <span className="font-mono tabular-nums text-[#f3f4f6]">
                  {Math.round(quality * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.02}
                value={quality}
                onChange={(e) => setQuality(Number(e.target.value))}
                className="w-full studio-slider"
              />
            </div>
          )}

          {/* Background fill color */}
          {(format === 'jpeg' || format === 'bmp') && (
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#c5cad3]">{t.converter.bgFill}</span>
              <input
                type="color"
                value={bgColor}
                onChange={(e) => setBgColor(e.target.value)}
                className="w-8 h-7 rounded bg-transparent border border-[#2c313b] cursor-pointer"
              />
            </div>
          )}

          {/* PDF page mode */}
          {format === 'pdf' && (
            <div className="space-y-2">
              <label className="block text-xs font-medium text-[#c5cad3]">
                {t.converter.pdfPageMode}
              </label>
              <div className="grid grid-cols-3 gap-2">
                {([
                  { id: 'fit', label: t.converter.pdfFit },
                  { id: 'a4', label: t.converter.pdfA4 },
                  { id: 'letter', label: t.converter.pdfLetter },
                ] as const).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setPdfPageMode(mode.id)}
                    className={`py-2 px-2 rounded text-xs border transition-colors cursor-pointer ${
                      pdfPageMode === mode.id
                        ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                        : 'bg-[#121316] border-[#2c313b] text-[#d1d5db]'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* SVG Mode */}
          {format === 'svg' && (
            <div className="space-y-4 pt-2 border-t border-[#252830]">
              <div className="space-y-2">
                <label className="block text-xs font-medium text-[#c5cad3]">
                  {t.converter.svgMode}
                </label>
                <div className="grid grid-cols-1 gap-2">
                  {([
                    { id: 'vectorize', label: t.converter.svgVectorize },
                    { id: 'wrapper', label: t.converter.svgWrapper },
                  ] as const).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSvgMode(m.id)}
                      className={`py-2 px-3 rounded text-xs text-start border transition-colors cursor-pointer ${
                        svgMode === m.id
                          ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                          : 'bg-[#121316] border-[#2c313b] text-[#d1d5db]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {svgMode === 'vectorize' && (
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-[#c5cad3]">
                    {t.converter.vectorPreset}
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {([
                      { id: 'flat', label: t.converter.presetFlat },
                      { id: 'balanced', label: t.converter.presetBalanced },
                      { id: 'detailed', label: t.converter.presetDetailed },
                      { id: 'mono', label: t.converter.presetMono },
                    ] as const).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setVectorPreset(p.id)}
                        className={`py-1.5 px-2.5 rounded text-xs border transition-colors cursor-pointer ${
                          vectorPreset === p.id
                            ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                            : 'bg-[#121316] border-[#2c313b] text-[#d1d5db]'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-[#9ca3af]">{t.converter.svgVectorNote}</p>
                </div>
              )}
            </div>
          )}

          {/* Resize Options */}
          {format !== 'ico' && (
            <div className="space-y-3 pt-2 border-t border-[#252830]">
              <label className="block text-xs font-medium text-[#c5cad3]">
                {t.converter.resizeTitle}
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {([
                  { id: 'none', label: t.converter.resizeNone },
                  { id: 'maxWidth', label: t.converter.resizeWidth },
                  { id: 'custom', label: t.converter.resizeCustom },
                ] as const).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setResizeMode(mode.id)}
                    className={`py-1.5 px-2 rounded text-[11px] border transition-colors cursor-pointer truncate ${
                      resizeMode === mode.id
                        ? 'bg-[#252932] border-[#4b5563] text-[#f3f4f6]'
                        : 'bg-[#121316] border-[#252830] text-[#9ca3af]'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
              {resizeMode === 'maxWidth' && (
                <input
                  type="number"
                  min={64}
                  max={8000}
                  value={maxWidth}
                  onChange={(e) => setMaxWidth(Math.max(64, Number(e.target.value) || 1200))}
                  className="w-full px-3 py-2 rounded bg-[#121316] border border-[#2c313b] text-xs font-mono tabular-nums text-[#f3f4f6]"
                />
              )}
              {resizeMode === 'custom' && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="number"
                      min={16}
                      max={8000}
                      value={customW}
                      onChange={(e) => setCustomW(Math.max(16, Number(e.target.value) || 800))}
                      placeholder={t.converter.width}
                      className="px-3 py-2 rounded bg-[#121316] border border-[#2c313b] text-xs font-mono tabular-nums text-[#f3f4f6]"
                    />
                    <input
                      type="number"
                      min={16}
                      max={8000}
                      value={customH}
                      onChange={(e) => setCustomH(Math.max(16, Number(e.target.value) || 600))}
                      placeholder={t.converter.height}
                      className="px-3 py-2 rounded bg-[#121316] border border-[#2c313b] text-xs font-mono tabular-nums text-[#f3f4f6]"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-[#9ca3af] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={keepAspect}
                      onChange={(e) => setKeepAspect(e.target.checked)}
                      className="accent-[#f0a43b]"
                    />
                    <span>{t.converter.keepAspect}</span>
                  </label>
                </div>
              )}
              {/* Ready Size Presets */}
              <div className="space-y-1.5 pt-1">
                <p className="text-[11px] text-[#8b929f]">{t.editor.sizePresets}</p>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { label: '512×512', w: 512, h: 512 },
                    { label: '1080×1080', w: 1080, h: 1080 },
                    { label: '1080×1920', w: 1080, h: 1920 },
                    { label: '1280×720', w: 1280, h: 720 },
                    { label: '1920×1080', w: 1920, h: 1080 },
                    { label: '256×256', w: 256, h: 256 },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setResizeMode('custom');
                        setCustomW(preset.w);
                        setCustomH(preset.h);
                      }}
                      className={`py-1.5 px-1.5 rounded text-[11px] font-mono tabular-nums border cursor-pointer transition-colors ${
                        resizeMode === 'custom' && customW === preset.w && customH === preset.h
                          ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                          : 'bg-[#121316] border-[#252830] text-[#c5cad3] hover:border-[#4b5563]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Convert button */}
          <button
            type="button"
            disabled={queue.length === 0 || converting}
            onClick={handleConvertAll}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-semibold text-[#121316] bg-[#f0a43b] hover:bg-[#f5b357] rounded-md transition-colors cursor-pointer disabled:opacity-45"
          >
            {converting ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <ArrowLeftRight className="w-4 h-4" aria-hidden="true" />
            )}
            <span>{converting ? t.converter.converting : t.converter.convertBtn}</span>
          </button>
        </div>
      </div>

      {/* Results Table */}
      {results.length > 0 && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#252830] pb-3">
            <h2 className="text-base font-semibold text-[#f3f4f6]">
              {t.converter.resultsTitle}
            </h2>
            <p className="text-[11px] text-[#9ca3af]">
              {lang === 'fa'
                ? 'برای دانلود فایل خروجی از منوی «فایل ← ذخیره با نام دیگر / دانلود نهایی» استفاده کنید.'
                : 'Use File → Save As / Final Export to download your converted output.'}
            </p>
          </div>

          <div className="overflow-x-auto rounded-lg border border-[#252830] bg-[#171a20]">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#252830] text-[#8b929f]">
                  <th className="py-3 px-4 text-start font-medium">{t.converter.originalCol}</th>
                  <th className="py-3 px-4 text-start font-medium">{t.converter.outputCol}</th>
                  <th className="py-3 px-4 text-start font-medium">{t.converter.dimensionsCol}</th>
                  <th className="py-3 px-4 text-start font-medium">{t.converter.sizeCol}</th>
                  <th className="py-3 px-4 text-end font-medium">{t.converter.actionCol}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#22262e]">
                {results.map((res) => (
                  <tr key={res.id} className="hover:bg-[#1c1f26]">
                    <td className="py-3 px-4 text-[#d1d5db]" dir="ltr">
                      <div className="truncate max-w-[180px]">{res.originalName}</div>
                      <div className="font-mono tabular-nums text-[11px] text-[#8b929f]">
                        {formatBytes(res.originalSize)}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-[#f3f4f6] font-medium" dir="ltr">
                      <div className="truncate max-w-[180px]">{res.outputName}</div>
                      <div className="font-mono tabular-nums text-[11px] text-[#9ca3af]">
                        {formatBytes(res.convertedSize)}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-[#d1d5db]" dir="ltr">
                      {res.format === 'ico' ? '16–64px' : `${res.width} × ${res.height}`}
                    </td>
                    <td className="py-3 px-4">{renderDelta(res.originalSize, res.convertedSize)}</td>
                    <td className="py-3 px-4">
                      <div className="flex items-center justify-end gap-2">
                        {(res.format === 'svg' ||
                          res.format === 'png' ||
                          res.format === 'jpeg' ||
                          res.format === 'webp' ||
                          res.format === 'bmp') && (
                          <button
                            type="button"
                            onClick={() => {
                              setPreviewItem(res);
                              setPreviewZoom(1);
                              setPreviewPan({ x: 0, y: 0 });
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-[#d1d5db] hover:text-[#f3f4f6] bg-[#121316] border border-[#2c313b] rounded cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{t.converter.previewSvg}</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Safe Preview Modal (renders SVG via Blob URL in <img>, never raw HTML injection) */}
      {previewItem && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-3xl max-h-[88vh] rounded-xl bg-[#181b21] border border-[#2c313b] flex flex-col overflow-hidden">
            <div className="px-5 py-3 border-b border-[#252830] flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#f3f4f6] truncate" dir="ltr">
                  {previewItem.outputName}
                </p>
                <p className="text-[11px] font-mono tabular-nums text-[#9ca3af]">
                  {formatBytes(previewItem.convertedSize)} · {previewItem.width} × {previewItem.height}
                </p>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setPreviewZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                  aria-label={t.editor.zoomOut}
                  className="p-1.5 rounded text-[#d1d5db] hover:bg-[#22262e] cursor-pointer"
                >
                  <ZoomOut className="w-4 h-4" aria-hidden="true" />
                </button>
                <span className="w-11 text-center text-[11px] font-mono tabular-nums text-[#d1d5db]">
                  {Math.round(previewZoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
                  aria-label={t.editor.zoomIn}
                  className="p-1.5 rounded text-[#d1d5db] hover:bg-[#22262e] cursor-pointer"
                >
                  <ZoomIn className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewZoom(1);
                    setPreviewPan({ x: 0, y: 0 });
                  }}
                  title={t.editor.fit}
                  aria-label={t.editor.fit}
                  className="p-1.5 rounded text-[#d1d5db] hover:bg-[#22262e] cursor-pointer"
                >
                  <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                <span className="w-px h-4 bg-[#2c313b] mx-1" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => setPreviewItem(null)}
                  aria-label={t.actions.close}
                  className="p-1.5 text-[#9ca3af] hover:text-[#f3f4f6] rounded cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>
            <div
              onPointerDown={(e) => {
                previewPanRef.current = {
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: previewPan.x,
                  origY: previewPan.y,
                };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (!previewPanRef.current) return;
                setPreviewPan({
                  x: previewPanRef.current.origX + (e.clientX - previewPanRef.current.startX),
                  y: previewPanRef.current.origY + (e.clientY - previewPanRef.current.startY),
                });
              }}
              onPointerUp={() => {
                previewPanRef.current = null;
              }}
              className="flex-1 overflow-hidden p-6 checker-bg flex items-center justify-center min-h-[320px] cursor-grab active:cursor-grabbing select-none touch-none"
            >
              <img
                src={previewItem.previewUrl}
                alt={previewItem.outputName}
                onWheel={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const delta = e.deltaY < 0 ? 0.2 : -0.2;
                  setPreviewZoom((z) => {
                    const next = Math.max(0.5, Math.min(4, Number((z + delta).toFixed(2))));
                    if (next === 1) setPreviewPan({ x: 0, y: 0 });
                    return next;
                  });
                }}
                style={{
                  transform: `translate(${previewPan.x}px, ${previewPan.y}px) scale(${previewZoom})`,
                }}
                className="max-w-full max-h-[65vh] object-contain origin-center"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
