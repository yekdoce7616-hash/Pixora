import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Maximize2,
  Upload,
  Download,
  Archive,
  Lock,
  Unlock,
  Loader2,
  SlidersHorizontal,
  ArrowRight,
  Check,
} from 'lucide-react';
import { ActiveImage, Language, ResizerExportState } from '../types/studio';
import {
  formatBytes,
  stripExtension,
} from '../utils/imageEncoding';
import FileMenuGuideButton from './FileMenuGuideButton';

interface ResizerViewProps {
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
  onRegisterResizeState?: (getter: (() => ResizerExportState | null) | null) => void;
}

type FitMode = 'cover' | 'contain' | 'stretch';
type BackdropMode = 'blur' | 'white' | 'black' | 'charcoal' | 'custom';
type PlatformId = 'all' | 'instagram' | 'tiktok' | 'youtube' | 'messaging' | 'web';

interface SocialPreset {
  id: string;
  platform: Exclude<PlatformId, 'all'>;
  nameFa: string;
  nameEn: string;
  width: number;
  height: number;
}

const SOCIAL_PRESETS: SocialPreset[] = [
  // Instagram
  { id: 'ig-square', platform: 'instagram', nameFa: 'پست مربع اینستاگرام', nameEn: 'Instagram Square Post', width: 1080, height: 1080 },
  { id: 'ig-portrait', platform: 'instagram', nameFa: 'پست عمودی اینستاگرام', nameEn: 'Instagram Portrait Post', width: 1080, height: 1350 },
  { id: 'ig-landscape', platform: 'instagram', nameFa: 'پست افقی اینستاگرام', nameEn: 'Instagram Landscape Post', width: 1080, height: 566 },
  { id: 'ig-story', platform: 'instagram', nameFa: 'استوری و ریلز اینستاگرام', nameEn: 'Instagram Story / Reel', width: 1080, height: 1920 },
  { id: 'ig-profile', platform: 'instagram', nameFa: 'پروفایل اینستاگرام', nameEn: 'Instagram Profile', width: 320, height: 320 },
  // TikTok
  { id: 'tt-video', platform: 'tiktok', nameFa: 'کاور و ویدیو تیک‌تاک', nameEn: 'TikTok Cover / Video', width: 1080, height: 1920 },
  { id: 'tt-profile', platform: 'tiktok', nameFa: 'پروفایل تیک‌تاک', nameEn: 'TikTok Profile', width: 200, height: 200 },
  // YouTube
  { id: 'yt-thumb', platform: 'youtube', nameFa: 'تامبنیل یوتیوب', nameEn: 'YouTube Thumbnail', width: 1280, height: 720 },
  { id: 'yt-banner', platform: 'youtube', nameFa: 'بنر کانال یوتیوب', nameEn: 'YouTube Channel Banner', width: 2560, height: 1440 },
  { id: 'yt-shorts', platform: 'youtube', nameFa: 'یوتیوب شورتس', nameEn: 'YouTube Shorts', width: 1080, height: 1920 },
  // Messaging & X
  { id: 'tg-sticker', platform: 'messaging', nameFa: 'استیکر تلگرام', nameEn: 'Telegram Sticker', width: 512, height: 512 },
  { id: 'wa-profile', platform: 'messaging', nameFa: 'پروفایل واتساپ', nameEn: 'WhatsApp Profile', width: 500, height: 500 },
  { id: 'x-post', platform: 'messaging', nameFa: 'پست X (توییتر)', nameEn: 'X Post', width: 1200, height: 675 },
  { id: 'x-header', platform: 'messaging', nameFa: 'هدر X (توییتر)', nameEn: 'X Header', width: 1500, height: 500 },
  // Web / Standard
  { id: 'web-fhd', platform: 'web', nameFa: 'Full HD (افقی)', nameEn: 'Full HD (16:9)', width: 1920, height: 1080 },
  { id: 'web-4k', platform: 'web', nameFa: '4K Ultra HD', nameEn: '4K Ultra HD', width: 3840, height: 2160 },
  { id: 'web-icon', platform: 'web', nameFa: 'آیکون کوچک', nameEn: 'Small Icon', width: 256, height: 256 },
];

const PLATFORMS: { id: PlatformId; labelFa: string; labelEn: string }[] = [
  { id: 'all', labelFa: 'همه', labelEn: 'All' },
  { id: 'instagram', labelFa: 'اینستاگرام', labelEn: 'Instagram' },
  { id: 'tiktok', labelFa: 'تیک‌تاک', labelEn: 'TikTok' },
  { id: 'youtube', labelFa: 'یوتیوب', labelEn: 'YouTube' },
  { id: 'messaging', labelFa: 'تلگرام / واتساپ / X', labelEn: 'Telegram / X' },
  { id: 'web', labelFa: 'وب و استاندارد', labelEn: 'Web / HD' },
];

function drawResizedFrame(
  targetCanvas: HTMLCanvasElement,
  img: HTMLImageElement,
  outW: number,
  outH: number,
  fitMode: FitMode,
  backdropMode: BackdropMode,
  customBg: string
): void {
  const w = Math.max(16, Math.round(outW));
  const h = Math.max(16, Math.round(outH));
  if (targetCanvas.width !== w || targetCanvas.height !== h) {
    targetCanvas.width = w;
    targetCanvas.height = h;
  }
  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, w, h);

  const srcW = img.naturalWidth || 1;
  const srcH = img.naturalHeight || 1;

  if (fitMode === 'stretch') {
    ctx.drawImage(img, 0, 0, w, h);
    return;
  }

  if (fitMode === 'cover') {
    const scale = Math.max(w / srcW, h / srcH);
    const drawW = srcW * scale;
    const drawH = srcH * scale;
    const dx = (w - drawW) / 2;
    const dy = (h - drawH) / 2;
    ctx.drawImage(img, dx, dy, drawW, drawH);
    return;
  }

  // Smart no-crop mode: ambient blurred/solid backdrop + full sharp photo with subtle studio shadow
  if (backdropMode === 'blur') {
    const bgScale = Math.max(w / srcW, h / srcH) * 1.15;
    const bw = srcW * bgScale;
    const bh = srcH * bgScale;
    ctx.save();
    ctx.filter = `blur(${Math.max(22, Math.round(Math.min(w, h) * 0.042))}px) brightness(0.76) saturate(1.12)`;
    ctx.drawImage(img, (w - bw) / 2, (h - bh) / 2, bw, bh);
    ctx.restore();
    // Subtle dark vignette over blurred backdrop so the foreground photo pops crisply
    const vig = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.25, w / 2, h / 2, Math.max(w, h) * 0.75);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,0,0.28)');
    ctx.save();
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  } else {
    ctx.fillStyle =
      backdropMode === 'white'
        ? '#ffffff'
        : backdropMode === 'black'
          ? '#000000'
          : backdropMode === 'charcoal'
            ? '#181b21'
            : customBg;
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
  ctx.drawImage(img, fx, fy, fw, fh);
  ctx.restore();
}

export default function ResizerView({
  lang,
  activeImage,
  onGoToEditor,
  onGuideToFileMenu,
  onSendImageToWorkspace,
  onRegisterResizeState,
}: ResizerViewProps) {
  const isFa = lang === 'fa';
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const [platform, setPlatform] = useState<PlatformId>('all');
  const [selectedPresetId, setSelectedPresetId] = useState<string>('ig-square');
  const [targetW, setTargetW] = useState<number>(1080);
  const [targetH, setTargetH] = useState<number>(1080);
  const [lockRatio, setLockRatio] = useState<boolean>(false);
  const [fitMode, setFitMode] = useState<FitMode>('contain');
  const [backdropMode, setBackdropMode] = useState<BackdropMode>('blur');
  const [customBg, setCustomBg] = useState<string>('#1e222b');
  const [format, setFormat] = useState<'jpeg' | 'png' | 'webp'>('jpeg');
  const [quality, setQuality] = useState<number>(0.92);

  const [batchIds, setBatchIds] = useState<string[]>([
    'ig-square',
    'ig-story',
    'tt-video',
  ]);
  const [imgReady, setImgReady] = useState(0);
  const [estimatedBytes, setEstimatedBytes] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);

  // Load image on activeImage change
  useEffect(() => {
    setTouched(false);
    if (!activeImage) {
      imgRef.current = null;
      setEstimatedBytes(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      imgRef.current = img;
      setImgReady((v) => v + 1);
    };
    img.src = activeImage.dataUrl;
    return () => {
      cancelled = true;
    };
  }, [activeImage?.id, activeImage?.dataUrl]);

  // Draw live preview canvas & estimate actual output bytes
  useEffect(() => {
    const img = imgRef.current;
    const canvas = previewCanvasRef.current;
    if (!img || !canvas || !activeImage) return;

    // Preview capped to 1080px longest side for instant responsiveness
    const previewScale = Math.min(1, 1080 / Math.max(targetW, targetH));
    const pw = Math.max(16, Math.round(targetW * previewScale));
    const ph = Math.max(16, Math.round(targetH * previewScale));
    drawResizedFrame(canvas, img, pw, ph, fitMode, backdropMode, customBg);

    let cancelled = false;
    const timer = window.setTimeout(() => {
      const off = document.createElement('canvas');
      drawResizedFrame(off, img, targetW, targetH, fitMode, backdropMode, customBg);
      const mime =
        format === 'png' ? 'image/png' : format === 'webp' ? 'image/webp' : 'image/jpeg';
      off.toBlob(
        (blob) => {
          if (!cancelled && blob) setEstimatedBytes(blob.size);
        },
        mime,
        format === 'png' ? undefined : quality
      );
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [imgReady, activeImage, targetW, targetH, fitMode, backdropMode, customBg, format, quality]);

  const filteredPresets = useMemo(
    () =>
      platform === 'all'
        ? SOCIAL_PRESETS
        : SOCIAL_PRESETS.filter((p) => p.platform === platform),
    [platform]
  );

  const aspectRatio = activeImage ? activeImage.width / Math.max(1, activeImage.height) : 1;

  const handleSelectPreset = (p: SocialPreset) => {
    setTouched(true);
    setSelectedPresetId(p.id);
    setTargetW(p.width);
    setTargetH(p.height);
    setLockRatio(false);
  };

  useEffect(() => {
    if (!onRegisterResizeState) return;
    onRegisterResizeState(() => {
      if (!activeImage) return null;
      const preset = SOCIAL_PRESETS.find((p) => p.id === selectedPresetId);
      const presetLabel = preset ? (isFa ? preset.nameFa : preset.nameEn) : '';
      return {
        hasChanges: touched,
        targetW,
        targetH,
        fitMode,
        backdropMode,
        customBg,
        format,
        quality,
        presetLabel,
      };
    });
    return () => onRegisterResizeState(null);
  }, [
    onRegisterResizeState,
    activeImage,
    touched,
    selectedPresetId,
    targetW,
    targetH,
    fitMode,
    backdropMode,
    customBg,
    format,
    quality,
    isFa,
  ]);

  const toggleBatchId = (id: string) => {
    setBatchIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const renderBlobForSize = (w: number, h: number): Promise<Blob | null> => {
    const img = imgRef.current;
    if (!img) return Promise.resolve(null);
    const off = document.createElement('canvas');
    drawResizedFrame(off, img, w, h, fitMode, backdropMode, customBg);
    const mime =
      format === 'png' ? 'image/png' : format === 'webp' ? 'image/webp' : 'image/jpeg';
    return new Promise((resolve) => {
      off.toBlob((b) => resolve(b), mime, format === 'png' ? undefined : quality);
    });
  };

  const handleSendToEditor = async () => {
    if (!activeImage) return;
    const blob = await renderBlobForSize(targetW, targetH);
    if (!blob) return;
    const dataUrl = await new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.readAsDataURL(blob);
    });
    const mime =
      format === 'png' ? 'image/png' : format === 'webp' ? 'image/webp' : 'image/jpeg';
    onSendImageToWorkspace(
      dataUrl,
      `${stripExtension(activeImage.name)}-${targetW}x${targetH}.${format === 'jpeg' ? 'jpg' : format}`,
      mime,
      targetW,
      targetH,
      blob.size,
      'editor'
    );
  };

  if (!activeImage) {
    return (
      <div className="max-w-xl mx-auto px-4 py-24 text-center space-y-4">
        <div className="w-14 h-14 mx-auto rounded-xl bg-[#1a1d24] border border-[#2c313b] flex items-center justify-center text-[#f0a43b]">
          <Maximize2 className="w-6 h-6" aria-hidden="true" />
        </div>
        <h2 className="text-xl font-semibold text-[#f3f4f6]">
          {isFa ? 'عکسی برای تغییر سایز باز نشده' : 'No image open'}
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
    );
  }

  return (
    <div className="max-w-[1280px] mx-auto px-4 md:px-8 pt-8 pb-24 md:pb-14 space-y-7">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#252830] pb-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-[#f3f4f6]">
            {isFa ? 'تغییر سایز و ابعاد شبکه‌های اجتماعی' : 'Resize for Social Media & Web'}
          </h1>
          <p className="text-xs text-[#9ca3af] mt-1">
            {isFa
              ? 'تبدیل سریع عکس به سایز پست و استوری اینستاگرام، تیک‌تاک، یوتیوب، تلگرام و ابعاد دلخواه'
              : 'One-click conversion to Instagram posts/stories, TikTok, YouTube, Telegram, and custom sizes'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleSendToEditor()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-[#d1d5db] bg-[#1c1f26] hover:bg-[#252932] border border-[#2c313b] rounded-md cursor-pointer"
        >
          <SlidersHorizontal className="w-3.5 h-3.5 text-[#f0a43b]" aria-hidden="true" />
          <span>{isFa ? 'باز کردن این سایز در ویرایش عکس' : 'Open Resized in Editor'}</span>
        </button>
      </div>

      {/* Main 2-column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Live Preview + Before/After Stats */}
        <div className="lg:col-span-6 space-y-4">
          <div className="rounded-xl border border-[#252830] bg-[#0d0e11] p-4 flex items-center justify-center min-h-[340px] max-h-[60vh]">
            <canvas
              ref={previewCanvasRef}
              className="max-w-full max-h-[54vh] w-auto h-auto rounded shadow-2xl border border-[#252830]"
            />
          </div>

          {/* Before -> After Dimension & File Size Strip */}
          <div className="rounded-xl bg-[#171a20] border border-[#252830] p-4 grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-xs">
            <div>
              <p className="text-[11px] text-[#8b929f] mb-1">
                {isFa ? 'اندازه و حجم قبلی' : 'Before'}
              </p>
              <p className="font-mono tabular-nums text-[#f3f4f6] font-medium" dir="ltr">
                {activeImage.width} × {activeImage.height} px
              </p>
              <p className="font-mono tabular-nums text-[#9ca3af] text-[11px]">
                {formatBytes(activeImage.sizeBytes)}
              </p>
            </div>
            <ArrowRight
              className={`w-4 h-4 text-[#f0a43b] ${isFa ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
            <div className="text-end">
              <p className="text-[11px] text-[#f0a43b] mb-1">
                {isFa ? 'اندازه و حجم جدید' : 'After'}
              </p>
              <p className="font-mono tabular-nums text-[#f3f4f6] font-semibold" dir="ltr">
                {targetW} × {targetH} px
              </p>
              <p className="font-mono tabular-nums text-[#f0a43b] text-[11px]">
                {estimatedBytes !== null ? formatBytes(estimatedBytes) : '—'}
              </p>
            </div>
          </div>

          {/* Fit Mode & Backdrop Controls */}
          <div className="rounded-xl bg-[#171a20] border border-[#252830] p-4 space-y-4">
            <div className="space-y-2">
              <span className="block text-xs font-medium text-[#c5cad3]">
                {isFa ? 'نحوه جاگذاری عکس در کادر' : 'Fit Mode'}
              </span>
              <div className="grid grid-cols-3 gap-2">
                {([
                  { id: 'contain', label: isFa ? 'هوشمند (بدون برش)' : 'Smart Fit' },
                  { id: 'cover', label: isFa ? 'پرکردن کادر' : 'Cover (Crop)' },
                  { id: 'stretch', label: isFa ? 'کشیدن' : 'Stretch' },
                ] as const).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setFitMode(m.id);
                      setTouched(true);
                    }}
                    className={`py-2 px-2 rounded-md text-xs border transition-colors cursor-pointer ${
                      fitMode === m.id
                        ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                        : 'bg-[#121316] border-[#2c313b] text-[#d1d5db]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            {fitMode === 'contain' && (
              <div className="space-y-2">
                <span className="block text-xs font-medium text-[#c5cad3]">
                  {isFa ? 'پس‌زمینه اطراف عکس' : 'Backdrop Fill'}
                </span>
                <div className="grid grid-cols-5 gap-2">
                  {([
                    { id: 'blur', label: isFa ? 'محو' : 'Blur' },
                    { id: 'white', label: isFa ? 'سفید' : 'White' },
                    { id: 'charcoal', label: isFa ? 'ذغالی' : 'Dark' },
                    { id: 'black', label: isFa ? 'مشکی' : 'Black' },
                  ] as const).map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => {
                        setBackdropMode(b.id);
                        setTouched(true);
                      }}
                      className={`py-1.5 rounded text-[11px] border cursor-pointer ${
                        backdropMode === b.id
                          ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                          : 'bg-[#121316] border-[#2c313b] text-[#d1d5db]'
                      }`}
                    >
                      {b.label}
                    </button>
                  ))}
                  <label
                    className={`h-8 rounded border overflow-hidden cursor-pointer block ${
                      backdropMode === 'custom'
                        ? 'border-[#f0a43b] ring-1 ring-[#f0a43b]'
                        : 'border-[#2c313b]'
                    }`}
                    style={{ backgroundColor: customBg }}
                  >
                    <input
                      type="color"
                      value={customBg}
                      onChange={(e) => {
                        setCustomBg(e.target.value);
                        setBackdropMode('custom');
                      }}
                      className="opacity-0 w-full h-full cursor-pointer"
                    />
                  </label>
                </div>
              </div>
            )}

            {/* Format + Quality */}
            <div className="grid grid-cols-3 gap-2">
              {(['jpeg', 'png', 'webp'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => {
                    setFormat(fmt);
                    setTouched(true);
                  }}
                  className={`py-1.5 rounded-md text-xs font-semibold uppercase border cursor-pointer ${
                    format === fmt
                      ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                      : 'bg-[#121316] border-[#2c313b] text-[#d1d5db]'
                  }`}
                >
                  {fmt === 'jpeg' ? 'JPG' : fmt.toUpperCase()}
                </button>
              ))}
            </div>
            {format !== 'png' && (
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
          </div>
        </div>

        {/* Right: Platform Quick Buttons, Custom Size & Multi-ZIP */}
        <div className="lg:col-span-6 space-y-5">
          {/* Custom W x H */}
          <div className="rounded-xl bg-[#171a20] border border-[#252830] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#f3f4f6]">
                {isFa ? 'ابعاد دلخواه (پیکسل)' : 'Custom Dimensions (px)'}
              </span>
              <button
                type="button"
                onClick={() => setLockRatio((l) => !l)}
                className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded border cursor-pointer ${
                  lockRatio
                    ? 'border-[#f0a43b]/60 text-[#f0a43b] bg-[#f0a43b]/10'
                    : 'border-[#2c313b] text-[#9ca3af]'
                }`}
              >
                {lockRatio ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                <span>{isFa ? 'حفظ تناسب' : 'Lock ratio'}</span>
              </button>
            </div>
            <div className="grid grid-cols-[1fr_auto_1fr] gap-2 items-center">
              <input
                type="number"
                min={16}
                max={8000}
                value={targetW}
                onChange={(e) => {
                  const val = Math.max(16, Math.min(8000, Number(e.target.value) || 1080));
                  setTouched(true);
                  setSelectedPresetId('custom');
                  setTargetW(Math.round(val));
                  if (lockRatio) setTargetH(Math.max(16, Math.round(val / aspectRatio)));
                }}
                className="w-full px-3 py-2 rounded-md bg-[#121316] border border-[#2c313b] text-xs font-mono tabular-nums text-[#f3f4f6]"
                dir="ltr"
                aria-label={isFa ? 'عرض' : 'Width'}
              />
              <span className="text-xs text-[#6b7280]">×</span>
              <input
                type="number"
                min={16}
                max={8000}
                value={targetH}
                onChange={(e) => {
                  const val = Math.max(16, Math.min(8000, Number(e.target.value) || 1080));
                  setTouched(true);
                  setSelectedPresetId('custom');
                  setTargetH(Math.round(val));
                  if (lockRatio) setTargetW(Math.max(16, Math.round(val * aspectRatio)));
                }}
                className="w-full px-3 py-2 rounded-md bg-[#121316] border border-[#2c313b] text-xs font-mono tabular-nums text-[#f3f4f6]"
                dir="ltr"
                aria-label={isFa ? 'ارتفاع' : 'Height'}
              />
            </div>
          </div>

          {/* Platform filter tabs */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {PLATFORMS.map((pl) => (
              <button
                key={pl.id}
                type="button"
                onClick={() => setPlatform(pl.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                  platform === pl.id
                    ? 'bg-[#252932] border-[#f0a43b]/70 text-[#f3f4f6]'
                    : 'bg-[#171a20] border-[#252830] text-[#9ca3af] hover:text-[#f3f4f6]'
                }`}
              >
                {isFa ? pl.labelFa : pl.labelEn}
              </button>
            ))}
          </div>

          {/* One-Click Social Preset Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {filteredPresets.map((p) => {
              const active = selectedPresetId === p.id;
              const inBatch = batchIds.includes(p.id);
              return (
                <div
                  key={p.id}
                  onClick={() => handleSelectPreset(p)}
                  className={`p-3 rounded-lg border transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                    active
                      ? 'bg-[#f0a43b]/12 border-[#f0a43b]'
                      : 'bg-[#171a20] border-[#252830] hover:border-[#3c424f]'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#f3f4f6] truncate">
                      {isFa ? p.nameFa : p.nameEn}
                    </p>
                    <p className="text-[11px] font-mono tabular-nums text-[#9ca3af] mt-0.5" dir="ltr">
                      {p.width} × {p.height} px
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleBatchId(p.id);
                    }}
                    title={isFa ? 'افزودن به بسته ZIP' : 'Include in ZIP'}
                    aria-label={isFa ? 'افزودن به بسته ZIP' : 'Include in ZIP'}
                    className={`w-6 h-6 rounded border flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                      inBatch
                        ? 'bg-[#f0a43b] border-[#f0a43b] text-[#121316]'
                        : 'bg-[#121316] border-[#3c424f] text-transparent hover:border-[#6b7280]'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>

          {/* Export note */}
          <div className="pt-2">
            <p className="text-[11px] text-[#9ca3af] text-center py-2 px-3 rounded-md bg-[#121316] border border-[#252830]">
              {isFa
                ? 'ابعاد و تنظیمات انتخاب‌شده در منوی «فایل ← دانلود نهایی» اعمال و دانلود می‌شوند.'
                : 'Selected dimensions and settings are saved & downloaded from File → Final Export.'}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
