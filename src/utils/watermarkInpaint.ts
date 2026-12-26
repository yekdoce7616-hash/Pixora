/**
 * Client-side multi-mode watermark removal & inpainting engine.
 * Supports:
 * 1. Mask dilation (to cover faint shadows / anti-aliased outlines around text & logos)
 * 2. Fast Smooth Fill (multi-pass weighted boundary harmonic diffusion)
 * 3. Texture Patch Clone (samples best-matching clean neighbor patches outside mask)
 * 4. Adaptive Hybrid Fill (structure-preserving inward diffusion + patch texture + grain match)
 * 5. Edge Feathering & luminance grain matching so repaired regions blend seamlessly
 */

export type InpaintMethod = 'adaptive' | 'smooth' | 'texture';
export type InpaintQuality = 'fast' | 'balanced' | 'high';

export interface InpaintOptions {
  method: InpaintMethod;
  quality: InpaintQuality;
  expandPx: number;
  featherPx: number;
  grainMatch: number; // 0..100
}

/** Expand binary mask outward by `radius` pixels using Chebyshev/Euclidean steps */
export function dilateMask(
  rawMask: Uint8Array,
  w: number,
  h: number,
  radius: number
): Uint8Array {
  const out = new Uint8Array(rawMask);
  const steps = Math.max(0, Math.min(20, Math.round(radius)));
  if (steps === 0) return out;

  let cur = out;
  for (let s = 0; s < steps; s++) {
    const next = new Uint8Array(cur);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const i = row + x;
        if (cur[i] > 0) continue;
        if (
          (x > 0 && cur[i - 1] > 0) ||
          (x < w - 1 && cur[i + 1] > 0) ||
          (y > 0 && cur[i - w] > 0) ||
          (y < h - 1 && cur[i + w] > 0)
        ) {
          next[i] = 255;
        }
      }
    }
    cur = next;
  }
  return cur;
}

/** Measure local luminance noise variance in clean pixels adjacent to the mask */
function estimateLocalGrain(
  src: Uint8ClampedArray,
  mask: Uint8Array,
  w: number,
  h: number
): number {
  let sumDiff = 0;
  let count = 0;
  const step = Math.max(1, Math.floor((w * h) / 250000));
  for (let y = 1; y < h - 1; y += step) {
    const row = y * w;
    for (let x = 1; x < w - 1; x += step) {
      const i = row + x;
      if (mask[i] > 0 || mask[i + 1] > 0 || mask[i + w] > 0) continue;
      const p = i * 4;
      const pr = (i + 1) * 4;
      const pb = (i + w) * 4;
      const l0 = 0.299 * src[p] + 0.587 * src[p + 1] + 0.114 * src[p + 2];
      const l1 = 0.299 * src[pr] + 0.587 * src[pr + 1] + 0.114 * src[pr + 2];
      const l2 = 0.299 * src[pb] + 0.587 * src[pb + 1] + 0.114 * src[pb + 2];
      const d = (Math.abs(l0 - l1) + Math.abs(l0 - l2)) * 0.5;
      if (d < 20) {
        sumDiff += d;
        count++;
      }
    }
  }
  if (count === 0) return 0;
  return Math.min(10, sumDiff / count);
}

/**
 * Onion-peel inward initialization: fills masked pixels layer-by-layer from the
 * clean boundary inward using distance-weighted clean/already-filled neighbors.
 */
function onionPeelInit(
  r: Float32Array,
  g: Float32Array,
  b: Float32Array,
  mask: Uint8Array,
  w: number,
  h: number
): number[] {
  const filled = new Uint8Array(w * h);
  const maskedIndices: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] > 0) {
      maskedIndices.push(i);
    } else {
      filled[i] = 1;
    }
  }

  let remaining = maskedIndices.length;
  const dirs = [
    [-1, 0, 1.0],
    [1, 0, 1.0],
    [0, -1, 1.0],
    [0, 1, 1.0],
    [-1, -1, 0.7],
    [1, -1, 0.7],
    [-1, 1, 0.7],
    [1, 1, 0.7],
  ];

  // Limit safety passes to image diagonal
  let guard = 0;
  const maxGuard = Math.min(800, w + h);
  while (remaining > 0 && guard++ < maxGuard) {
    const frontier: { i: number; nr: number; ng: number; nb: number }[] = [];
    for (let k = 0; k < maskedIndices.length; k++) {
      const idx = maskedIndices[k];
      if (filled[idx]) continue;
      const x = idx % w;
      const y = (idx - x) / w;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sw = 0;

      for (let d = 0; d < dirs.length; d++) {
        const nx = x + dirs[d][0];
        const ny = y + dirs[d][1];
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const ni = ny * w + nx;
        if (!filled[ni]) continue;
        const wt = dirs[d][2];
        sr += r[ni] * wt;
        sg += g[ni] * wt;
        sb += b[ni] * wt;
        sw += wt;
      }

      if (sw > 0) {
        frontier.push({ i: idx, nr: sr / sw, ng: sg / sw, nb: sb / sw });
      }
    }

    if (frontier.length === 0) break;
    for (let f = 0; f < frontier.length; f++) {
      const p = frontier[f];
      r[p.i] = p.nr;
      g[p.i] = p.ng;
      b[p.i] = p.nb;
      filled[p.i] = 1;
    }
    remaining -= frontier.length;
  }

  return maskedIndices;
}

/**
 * Multi-iteration Gauss-Seidel harmonic smoothing over masked pixels only.
 * Propagates lighting gradients smoothly across the removed watermark area.
 */
function smoothDiffuse(
  r: Float32Array,
  g: Float32Array,
  b: Float32Array,
  maskedIndices: number[],
  w: number,
  h: number,
  iterations: number
): void {
  const omega = 1.25; // mild SOR over-relaxation for faster convergence
  for (let it = 0; it < iterations; it++) {
    for (let k = 0; k < maskedIndices.length; k++) {
      const idx = maskedIndices[k];
      const x = idx % w;
      const y = (idx - x) / w;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let count = 0;

      if (x > 0) {
        const ni = idx - 1;
        sr += r[ni]; sg += g[ni]; sb += b[ni]; count++;
      }
      if (x < w - 1) {
        const ni = idx + 1;
        sr += r[ni]; sg += g[ni]; sb += b[ni]; count++;
      }
      if (y > 0) {
        const ni = idx - w;
        sr += r[ni]; sg += g[ni]; sb += b[ni]; count++;
      }
      if (y < h - 1) {
        const ni = idx + w;
        sr += r[ni]; sg += g[ni]; sb += b[ni]; count++;
      }
      if (count === 0) continue;
      const ar = sr / count;
      const ag = sg / count;
      const ab = sb / count;
      r[idx] = Math.max(0, Math.min(255, r[idx] + (ar - r[idx]) * omega));
      g[idx] = Math.max(0, Math.min(255, g[idx] + (ag - g[idx]) * omega));
      b[idx] = Math.max(0, Math.min(255, b[idx] + (ab - b[idx]) * omega));
    }
  }
}

/**
 * Sample high-frequency texture details from the nearest clean pixels around
 * each masked region using deterministic patch mirroring/offsetting.
 */
function applyTextureTransfer(
  r: Float32Array,
  g: Float32Array,
  b: Float32Array,
  origData: Uint8ClampedArray,
  mask: Uint8Array,
  maskedIndices: number[],
  w: number,
  h: number,
  strength: number
): void {
  if (maskedIndices.length === 0 || strength <= 0) return;

  // Build bounding box of the masked area
  let minX = w;
  let maxX = 0;
  let minY = h;
  let maxY = 0;
  for (let k = 0; k < maskedIndices.length; k++) {
    const idx = maskedIndices[k];
    const x = idx % w;
    const y = (idx - x) / w;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  const boxW = Math.max(1, maxX - minX + 1);
  const boxH = Math.max(1, maxY - minY + 1);

  // Pick candidate clean source shift strips above, below, left, right
  const shifts: [number, number][] = [
    [0, -(boxH + 4)],
    [0, boxH + 4],
    [-(boxW + 4), 0],
    [boxW + 4, 0],
  ];

  // Score shifts by how many pixels land in clean valid image bounds
  let bestDx = 0;
  let bestDy = 0;
  let bestScore = -1;

  for (const [dx, dy] of shifts) {
    let valid = 0;
    let colorDiff = 0;
    let checked = 0;
    const sampleStep = Math.max(1, Math.floor(maskedIndices.length / 400));
    for (let k = 0; k < maskedIndices.length; k += sampleStep) {
      const idx = maskedIndices[k];
      const x = idx % w;
      const y = (idx - x) / w;
      const sx = x + dx;
      const sy = y + dy;
      if (sx < 0 || sx >= w || sy < 0 || sy >= h) continue;
      const si = sy * w + sx;
      if (mask[si] > 0) continue;
      const sp = si * 4;
      colorDiff +=
        Math.abs(origData[sp] - r[idx]) +
        Math.abs(origData[sp + 1] - g[idx]) +
        Math.abs(origData[sp + 2] - b[idx]);
      valid++;
      checked++;
    }
    if (valid === 0) continue;
    const avgDiff = colorDiff / Math.max(1, checked);
    const score = valid * (1 / (1 + avgDiff * 0.03));
    if (score > bestScore) {
      bestScore = score;
      bestDx = dx;
      bestDy = dy;
    }
  }

  if (bestScore <= 0) return;

  // Transfer high-frequency detail (donor pixel - blurred donor mean) on top of smooth illumination
  const shiftR = bestDx;
  const shiftY = bestDy;
  for (let k = 0; k < maskedIndices.length; k++) {
    const idx = maskedIndices[k];
    const x = idx % w;
    const y = (idx - x) / w;
    // Wrap gently inside clean donor region if near edge
    let sx = x + shiftR;
    let sy = y + shiftY;
    if (sx < 1) sx = Math.min(w - 2, Math.abs(sx) + 1);
    if (sx >= w - 1) sx = Math.max(1, w - 2 - (sx - (w - 2)));
    if (sy < 1) sy = Math.min(h - 2, Math.abs(sy) + 1);
    if (sy >= h - 1) sy = Math.max(1, h - 2 - (sy - (h - 2)));
    const si = sy * w + sx;
    if (mask[si] > 0) continue;

    // 3x3 mean of donor to isolate crisp texture from donor brightness
    const sp = si * 4;
    const sTop = (si - w) * 4;
    const sBot = (si + w) * 4;
    const sLeft = (si - 1) * 4;
    const sRight = (si + 1) * 4;

    const meanR =
      (origData[sp] * 2 + origData[sTop] + origData[sBot] + origData[sLeft] + origData[sRight]) / 6;
    const meanG =
      (origData[sp + 1] * 2 +
        origData[sTop + 1] +
        origData[sBot + 1] +
        origData[sLeft + 1] +
        origData[sRight + 1]) /
      6;
    const meanB =
      (origData[sp + 2] * 2 +
        origData[sTop + 2] +
        origData[sBot + 2] +
        origData[sLeft + 2] +
        origData[sRight + 2]) /
      6;

    const detailR = origData[sp] - meanR;
    const detailG = origData[sp + 1] - meanG;
    const detailB = origData[sp + 2] - meanB;

    r[idx] = Math.max(0, Math.min(255, r[idx] + detailR * strength));
    g[idx] = Math.max(0, Math.min(255, g[idx] + detailG * strength));
    b[idx] = Math.max(0, Math.min(255, b[idx] + detailB * strength));
  }
}

/** Deterministic light pseudo-random noise so output stays stable across renders */
function hashNoise(seed: number): number {
  let x = (seed ^ 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967295 - 0.5;
}

/**
 * Remove watermark regions marked in `rawMask` (`> 0` means remove) from `imageData`.
 * Returns a fresh ImageData without mutating the input.
 */
export function removeWatermarkFromImageData(
  source: ImageData,
  rawMask: Uint8Array,
  options: InpaintOptions
): ImageData {
  const { width: w, height: h, data: src } = source;
  const total = w * h;
  const mask = dilateMask(rawMask, w, h, options.expandPx);

  const r = new Float32Array(total);
  const g = new Float32Array(total);
  const b = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    r[i] = src[p];
    g[i] = src[p + 1];
    b[i] = src[p + 2];
  }

  const maskedIndices = onionPeelInit(r, g, b, mask, w, h);
  if (maskedIndices.length === 0) {
    return new ImageData(new Uint8ClampedArray(src), w, h);
  }

  const iterations =
    options.quality === 'fast'
      ? 14
      : options.quality === 'balanced'
        ? 34
        : 64;

  smoothDiffuse(r, g, b, maskedIndices, w, h, iterations);

  if (options.method === 'adaptive') {
    applyTextureTransfer(r, g, b, src, mask, maskedIndices, w, h, 0.72);
  } else if (options.method === 'texture') {
    applyTextureTransfer(r, g, b, src, mask, maskedIndices, w, h, 1.15);
  }

  // Optional gentle natural noise grain so smooth patches match film/sensor grain
  if (options.grainMatch > 0) {
    const detectedGrain = estimateLocalGrain(src, mask, w, h);
    const amp = detectedGrain * (options.grainMatch / 100) * 1.45;
    if (amp > 0.1) {
      for (let k = 0; k < maskedIndices.length; k++) {
        const idx = maskedIndices[k];
        const n = hashNoise(idx) * amp;
        r[idx] = Math.max(0, Math.min(255, r[idx] + n));
        g[idx] = Math.max(0, Math.min(255, g[idx] + n));
        b[idx] = Math.max(0, Math.min(255, b[idx] + n));
      }
    }
  }

  // Build soft feather blend mask around edges if requested
  const alphaBlend = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    alphaBlend[i] = mask[i] > 0 ? 1 : 0;
  }
  const fPasses = Math.max(0, Math.min(12, Math.round(options.featherPx)));
  for (let fp = 0; fp < fPasses; fp++) {
    const prev = new Float32Array(alphaBlend);
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const i = row + x;
        if (mask[i] === 0 && prev[i - 1] === 0 && prev[i + 1] === 0 && prev[i - w] === 0 && prev[i + w] === 0) {
          continue;
        }
        alphaBlend[i] =
          (prev[i] * 2 + prev[i - 1] + prev[i + 1] + prev[i - w] + prev[i + w]) / 6;
      }
    }
  }

  const out = new Uint8ClampedArray(src);
  for (let i = 0; i < total; i++) {
    const a = alphaBlend[i];
    if (a <= 0.001) continue;
    const p = i * 4;
    out[p] = Math.round(src[p] * (1 - a) + r[i] * a);
    out[p + 1] = Math.round(src[p + 1] * (1 - a) + g[i] * a);
    out[p + 2] = Math.round(src[p + 2] * (1 - a) + b[i] * a);
    out[p + 3] = src[p + 3];
  }

  return new ImageData(out, w, h);
}
