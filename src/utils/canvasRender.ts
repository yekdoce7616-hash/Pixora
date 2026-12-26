import {
  Adjustments,
  DEFAULT_ADJUSTMENTS,
  DrawStroke,
  EditorLayer,
  EditorStateSnapshot,
  SelectionShape,
  ShapeLayer,
  TextLayer,
} from '../types/studio';

export function buildCssFilter(adj: Adjustments): string {
  const brightness = Math.max(0, 100 + adj.brightness + adj.exposure * 0.7);
  const contrast = Math.max(0, 100 + adj.contrast);
  const saturate = Math.max(0, 100 + adj.saturation);
  const sepia = Math.max(0, Math.min(100, adj.sepia + Math.max(0, adj.temperature) * 0.35));
  const hueRotate = adj.temperature < 0 ? adj.temperature * 0.35 : 0;
  const grayscale = Math.max(0, Math.min(100, adj.grayscale));
  const blur = Math.max(0, adj.blur);

  return [
    `brightness(${brightness.toFixed(1)}%)`,
    `contrast(${contrast.toFixed(1)}%)`,
    `saturate(${saturate.toFixed(1)}%)`,
    grayscale > 0 ? `grayscale(${grayscale.toFixed(1)}%)` : '',
    sepia > 0 ? `sepia(${sepia.toFixed(1)}%)` : '',
    hueRotate !== 0 ? `hue-rotate(${hueRotate.toFixed(1)}deg)` : '',
    blur > 0 ? `blur(${blur.toFixed(1)}px)` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

export function applySharpenConvolution(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  amount: number
): void {
  if (amount <= 0) return;
  // Balanced 3x3 unsharp-mask kernel with soft threshold to protect smooth skin/sky from halo noise
  const k = Math.min(1.15, (amount / 100) * 1.1);
  const threshold = 4;
  const imgData = ctx.getImageData(0, 0, width, height);
  const src = imgData.data;
  const copy = new Uint8ClampedArray(src);
  const rowStride = width * 4;

  for (let y = 1; y < height - 1; y++) {
    const rowOff = y * rowStride;
    for (let x = 1; x < width - 1; x++) {
      const idx = rowOff + x * 4;
      const top = idx - rowStride;
      const bottom = idx + rowStride;
      const left = idx - 4;
      const right = idx + 4;

      for (let c = 0; c < 3; c++) {
        // Weighted Gaussian 3x3 local mean for smooth Smart-Sharpen unsharp masking
        const blur =
          (copy[idx + c] * 4 +
            (copy[top + c] + copy[bottom + c] + copy[left + c] + copy[right + c]) * 2 +
            copy[top - 4 + c] +
            copy[top + 4 + c] +
            copy[bottom - 4 + c] +
            copy[bottom + 4 + c]) /
          16;
        const diff = copy[idx + c] - blur;
        if (Math.abs(diff) > threshold) {
          const val = copy[idx + c] + diff * k * 1.45;
          src[idx + c] = val < 0 ? 0 : val > 255 ? 255 : Math.round(val);
        }
      }
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

export function applyVignette(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  amount: number
): void {
  if (amount <= 0) return;
  const alpha = Math.min(0.85, (amount / 100) * 0.85);
  const cx = width / 2;
  const cy = height / 2;
  const inner = Math.min(width, height) * 0.35;
  const outer = Math.hypot(cx, cy);
  const grad = ctx.createRadialGradient(cx, cy, inner, cx, cy, outer);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, `rgba(0,0,0,${alpha.toFixed(3)})`);
  ctx.save();
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

export function applyCoolTint(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  temperature: number
): void {
  if (temperature === 0) return;
  ctx.save();
  if (temperature > 0) {
    ctx.fillStyle = `rgba(255, 165, 65, ${((temperature / 100) * 0.14).toFixed(3)})`;
    ctx.globalCompositeOperation = 'soft-light';
  } else {
    ctx.fillStyle = `rgba(80, 160, 255, ${((Math.abs(temperature) / 100) * 0.18).toFixed(3)})`;
    ctx.globalCompositeOperation = 'soft-light';
  }
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

export function getOrientedDimensions(
  baseWidth: number,
  baseHeight: number,
  rotation: number
): { width: number; height: number } {
  const norm = ((rotation % 360) + 360) % 360;
  if (norm === 90 || norm === 270) {
    return { width: baseHeight, height: baseWidth };
  }
  return { width: baseWidth, height: baseHeight };
}

export function traceSelectionPath(ctx: CanvasRenderingContext2D, sel: SelectionShape): void {
  ctx.beginPath();
  if (sel.kind === 'rect') {
    ctx.rect(sel.x, sel.y, sel.w, sel.h);
  } else if (sel.kind === 'ellipse') {
    const cx = sel.x + sel.w / 2;
    const cy = sel.y + sel.h / 2;
    ctx.ellipse(cx, cy, Math.max(1, sel.w / 2), Math.max(1, sel.h / 2), 0, 0, Math.PI * 2);
  } else if (sel.points.length >= 2) {
    ctx.moveTo(sel.points[0].x, sel.points[0].y);
    for (let i = 1; i < sel.points.length; i++) {
      ctx.lineTo(sel.points[i].x, sel.points[i].y);
    }
    ctx.closePath();
  }
}

function drawStroke(ctx: CanvasRenderingContext2D, stroke: DrawStroke): void {
  if (stroke.points.length < 1) return;
  ctx.save();
  if (stroke.clipSelection) {
    traceSelectionPath(ctx, stroke.clipSelection);
    ctx.clip();
  }

  const style = stroke.brushStyle || 'solid';
  const hardness =
    typeof stroke.hardness === 'number'
      ? Math.max(0, Math.min(100, stroke.hardness))
      : style === 'soft'
        ? 25
        : 100;
  const softness = (100 - hardness) / 100;
  const blurRadius = softness > 0.02 ? Math.max(1.5, stroke.size * softness * 0.65) : 0;

  ctx.lineJoin = 'round';
  ctx.lineWidth = stroke.size;
  ctx.globalAlpha = stroke.opacity;

  if (stroke.eraser) {
    ctx.lineCap = 'round';
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = 'rgba(0,0,0,1)';
    ctx.fillStyle = 'rgba(0,0,0,1)';
    if (blurRadius > 0) {
      ctx.shadowColor = 'rgba(0,0,0,1)';
      ctx.shadowBlur = blurRadius;
    }
  } else if (style === 'highlighter') {
    ctx.lineCap = 'butt';
    ctx.globalCompositeOperation = 'multiply';
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.globalAlpha = Math.min(0.65, stroke.opacity * 0.65);
  } else if (style === 'soft') {
    ctx.lineCap = 'round';
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.shadowColor = stroke.color;
    ctx.shadowBlur = Math.max(4, stroke.size * Math.max(0.45, softness * 0.95));
  } else {
    ctx.lineCap = 'round';
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    if (blurRadius > 0) {
      ctx.shadowColor = stroke.color;
      ctx.shadowBlur = blurRadius;
    }
  }

  // Single click dot stamp support
  if (stroke.points.length === 1) {
    const p = stroke.points[0];
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(0.5, stroke.size / 2), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  // Smooth quadratic Bezier midpoint interpolation (eliminates jagged corners)
  ctx.beginPath();
  ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
  if (stroke.points.length === 2) {
    ctx.lineTo(stroke.points[1].x, stroke.points[1].y);
  } else {
    for (let i = 1; i < stroke.points.length - 1; i++) {
      const midX = (stroke.points[i].x + stroke.points[i + 1].x) / 2;
      const midY = (stroke.points[i].y + stroke.points[i + 1].y) / 2;
      ctx.quadraticCurveTo(stroke.points[i].x, stroke.points[i].y, midX, midY);
    }
    const last = stroke.points[stroke.points.length - 1];
    ctx.lineTo(last.x, last.y);
  }
  ctx.stroke();
  ctx.restore();
}

function drawShape(ctx: CanvasRenderingContext2D, layer: ShapeLayer): void {
  const { x1, y1, x2, y2, strokeColor, fillColor, strokeWidth, filled, shape } = layer;
  ctx.save();
  ctx.lineWidth = strokeWidth;
  ctx.strokeStyle = strokeColor;
  ctx.fillStyle = fillColor;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (shape === 'rect') {
    const rx = Math.min(x1, x2);
    const ry = Math.min(y1, y2);
    const rw = Math.abs(x2 - x1);
    const rh = Math.abs(y2 - y1);
    if (filled) ctx.fillRect(rx, ry, rw, rh);
    if (strokeWidth > 0) ctx.strokeRect(rx, ry, rw, rh);
  } else if (shape === 'ellipse') {
    const cx = (x1 + x2) / 2;
    const cy = (y1 + y2) / 2;
    const rx = Math.abs(x2 - x1) / 2;
    const ry = Math.abs(y2 - y1) / 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
    if (filled) ctx.fill();
    if (strokeWidth > 0) ctx.stroke();
  } else if (shape === 'line') {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  } else if (shape === 'arrow') {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    const angle = Math.atan2(y2 - y1, x2 - x1);
    const headLen = Math.max(12, strokeWidth * 4);
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(
      x2 - headLen * Math.cos(angle - Math.PI / 6),
      y2 - headLen * Math.sin(angle - Math.PI / 6)
    );
    ctx.lineTo(
      x2 - headLen * Math.cos(angle + Math.PI / 6),
      y2 - headLen * Math.sin(angle + Math.PI / 6)
    );
    ctx.closePath();
    ctx.fillStyle = strokeColor;
    ctx.fill();
  }
  ctx.restore();
}

function drawTextLayer(ctx: CanvasRenderingContext2D, layer: TextLayer): void {
  ctx.save();
  ctx.font = `${layer.bold ? '700' : '500'} ${layer.fontSize}px "${layer.fontFamily}", "Vazirmatn", "Manrope", sans-serif`;
  ctx.fillStyle = layer.color;
  ctx.textBaseline = 'top';
  const lines = layer.text.split('\n');
  lines.forEach((line, idx) => {
    ctx.fillText(line, layer.x, layer.y + idx * layer.fontSize * 1.25);
  });
  ctx.restore();
}

export function renderEditorComposite(
  targetCanvas: HTMLCanvasElement,
  baseImg: HTMLImageElement,
  snapshot: EditorStateSnapshot,
  imageCache: Map<string, HTMLImageElement>,
  activeStroke: DrawStroke | null,
  selectedLayerId: string | null,
  showSelectionBox = true,
  outputScale = 1
): void {
  const { width: orientedW, height: orientedH } = getOrientedDimensions(
    snapshot.baseWidth,
    snapshot.baseHeight,
    snapshot.rotation
  );

  const w = Math.max(1, Math.round(orientedW * outputScale));
  const h = Math.max(1, Math.round(orientedH * outputScale));
  if (targetCanvas.width !== w || targetCanvas.height !== h) {
    targetCanvas.width = w;
    targetCanvas.height = h;
  }

  const ctx = targetCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  ctx.clearRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.save();
  ctx.scale(outputScale, outputScale);

  // Draw base image with rotation, flip & CSS filter adjustments
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(orientedW / 2, orientedH / 2);
  ctx.rotate((snapshot.rotation * Math.PI) / 180);
  ctx.scale(snapshot.flipH ? -1 : 1, snapshot.flipV ? -1 : 1);
  ctx.filter = buildCssFilter(snapshot.adjustments);
  ctx.drawImage(
    baseImg,
    -snapshot.baseWidth / 2,
    -snapshot.baseHeight / 2,
    snapshot.baseWidth,
    snapshot.baseHeight
  );
  ctx.restore();

  ctx.filter = 'none';

  // Temperature tint overlay
  applyCoolTint(ctx, orientedW, orientedH, snapshot.adjustments.temperature);

  // True 3x3 sharpening convolution (scaled modestly for interactive speed on huge images)
  if (snapshot.adjustments.sharpen > 0 && orientedW * orientedH <= 5_000_000) {
    applySharpenConvolution(ctx, w, h, snapshot.adjustments.sharpen);
  }

  // Vignette
  applyVignette(ctx, orientedW, orientedH, snapshot.adjustments.vignette);

  // Overlay layers (drawn bottom -> top)
  for (const layer of snapshot.layers) {
    if (!layer.visible || layer.opacity <= 0) continue;
    ctx.save();
    ctx.globalAlpha = layer.opacity;
    ctx.globalCompositeOperation = layer.blendMode || 'source-over';
    if (layer.kind === 'fill') {
      ctx.fillStyle = layer.color;
      ctx.fillRect(0, 0, orientedW, orientedH);
    } else if (layer.kind === 'image') {
      const overlayImg = imageCache.get(layer.src);
      if (overlayImg && overlayImg.complete) {
        ctx.drawImage(overlayImg, layer.x, layer.y, layer.width, layer.height);
      }
    } else if (layer.kind === 'drawing') {
      const off = document.createElement('canvas');
      off.width = orientedW;
      off.height = orientedH;
      const octx = off.getContext('2d');
      if (octx) {
        for (const stroke of layer.strokes) {
          drawStroke(octx, stroke);
        }
        ctx.drawImage(off, 0, 0);
      }
    } else if (layer.kind === 'shape') {
      drawShape(ctx, layer);
    } else if (layer.kind === 'text') {
      drawTextLayer(ctx, layer);
    }
    ctx.restore();
  }

  // Active in-progress freehand stroke (supports single-click dot too)
  if (activeStroke && activeStroke.points.length >= 1) {
    drawStroke(ctx, activeStroke);
  }

  // Photoshop-style transform bounding box & crisp corner handles for selected layer
  if (showSelectionBox && selectedLayerId) {
    const sel = snapshot.layers.find((l) => l.id === selectedLayerId);
    if (sel) {
      const box = getLayerBounds(sel, ctx);
      if (box) {
        const inv = 1 / Math.max(0.2, outputScale);
        const accent = sel.tagColor || '#f0a43b';
        ctx.save();
        ctx.strokeStyle = accent;
        ctx.lineWidth = Math.max(1.5, 2 * inv);
        ctx.setLineDash([6 * inv, 4 * inv]);
        ctx.strokeRect(box.x - 6, box.y - 6, box.w + 12, box.h + 12);
        ctx.setLineDash([]);
        // Crisp corner resize squares (image/text/shape)
        if (sel.kind === 'image' || sel.kind === 'text' || sel.kind === 'shape') {
          const hs = Math.max(7, 9 * inv);
          const corners = [
            [box.x - 6, box.y - 6],
            [box.x + box.w + 6, box.y - 6],
            [box.x - 6, box.y + box.h + 6],
            [box.x + box.w + 6, box.y + box.h + 6],
          ];
          ctx.fillStyle = '#ffffff';
          ctx.strokeStyle = accent;
          ctx.lineWidth = Math.max(1.5, 2 * inv);
          for (const [cx, cy] of corners) {
            ctx.fillRect(cx - hs / 2, cy - hs / 2, hs, hs);
            ctx.strokeRect(cx - hs / 2, cy - hs / 2, hs, hs);
          }
        }
        ctx.restore();
      }
    }
  }

  ctx.restore();
}

export function getLayerBounds(
  layer: EditorLayer,
  ctx?: CanvasRenderingContext2D | null
): { x: number; y: number; w: number; h: number } | null {
  if (layer.kind === 'image') {
    return { x: layer.x, y: layer.y, w: layer.width, h: layer.height };
  }
  if (layer.kind === 'shape') {
    const x = Math.min(layer.x1, layer.x2);
    const y = Math.min(layer.y1, layer.y2);
    return { x, y, w: Math.max(8, Math.abs(layer.x2 - layer.x1)), h: Math.max(8, Math.abs(layer.y2 - layer.y1)) };
  }
  if (layer.kind === 'text') {
    const lines = layer.text.split('\n');
    let maxW = layer.fontSize * 2;
    if (ctx) {
      ctx.save();
      ctx.font = `${layer.bold ? '700' : '500'} ${layer.fontSize}px "${layer.fontFamily}", "Vazirmatn", "Manrope", sans-serif`;
      for (const line of lines) {
        maxW = Math.max(maxW, ctx.measureText(line).width);
      }
      ctx.restore();
    } else {
      maxW = Math.max(...lines.map((l) => l.length)) * layer.fontSize * 0.6;
    }
    return {
      x: layer.x,
      y: layer.y,
      w: Math.max(24, maxW),
      h: Math.max(layer.fontSize, lines.length * layer.fontSize * 1.25),
    };
  }
  return null;
}

export function createInitialSnapshot(
  baseImageUrl: string,
  width: number,
  height: number
): EditorStateSnapshot {
  return {
    baseImageUrl,
    baseWidth: width,
    baseHeight: height,
    rotation: 0,
    flipH: false,
    flipV: false,
    adjustments: { ...DEFAULT_ADJUSTMENTS },
    layers: [],
  };
}

export function cloneSnapshot(s: EditorStateSnapshot): EditorStateSnapshot {
  return {
    ...s,
    adjustments: { ...s.adjustments },
    layers: s.layers.map((layer) => {
      if (layer.kind === 'drawing') {
        return {
          ...layer,
          strokes: layer.strokes.map((st) => ({
            ...st,
            points: st.points.map((p) => ({ ...p })),
            clipSelection: st.clipSelection
              ? st.clipSelection.kind === 'rect' || st.clipSelection.kind === 'ellipse'
                ? { ...st.clipSelection }
                : { kind: 'lasso', points: st.clipSelection.points.map((p) => ({ ...p })) }
              : null,
          })),
        };
      }
      return { ...layer };
    }),
  };
}
