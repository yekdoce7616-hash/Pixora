import { useEffect, useRef } from 'react';

interface RGB {
  r: number;
  g: number;
  b: number;
}

type GlitterKind = 'sparkle' | 'diamond' | 'flake' | 'dust' | 'bubble';

interface GlitterParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
  color: RGB;
  kind: GlitterKind;
  angle: number;
  rotSpeed: number;
  twinklePhase: number;
  twinkleSpeed: number;
  flipSpeed: number;
  flipPhase: number;
}

interface HoverGlow {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
  colorA: RGB;
  colorB: RGB;
}

// Refined luxury luminous glitter palette — radiant, chic, and balanced on dark charcoal
const GLITTER_COLORS: RGB[] = [
  { r: 255, g: 222, b: 145 }, // Champagne Gold
  { r: 245, g: 178, b: 78 },  // Studio Amber Gold
  { r: 255, g: 196, b: 220 }, // Rose Gold Pearl
  { r: 148, g: 228, b: 255 }, // Diamond Sky
  { r: 214, g: 190, b: 255 }, // Soft Amethyst
  { r: 142, g: 242, b: 208 }, // Mint Pearl
  { r: 255, g: 248, b: 232 }, // Pure Crystal White
  { r: 255, g: 176, b: 186 }, // Blush Coral Gold
];

const INTERACTIVE_SELECTOR =
  'button:not(:disabled), a, label, [role="menuitem"]:not(:disabled), [role="button"], select, header nav button, section';

/** Draw a sleek curved 4-point star sparkle (luxury diamond glint) */
function drawFourPointSparkle(ctx: CanvasRenderingContext2D, r: number) {
  const inner = r * 0.2;
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.quadraticCurveTo(inner, -inner, r, 0);
  ctx.quadraticCurveTo(inner, inner, 0, r);
  ctx.quadraticCurveTo(-inner, inner, -r, 0);
  ctx.quadraticCurveTo(-inner, -inner, 0, -r);
  ctx.closePath();
}

/**
 * Chic hover glitter-splash overlay over the calm static dark studio background:
 * - Completely silent & invisible when idle.
 * - Hovering over any button, card, menu item, or section gently releases fine,
 *   slow-drifting shimmering glitter flecks (4-point sparkles, crystal diamonds,
 *   metallic micro-flakes, and fine stardust) fanning gracefully left and right.
 * - Zero pointer blocking, DPR-sharp, skips photo-editing canvases, and sleeps cleanly when empty.
 */
export default function HoverColorSplash() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const isFinePointer = window.matchMedia('(pointer: fine)').matches;
    if (!isFinePointer) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let dpr = 1;
    let width = window.innerWidth;
    let height = window.innerHeight;

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    const particles: GlitterParticle[] = [];
    const glows: HoverGlow[] = [];
    let colorIndex = 0;
    let activeTarget: Element | null = null;
    let lastX = -999;
    let lastY = -999;
    let lastSpawn = 0;
    let rafId = 0;
    let running = false;

    const startLoop = () => {
      if (running) return;
      running = true;
      rafId = window.requestAnimationFrame(draw);
    };

    const nextColor = (offset = 0): RGB =>
      GLITTER_COLORS[(colorIndex + offset) % GLITTER_COLORS.length];

    const pickKind = (): GlitterKind => {
      const roll = Math.random();
      if (roll < 0.27) return 'sparkle';
      if (roll < 0.45) return 'diamond';
      if (roll < 0.60) return 'flake';
      if (roll < 0.86) return 'bubble';
      return 'dust';
    };

    const emitSideGlitter = (
      x: number,
      y: number,
      dx: number,
      dy: number,
      count: number,
      strong: boolean
    ) => {
      const cA = nextColor(0);
      const cB = nextColor(2);
      colorIndex = (colorIndex + 1) % GLITTER_COLORS.length;

      // Subtle, restrained luxury halo glow behind the fine glitter cloud
      if (glows.length > 20) glows.shift();
      const gMaxLife = strong ? 48 : 34;
      glows.push({
        x,
        y,
        radius: strong ? 14 : 10,
        maxRadius: strong ? 84 : 54,
        life: gMaxLife,
        maxLife: gMaxLife,
        colorA: cA,
        colorB: cB,
      });

      const moveLen = Math.hypot(dx, dy);
      const baseAngle = moveLen > 1 ? Math.atan2(dy, dx) : 0;

      for (let i = 0; i < count; i++) {
        if (particles.length > 420) particles.shift();

        // Spread gently LEFT & RIGHT relative to cursor motion (or horizontally on enter/click)
        const goRight = i % 2 === 0;
        let angle: number;
        if (strong && moveLen < 4) {
          angle = (goRight ? 0 : Math.PI) + (Math.random() - 0.5) * 1.15;
        } else {
          const sideOffset = goRight ? Math.PI * 0.5 : -Math.PI * 0.5;
          angle = baseAngle + sideOffset + (Math.random() - 0.5) * 1.0;
        }

        // Calm, graceful slower launch velocity for an elegant drifting feel
        const speed = strong
          ? 0.9 + Math.random() * 1.7
          : 0.5 + Math.random() * 1.05;
        const maxLife = strong
          ? 50 + Math.random() * 38
          : 36 + Math.random() * 26;
        const kind = pickKind();
        const size =
          kind === 'sparkle'
            ? (strong ? 4.0 + Math.random() * 3.8 : 3.0 + Math.random() * 2.8)
            : kind === 'bubble'
              ? (strong ? 3.2 + Math.random() * 4.2 : 2.3 + Math.random() * 3.4)
              : kind === 'diamond'
                ? (strong ? 2.3 + Math.random() * 2.3 : 1.7 + Math.random() * 1.8)
                : kind === 'flake'
                  ? (strong ? 2.1 + Math.random() * 1.9 : 1.6 + Math.random() * 1.4)
                  : 0.8 + Math.random() * 1.1;

        const color =
          GLITTER_COLORS[(colorIndex + i + Math.floor(Math.random() * 4)) % GLITTER_COLORS.length];

        particles.push({
          x: x + Math.cos(angle) * (strong ? 6 : 3),
          y: y + Math.sin(angle) * (strong ? 6 : 3),
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - (kind === 'bubble' ? 0.24 : 0.08),
          size,
          life: maxLife,
          maxLife,
          color,
          kind,
          angle: Math.random() * Math.PI * 2,
          rotSpeed: (Math.random() - 0.5) * 0.07,
          twinklePhase: Math.random() * Math.PI * 2,
          twinkleSpeed: 0.14 + Math.random() * 0.18,
          flipPhase: Math.random() * Math.PI * 2,
          flipSpeed: 0.11 + Math.random() * 0.14,
        });
      }

      startLoop();
    };

    const isCanvasTarget = (target: EventTarget | null): boolean =>
      target instanceof Element && target.tagName === 'CANVAS';

    const getInteractiveTarget = (target: EventTarget | null): Element | null => {
      if (!(target instanceof Element)) return null;
      if (target.tagName === 'CANVAS') return null;
      return target.closest(INTERACTIVE_SELECTOR);
    };

    const onMouseOver = (e: MouseEvent) => {
      const hit = getInteractiveTarget(e.target);
      if (!hit || hit === activeTarget) return;
      activeTarget = hit;

      const isSectionOnly = hit.tagName === 'SECTION';
      const rect = hit.getBoundingClientRect();
      const cx = isSectionOnly ? e.clientX : rect.left + rect.width * 0.5;
      const cy = isSectionOnly ? e.clientY : rect.top + rect.height * 0.5;

      emitSideGlitter(
        cx,
        cy,
        e.clientX - lastX,
        e.clientY - lastY,
        isSectionOnly ? 16 : 32,
        !isSectionOnly
      );
      lastX = e.clientX;
      lastY = e.clientY;
    };

    const onMouseMove = (e: MouseEvent) => {
      if (isCanvasTarget(e.target)) {
        activeTarget = null;
        lastX = e.clientX;
        lastY = e.clientY;
        return;
      }

      const hit = getInteractiveTarget(e.target);
      if (!hit) {
        activeTarget = null;
      }

      const now = performance.now();
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      const dist = Math.hypot(dx, dy);

      // Active EVERYWHERE across buttons, cards, and ALL empty spaces in the app
      if (dist >= 16 && now - lastSpawn >= 44) {
        lastSpawn = now;
        const onButtonOrCard = Boolean(hit && hit.tagName !== 'SECTION');
        emitSideGlitter(e.clientX, e.clientY, dx, dy, onButtonOrCard ? 16 : 11, false);
        lastX = e.clientX;
        lastY = e.clientY;
      }
    };

    const onMouseDown = (e: MouseEvent) => {
      if (isCanvasTarget(e.target)) return;
      emitSideGlitter(e.clientX, e.clientY, 0, 0, 42, true);
    };

    const onMouseLeave = () => {
      activeTarget = null;
    };

    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      ctx.globalCompositeOperation = 'lighter';

      // Soft delicate ambient glow around hovered buttons/sections
      for (let i = glows.length - 1; i >= 0; i--) {
        const g = glows[i];
        g.life -= 1;
        if (g.life <= 0) {
          glows.splice(i, 1);
          continue;
        }
        const progress = 1 - g.life / g.maxLife;
        g.radius = g.maxRadius * (0.3 + progress * 0.7);
        const alpha = (1 - progress) ** 1.75 * 0.14;

        const grad = ctx.createRadialGradient(g.x, g.y, 0, g.x, g.y, g.radius);
        grad.addColorStop(
          0,
          `rgba(${g.colorA.r}, ${g.colorA.g}, ${g.colorA.b}, ${alpha.toFixed(3)})`
        );
        grad.addColorStop(
          0.55,
          `rgba(${g.colorB.r}, ${g.colorB.g}, ${g.colorB.b}, ${(alpha * 0.45).toFixed(3)})`
        );
        grad.addColorStop(1, `rgba(${g.colorB.r}, ${g.colorB.g}, ${g.colorB.b}, 0)`);

        ctx.beginPath();
        ctx.arc(g.x, g.y, g.radius, 0, Math.PI * 2);
        ctx.fillStyle = grad;
        ctx.fill();
      }

      // Render fine shimmering glitter flecks drifting slowly left and right
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.life -= 1;
        if (p.life <= 0) {
          particles.splice(i, 1);
          continue;
        }

        // Smooth gentle air damping + subtle buoyant sway for bubbles
        p.vx *= 0.964;
        p.vy *= 0.964;
        p.x += p.vx + (p.kind === 'bubble' ? Math.sin(p.twinklePhase) * 0.2 : 0);
        p.y += p.vy;
        p.angle += p.rotSpeed;
        p.twinklePhase += p.twinkleSpeed;
        p.flipPhase += p.flipSpeed;

        const lifeRatio = p.life / p.maxLife;
        // Soft smooth fade in & long delicate fade out
        const fadeIn = Math.min(1, (1 - lifeRatio) * 8);
        const twinkle = 0.55 + 0.45 * Math.sin(p.twinklePhase);
        const alpha = Math.min(1, fadeIn * lifeRatio ** 1.15 * twinkle * 0.96);
        const s = p.size * (0.62 + lifeRatio * 0.42);
        const colStr = `${p.color.r}, ${p.color.g}, ${p.color.b}`;

        ctx.save();
        ctx.translate(p.x, p.y);

        if (p.kind === 'sparkle') {
          // Delicate halo around 4-point star sparkle
          const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, s * 1.9);
          halo.addColorStop(0, `rgba(${colStr}, ${(alpha * 0.36).toFixed(3)})`);
          halo.addColorStop(1, `rgba(${colStr}, 0)`);
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(0, 0, s * 1.9, 0, Math.PI * 2);
          ctx.fill();

          ctx.rotate(p.angle * 0.35);
          drawFourPointSparkle(ctx, s * (0.85 + twinkle * 0.25));
          ctx.fillStyle = `rgba(${colStr}, ${alpha.toFixed(3)})`;
          ctx.fill();

          // Razor-sharp bright crystal center
          drawFourPointSparkle(ctx, s * 0.5);
          ctx.fillStyle = `rgba(255, 255, 255, ${(alpha * 0.92).toFixed(3)})`;
          ctx.fill();
        } else if (p.kind === 'diamond') {
          ctx.rotate(p.angle);
          const flip = 0.4 + 0.6 * Math.abs(Math.cos(p.flipPhase));
          ctx.scale(1, flip);

          // Tiny metallic crystal facet
          ctx.beginPath();
          ctx.moveTo(0, -s * 1.35);
          ctx.lineTo(s * 0.72, 0);
          ctx.lineTo(0, s * 1.35);
          ctx.lineTo(-s * 0.72, 0);
          ctx.closePath();
          ctx.fillStyle = `rgba(${colStr}, ${(alpha * 0.92).toFixed(3)})`;
          ctx.fill();

          // Inner white glint line catching studio light
          ctx.beginPath();
          ctx.moveTo(0, -s * 0.95);
          ctx.lineTo(s * 0.35, 0);
          ctx.lineTo(0, s * 0.95);
          ctx.lineTo(-s * 0.35, 0);
          ctx.closePath();
          ctx.fillStyle = `rgba(255, 255, 255, ${(alpha * 0.68).toFixed(3)})`;
          ctx.fill();
        } else if (p.kind === 'flake') {
          ctx.rotate(p.angle);
          const flip = 0.22 + 0.78 * Math.abs(Math.cos(p.flipPhase * 1.25));
          ctx.scale(1, flip);

          // Slender metallic glitter foil micro-flake
          const w = s * 1.4;
          const h = s * 0.55;
          ctx.fillStyle = `rgba(${colStr}, ${(alpha * 0.92).toFixed(3)})`;
          ctx.fillRect(-w * 0.5, -h * 0.5, w, h);

          // Flashing specular edge highlight when flat toward viewer
          if (flip > 0.78) {
            ctx.fillStyle = `rgba(255, 255, 255, ${(alpha * 0.75).toFixed(3)})`;
            ctx.fillRect(-w * 0.42, -h * 0.25, w * 0.84, h * 0.5);
          }
        } else if (p.kind === 'bubble') {
          // Delicate hollow iridescent micro-bubble with glossy glass highlights
          const r = Math.max(1.6, p.size * (0.76 + (1 - lifeRatio) * 0.24));
          const bAlpha = fadeIn * lifeRatio ** 1.1 * 0.78;

          const fillGrad = ctx.createRadialGradient(
            -r * 0.3,
            -r * 0.3,
            r * 0.08,
            0,
            0,
            r
          );
          fillGrad.addColorStop(0, `rgba(255, 255, 255, ${(bAlpha * 0.22).toFixed(3)})`);
          fillGrad.addColorStop(0.7, `rgba(${colStr}, ${(bAlpha * 0.08).toFixed(3)})`);
          fillGrad.addColorStop(1, `rgba(${colStr}, ${(bAlpha * 0.42).toFixed(3)})`);
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.fillStyle = fillGrad;
          ctx.fill();

          // Crisp pearlescent outer bubble rim
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(${colStr}, ${(bAlpha * 0.82).toFixed(3)})`;
          ctx.lineWidth = Math.max(0.65, r * 0.14);
          ctx.stroke();

          // Top-left glossy curved specular window reflection
          ctx.beginPath();
          ctx.arc(0, 0, r * 0.72, -Math.PI * 0.86, -Math.PI * 0.42);
          ctx.strokeStyle = `rgba(255, 255, 255, ${(bAlpha * 0.92).toFixed(3)})`;
          ctx.lineWidth = Math.max(0.6, r * 0.18);
          ctx.lineCap = 'round';
          ctx.stroke();

          // Pinpoint highlight dot opposite rim
          if (r > 3.2) {
            ctx.beginPath();
            ctx.arc(r * 0.34, r * 0.34, Math.max(0.55, r * 0.12), 0, Math.PI * 2);
            ctx.fillStyle = `rgba(255, 255, 255, ${(bAlpha * 0.65).toFixed(3)})`;
            ctx.fill();
          }
        } else {
          // Ultra-fine twinkling stardust pinpoint
          ctx.beginPath();
          ctx.arc(0, 0, s * 1.8, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${colStr}, ${(alpha * 0.25).toFixed(3)})`;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(0, 0, Math.max(0.55, s * 0.75), 0, Math.PI * 2);
          ctx.fillStyle = `rgba(255, 255, 255, ${(alpha * 0.95).toFixed(3)})`;
          ctx.fill();
        }

        ctx.restore();
      }

      ctx.globalCompositeOperation = 'source-over';

      if (particles.length > 0 || glows.length > 0) {
        rafId = window.requestAnimationFrame(draw);
      } else {
        running = false;
      }
    };

    window.addEventListener('mouseover', onMouseOver, { passive: true });
    window.addEventListener('mousemove', onMouseMove, { passive: true });
    window.addEventListener('mousedown', onMouseDown, { passive: true });
    document.addEventListener('mouseleave', onMouseLeave);

    return () => {
      window.removeEventListener('resize', resize);
      window.removeEventListener('mouseover', onMouseOver);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('mouseleave', onMouseLeave);
      window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[55]"
    />
  );
}
