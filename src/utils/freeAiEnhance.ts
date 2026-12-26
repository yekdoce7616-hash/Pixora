/**
 * Client-side free image upscaling & enhancement pipeline.
 * Runs 100% locally on HTML5 Canvas with zero server/API cost:
 * 1. Progressive multi-step high-quality bicubic/smooth scaling
 * 2. Edge-preserving noise smoothing (luminance-guided bilateral pass)
 * 3. Adaptive unsharp mask sharpening
 * 4. Optional auto-contrast & gentle clarity stretch
 */

export type EnhanceStrength = 'subtle' | 'balanced' | 'strong';

export interface FreeEnhanceOptions {
  scale: 2 | 4;
  strength: EnhanceStrength;
  autoTone: boolean;
  denoise: boolean;
  maxOutputSide?: number;
}

export interface FreeEnhanceResult {
  blob: Blob;
  objectUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
  actualScale: number;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load source image.'));
    img.src = src;
  });
}

function progressiveResize(
  img: HTMLImageElement,
  targetW: number,
  targetH: number
): HTMLCanvasElement {
  let curW = img.naturalWidth || img.width;
  let curH = img.naturalHeight || img.height;

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = curW;
  srcCanvas.height = curH;
  const sctx = srcCanvas.getContext('2d');
  if (!sctx) throw new Error('Canvas 2D context unavailable.');
  sctx.imageSmoothingEnabled = true;
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(img, 0, 0, curW, curH);

  let current = srcCanvas;
  // Step up in increments of <= 1.5x so edges stay cleaner than a single jump
  while (curW < targetW || curH < targetH) {
    const nextW = curW < targetW ? Math.min(targetW, Math.round(curW * 1.5)) : targetW;
    const nextH = curH < targetH ? Math.min(targetH, Math.round(curH * 1.5)) : targetH;
    const next = document.createElement('canvas');
    next.width = nextW;
    next.height = nextH;
    const nctx = next.getContext('2d');
    if (!nctx) throw new Error('Canvas 2D context unavailable.');
    nctx.imageSmoothingEnabled = true;
    nctx.imageSmoothingQuality = 'high';
    nctx.drawImage(current, 0, 0, nextW, nextH);
    current = next;
    curW = nextW;
    curH = nextH;
  }

  return current;
}

/** Fast edge-preserving bilateral-style smoothing on RGB channels */
function applyEdgePreservingDenoise(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  amount: number
): void {
  if (amount <= 0) return;
  const src = new Uint8ClampedArray(data);
  const rangeThresh = 22 + amount * 16;
  const inv2SigmaSq = 1 / (2 * rangeThresh * rangeThresh);

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = (row + x) * 4;
      const cr = src[i];
      const cg = src[i + 1];
      const cb = src[i + 2];

      let sumR = cr * 1.5;
      let sumG = cg * 1.5;
      let sumB = cb * 1.5;
      let wSum = 1.5;

      // 4-connected + diagonals via compact loop
      const offsets = [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1];
      for (let k = 0; k < 8; k++) {
        const ni = (row + x + offsets[k]) * 4;
        const nr = src[ni];
        const ng = src[ni + 1];
        const nb = src[ni + 2];
        const dr = nr - cr;
        const dg = ng - cg;
        const db = nb - cb;
        const distSq = dr * dr + dg * dg + db * db;
        const spatialW = k === 1 || k === 3 || k === 4 || k === 6 ? 1.0 : 0.65;
        const weight = spatialW * Math.exp(-distSq * inv2SigmaSq);
        sumR += nr * weight;
        sumG += ng * weight;
        sumB += nb * weight;
        wSum += weight;
      }

      const mix = Math.min(0.85, amount);
      data[i] = Math.round(cr * (1 - mix) + (sumR / wSum) * mix);
      data[i + 1] = Math.round(cg * (1 - mix) + (sumG / wSum) * mix);
      data[i + 2] = Math.round(cb * (1 - mix) + (sumB / wSum) * mix);
    }
  }
}

/** Gentle percentile-based auto-levels stretch on luminance */
function applyAutoTone(data: Uint8ClampedArray): void {
  const totalPixels = data.length / 4;
  const hist = new Uint32Array(256);
  const step = totalPixels > 600_000 ? 4 : 1;
  let counted = 0;

  for (let p = 0; p < totalPixels; p += step) {
    const i = p * 4;
    if (data[i + 3] < 20) continue;
    const lum = Math.min(255, Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]));
    hist[lum]++;
    counted++;
  }
  if (counted === 0) return;

  const lowTarget = counted * 0.01;
  const highTarget = counted * 0.99;
  let acc = 0;
  let low = 0;
  let high = 255;

  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= lowTarget) {
      low = v;
      break;
    }
  }
  acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= highTarget) {
      high = v;
      break;
    }
  }

  // Only apply a gentle pull (blend 50%) so natural lighting stays intact
  const span = high - low;
  if (span < 40 || (low <= 6 && high >= 249)) return;

  const scale = 255 / span;
  const blend = 0.5;
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const orig = data[i + c];
      const stretched = Math.max(0, Math.min(255, (orig - low) * scale));
      data[i + c] = Math.round(orig * (1 - blend) + stretched * blend);
    }
  }
}

/** Adaptive unsharp mask sharpening (stronger on true edges, quieter in flat skies) */
function applyAdaptiveUnsharp(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  amount: number
): void {
  if (amount <= 0) return;
  const src = new Uint8ClampedArray(data);
  const threshold = 4;

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = (row + x) * 4;
      const top = (row - w + x) * 4;
      const bot = (row + w + x) * 4;
      const left = (row + x - 1) * 4;
      const right = (row + x + 1) * 4;
      const tl = (row - w + x - 1) * 4;
      const tr = (row - w + x + 1) * 4;
      const bl = (row + w + x - 1) * 4;
      const br = (row + w + x + 1) * 4;

      for (let c = 0; c < 3; c++) {
        const center = src[i + c];
        const blur =
          (center * 4 +
            src[top + c] * 2 +
            src[bot + c] * 2 +
            src[left + c] * 2 +
            src[right + c] * 2 +
            src[tl + c] +
            src[tr + c] +
            src[bl + c] +
            src[br + c]) /
          16;
        const diff = center - blur;
        if (Math.abs(diff) <= threshold) continue;
        // Soft clamp high halos so edges stay crisp and natural
        const boosted = diff * amount;
        const clamped = Math.max(-42, Math.min(42, boosted));
        data[i + c] = Math.max(0, Math.min(255, Math.round(center + clamped)));
      }
    }
  }
}

export async function enhanceImageLocally(
  dataUrl: string,
  options: FreeEnhanceOptions
): Promise<FreeEnhanceResult> {
  const img = await loadImage(dataUrl);
  const origW = img.naturalWidth || img.width;
  const origH = img.naturalHeight || img.height;

  const maxSide = options.maxOutputSide ?? 3840;
  const desiredW = origW * options.scale;
  const desiredH = origH * options.scale;
  const clampFactor = Math.min(1, maxSide / Math.max(desiredW, desiredH));
  const targetW = Math.max(1, Math.round(desiredW * clampFactor));
  const targetH = Math.max(1, Math.round(desiredH * clampFactor));

  const canvas = progressiveResize(img, targetW, targetH);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const { data } = imageData;

  const denoiseAmt =
    !options.denoise
      ? 0
      : options.strength === 'subtle'
        ? 0.28
        : options.strength === 'balanced'
          ? 0.42
          : 0.52;
  const sharpenAmt =
    options.strength === 'subtle'
      ? options.scale === 4
        ? 0.75
        : 0.55
      : options.strength === 'balanced'
        ? options.scale === 4
          ? 1.2
          : 0.9
        : options.scale === 4
          ? 1.65
          : 1.3;

  // Yield briefly so UI spinner renders cleanly before pixel pass
  await new Promise((r) => window.setTimeout(r, 16));

  if (denoiseAmt > 0) {
    applyEdgePreservingDenoise(data, canvas.width, canvas.height, denoiseAmt);
  }
  if (options.autoTone) {
    applyAutoTone(data);
  }
  applyAdaptiveUnsharp(data, canvas.width, canvas.height, sharpenAmt);

  ctx.putImageData(imageData, 0, 0);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('Failed to encode enhanced image.'));
      },
      'image/png',
      0.95
    );
  });

  const objectUrl = URL.createObjectURL(blob);
  return {
    blob,
    objectUrl,
    width: canvas.width,
    height: canvas.height,
    sizeBytes: blob.size,
    actualScale: Number((canvas.width / Math.max(1, origW)).toFixed(2)),
  };
}
