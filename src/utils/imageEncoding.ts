import { jsPDF } from 'jspdf';
import JSZip from 'jszip';
import ImageTracer, { ImageTracerOptions } from 'imagetracerjs';
import { ConvertFormat, SvgMode, VectorPreset } from '../types/studio';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function stripExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
}

export function formatExtension(format: ConvertFormat): string {
  return format === 'jpeg' ? 'jpg' : format;
}

export function computeAspectRatioLabel(w: number, h: number): string {
  if (w <= 0 || h <= 0) return '—';
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const divisor = gcd(Math.round(w), Math.round(h));
  const rw = Math.round(w / divisor);
  const rh = Math.round(h / divisor);
  if (rw <= 20 && rh <= 20) return `${rw}:${rh}`;
  const ratio = w / h;
  if (Math.abs(ratio - 16 / 9) < 0.04) return '16:9';
  if (Math.abs(ratio - 4 / 3) < 0.04) return '4:3';
  if (Math.abs(ratio - 3 / 2) < 0.04) return '3:2';
  if (Math.abs(ratio - 1) < 0.03) return '1:1';
  if (Math.abs(ratio - 3 / 4) < 0.04) return '3:4';
  if (Math.abs(ratio - 9 / 16) < 0.04) return '9:16';
  return `${ratio.toFixed(2)}:1`;
}

export function estimateReplicateCost(width: number, height: number, scale: 2 | 4): string {
  const mp = (width * height) / 1_000_000;
  // Replicate T4 GPU rough estimate (~$0.000225/sec, Real-ESRGAN ~4-16s depending on input MP & scale)
  const estSeconds = Math.max(3, mp * (scale === 4 ? 7.5 : 4.2));
  const cost = Math.max(0.0018, estSeconds * 0.00045);
  return `$${cost.toFixed(4)}`;
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode image'));
    img.src = src;
  });
}

export async function readFileAsDataUrl(file: File): Promise<{
  dataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
  mimeType: string;
}> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });

  const img = await loadImageElement(dataUrl);
  return {
    dataUrl,
    width: img.naturalWidth,
    height: img.naturalHeight,
    sizeBytes: file.size,
    mimeType: file.type || 'image/png',
  };
}

export async function fetchUrlAsImageData(
  url: string,
  mimeHint = 'image/jpeg'
): Promise<{
  dataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
  mimeType: string;
}> {
  const res = await fetch(url);
  if (!res.ok) throw new Error('Failed to load sample image');
  const blob = await res.blob();
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read blob'));
    reader.readAsDataURL(blob);
  });
  const img = await loadImageElement(dataUrl);
  return {
    dataUrl,
    width: img.naturalWidth,
    height: img.naturalHeight,
    sizeBytes: blob.size,
    mimeType: blob.type || mimeHint,
  };
}

export async function ensureApiFriendlyDataUrl(
  srcDataUrl: string,
  maxDimension = 1800
): Promise<string> {
  const img = await loadImageElement(srcDataUrl);
  const maxSide = Math.max(img.naturalWidth, img.naturalHeight);
  const scale = maxSide > maxDimension ? maxDimension / maxSide : 1;
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return srcDataUrl;
  ctx.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', 0.9);
}

/** True 24-bit uncompressed BMP encoder */
function encodeBmp24(imageData: ImageData): Blob {
  const { width, height, data } = imageData;
  const rowStride = Math.floor((24 * width + 31) / 32) * 4;
  const pixelArraySize = rowStride * height;
  const fileSize = 54 + pixelArraySize;
  const buffer = new ArrayBuffer(fileSize);
  const view = new DataView(buffer);

  // BITMAPFILEHEADER (14 bytes)
  view.setUint8(0, 0x42); // 'B'
  view.setUint8(1, 0x4d); // 'M'
  view.setUint32(2, fileSize, true);
  view.setUint32(6, 0, true);
  view.setUint32(10, 54, true);

  // BITMAPINFOHEADER (40 bytes)
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true); // positive = bottom-up
  view.setUint16(26, 1, true); // planes
  view.setUint16(28, 24, true); // bits per pixel
  view.setUint32(30, 0, true); // BI_RGB
  view.setUint32(34, pixelArraySize, true);
  view.setInt32(38, 2835, true); // ~72 dpi
  view.setInt32(42, 2835, true);
  view.setUint32(46, 0, true);
  view.setUint32(50, 0, true);

  const bytes = new Uint8Array(buffer);
  for (let y = 0; y < height; y++) {
    const srcRow = (height - 1 - y) * width * 4;
    const dstRow = 54 + y * rowStride;
    for (let x = 0; x < width; x++) {
      const s = srcRow + x * 4;
      const d = dstRow + x * 3;
      bytes[d] = data[s + 2]; // B
      bytes[d + 1] = data[s + 1]; // G
      bytes[d + 2] = data[s]; // R
    }
  }

  return new Blob([buffer], { type: 'image/bmp' });
}

/** True multi-size PNG-in-ICO container encoder (16, 32, 48, 64 px) */
async function encodeMultiIco(img: HTMLImageElement): Promise<Blob> {
  const sizes = [16, 32, 48, 64];
  const pngBuffers: { size: number; bytes: Uint8Array }[] = [];

  for (const size of sizes) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    // Fit centered with aspect ratio preserved
    const ratio = Math.min(size / img.naturalWidth, size / img.naturalHeight);
    const dw = Math.max(1, Math.round(img.naturalWidth * ratio));
    const dh = Math.max(1, Math.round(img.naturalHeight * ratio));
    const dx = Math.floor((size - dw) / 2);
    const dy = Math.floor((size - dh) / 2);
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(img, dx, dy, dw, dh);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Failed to encode ICO frame'))),
        'image/png'
      );
    });
    const arr = new Uint8Array(await blob.arrayBuffer());
    pngBuffers.push({ size, bytes: arr });
  }

  const headerSize = 6;
  const dirEntrySize = 16;
  let offset = headerSize + dirEntrySize * pngBuffers.length;
  const totalSize = offset + pngBuffers.reduce((acc, p) => acc + p.bytes.length, 0);

  const out = new ArrayBuffer(totalSize);
  const view = new DataView(out);
  const bytes = new Uint8Array(out);

  // ICONDIR header
  view.setUint16(0, 0, true); // reserved
  view.setUint16(2, 1, true); // type = icon
  view.setUint16(4, pngBuffers.length, true);

  pngBuffers.forEach((entry, idx) => {
    const pos = headerSize + idx * dirEntrySize;
    view.setUint8(pos, entry.size >= 256 ? 0 : entry.size);
    view.setUint8(pos + 1, entry.size >= 256 ? 0 : entry.size);
    view.setUint8(pos + 2, 0); // palette colors
    view.setUint8(pos + 3, 0); // reserved
    view.setUint16(pos + 4, 1, true); // planes
    view.setUint16(pos + 6, 32, true); // bpp
    view.setUint32(pos + 8, entry.bytes.length, true);
    view.setUint32(pos + 12, offset, true);

    bytes.set(entry.bytes, offset);
    offset += entry.bytes.length;
  });

  return new Blob([out], { type: 'image/x-icon' });
}

function getVectorOptions(preset: VectorPreset): ImageTracerOptions {
  switch (preset) {
    case 'flat':
      return {
        ltres: 1.5,
        qtres: 1.5,
        pathomit: 12,
        numberofcolors: 8,
        colorquantcycles: 3,
        blurradius: 1,
        viewbox: true,
        desc: false,
      };
    case 'detailed':
      return {
        ltres: 0.6,
        qtres: 0.6,
        pathomit: 4,
        numberofcolors: 28,
        colorquantcycles: 4,
        blurradius: 0,
        viewbox: true,
        desc: false,
      };
    case 'mono':
      return {
        ltres: 1,
        qtres: 1,
        pathomit: 8,
        colorsampling: 0,
        numberofcolors: 2,
        viewbox: true,
        desc: false,
      };
    case 'balanced':
    default:
      return {
        ltres: 1,
        qtres: 1,
        pathomit: 8,
        numberofcolors: 16,
        colorquantcycles: 3,
        blurradius: 0,
        viewbox: true,
        desc: false,
      };
  }
}

export interface ConvertOptions {
  format: ConvertFormat;
  quality: number; // 0.1..1
  bgColor: string;
  targetWidth?: number;
  targetHeight?: number;
  pdfPageMode: 'fit' | 'a4' | 'letter';
  svgMode: SvgMode;
  vectorPreset: VectorPreset;
}

export async function convertImage(
  sourceDataUrl: string,
  originalName: string,
  options: ConvertOptions
): Promise<{
  blob: Blob;
  outputName: string;
  width: number;
  height: number;
  svgString?: string;
}> {
  const img = await loadImageElement(sourceDataUrl);
  const w = Math.max(1, Math.round(options.targetWidth || img.naturalWidth));
  const h = Math.max(1, Math.round(options.targetHeight || img.naturalHeight));
  const outputName = `${stripExtension(originalName)}.${formatExtension(options.format)}`;

  if (options.format === 'ico') {
    const blob = await encodeMultiIco(img);
    return { blob, outputName, width: 64, height: 64 };
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  if (options.format === 'jpeg' || options.format === 'bmp') {
    ctx.fillStyle = options.bgColor || '#ffffff';
    ctx.fillRect(0, 0, w, h);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);

  if (options.format === 'png' || options.format === 'jpeg' || options.format === 'webp') {
    const mime =
      options.format === 'png'
        ? 'image/png'
        : options.format === 'webp'
          ? 'image/webp'
          : 'image/jpeg';
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Failed to encode image'))),
        mime,
        options.format === 'png' ? undefined : options.quality
      );
    });
    return { blob, outputName, width: w, height: h };
  }

  if (options.format === 'bmp') {
    const imgData = ctx.getImageData(0, 0, w, h);
    const blob = encodeBmp24(imgData);
    return { blob, outputName, width: w, height: h };
  }

  if (options.format === 'pdf') {
    const jpegUrl = canvas.toDataURL('image/jpeg', Math.max(0.4, options.quality));
    const orientation = w >= h ? 'landscape' : 'portrait';
    let pdf: jsPDF;
    if (options.pdfPageMode === 'fit') {
      // Scale to comfortable pt size keeping aspect ratio
      const maxPt = 842;
      const ratio = Math.min(1, maxPt / Math.max(w, h));
      const pw = Math.max(72, w * ratio);
      const ph = Math.max(72, h * ratio);
      pdf = new jsPDF({
        orientation,
        unit: 'pt',
        format: [pw, ph],
      });
      pdf.addImage(jpegUrl, 'JPEG', 0, 0, pw, ph);
    } else {
      pdf = new jsPDF({
        orientation,
        unit: 'pt',
        format: options.pdfPageMode,
      });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const margin = 28;
      const maxW = pageW - margin * 2;
      const maxH = pageH - margin * 2;
      const ratio = Math.min(maxW / w, maxH / h);
      const dw = w * ratio;
      const dh = h * ratio;
      pdf.addImage(jpegUrl, 'JPEG', (pageW - dw) / 2, (pageH - dh) / 2, dw, dh);
    }
    const blob = pdf.output('blob');
    return { blob, outputName, width: w, height: h };
  }

  // SVG: Wrapper vs real vectorization
  if (options.svgMode === 'wrapper') {
    const embeddedUrl = canvas.toDataURL('image/png');
    const svgString = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">\n  <image width="${w}" height="${h}" href="${embeddedUrl}" />\n</svg>`;
    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    return { blob, outputName, width: w, height: h, svgString };
  }

  // Cap tracing resolution to avoid locking up browser main thread on 4K images
  const traceMax = 720;
  const traceScale = Math.min(1, traceMax / Math.max(w, h));
  const tw = Math.max(1, Math.round(w * traceScale));
  const th = Math.max(1, Math.round(h * traceScale));
  const traceCanvas = document.createElement('canvas');
  traceCanvas.width = tw;
  traceCanvas.height = th;
  const tctx = traceCanvas.getContext('2d');
  if (!tctx) throw new Error('Canvas context unavailable');
  tctx.drawImage(canvas, 0, 0, tw, th);
  const traceData = tctx.getImageData(0, 0, tw, th);

  const traceOptions = getVectorOptions(options.vectorPreset);
  const svgString = ImageTracer.imagedataToSVG(traceData, {
    ...traceOptions,
    viewbox: true,
    scale: 1,
  });
  const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  return { blob, outputName, width: tw, height: th, svgString };
}

export async function buildBatchZip(
  items: { outputName: string; blob: Blob }[]
): Promise<Blob> {
  const zip = new JSZip();
  const seen = new Map<string, number>();

  for (const item of items) {
    const count = seen.get(item.outputName) ?? 0;
    seen.set(item.outputName, count + 1);
    let finalName = item.outputName;
    if (count > 0) {
      const dot = item.outputName.lastIndexOf('.');
      finalName =
        dot > 0
          ? `${item.outputName.slice(0, dot)}-${count}${item.outputName.slice(dot)}`
          : `${item.outputName}-${count}`;
    }
    zip.file(finalName, item.blob);
  }

  return zip.generateAsync({ type: 'blob' });
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
