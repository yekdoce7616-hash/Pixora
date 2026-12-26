interface PixoraLogo3DProps {
  size?: 'xs' | 'sm' | 'lg';
  className?: string;
}

/**
 * Circular 3D animated Pixora emblem with a beveled metallic glass disc,
 * continuous glossy neon ring sweep, and a sparkling luminous orb
 * orbiting smoothly around the circular edge.
 */
export default function PixoraLogo3D({ size = 'sm', className = '' }: PixoraLogo3DProps) {
  const isLarge = size === 'lg';
  const isTiny = size === 'xs';
  const boxSize = isLarge ? 148 : isTiny ? 28 : 46;
  const iconSize = isLarge ? 72 : isTiny ? 18 : 28;
  const orbSize = isLarge ? 16 : isTiny ? 5 : 7.5;
  const depthOffset = isLarge ? -12 : isTiny ? -3 : -5;
  const iconZ = isLarge ? 14 : isTiny ? 4 : 6;
  const ringZ = isLarge ? 16 : isTiny ? 5 : 7;

  return (
    <div
      dir="ltr"
      className={`pixora-3d-stage relative shrink-0 select-none ${className}`}
      style={{
        width: `${boxSize}px`,
        height: `${boxSize}px`,
        perspective: isLarge ? '950px' : '460px',
      }}
      aria-label="Pixora"
    >
      {/* Ambient circular neon halo glow behind the 3D disc */}
      <div
        className="pointer-events-none absolute -inset-3 rounded-full blur-xl opacity-60 pixora-3d-halo"
        style={{
          background:
            'radial-gradient(circle, rgba(240,164,59,0.55) 0%, rgba(56,189,248,0.25) 48%, transparent 74%)',
        }}
        aria-hidden="true"
      />

      {/* 3D tilting circular medallion */}
      <div
        className={`relative w-full h-full ${isLarge ? 'pixora-3d-float-lg' : 'pixora-3d-float-sm'}`}
        style={{ transformStyle: 'preserve-3d' }}
      >
        {/* Back depth disc for tangible 3D thickness */}
        <div
          className="absolute inset-0 rounded-full pointer-events-none"
          style={{
            transform: `translateZ(${depthOffset}px)`,
            background: 'linear-gradient(145deg, #0b0c10, #1c202a)',
            border: '1px solid rgba(240,164,59,0.34)',
            boxShadow: isLarge
              ? '0 22px 48px rgba(0,0,0,0.68), 0 0 32px rgba(240,164,59,0.26)'
              : isTiny
                ? '0 4px 10px rgba(0,0,0,0.5), 0 0 8px rgba(240,164,59,0.2)'
                : '0 8px 18px rgba(0,0,0,0.56), 0 0 14px rgba(240,164,59,0.22)',
          }}
          aria-hidden="true"
        />

        {/* Rotating neon light sweep hugging the circular rim */}
        <div
          className="absolute -inset-[2.5px] rounded-full overflow-hidden pointer-events-none"
          style={{ transform: 'translateZ(1px)' }}
          aria-hidden="true"
        >
          <div className="pixora-neon-spinner absolute -inset-[65%]" />
        </div>

        {/* Crisp outer glossy metallic disc face */}
        <div
          className="absolute inset-0 rounded-full pointer-events-none"
          style={{
            transform: 'translateZ(2px)',
            background:
              'radial-gradient(circle at 32% 28%, #2b3242 0%, #14171f 52%, #0b0d12 100%)',
            boxShadow: isLarge
              ? 'inset 0 2px 3px rgba(255,255,255,0.28), inset 0 -12px 26px rgba(0,0,0,0.7), 0 0 20px rgba(240,164,59,0.3)'
              : 'inset 0 1px 1.5px rgba(255,255,255,0.26), inset 0 -4px 10px rgba(0,0,0,0.62), 0 0 10px rgba(240,164,59,0.24)',
          }}
          aria-hidden="true"
        >
          {/* Specular glass reflection dome highlight */}
          <div
            className="absolute inset-0 rounded-full opacity-45"
            style={{
              background:
                'linear-gradient(135deg, rgba(255,255,255,0.28) 0%, rgba(255,255,255,0.04) 36%, transparent 58%)',
            }}
          />
          {/* Subtle inner golden rim ring */}
          {!isTiny && (
            <div
              className="absolute inset-[5px] rounded-full border border-[#f0a43b]/25"
              aria-hidden="true"
            />
          )}
        </div>

        {/* Centered circular Pixora icon hovering slightly forward in 3D space */}
        <div
          className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none"
          style={{ transform: `translateZ(${iconZ}px)` }}
        >
          <div
            className="rounded-full overflow-hidden flex items-center justify-center border border-[#f0a43b]/40 shadow-[0_4px_16px_rgba(240,164,59,0.42)]"
            style={{ width: `${iconSize}px`, height: `${iconSize}px` }}
          >
            <img
              src="/icon.svg"
              alt="Pixora"
              className="w-full h-full object-cover scale-110"
            />
          </div>
          {isLarge && (
            <span
              className="mt-2 text-[13px] font-bold tracking-[0.22em] uppercase text-[#f8fafc]"
              style={{
                fontFamily: 'var(--font-display)',
                textShadow: '0 0 14px rgba(240,164,59,0.65)',
              }}
            >
              Pixora
            </span>
          )}
        </div>

        {/* Glowing neon arc beam + sparkling light orb orbiting right along the circular perimeter */}
        <svg
          viewBox="0 0 100 100"
          className="absolute -inset-[2px] w-[calc(100%+4px)] h-[calc(100%+4px)] overflow-visible pointer-events-none"
          style={{ transform: `translateZ(${ringZ}px)` }}
          aria-hidden="true"
        >
          <defs>
            <radialGradient id={`pixora-orb-${size}`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="1" />
              <stop offset="28%" stopColor="#fff4d1" stopOpacity="0.98" />
              <stop offset="56%" stopColor="#f0a43b" stopOpacity="0.88" />
              <stop offset="82%" stopColor="#38bdf8" stopOpacity="0.46" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
            </radialGradient>
            <linearGradient id={`pixora-beam-${size}`} x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0" />
              <stop offset="45%" stopColor="#f0a43b" stopOpacity="0.95" />
              <stop offset="85%" stopColor="#fff7dc" stopOpacity="1" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.85" />
            </linearGradient>
          </defs>

          {/* Orbiting glowing neon circular ring segment */}
          <circle
            cx="50"
            cy="50"
            r="47"
            fill="none"
            stroke={`url(#pixora-beam-${size})`}
            strokeWidth={isLarge ? 2.6 : isTiny ? 5 : 4.2}
            strokeLinecap="round"
            pathLength="100"
            className="pixora-edge-beam"
          />

          {/* Orbiting bright glowing light orb + starlight sparkle cross */}
          <g>
            <animateMotion
              dur={isLarge ? '3.1s' : isTiny ? '4.2s' : '3.8s'}
              repeatCount="indefinite"
              path="M 50 3 A 47 47 0 1 1 49.99 3 Z"
            />
            <circle
              cx="0"
              cy="0"
              r={orbSize * 0.9}
              fill={`url(#pixora-orb-${size})`}
              className="pixora-orb-pulse"
            />
            <circle cx="0" cy="0" r={isLarge ? 3.2 : isTiny ? 3.6 : 4.1} fill="#ffffff" />
            {/* Sparkling flare rays */}
            <path
              d={
                isLarge
                  ? 'M -11 0 H 11 M 0 -11 V 11 M -5.5 -5.5 L 5.5 5.5 M 5.5 -5.5 L -5.5 5.5'
                  : 'M -8 0 H 8 M 0 -8 V 8'
              }
              stroke="#fffdf2"
              strokeWidth={isLarge ? 1.15 : 1.5}
              strokeLinecap="round"
              opacity="0.94"
              className="pixora-orb-sparkle"
            />
          </g>
        </svg>
      </div>
    </div>
  );
}
