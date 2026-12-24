import {
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  useEffect,
  useRef,
  useState,
} from 'react';

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  return reduced;
}

export function useIsDesktopFinePointer(): boolean {
  const reduced = usePrefersReducedMotion();
  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return (
      window.matchMedia('(hover: hover) and (pointer: fine)').matches &&
      window.innerWidth >= 1024
    );
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(hover: hover) and (pointer: fine)');
    const update = () => {
      setIsDesktop(mq.matches && window.innerWidth >= 1024);
    };
    mq.addEventListener?.('change', update);
    window.addEventListener('resize', update, { passive: true });
    return () => {
      mq.removeEventListener?.('change', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  return isDesktop && !reduced;
}

/**
 * Subtle magnetic button for desktop fine-pointer primary CTAs only.
 * Disabled automatically on touch/mobile and when prefers-reduced-motion is active.
 */
export function MagneticButton({
  children,
  className = '',
  strength = 4.5,
  disabled,
  onMouseMove,
  onMouseLeave,
  style,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { strength?: number }) {
  const canMagnet = useIsDesktopFinePointer();
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  const handleMouseMove = (e: React.MouseEvent<HTMLButtonElement>) => {
    onMouseMove?.(e);
    if (!canMagnet || disabled) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const relX = (e.clientX - rect.left) / rect.width - 0.5;
    const relY = (e.clientY - rect.top) / rect.height - 0.5;
    setOffset({
      x: Math.max(-strength, Math.min(strength, relX * strength * 2)),
      y: Math.max(-strength, Math.min(strength, relY * strength * 2)),
    });
  };

  const handleMouseLeave = (e: React.MouseEvent<HTMLButtonElement>) => {
    onMouseLeave?.(e);
    if (offset.x !== 0 || offset.y !== 0) {
      setOffset({ x: 0, y: 0 });
    }
  };

  return (
    <button
      {...rest}
      disabled={disabled}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={className}
      style={{
        ...style,
        transform:
          canMagnet && !disabled && (offset.x !== 0 || offset.y !== 0)
            ? `translate3d(${offset.x.toFixed(2)}px, ${offset.y.toFixed(2)}px, 0)`
            : style?.transform,
        transition:
          offset.x === 0 && offset.y === 0
            ? 'transform 220ms cubic-bezier(0.16, 1, 0.3, 1)'
            : 'transform 90ms ease-out',
      }}
    >
      {children}
    </button>
  );
}

/**
 * Subtle desktop-only velocity tilt card (never applied to BeforeAfterSlider).
 */
export function TiltCard({
  children,
  className = '',
  maxDeg = 2.0,
  style,
  onMouseMove,
  onMouseLeave,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { maxDeg?: number }) {
  const canTilt = useIsDesktopFinePointer();
  const [tilt, setTilt] = useState<{ rx: number; ry: number }>({ rx: 0, ry: 0 });

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    onMouseMove?.(e);
    if (!canTilt) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
    const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
    setTilt({
      rx: Math.max(-maxDeg, Math.min(maxDeg, -ny * maxDeg)),
      ry: Math.max(-maxDeg, Math.min(maxDeg, nx * maxDeg)),
    });
  };

  const handleMouseLeave = (e: React.MouseEvent<HTMLDivElement>) => {
    onMouseLeave?.(e);
    if (tilt.rx !== 0 || tilt.ry !== 0) {
      setTilt({ rx: 0, ry: 0 });
    }
  };

  return (
    <div
      {...rest}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={className}
      style={{
        ...style,
        transform:
          canTilt && (tilt.rx !== 0 || tilt.ry !== 0)
            ? `perspective(900px) rotateX(${tilt.rx.toFixed(2)}deg) rotateY(${tilt.ry.toFixed(2)}deg)`
            : style?.transform,
        transition:
          tilt.rx === 0 && tilt.ry === 0
            ? 'transform 260ms cubic-bezier(0.16, 1, 0.3, 1)'
            : 'transform 110ms ease-out',
      }}
    >
      {children}
    </div>
  );
}

const SCRAMBLE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/**
 * Short one-time decode scramble on initial mount for headline, skipped under reduced-motion.
 */
export function ScrambleText({
  text,
  durationMs = 360,
}: {
  text: string;
  durationMs?: number;
}) {
  const reduced = usePrefersReducedMotion();
  const [display, setDisplay] = useState(text);
  const hasPlayedRef = useRef(false);

  useEffect(() => {
    if (reduced || hasPlayedRef.current) {
      setDisplay(text);
      return;
    }
    hasPlayedRef.current = true;
    let frameId = 0;
    const start = performance.now();

    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / durationMs);
      const revealedCount = Math.floor(progress * text.length);
      let next = '';
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (i < revealedCount || ch === ' ' || ch === '·') {
          next += ch;
        } else {
          next += SCRAMBLE_CHARS[(i * 7 + Math.floor(now / 30)) % SCRAMBLE_CHARS.length];
        }
      }
      setDisplay(next);
      if (progress < 1) {
        frameId = requestAnimationFrame(tick);
      } else {
        setDisplay(text);
      }
    };

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [text, durationMs, reduced]);

  return <>{display}</>;
}

/**
 * Lightweight rolling digit odometer for numbers/dimensions/file sizes/percentages.
 */
export function OdometerText({
  value,
  className = '',
}: {
  value: string;
  className?: string;
}) {
  const reduced = usePrefersReducedMotion();

  if (reduced) {
    return <span className={`tabular-nums ${className}`}>{value}</span>;
  }

  return (
    <span className={`inline-flex flex-wrap items-baseline tabular-nums ${className}`}>
      {Array.from(value).map((ch, idx) => {
        const isDigit = ch >= '0' && ch <= '9';
        if (!isDigit) {
          return <span key={`sep-${idx}-${ch}`}>{ch === ' ' ? '\u00A0' : ch}</span>;
        }
        return (
          <span
            key={`d-${idx}-${ch}`}
            className="animate-digit-roll"
          >
            {ch}
          </span>
        );
      })}
    </span>
  );
}

/**
 * Animated SVG stroke-dashoffset checkmark.
 */
export function AnimatedCheckmark({
  className = 'w-4 h-4 text-emerald-600',
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M5 13l4 4L19 7" className="animate-check-draw" />
    </svg>
  );
}

/**
 * Transform-based skeleton shimmer placeholder for result area handoff.
 */
export function SkeletonShimmer({
  aspectRatio,
  label,
}: {
  aspectRatio: number;
  label?: string;
}) {
  const clampedRatio = Math.max(0.68, Math.min(1.85, aspectRatio));
  return (
    <div
      className="relative w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 max-h-[60vh] sm:max-h-[54vh]"
      style={{ aspectRatio: String(clampedRatio) }}
    >
      <div
        className="absolute inset-0 bg-gradient-to-r from-transparent via-white/70 to-transparent animate-shimmer-sweep"
        aria-hidden="true"
      />
      {label && (
        <div className="relative z-10 h-full flex items-center justify-center px-4 text-center">
          <span className="px-3.5 py-1.5 rounded-full bg-white/90 border border-slate-200/80 text-xs sm:text-sm font-semibold text-slate-700 shadow-2xs">
            {label}
          </span>
        </div>
      )}
    </div>
  );
}
