import { useEffect, useState } from 'react';
import { X, Download, Archive, Lock, Unlock, Loader2 } from 'lucide-react';
import { Language } from '../types/studio';
import { getTranslations } from '../i18n/translations';
import {
  buildBatchZip,
  formatBytes,
  stripExtension,
  triggerBlobDownload,
} from '../utils/imageEncoding';

interface ExportModalProps {
  lang: Language;
  fileName: string;
  baseWidth: number;
  baseHeight: number;
  onClose: () => void;
  onRenderBlob: (
    format: 'png' | 'jpeg' | 'webp',
    quality: number,
    scale: number,
    targetSize?: { width: number; height: number }
  ) => Promise<Blob | null>;
}

interface SizePreset {
  id: string;
  width: number;
  height: number;
  labelKey: 'presetIcon' | 'presetAvatar' | 'presetSquare' | 'presetStory' | 'presetHd' | 'presetFullHd';
}

const SIZE_PRESETS: SizePreset[] = [
  { id: '256x256', width: 256, height: 256, labelKey: 'presetIcon' },
  { id: '512x512', width: 512, height: 512, labelKey: 'presetAvatar' },
  { id: '1080x1080', width: 1080, height: 1080, labelKey: 'presetSquare' },
  { id: '1080x1920', width: 1080, height: 1920, labelKey: 'presetStory' },
  { id: '1280x720', width: 1280, height: 720, labelKey: 'presetHd' },
  { id: '1920x1080', width: 1920, height: 1080, labelKey: 'presetFullHd' },
];

export default function ExportModal({
  lang,
  fileName,
  baseWidth,
  baseHeight,
  onClose,
  onRenderBlob,
}: ExportModalProps) {
  const t = getTranslations(lang);
  const [mode, setMode] = useState<'single' | 'multi'>('single');
  const [format, setFormat] = useState<'png' | 'jpeg' | 'webp'>('png');
  const [quality, setQuality] = useState(0.92);
  const [outW, setOutW] = useState(Math.max(1, Math.round(baseWidth)));
  const [outH, setOutH] = useState(Math.max(1, Math.round(baseHeight)));
  const [lockRatio, setLockRatio] = useState(true);
  const [activePresetId, setActivePresetId] = useState<string>('original');

  // Multi-size export selection
  const [selectedSizes, setSelectedSizes] = useState<string[]>([
    'original',
    '1080x1080',
    '1920x1080',
  ]);
  const [includeCustomInMulti, setIncludeCustomInMulti] = useState(false);

  const [estimatedBytes, setEstimatedBytes] = useState<number | null>(null);
  const [rendering, setRendering] = useState(false);

  const aspect = baseWidth > 0 && baseHeight > 0 ? baseWidth / baseHeight : 1;

  // Live file size calculation for single export
  useEffect(() => {
    if (mode !== 'single') return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const blob = await onRenderBlob(format, quality, 1, {
          width: Math.max(1, outW),
          height: Math.max(1, outH),
        });
        if (!cancelled && blob) {
          setEstimatedBytes(blob.size);
        }
      } catch {
        if (!cancelled) setEstimatedBytes(null);
      }
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [mode, format, quality, outW, outH, onRenderBlob]);

  const handleWidthChange = (raw: string) => {
    const val = Math.max(16, Math.min(8000, Number(raw) || baseWidth));
    setActivePresetId('custom');
    setOutW(Math.round(val));
    if (lockRatio) {
      setOutH(Math.max(16, Math.round(val / aspect)));
    }
  };

  const handleHeightChange = (raw: string) => {
    const val = Math.max(16, Math.min(8000, Number(raw) || baseHeight));
    setActivePresetId('custom');
    setOutH(Math.round(val));
    if (lockRatio) {
      setOutW(Math.max(16, Math.round(val * aspect)));
    }
  };

  const applyScale = (sc: number) => {
    setActivePresetId(`scale-${sc}`);
    setOutW(Math.max(16, Math.round(baseWidth * sc)));
    setOutH(Math.max(16, Math.round(baseHeight * sc)));
  };

  const applyPreset = (id: string, w: number, h: number) => {
    setActivePresetId(id);
    setOutW(Math.max(16, Math.round(w)));
    setOutH(Math.max(16, Math.round(h)));
  };

  const toggleMultiSize = (id: string) => {
    setSelectedSizes((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleDownloadSingle = async () => {
    setRendering(true);
    try {
      const blob = await onRenderBlob(format, quality, 1, {
        width: Math.max(1, outW),
        height: Math.max(1, outH),
      });
      if (blob) {
        const ext = format === 'jpeg' ? 'jpg' : format;
        triggerBlobDownload(blob, `${stripExtension(fileName)}-${outW}x${outH}.${ext}`);
        onClose();
      }
    } finally {
      setRendering(false);
    }
  };

  const handleDownloadMultiZip = async () => {
    const ext = format === 'jpeg' ? 'jpg' : format;
    const baseName = stripExtension(fileName);
    const jobs: { label: string; width: number; height: number }[] = [];

    for (const id of selectedSizes) {
      if (id === 'original') {
        jobs.push({ label: `${baseWidth}x${baseHeight}`, width: baseWidth, height: baseHeight });
      } else {
        const found = SIZE_PRESETS.find((p) => p.id === id);
        if (found) {
          jobs.push({ label: found.id, width: found.width, height: found.height });
        }
      }
    }

    if (includeCustomInMulti) {
      jobs.push({ label: `${outW}x${outH}-custom`, width: outW, height: outH });
    }

    if (jobs.length === 0) return;

    setRendering(true);
    try {
      const entries: { outputName: string; blob: Blob }[] = [];
      for (const job of jobs) {
        const blob = await onRenderBlob(format, quality, 1, {
          width: job.width,
          height: job.height,
        });
        if (blob) {
          entries.push({
            outputName: `${baseName}-${job.label}.${ext}`,
            blob,
          });
        }
      }
      if (entries.length > 0) {
        const zipBlob = await buildBatchZip(entries);
        triggerBlobDownload(zipBlob, `pixora-${baseName}-sizes.zip`);
        onClose();
      }
    } finally {
      setRendering(false);
    }
  };

  const totalMultiCount = selectedSizes.length + (includeCustomInMulti ? 1 : 0);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
    >
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl bg-[#181b21] border border-[#2c313b] p-5 md:p-6 space-y-5">
        <div className="flex items-center justify-between border-b border-[#252830] pb-3.5">
          <h2 id="export-modal-title" className="text-base font-semibold text-[#f3f4f6]">
            {t.editor.exportTitle}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.actions.close}
            className="p-1.5 text-[#9ca3af] hover:text-[#f3f4f6] rounded cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Mode Switch: Single vs Multi-Size */}
        <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#121316] border border-[#252830]">
          <button
            type="button"
            onClick={() => setMode('single')}
            className={`py-2 px-3 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              mode === 'single'
                ? 'bg-[#252932] text-[#f3f4f6]'
                : 'text-[#9ca3af] hover:text-[#f3f4f6]'
            }`}
          >
            {t.editor.exportSingleTab}
          </button>
          <button
            type="button"
            onClick={() => setMode('multi')}
            className={`py-2 px-3 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              mode === 'multi'
                ? 'bg-[#252932] text-[#f3f4f6]'
                : 'text-[#9ca3af] hover:text-[#f3f4f6]'
            }`}
          >
            {t.editor.exportMultiTab}
          </button>
        </div>

        {/* Format */}
        <div className="space-y-2">
          <label className="block text-xs font-medium text-[#9ca3af]">
            {t.editor.format}
          </label>
          <div className="grid grid-cols-3 gap-2">
            {(['png', 'jpeg', 'webp'] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => setFormat(fmt)}
                className={`py-2 rounded-md text-xs font-semibold uppercase tracking-wide border transition-colors cursor-pointer ${
                  format === fmt
                    ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                    : 'bg-[#121316] border-[#2c313b] text-[#d1d5db] hover:border-[#4b5563]'
                }`}
              >
                {fmt === 'jpeg' ? 'JPG' : fmt.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        {/* Quality */}
        {format !== 'png' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#9ca3af]">{t.editor.quality}</span>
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

        {mode === 'single' ? (
          <>
            {/* Quick Scale Buttons */}
            <div className="space-y-2">
              <label className="block text-xs font-medium text-[#9ca3af]">
                {t.editor.scale}
              </label>
              <div className="grid grid-cols-4 gap-2">
                {[0.5, 1, 1.5, 2].map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    onClick={() => applyScale(sc)}
                    className={`py-1.5 rounded-md text-xs font-mono tabular-nums border transition-colors cursor-pointer ${
                      activePresetId === `scale-${sc}` || (sc === 1 && activePresetId === 'original')
                        ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                        : 'bg-[#121316] border-[#2c313b] text-[#d1d5db] hover:border-[#4b5563]'
                    }`}
                  >
                    {sc}×
                  </button>
                ))}
              </div>
            </div>

            {/* Custom Width x Height */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-[#9ca3af]">
                  {t.editor.customDimensions}
                </label>
                <button
                  type="button"
                  onClick={() => setLockRatio((l) => !l)}
                  className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded border cursor-pointer transition-colors ${
                    lockRatio
                      ? 'border-[#f0a43b]/60 text-[#f0a43b] bg-[#f0a43b]/10'
                      : 'border-[#2c313b] text-[#9ca3af]'
                  }`}
                >
                  {lockRatio ? (
                    <Lock className="w-3 h-3" aria-hidden="true" />
                  ) : (
                    <Unlock className="w-3 h-3" aria-hidden="true" />
                  )}
                  <span>{t.editor.keepRatio}</span>
                </button>
              </div>
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                <label className="space-y-1">
                  <span className="block text-[10px] text-[#8b929f]">{t.converter.width}</span>
                  <input
                    type="number"
                    min={16}
                    max={8000}
                    value={outW}
                    onChange={(e) => handleWidthChange(e.target.value)}
                    className="w-full px-3 py-2 rounded-md bg-[#121316] border border-[#2c313b] text-xs font-mono tabular-nums text-[#f3f4f6]"
                    dir="ltr"
                  />
                </label>
                <span className="text-xs text-[#6b7280] pt-4">×</span>
                <label className="space-y-1">
                  <span className="block text-[10px] text-[#8b929f]">{t.converter.height}</span>
                  <input
                    type="number"
                    min={16}
                    max={8000}
                    value={outH}
                    onChange={(e) => handleHeightChange(e.target.value)}
                    className="w-full px-3 py-2 rounded-md bg-[#121316] border border-[#2c313b] text-xs font-mono tabular-nums text-[#f3f4f6]"
                    dir="ltr"
                  />
                </label>
              </div>
            </div>

            {/* Ready Size Presets */}
            <div className="space-y-2">
              <label className="block text-xs font-medium text-[#9ca3af]">
                {t.editor.sizePresets}
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => applyPreset('original', baseWidth, baseHeight)}
                  className={`px-2 py-2 rounded-md border text-start transition-colors cursor-pointer ${
                    activePresetId === 'original'
                      ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                      : 'bg-[#121316] border-[#252830] text-[#d1d5db] hover:border-[#4b5563]'
                  }`}
                >
                  <div className="text-[11px] font-medium truncate">{t.editor.originalSize}</div>
                  <div className="text-[10px] font-mono tabular-nums opacity-75" dir="ltr">
                    {baseWidth} × {baseHeight}
                  </div>
                </button>
                {SIZE_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyPreset(p.id, p.width, p.height)}
                    className={`px-2 py-2 rounded-md border text-start transition-colors cursor-pointer ${
                      activePresetId === p.id
                        ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                        : 'bg-[#121316] border-[#252830] text-[#d1d5db] hover:border-[#4b5563]'
                    }`}
                  >
                    <div className="text-[11px] font-medium truncate">{t.editor[p.labelKey]}</div>
                    <div className="text-[10px] font-mono tabular-nums opacity-75" dir="ltr">
                      {p.width} × {p.height}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Live output summary */}
            <div className="rounded-lg bg-[#121316] border border-[#252830] p-4 grid grid-cols-2 gap-4 text-xs">
              <div>
                <p className="text-[#8b929f] mb-1">{t.editor.outputDimensions}</p>
                <p className="font-mono tabular-nums text-[#f3f4f6] font-medium" dir="ltr">
                  {outW} × {outH} px
                </p>
              </div>
              <div>
                <p className="text-[#8b929f] mb-1">{t.editor.estimatedSize}</p>
                <p className="font-mono tabular-nums text-[#f0a43b] font-semibold">
                  {estimatedBytes !== null ? formatBytes(estimatedBytes) : '—'}
                </p>
              </div>
            </div>
          </>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-[#9ca3af] leading-relaxed">{t.editor.multiSizeHint}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label
                className={`flex items-center justify-between gap-2 p-2.5 rounded-md border cursor-pointer transition-colors ${
                  selectedSizes.includes('original')
                    ? 'bg-[#f0a43b]/10 border-[#f0a43b]/60 text-[#f3f4f6]'
                    : 'bg-[#121316] border-[#252830] text-[#d1d5db]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <input
                    type="checkbox"
                    checked={selectedSizes.includes('original')}
                    onChange={() => toggleMultiSize('original')}
                    className="accent-[#f0a43b]"
                  />
                  <span className="text-xs font-medium truncate">{t.editor.originalSize}</span>
                </div>
                <span className="text-[10px] font-mono tabular-nums text-[#9ca3af]" dir="ltr">
                  {baseWidth}×{baseHeight}
                </span>
              </label>

              {SIZE_PRESETS.map((p) => {
                const checked = selectedSizes.includes(p.id);
                return (
                  <label
                    key={p.id}
                    className={`flex items-center justify-between gap-2 p-2.5 rounded-md border cursor-pointer transition-colors ${
                      checked
                        ? 'bg-[#f0a43b]/10 border-[#f0a43b]/60 text-[#f3f4f6]'
                        : 'bg-[#121316] border-[#252830] text-[#d1d5db]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleMultiSize(p.id)}
                        className="accent-[#f0a43b]"
                      />
                      <span className="text-xs font-medium truncate">{t.editor[p.labelKey]}</span>
                    </div>
                    <span className="text-[10px] font-mono tabular-nums text-[#9ca3af]" dir="ltr">
                      {p.width}×{p.height}
                    </span>
                  </label>
                );
              })}

              <label
                className={`flex items-center justify-between gap-2 p-2.5 rounded-md border cursor-pointer transition-colors sm:col-span-2 ${
                  includeCustomInMulti
                    ? 'bg-[#f0a43b]/10 border-[#f0a43b]/60 text-[#f3f4f6]'
                    : 'bg-[#121316] border-[#252830] text-[#d1d5db]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <input
                    type="checkbox"
                    checked={includeCustomInMulti}
                    onChange={(e) => setIncludeCustomInMulti(e.target.checked)}
                    className="accent-[#f0a43b]"
                  />
                  <span className="text-xs font-medium truncate">{t.editor.addCustomSize}</span>
                </div>
                <span className="text-[10px] font-mono tabular-nums text-[#9ca3af]" dir="ltr">
                  {outW}×{outH}
                </span>
              </label>
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-3 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-[#d1d5db] hover:text-[#f3f4f6] rounded-md border border-[#2c313b] cursor-pointer"
          >
            {t.actions.cancel}
          </button>
          {mode === 'single' ? (
            <button
              type="button"
              disabled={rendering}
              onClick={handleDownloadSingle}
              className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-[#121316] bg-[#f0a43b] hover:bg-[#f5b357] rounded-md transition-colors cursor-pointer disabled:opacity-60"
            >
              {rendering ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{rendering ? t.editor.exportingSizes : t.editor.saveAndDownload}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={rendering || totalMultiCount === 0}
              onClick={handleDownloadMultiZip}
              className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-[#121316] bg-[#f0a43b] hover:bg-[#f5b357] rounded-md transition-colors cursor-pointer disabled:opacity-50"
            >
              {rendering ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Archive className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>
                {rendering
                  ? t.editor.exportingSizes
                  : `${t.editor.downloadMultiZip} (${totalMultiCount})`}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
