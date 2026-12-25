import { useEffect, useRef, useState } from 'react';

export type AdsterraUnitType =
  | 'native'
  | 'banner-300x250'
  | 'banner-320x50'
  | 'banner-468x60'
  | 'banner-728x90';

interface AdsterraSlotProps {
  unit: AdsterraUnitType;
  slotId: string;
  className?: string;
}

type SlotStatus = 'reserved' | 'filled' | 'collapsed';

declare global {
  interface Window {
    atOptions?: {
      key: string;
      format: 'iframe';
      height: number;
      width: number;
      params: Record<string, unknown>;
    };
  }
}

export const ADSTERRA_UNITS = {
  native: {
    key: 'b3c448f251acdd1208fb98d1a0331fc2',
    scriptUrl:
      'https://pl28307325.effectivegatecpm.com/b3c448f251acdd1208fb98d1a0331fc2/invoke.js',
    containerId: 'container-b3c448f251acdd1208fb98d1a0331fc2',
    width: undefined as number | undefined,
    height: 160,
  },
  'banner-300x250': {
    key: '9034c5d3e6becc4efb4a5a3c5dc0be8e',
    scriptUrl:
      'https://www.highperformanceformat.com/9034c5d3e6becc4efb4a5a3c5dc0be8e/invoke.js',
    width: 300,
    height: 250,
  },
  'banner-320x50': {
    key: '0d1bce6e0bb5d29eebdbf1abec4c47ac',
    scriptUrl:
      'https://www.highperformanceformat.com/0d1bce6e0bb5d29eebdbf1abec4c47ac/invoke.js',
    width: 320,
    height: 50,
  },
  'banner-468x60': {
    key: '31209fcf3a6e3e63ecdbafaa4d1a25d4',
    scriptUrl:
      'https://www.highperformanceformat.com/31209fcf3a6e3e63ecdbafaa4d1a25d4/invoke.js',
    width: 468,
    height: 60,
  },
  'banner-728x90': {
    key: '446fbc2a03fe02a1e35abfae7d6c2dc5',
    scriptUrl:
      'https://www.highperformanceformat.com/446fbc2a03fe02a1e35abfae7d6c2dc5/invoke.js',
    width: 728,
    height: 90,
  },
} as const;

const COLLAPSE_TIMEOUT_MS = 6000;
const SCRIPT_QUEUE_TIMEOUT_MS = 2500;
const SCRIPT_SETTLE_MS = 180;

// Global sequential queue so multiple banner slots never clobber window.atOptions
let bannerQueue: Promise<void> = Promise.resolve();

function enqueueBannerLoad(task: () => Promise<void>): void {
  bannerQueue = bannerQueue.then(task).catch(() => {});
}

function hasFilledAd(container: HTMLElement, unit: AdsterraUnitType): boolean {
  if (unit === 'native') {
    const inner = container.querySelector<HTMLElement>(
      `#${ADSTERRA_UNITS.native.containerId}`
    );
    if (!inner) return false;
    if (inner.querySelector('iframe, img, a')) {
      const els = inner.querySelectorAll('iframe, img, a');
      for (const el of Array.from(els)) {
        const rect = el.getBoundingClientRect();
        if (el.tagName === 'IFRAME' && rect.width >= 40 && rect.height >= 20) return true;
        if (
          el.tagName === 'IMG' &&
          (el as HTMLImageElement).complete &&
          rect.width >= 40 &&
          rect.height >= 24
        ) {
          return true;
        }
        if (el.tagName === 'A' && rect.width >= 40 && rect.height >= 24) return true;
      }
    }
    const text = (inner.textContent || '').trim();
    const rect = inner.getBoundingClientRect();
    return text.length > 0 && rect.height >= 24;
  }

  const els = container.querySelectorAll('iframe, img, a');
  for (const el of Array.from(els)) {
    const rect = el.getBoundingClientRect();
    if (el.tagName === 'IFRAME' && rect.width >= 40 && rect.height >= 20) return true;
    if (
      el.tagName === 'IMG' &&
      (el as HTMLImageElement).complete &&
      rect.width >= 40 &&
      rect.height >= 24
    ) {
      return true;
    }
    if (el.tagName === 'A' && rect.width >= 40 && rect.height >= 24) return true;
  }
  return false;
}

export function AdsterraSlot({ unit, slotId, className = '' }: AdsterraSlotProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const startedRef = useRef(false);
  const [status, setStatus] = useState<SlotStatus>('reserved');

  useEffect(() => {
    const container = containerRef.current;
    if (!container || startedRef.current) return;
    startedRef.current = true;

    let cancelled = false;
    let collapseTimer: number | null = null;
    let checkInterval: number | null = null;
    let observer: MutationObserver | null = null;

    const cleanupWatchers = () => {
      if (collapseTimer !== null) {
        window.clearTimeout(collapseTimer);
        collapseTimer = null;
      }
      if (checkInterval !== null) {
        window.clearInterval(checkInterval);
        checkInterval = null;
      }
      if (observer) {
        observer.disconnect();
        observer = null;
      }
    };

    const startWatching = () => {
      if (cancelled) return;
      const check = () => {
        if (cancelled || !container) return;
        if (hasFilledAd(container, unit)) {
          setStatus('filled');
          cleanupWatchers();
        }
      };

      observer = new MutationObserver(check);
      observer.observe(container, {
        childList: true,
        subtree: true,
        attributes: true,
      });
      checkInterval = window.setInterval(check, 250);
      collapseTimer = window.setTimeout(() => {
        if (cancelled) return;
        if (hasFilledAd(container, unit)) {
          setStatus('filled');
        } else {
          setStatus('collapsed');
        }
        cleanupWatchers();
      }, COLLAPSE_TIMEOUT_MS);

      check();
    };

    if (unit === 'native') {
      const cfg = ADSTERRA_UNITS.native;
      container.innerHTML = '';

      const targetDiv = document.createElement('div');
      targetDiv.id = cfg.containerId;
      targetDiv.style.width = '100%';
      container.appendChild(targetDiv);

      const script = document.createElement('script');
      script.async = true;
      script.setAttribute('data-cfasync', 'false');
      script.src = cfg.scriptUrl;
      script.setAttribute('data-ad-slot-script', slotId);
      container.appendChild(script);

      startWatching();
    } else {
      const cfg = ADSTERRA_UNITS[unit];
      enqueueBannerLoad(
        () =>
          new Promise<void>((resolve) => {
            if (cancelled || !container.isConnected) {
              resolve();
              return;
            }

            container.innerHTML = '';
            // Set global atOptions immediately before appending this unit's invoke.js
            window.atOptions = {
              key: cfg.key,
              format: 'iframe',
              height: cfg.height,
              width: cfg.width,
              params: {},
            };

            let settled = false;
            const finish = () => {
              if (settled) return;
              settled = true;
              window.setTimeout(resolve, SCRIPT_SETTLE_MS);
            };

            const script = document.createElement('script');
            script.type = 'text/javascript';
            script.src = cfg.scriptUrl;
            script.setAttribute('data-ad-slot-script', slotId);
            script.async = false;
            script.onload = finish;
            script.onerror = finish;

            const queueSafetyTimer = window.setTimeout(finish, SCRIPT_QUEUE_TIMEOUT_MS);
            script.addEventListener('load', () => window.clearTimeout(queueSafetyTimer), {
              once: true,
            });
            script.addEventListener('error', () => window.clearTimeout(queueSafetyTimer), {
              once: true,
            });

            container.appendChild(script);
            startWatching();
          })
      );
    }

    return () => {
      cancelled = true;
      cleanupWatchers();
      if (container) {
        container.innerHTML = '';
      }
      startedRef.current = false;
    };
  }, [slotId, unit]);

  if (status === 'collapsed') {
    return null;
  }

  const cfg = ADSTERRA_UNITS[unit];
  const isFilled = status === 'filled';
  const maxWidthPx = unit === 'native' ? 760 : (cfg.width ?? 320);

  return (
    <aside
      data-testid={`adsterra-slot-${slotId}`}
      data-ad-unit={unit}
      data-ad-status={status}
      aria-label={isFilled ? 'Advertisement' : undefined}
      className={`w-full px-3 sm:px-6 flex justify-center ${className}`}
    >
      <div
        className={`w-full flex flex-col items-center transition-colors duration-200 ${
          isFilled
            ? 'rounded-2xl border border-slate-200/80 bg-slate-50/70 px-2.5 py-2 shadow-2xs'
            : 'bg-transparent'
        }`}
        style={{ maxWidth: `${maxWidthPx + (isFilled ? 24 : 0)}px` }}
      >
        {isFilled && (
          <span className="mb-1 text-[10px] font-medium uppercase tracking-widest text-slate-400 select-none leading-none">
            Advertisement
          </span>
        )}
        <div
          ref={containerRef}
          className="w-full flex justify-center items-center overflow-hidden"
          style={{
            minHeight: `${cfg.height}px`,
            maxWidth: `${maxWidthPx}px`,
          }}
        />
      </div>
    </aside>
  );
}

/**
 * Mounts only the matching responsive Adsterra banner unit for the current viewport width.
 */
export function ResponsiveAdsterraSlot({
  desktopUnit,
  mobileUnit,
  slotId,
  routeKey,
  className = '',
}: {
  desktopUnit: AdsterraUnitType;
  mobileUnit: AdsterraUnitType;
  slotId: string;
  routeKey: string;
  className?: string;
}) {
  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(min-width: 768px)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = () => setIsDesktop(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const unit = isDesktop ? desktopUnit : mobileUnit;
  return (
    <AdsterraSlot
      key={`${routeKey}-${slotId}-${unit}`}
      unit={unit}
      slotId={slotId}
      className={className}
    />
  );
}
