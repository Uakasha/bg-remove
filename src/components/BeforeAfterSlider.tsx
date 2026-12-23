import { useCallback, useRef, useState } from 'react';
import { MoveHorizontal } from 'lucide-react';

interface BeforeAfterSliderProps {
  beforeSrc: string;
  afterSrc: string;
  beforeLabel?: string;
  afterLabel?: string;
  aspectRatio?: number;
  checkerboardAfter?: boolean;
  altBefore?: string;
  altAfter?: string;
}

export function BeforeAfterSlider({
  beforeSrc,
  afterSrc,
  beforeLabel = 'Pehle',
  afterLabel = 'Baad',
  aspectRatio = 4 / 3,
  checkerboardAfter = false,
  altBefore = 'Pehle wali photo',
  altAfter = 'Baad wali photo',
}: BeforeAfterSliderProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(50);
  const draggingRef = useRef(false);

  const updateFromClientX = useCallback((clientX: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setPosition(Math.max(0, Math.min(100, pct)));
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    updateFromClientX(e.clientX);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setPosition((p) => Math.max(0, p - 4));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setPosition((p) => Math.min(100, p + 4));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setPosition(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setPosition(100);
    }
  };

  // Keep tall portraits nicely framed on both desktop and mobile
  const clampedRatio = Math.max(0.68, Math.min(1.85, aspectRatio));

  return (
    <div
      ref={containerRef}
      data-testid="before-after-slider"
      role="slider"
      tabIndex={0}
      aria-label="Pehle aur Baad comparison slider"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(position)}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onKeyDown={handleKeyDown}
      className="relative w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 select-none touch-none cursor-ew-resize max-h-[60vh] sm:max-h-[54vh]"
      style={{ aspectRatio: String(clampedRatio) }}
    >
      {/* AFTER layer (base, full width, checkerboard behind if transparent) */}
      <div
        className={`absolute inset-0 flex items-center justify-center ${
          checkerboardAfter ? 'bg-checkerboard' : 'bg-slate-50'
        }`}
      >
        <img
          src={afterSrc}
          alt={altAfter}
          draggable={false}
          referrerPolicy="no-referrer"
          className="w-full h-full object-contain pointer-events-none"
        />
      </div>

      {/* BEFORE layer (clipped from right according to slider position) */}
      <div
        className="absolute inset-0 overflow-hidden bg-slate-100 flex items-center justify-center pointer-events-none"
        style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
      >
        <img
          src={beforeSrc}
          alt={altBefore}
          draggable={false}
          referrerPolicy="no-referrer"
          className="w-full h-full object-contain pointer-events-none"
        />
      </div>

      {/* Divider line & draggable handle */}
      <div
        className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_8px_rgba(15,23,42,0.45)] pointer-events-none"
        style={{ left: `${position}%` }}
      >
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-white text-slate-900 border border-slate-200 shadow-[0_4px_16px_rgba(15,23,42,0.22)] flex items-center justify-center">
          <MoveHorizontal className="w-5 h-5" aria-hidden="true" />
        </div>
      </div>

      {/* Pehle / Baad Labels with crisp contrast scrim */}
      <span className="pointer-events-none absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-slate-900/75 text-white text-xs font-semibold backdrop-blur-xs">
        {beforeLabel}
      </span>
      <span className="pointer-events-none absolute top-3 right-3 px-2.5 py-1 rounded-lg bg-slate-900/75 text-white text-xs font-semibold backdrop-blur-xs">
        {afterLabel}
      </span>
    </div>
  );
}
