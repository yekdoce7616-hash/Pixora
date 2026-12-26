import { useEffect, useState } from 'react';
import {
  Download,
  FilePlus2,
  Loader2,
  Save,
  X,
} from 'lucide-react';
import { ConvertFormat, Language } from '../types/studio';
import {
  convertImage,
  formatBytes,
  formatExtension,
  stripExtension,
  triggerBlobDownload,
} from '../utils/imageEncoding';

export interface NewFilePayload {
  name: string;
  dataUrl: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
}

interface NewFileModalProps {
  lang: Language;
  onClose: () => void;
  onCreate: (payload: NewFilePayload) => Promise<void> | void;
}

const CANVAS_PRESETS = [
  { id: 'ig-post', labelFa: 'پست اینستاگرام', labelEn: 'Instagram Post', w: 1080, h: 1080 },
  { id: 'ig-story', labelFa: 'استوری / ریلز', labelEn: 'Story / Reels', w: 1080, h: 1920 },
  { id: 'fhd', labelFa: 'فول اچ‌دی (16:9)', labelEn: 'Full HD (16:9)', w: 1920, h: 1080 },
  { id: 'yt', labelFa: 'تامبنیل یوتیوب', labelEn: 'YouTube Thumb', w: 1280, h: 720 },
  { id: 'a4', labelFa: 'A4 عمودی', labelEn: 'A4 Portrait', w: 1240, h: 1754 },
  { id: 'sq2k', labelFa: 'مربع ۲K', labelEn: 'Square 2K', w: 2000, h: 2000 },
];

type BgChoice = 'white' | 'transparent' | 'black' | 'custom';

export function NewFileModal({ lang, onClose, onCreate }: NewFileModalProps) {
  const isFa = lang === 'fa';
  const [name, setName] = useState(isFa ? 'طرح-جدید' : 'untitled-design');
  const [width, setWidth] = useState(1080);
  const [height, setHeight] = useState(1080);
  const [bgChoice, setBgChoice] = useState<BgChoice>('white');
  const [customColor, setCustomColor] = useState('#181b21');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const w = Math.max(64, Math.min(4096, Math.round(Number(width) || 1080)));
    const h = Math.max(64, Math.min(4096, Math.round(Number(height) || 1080)));
    setCreating(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (ctx && bgChoice !== 'transparent') {
        ctx.fillStyle =
          bgChoice === 'white'
            ? '#ffffff'
            : bgChoice === 'black'
              ? '#000000'
              : customColor;
        ctx.fillRect(0, 0, w, h);
      }

      const dataUrl = canvas.toDataURL('image/png');
      const approxBytes = Math.round(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4);
      const cleanBase = stripExtension((name.trim() || 'untitled').replace(/[\\/:*?"<>|]/g, '-'));
      await onCreate({
        name: `${cleanBase}.png`,
        dataUrl,
        mimeType: 'image/png',
        sizeBytes: Math.max(128, approxBytes),
        width: w,
        height: h,
      });
      onClose();
    } finally {
      setCreating(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isFa ? 'ایجاد فایل جدید' : 'New File'}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-lg rounded-xl bg-[#171a20] border border-[#2c313b] shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[#252830] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#f0a43b]/15 border border-[#f0a43b]/40 flex items-center justify-center text-[#f0a43b]">
              <FilePlus2 className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#f3f4f6]">
                {isFa ? 'فایل جدید' : 'New File'}
              </h2>
              <p className="text-[11px] text-[#9ca3af]">
                {isFa
                  ? 'یک بوم خالی بسازید تا در تمام بخش‌های برنامه باز شود.'
                  : 'Create a blank canvas available across all workspaces.'}
              </p>
            </div>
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

        <div className="p-5 space-y-5">
          {/* File Name */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[#d1d5db] block">
              {isFa ? 'نام فایل' : 'File Name'}
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={isFa ? 'مثلاً طرح-جدید' : 'untitled-design'}
              className="w-full px-3 py-2 rounded-md bg-[#121316] border border-[#2c313b] focus:border-[#f0a43b] focus:outline-none text-sm text-[#f3f4f6]"
            />
          </div>

          {/* Presets */}
          <div className="space-y-2">
            <p className="text-xs font-medium text-[#d1d5db]">
              {isFa ? 'اندازه‌های آماده' : 'Presets'}
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {CANVAS_PRESETS.map((p) => {
                const active = width === p.w && height === p.h;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setWidth(p.w);
                      setHeight(p.h);
                    }}
                    className={`p-2 rounded-md border text-start transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                        : 'bg-[#121316] border-[#2c313b] text-[#d1d5db] hover:border-[#4b5563]'
                    }`}
                  >
                    <p className="text-[11px] font-semibold truncate">
                      {isFa ? p.labelFa : p.labelEn}
                    </p>
                    <p className="text-[10px] font-mono opacity-80" dir="ltr">
                      {p.w} × {p.h}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Width & Height */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs text-[#9ca3af] block">
                {isFa ? 'عرض (پیکسل)' : 'Width (px)'}
              </label>
              <input
                type="number"
                min={64}
                max={4096}
                value={width}
                onChange={(e) => setWidth(Number(e.target.value))}
                dir="ltr"
                className="w-full px-3 py-2 rounded-md bg-[#121316] border border-[#2c313b] focus:border-[#f0a43b] focus:outline-none text-sm font-mono text-[#f3f4f6]"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-[#9ca3af] block">
                {isFa ? 'ارتفاع (پیکسل)' : 'Height (px)'}
              </label>
              <input
                type="number"
                min={64}
                max={4096}
                value={height}
                onChange={(e) => setHeight(Number(e.target.value))}
                dir="ltr"
                className="w-full px-3 py-2 rounded-md bg-[#121316] border border-[#2c313b] focus:border-[#f0a43b] focus:outline-none text-sm font-mono text-[#f3f4f6]"
              />
            </div>
          </div>

          {/* Background */}
          <div className="space-y-2">
            <p className="text-xs font-medium text-[#d1d5db]">
              {isFa ? 'پس‌زمینه' : 'Background'}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'white', label: isFa ? 'سفید' : 'White' },
                  { id: 'transparent', label: isFa ? 'شفاف' : 'Transparent' },
                  { id: 'black', label: isFa ? 'مشکی' : 'Black' },
                  { id: 'custom', label: isFa ? 'رنگ دلخواه' : 'Custom' },
                ] as const
              ).map((bg) => (
                <button
                  key={bg.id}
                  type="button"
                  onClick={() => setBgChoice(bg.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium border cursor-pointer transition-colors ${
                    bgChoice === bg.id
                      ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                      : 'bg-[#121316] border-[#2c313b] text-[#d1d5db] hover:border-[#4b5563]'
                  }`}
                >
                  {bg.label}
                </button>
              ))}
              {bgChoice === 'custom' && (
                <input
                  type="color"
                  value={customColor}
                  onChange={(e) => setCustomColor(e.target.value)}
                  className="w-8 h-8 rounded border border-[#2c313b] bg-transparent cursor-pointer"
                />
              )}
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 bg-[#121316] border-t border-[#252830] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-[#d1d5db] bg-[#1c1f26] hover:bg-[#252932] border border-[#2c313b] rounded-md cursor-pointer"
          >
            {isFa ? 'انصراف' : 'Cancel'}
          </button>
          <button
            type="submit"
            disabled={creating}
            className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-[#121316] bg-[#f0a43b] hover:bg-[#f5b357] rounded-md cursor-pointer disabled:opacity-50"
          >
            {creating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <FilePlus2 className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{isFa ? 'ایجاد فایل جدید' : 'Create File'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}

interface SaveAsModalProps {
  lang: Language;
  defaultName: string;
  sourceDataUrl: string;
  width: number;
  height: number;
  onClose: () => void;
  onSaveCopyToHistory?: (payload: {
    name: string;
    dataUrl: string;
    mimeType: string;
    width: number;
    height: number;
    sizeBytes: number;
  }) => Promise<void>;
}

const SAVE_FORMATS: { id: ConvertFormat; label: string }[] = [
  { id: 'png', label: 'PNG' },
  { id: 'jpeg', label: 'JPG' },
  { id: 'webp', label: 'WEBP' },
  { id: 'bmp', label: 'BMP' },
  { id: 'ico', label: 'ICO' },
  { id: 'pdf', label: 'PDF' },
  { id: 'svg', label: 'SVG' },
];

export function SaveAsModal({
  lang,
  defaultName,
  sourceDataUrl,
  width,
  height,
  onClose,
  onSaveCopyToHistory,
}: SaveAsModalProps) {
  const isFa = lang === 'fa';
  const [fileName, setFileName] = useState(stripExtension(defaultName));
  const [format, setFormat] = useState<ConvertFormat>('png');
  const [quality, setQuality] = useState(0.92);
  const [saveToProjects, setSaveToProjects] = useState(true);
  const [saving, setSaving] = useState(false);
  const [estSize, setEstSize] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    const t = window.setTimeout(async () => {
      try {
        const res = await convertImage(
          sourceDataUrl,
          `${fileName.trim() || 'image'}.png`,
          {
            format,
            quality,
            bgColor: '#ffffff',
            pdfPageMode: 'fit',
            svgMode: 'vectorize',
            vectorPreset: 'balanced',
          }
        );
        if (!cancelled) setEstSize(res.blob.size);
      } catch {
        if (!cancelled) setEstSize(null);
      }
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [sourceDataUrl, fileName, format, quality]);

  const handleSaveAs = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    try {
      const cleanBase = stripExtension((fileName.trim() || 'image').replace(/[\\/:*?"<>|]/g, '-'));
      const out = await convertImage(sourceDataUrl, `${cleanBase}.png`, {
        format,
        quality,
        bgColor: '#ffffff',
        pdfPageMode: 'fit',
        svgMode: 'vectorize',
        vectorPreset: 'balanced',
      });
      const finalName = `${cleanBase}.${formatExtension(format)}`;
      triggerBlobDownload(out.blob, finalName);

      if (saveToProjects && onSaveCopyToHistory) {
        await onSaveCopyToHistory({
          name: finalName,
          dataUrl: sourceDataUrl,
          mimeType: format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png',
          width: out.width || width,
          height: out.height || height,
          sizeBytes: out.blob.size,
        });
      }
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : isFa
            ? 'ذخیره فایل ناموفق بود.'
            : 'Failed to save file.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isFa ? 'ذخیره با نام دیگر (Save As)' : 'Save As'}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void handleSaveAs(e)}
        className="w-full max-w-md rounded-xl bg-[#171a20] border border-[#2c313b] shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[#252830] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#f0a43b]/15 border border-[#f0a43b]/40 flex items-center justify-center text-[#f0a43b]">
              <Save className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#f3f4f6]">
                {isFa ? 'ذخیره با نام دیگر (Save As)' : 'Save As'}
              </h2>
              <p className="text-[11px] font-mono text-[#9ca3af]" dir="ltr">
                {width} × {height} px{estSize ? ` · ${formatBytes(estSize)}` : ''}
              </p>
            </div>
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

        <div className="p-5 space-y-4">
          {/* Thumbnail preview */}
          <div className="checker-bg rounded-lg border border-[#252830] h-32 p-2 flex items-center justify-center overflow-hidden">
            <img
              src={sourceDataUrl}
              alt={fileName}
              className="max-h-full max-w-full object-contain rounded shadow"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[#d1d5db] block">
              {isFa ? 'نام جدید فایل' : 'File Name'}
            </label>
            <div className="flex items-center rounded-md bg-[#121316] border border-[#2c313b] focus-within:border-[#f0a43b] overflow-hidden">
              <input
                type="text"
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
                dir="ltr"
                className="flex-1 px-3 py-2 bg-transparent text-sm text-[#f3f4f6] focus:outline-none"
              />
              <span className="px-2.5 text-xs font-mono text-[#9ca3af] border-s border-[#252830]">
                .{formatExtension(format)}
              </span>
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-medium text-[#d1d5db]">
              {isFa ? 'فرمت خروجی' : 'Format'}
            </p>
            <div className="grid grid-cols-4 gap-1.5">
              {SAVE_FORMATS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFormat(f.id)}
                  className={`py-1.5 rounded text-xs font-mono font-semibold border cursor-pointer transition-colors ${
                    format === f.id
                      ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                      : 'bg-[#121316] border-[#2c313b] text-[#d1d5db] hover:border-[#4b5563]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {(format === 'jpeg' || format === 'webp' || format === 'pdf') && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#9ca3af]">{isFa ? 'کیفیت' : 'Quality'}</span>
                <span className="font-mono tabular-nums text-[#f3f4f6]">
                  {Math.round(quality * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.2}
                max={1}
                step={0.02}
                value={quality}
                onChange={(e) => setQuality(Number(e.target.value))}
                className="w-full studio-slider"
              />
            </div>
          )}

          <label className="flex items-center justify-between gap-3 text-xs text-[#d1d5db] cursor-pointer pt-1">
            <span>
              {isFa
                ? 'ذخیره یک کپی در پروژه‌های اخیر برنامه'
                : 'Also save copy to Recent Projects'}
            </span>
            <input
              type="checkbox"
              checked={saveToProjects}
              onChange={(e) => setSaveToProjects(e.target.checked)}
              className="w-4 h-4 accent-[#f0a43b]"
            />
          </label>

          {errorMsg && (
            <div className="p-2.5 rounded-lg bg-[#dc2626]/10 border border-[#dc2626]/35 text-xs text-[#fca5a5]">
              {errorMsg}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 bg-[#121316] border-t border-[#252830] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-[#d1d5db] bg-[#1c1f26] hover:bg-[#252932] border border-[#2c313b] rounded-md cursor-pointer"
          >
            {isFa ? 'انصراف' : 'Cancel'}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-[#121316] bg-[#f0a43b] hover:bg-[#f5b357] rounded-md cursor-pointer disabled:opacity-50"
          >
            {saving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{isFa ? 'ذخیره و دانلود' : 'Save & Download'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
