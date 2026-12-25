import { useEffect, useMemo, useRef, useState } from 'react';

export type AdsterraUnitType = 'native' | 'banner-300x250' | 'banner-320x50' | 'banner-728x90';

interface AdsterraSlotProps {
  unit: AdsterraUnitType;
  slotId: string;
  className?: string;
}

type SlotStatus = 'idle' | 'loading' | 'loaded' | 'collapsed';

const ADSTERRA_UNITS = {
  native: {
    key: 'b3c448f251acdd1208fb98d1a0331fc2',
    scriptUrl:
      'https://pl28307325.effectivegatecpm.com/b3c448f251acdd1208fb98d1a0331fc2/invoke.js',
    containerId: 'container-b3c448f251acdd1208fb98d1a0331fc2',
    width: undefined as number | undefined,
    height: 180,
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
  'banner-728x90': {
    key: '446fbc2a03fe02a1e35abfae7d6c2dc5',
    scriptUrl:
      'https://www.highperformanceformat.com/446fbc2a03fe02a1e35abfae7d6c2dc5/invoke.js',
    width: 728,
    height: 90,
  },
} as const;

const COLLAPSE_TIMEOUT_MS = 4000;

function buildSrcDoc(unit: AdsterraUnitType, token: string): string {
  const safeToken = JSON.stringify(token);
  const observerScript = `
    (function() {
      var reported = false;
      function notify(type, height) {
        try {
          window.parent.postMessage({ source: 'adsterra-slot', token: ${safeToken}, type: type, height: height || 0 }, '*');
        } catch (e) {}
      }
      function hasVisibleAd() {
        var root = document.getElementById('ad-root');
        if (!root) return false;
        var els = root.querySelectorAll('iframe, img, ins, a, div');
        for (var i = 0; i < els.length; i++) {
          var el = els[i];
          if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE') continue;
          if (el.id === 'container-${ADSTERRA_UNITS.native.key}' && el.children.length === 0) continue;
          var r = el.getBoundingClientRect();
          if (el.tagName === 'IFRAME' && r.width >= 40 && r.height >= 20) return true;
          if (el.tagName === 'IMG' && el.complete && r.width >= 40 && r.height >= 25) return true;
          if (el.tagName === 'A' && r.width >= 40 && r.height >= 24) return true;
        }
        return false;
      }
      function check() {
        if (hasVisibleAd()) {
          var h = Math.max(document.documentElement.scrollHeight || 0, document.body.scrollHeight || 0);
          if (!reported) {
            reported = true;
            notify('loaded', h);
          } else {
            notify('resize', h);
          }
        }
      }
      var mo = new MutationObserver(check);
      mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
      var timer = setInterval(check, 250);
      setTimeout(function() {
        check();
        clearInterval(timer);
        if (!reported) {
          mo.disconnect();
          notify('empty', 0);
        }
      }, ${COLLAPSE_TIMEOUT_MS});
      window.addEventListener('load', check);
    })();
  `;

  if (unit === 'native') {
    const cfg = ADSTERRA_UNITS.native;
    return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<base target="_blank" />
<style>
  html, body { margin: 0; padding: 0; background: transparent; overflow: hidden; font-family: system-ui, -apple-system, sans-serif; }
  #ad-root { width: 100%; display: flex; justify-content: center; align-items: center; }
</style>
</head>
<body>
  <div id="ad-root">
    <div id="${cfg.containerId}"></div>
  </div>
  <script>${observerScript}</script>
  <script async="async" data-cfasync="false" src="${cfg.scriptUrl}"></script>
</body>
</html>`;
  }

  const cfg = ADSTERRA_UNITS[unit];
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<base target="_blank" />
<style>
  html, body { margin: 0; padding: 0; background: transparent; overflow: hidden; }
  #ad-root { width: 100%; min-height: ${cfg.height}px; display: flex; justify-content: center; align-items: center; }
  iframe { border: 0; max-width: 100%; }
</style>
</head>
<body>
  <div id="ad-root">
    <script>
      atOptions = {
        'key': '${cfg.key}',
        'format': 'iframe',
        'height': ${cfg.height},
        'width': ${cfg.width},
        'params': {}
      };
    </script>
    <script src="${cfg.scriptUrl}"></script>
  </div>
  <script>${observerScript}</script>
</body>
</html>`;
}

export function AdsterraSlot({ unit, slotId, className = '' }: AdsterraSlotProps) {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<SlotStatus>('idle');
  const [dynamicHeight, setDynamicHeight] = useState<number>(
    ADSTERRA_UNITS[unit].height
  );

  const token = useMemo(
    () => `${slotId}-${unit}-${Math.random().toString(36).slice(2, 8)}`,
    [slotId, unit]
  );

  const srcDoc = useMemo(
    () => (status === 'loading' || status === 'loaded' ? buildSrcDoc(unit, token) : undefined),
    [status, unit, token]
  );

  // Lazy-mount near viewport so initial load & tool interactions stay instant
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || status !== 'idle') return;

    if (typeof IntersectionObserver === 'undefined') {
      setStatus('loading');
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setStatus('loading');
          observer.disconnect();
        }
      },
      { rootMargin: '220px 0px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [status]);

  // Listen for loaded/empty/resize signals from the isolated iframe
  useEffect(() => {
    if (status !== 'loading' && status !== 'loaded') return;

    const handleMessage = (event: MessageEvent) => {
      const data = event.data;
      if (
        !data ||
        typeof data !== 'object' ||
        data.source !== 'adsterra-slot' ||
        data.token !== token
      ) {
        return;
      }
      if (data.type === 'loaded') {
        if (unit === 'native' && typeof data.height === 'number' && data.height > 40) {
          setDynamicHeight(Math.min(480, Math.ceil(data.height)));
        }
        setStatus('loaded');
      } else if (data.type === 'resize' && unit === 'native') {
        if (typeof data.height === 'number' && data.height > 40) {
          setDynamicHeight(Math.min(480, Math.ceil(data.height)));
        }
      } else if (data.type === 'empty') {
        setStatus((prev) => (prev === 'loaded' ? prev : 'collapsed'));
      }
    };

    window.addEventListener('message', handleMessage);
    const fallbackTimer = window.setTimeout(() => {
      setStatus((prev) => (prev === 'loading' ? 'collapsed' : prev));
    }, COLLAPSE_TIMEOUT_MS + 400);

    return () => {
      window.removeEventListener('message', handleMessage);
      window.clearTimeout(fallbackTimer);
    };
  }, [status, token, unit]);

  if (status === 'collapsed') {
    return null;
  }

  const cfg = ADSTERRA_UNITS[unit];
  const isLoaded = status === 'loaded';
  const frameWidth = unit === 'native' ? '100%' : `${cfg.width}px`;
  const frameHeight = unit === 'native' ? dynamicHeight : cfg.height;

  return (
    <div
      ref={sentinelRef}
      data-testid={`adsterra-slot-${slotId}`}
      data-ad-unit={unit}
      data-ad-status={status}
      aria-label={isLoaded ? 'Advertisement' : undefined}
      aria-hidden={!isLoaded}
      className={
        isLoaded
          ? `w-full px-4 sm:px-6 flex justify-center ${className}`
          : 'w-full h-px overflow-hidden opacity-0 pointer-events-none'
      }
    >
      {srcDoc && (
        <div
          className={`flex flex-col items-center transition-opacity duration-200 ${
            isLoaded
              ? 'w-full rounded-2xl border border-slate-200/75 bg-slate-50/70 px-2.5 py-2 shadow-2xs opacity-100'
              : 'opacity-0'
          }`}
          style={{
            maxWidth: unit === 'native' ? '760px' : `${(cfg.width ?? 320) + 24}px`,
          }}
        >
          {isLoaded && (
            <span className="mb-1 text-[10px] font-medium uppercase tracking-widest text-slate-400 select-none leading-none">
              Advertisement
            </span>
          )}
          <iframe
            title={`Advertisement ${slotId}`}
            srcDoc={srcDoc}
            sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
            scrolling="no"
            referrerPolicy="no-referrer-when-downgrade"
            className="block max-w-full border-0 bg-transparent overflow-hidden"
            style={{
              width: frameWidth,
              height: `${frameHeight}px`,
            }}
          />
        </div>
      )}
    </div>
  );
}

/**
 * Responsive top banner: loads 728x90 on desktop (>=768px) or 320x50 on mobile (<768px).
 * Mounts only the matching unit to avoid wasted requests.
 */
export function ResponsiveTopAdSlot() {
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

  return isDesktop ? (
    <AdsterraSlot
      key="top-desktop-728x90"
      unit="banner-728x90"
      slotId="top-728x90"
      className="pt-2.5 pb-1"
    />
  ) : (
    <AdsterraSlot
      key="top-mobile-320x50"
      unit="banner-320x50"
      slotId="top-320x50"
      className="pt-2 pb-1"
    />
  );
}
