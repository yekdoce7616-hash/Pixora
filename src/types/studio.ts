export type WorkspaceId =
  | 'dashboard'
  | 'editor'
  | 'resizer'
  | 'bgremover'
  | 'watermark'
  | 'enhancer'
  | 'converter';

export type Language = 'fa' | 'en';

export interface ActiveImage {
  id: string;
  name: string;
  dataUrl: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  addedAt: number;
}

export interface Adjustments {
  brightness: number; // -100..100
  contrast: number; // -100..100
  saturation: number; // -100..100
  exposure: number; // -100..100
  temperature: number; // -100..100
  blur: number; // 0..20
  sharpen: number; // 0..100
  grayscale: number; // 0..100
  sepia: number; // 0..100
  vignette: number; // 0..100
}

export const DEFAULT_ADJUSTMENTS: Adjustments = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  exposure: 0,
  temperature: 0,
  blur: 0,
  sharpen: 0,
  grayscale: 0,
  sepia: 0,
  vignette: 0,
};

export type ToolId =
  | 'select'
  | 'pan'
  | 'marquee'
  | 'ellipseSelect'
  | 'lasso'
  | 'crop'
  | 'brush'
  | 'bucket'
  | 'eraser'
  | 'eyedropper'
  | 'rect'
  | 'ellipse'
  | 'line'
  | 'arrow'
  | 'text';

export interface DrawPoint {
  x: number;
  y: number;
}

export type BrushStyle = 'solid' | 'soft' | 'highlighter';

export type SelectionShape =
  | { kind: 'rect'; x: number; y: number; w: number; h: number }
  | { kind: 'ellipse'; x: number; y: number; w: number; h: number }
  | { kind: 'lasso'; points: DrawPoint[] };

export interface DrawStroke {
  points: DrawPoint[];
  color: string;
  size: number;
  opacity: number;
  eraser: boolean;
  brushStyle?: BrushStyle;
  hardness?: number; // 0..100
  clipSelection?: SelectionShape | null;
}

export type ShapeKind = 'rect' | 'ellipse' | 'line' | 'arrow';

export interface BaseLayer {
  id: string;
  name: string;
  visible: boolean;
  opacity: number; // 0..1
  tagColor?: string;
  blendMode?: GlobalCompositeOperation;
}

export interface ImageLayer extends BaseLayer {
  kind: 'image';
  src: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TextLayer extends BaseLayer {
  kind: 'text';
  text: string;
  x: number;
  y: number;
  fontSize: number;
  fontFamily: string;
  color: string;
  bold: boolean;
}

export interface ShapeLayer extends BaseLayer {
  kind: 'shape';
  shape: ShapeKind;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  strokeColor: string;
  fillColor: string;
  strokeWidth: number;
  filled: boolean;
}

export interface DrawingLayer extends BaseLayer {
  kind: 'drawing';
  strokes: DrawStroke[];
}

export interface FillLayer extends BaseLayer {
  kind: 'fill';
  color: string;
}

export type EditorLayer = ImageLayer | TextLayer | ShapeLayer | DrawingLayer | FillLayer;

export interface EditorStateSnapshot {
  baseImageUrl: string;
  baseWidth: number;
  baseHeight: number;
  rotation: number; // 0 | 90 | 180 | 270
  flipH: boolean;
  flipV: boolean;
  adjustments: Adjustments;
  layers: EditorLayer[];
}

export interface ProjectRecord {
  id: string;
  name: string;
  thumbnailUrl: string;
  imageDataUrl: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  lastWorkspace: WorkspaceId;
  updatedAt: number;
}

export type ConvertFormat = 'jpeg' | 'png' | 'webp' | 'bmp' | 'ico' | 'pdf' | 'svg';

export type SvgMode = 'wrapper' | 'vectorize';

export type VectorPreset = 'flat' | 'balanced' | 'detailed' | 'mono';

export interface QueueItem {
  id: string;
  name: string;
  dataUrl: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
}

export interface ConvertedItem {
  id: string;
  sourceId: string;
  originalName: string;
  outputName: string;
  format: ConvertFormat;
  originalSize: number;
  convertedSize: number;
  width: number;
  height: number;
  blob: Blob;
  previewUrl: string;
  svgString?: string;
}

export interface AiAnalysisResult {
  summary: string;
  issues: string[];
  recommendedScale: 2 | 4;
  recommendedFaceEnhance: boolean;
  recommendedFormat: 'png' | 'jpeg' | 'webp' | 'svg';
  adjustments: {
    brightness: number;
    contrast: number;
    saturation: number;
    exposure: number;
    temperature: number;
    sharpen: number;
    vignette: number;
  };
}

export interface EditorExportSnapshot {
  dataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
  signature: string;
}

export interface BgExportState {
  hasChanges: boolean;
  removedPct: number;
  mask: Uint8Array | null;
  maskWidth: number;
  maskHeight: number;
  backdrop: 'transparent' | 'white' | 'black' | 'charcoal' | 'custom';
  customColor: string;
}

export interface EnhancerExportState {
  hasChanges: boolean;
  scale: 2 | 4;
  strength: 'subtle' | 'balanced' | 'strong';
  denoise: boolean;
  autoTone: boolean;
  upscaledUrl: string | null;
  upscaledIsLocal: boolean;
}

export interface ResizerExportState {
  hasChanges: boolean;
  targetW: number;
  targetH: number;
  fitMode: 'cover' | 'contain' | 'stretch';
  backdropMode: 'blur' | 'white' | 'black' | 'charcoal' | 'custom';
  customBg: string;
  format: 'jpeg' | 'png' | 'webp';
  quality: number;
  presetLabel: string;
}

export interface ConverterExportState {
  hasChanges: boolean;
  format: ConvertFormat;
  quality: number;
  bgColor: string;
  pdfPageMode: 'fit' | 'a4' | 'letter';
  svgMode: SvgMode;
  vectorPreset: VectorPreset;
}

export interface WatermarkExportState {
  hasChanges: boolean;
  dataUrl: string;
  width: number;
  height: number;
  removedAreas: number;
}
