declare module 'imagetracerjs' {
  export interface ImageTracerOptions {
    ltres?: number;
    qtres?: number;
    pathomit?: number;
    rightangleenhance?: boolean;
    colorsampling?: 0 | 1 | 2;
    numberofcolors?: number;
    mincolorratio?: number;
    colorquantcycles?: number;
    layering?: 0 | 1;
    strokewidth?: number;
    linefilter?: boolean;
    scale?: number;
    roundcoords?: number;
    viewbox?: boolean;
    desc?: boolean;
    lcpr?: number;
    qcpr?: number;
    blurradius?: number;
    blurdelta?: number;
  }

  interface ImageTracerStatic {
    imagedataToSVG: (imgd: ImageData, options?: ImageTracerOptions | string) => string;
    imageToSVG: (
      url: string,
      callback: (svgstr: string) => void,
      options?: ImageTracerOptions | string
    ) => void;
    optionpresets: Record<string, ImageTracerOptions>;
  }

  const ImageTracer: ImageTracerStatic;
  export default ImageTracer;
}
