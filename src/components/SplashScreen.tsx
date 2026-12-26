import { useEffect, useState } from 'react';
import PixoraLogo3D from './PixoraLogo3D';

interface SplashScreenProps {
  onDone: () => void;
}

/**
 * 8-second cinematic centered opening screen:
 * - Animated 3D Pixora logo with orbiting neon edge beam and sparkling light orb
 *   dead-center in the viewport.
 * - Extruded 3D animated English text beneath the logo gradually emerges over ~8 seconds
 *   explaining everything Pixora does.
 */
export default function SplashScreen({ onDone }: SplashScreenProps) {
  const [fadingOut, setFadingOut] = useState(false);

  useEffect(() => {
    const fadeTimer = window.setTimeout(() => setFadingOut(true), 7400);
    const doneTimer = window.setTimeout(onDone, 8000);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(doneTimer);
    };
  }, [onDone]);

  const capabilities = [
    'Edit & Layers',
    'AI Background',
    'Watermark Remover',
    'AI Enhancer',
    'Convert & Export',
  ];

  return (
    <div
      dir="ltr"
      onClick={onDone}
      role="dialog"
      aria-label="Welcome to Pixora"
      className={`fixed inset-0 z-[100] bg-[#0b0d11] overflow-hidden cursor-pointer select-none transition-opacity duration-600 ${
        fadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {/* Centered studio radial neon depth glow */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 38%, rgba(240,164,59,0.22) 0%, rgba(56,189,248,0.11) 24%, transparent 54%), radial-gradient(circle at 50% 82%, rgba(240,164,59,0.08) 0%, transparent 48%)',
        }}
        aria-hidden="true"
      />

      {/* Subtle perspective floor grid fading into distance */}
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[40vh] opacity-[0.12]"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(240,164,59,0.35) 1px, transparent 1px), linear-gradient(to bottom, rgba(56,189,248,0.35) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
          transform: 'perspective(520px) rotateX(68deg) translateY(35%)',
          transformOrigin: 'center bottom',
          maskImage: 'linear-gradient(to top, black 10%, transparent 90%)',
          WebkitMaskImage: 'linear-gradient(to top, black 10%, transparent 90%)',
        }}
        aria-hidden="true"
      />

      {/* Centered Logo + 3D Emerging Text Stage */}
      <div className="relative w-full h-full flex flex-col justify-between p-6 md:p-10">
        <div className="h-4 shrink-0" aria-hidden="true" />

        <div
          className="flex flex-col items-center justify-center text-center gap-7 sm:gap-9 max-w-3xl mx-auto px-2"
          style={{ perspective: '1200px', transformStyle: 'preserve-3d' }}
        >
          {/* Centerpiece 3D Animated Logo */}
          <div className="pixora-logo-stage-enter transform scale-110 sm:scale-125 md:scale-[1.35]">
            <PixoraLogo3D size="lg" />
          </div>

          {/* 3D Animated Capability Text Directly Below Logo */}
          <div
            className="space-y-4 sm:space-y-5 w-full"
            style={{ transformStyle: 'preserve-3d' }}
          >
            <h1
              className="pixora-text-emerge-1 pixora-3d-title text-4xl sm:text-5xl md:text-6xl font-extrabold tracking-tight text-[#f8fafc]"
              style={{
                fontFamily: 'var(--font-display)',
                textWrap: 'balance',
              }}
            >
              Pixora Studio
            </h1>

            {/* Expanding neon beam divider */}
            <div className="flex justify-center" aria-hidden="true">
              <div className="pixora-divider-expand h-[2px] w-44 sm:w-64 rounded-full bg-gradient-to-r from-transparent via-[#f0a43b] to-transparent shadow-[0_0_16px_rgba(240,164,59,0.75)]" />
            </div>

            <p
              className="pixora-text-emerge-2 text-base sm:text-xl md:text-2xl font-semibold tracking-[0.02em] text-[#f0a43b]"
              style={{
                fontFamily: 'var(--font-display)',
                textShadow:
                  '0 2px 0 rgba(12,14,18,0.95), 0 8px 26px rgba(240,164,59,0.42)',
              }}
            >
              All-in-One Creative Photo &amp; Image Editing Suite
            </p>

            <p
              className="pixora-text-emerge-3 text-sm sm:text-base leading-relaxed text-[#cbd5e1] max-w-2xl mx-auto"
              style={{
                fontFamily: 'var(--font-display)',
                textShadow:
                  '0 1px 0 rgba(10,12,16,0.9), 0 6px 20px rgba(0,0,0,0.72)',
              }}
            >
              Edit photos with layers and precision brushes, remove backgrounds and watermarks
              with free AI, resize cleanly without cropping, enhance sharpness and clarity,
              and convert to JPG, PNG, WEBP, PDF, SVG, or ZIP in one final export.
            </p>

            <div
              className="pixora-text-emerge-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 pt-1.5 text-xs sm:text-sm font-semibold tracking-wide"
              style={{
                fontFamily: 'var(--font-display)',
                textShadow: '0 2px 12px rgba(56,189,248,0.28)',
              }}
            >
              {capabilities.map((cap, idx) => (
                <span key={cap} className="inline-flex items-center gap-4">
                  <span className="text-[#f1f5f9]">{cap}</span>
                  {idx < capabilities.length - 1 && (
                    <span className="text-[#f0a43b]" aria-hidden="true">
                      ·
                    </span>
                  )}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* 8-second timeline bar & quiet skip hint */}
        <div className="w-full max-w-md mx-auto space-y-2.5 pb-1 shrink-0">
          <div className="h-[2px] w-full rounded-full bg-[#232732] overflow-hidden">
            <div
              className="pixora-splash-bar h-full w-full"
              style={{
                background: 'linear-gradient(90deg, #38bdf8 0%, #f0a43b 65%, #fff7db 100%)',
                boxShadow: '0 0 12px rgba(240,164,59,0.7)',
              }}
            />
          </div>
          <p
            className="text-[11px] text-[#6b7280] text-center tracking-wide"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Click anywhere to continue
          </p>
        </div>
      </div>
    </div>
  );
}
