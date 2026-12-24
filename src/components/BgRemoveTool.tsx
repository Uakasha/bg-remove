import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Download,
  ImagePlus,
  Loader2,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  type BackgroundOption,
  type BgRemoveWorkerResponse,
  GRADIENT_BACKGROUNDS,
  type LoadedImageMeta,
  type QualityMode,
  SOLID_BACKGROUNDS,
} from '../types/studio';
import {
  canvasToBlob,
  compositeCutoutOnBackground,
  extractImageData,
  loadImageElement,
  triggerBlobDownload,
} from '../utils/canvasOps';
import {
  buildDownloadFilename,
  formatFileSize,
  isValidImageFile,
} from '../utils/imageMath';
import { isMobileOrSlowDevice } from '../utils/deviceDetection';
import { BeforeAfterSlider } from './BeforeAfterSlider';
import { ImageDropzone } from './ImageDropzone';
import {
  AnimatedCheckmark,
  MagneticButton,
  OdometerText,
  SkeletonShimmer,
  TiltCard,
  usePrefersReducedMotion,
} from './MotionPrimitives';
import { useToast } from './ToastStack';
import bgRemoveWorkerUrl from '../workers/bgRemoveWorker.ts?worker&url';

type ProcessStatus = 'idle' | 'processing' | 'done' | 'error';
type PreloadStatus = 'idle' | 'loading' | 'ready' | 'error';

const MAX_LOADING_PROGRESS = 90;
const NO_PROGRESS_WATCHDOG_MS = 20_000;
const MAX_AUTO_LOAD_RETRIES = 2;
const SWITCHING_STATUS_TEXT = 'Network slow hai — dobara koshish ho rahi hai…';

function getBenchOverrides() {
  if (typeof window === 'undefined') return {};
  const params = new URLSearchParams(window.location.search);
  const dtype = params.get('bench_dtype') || undefined;
  const sizeRaw = params.get('bench_size');
  const size = sizeRaw ? Number(sizeRaw) : undefined;
  const threadsRaw = params.get('bench_threads');
  const numThreads = threadsRaw ? Number(threadsRaw) : undefined;
  const simdRaw = params.get('bench_simd');
  const simd: boolean | 'relaxed' | undefined =
    simdRaw === 'relaxed'
      ? 'relaxed'
      : simdRaw === 'false'
        ? false
        : simdRaw === 'true'
          ? true
          : undefined;
  return { dtype, size, numThreads, simd };
}

function getDefaultInferenceLongSide(
  backend: 'webgpu' | 'wasm' | '',
  qualityMode: QualityMode
): number {
  const { size } = getBenchOverrides();
  if (size && Number.isFinite(size) && size >= 256) return size;
  const isMobile = isMobileOrSlowDevice();
  if (isMobile || backend === 'wasm') {
    return qualityMode === 'hd' ? 512 : 512;
  }
  if (qualityMode === 'hd') {
    return backend === 'webgpu' ? 1024 : 512;
  }
  return backend === 'webgpu' ? 640 : 512;
}

const SW_RELOAD_RECOVERY_KEY = 'bg_sw_reload_recovery';

async function clearStaleServiceWorkerCaches(includeModelCaches = false): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
    }
    if (typeof window !== 'undefined' && 'caches' in window) {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => includeModelCaches || !k.includes('transformers'))
          .map((k) => caches.delete(k).catch(() => false))
      );
    }
  } catch {
    // Ignore SW/Cache cleanup failures
  }
}

const TRANSPARENT_BG: BackgroundOption = {
  id: 'transparent',
  label: 'Transparent',
  type: 'transparent',
};

export function BgRemoveTool({ isActive = true }: { isActive?: boolean }) {
  const [imageMeta, setImageMeta] = useState<LoadedImageMeta | null>(null);
  const [status, setStatus] = useState<ProcessStatus>('idle');
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [modelUsed, setModelUsed] = useState<string>('');
  const [backendUsed, setBackendUsed] = useState<'webgpu' | 'wasm' | ''>('');
  const [elapsedMs, setElapsedMs] = useState<number>(0);

  const [preloadStatus, setPreloadStatus] = useState<PreloadStatus>('idle');
  const [preloadProgress, setPreloadProgress] = useState(0);
  const [preloadStatusText, setPreloadStatusText] = useState<string | null>(null);
  const [preloadDetail, setPreloadDetail] = useState<string | null>(null);

  const [qualityMode, setQualityMode] = useState<QualityMode>('hd');
  const [selectedBg, setSelectedBg] = useState<BackgroundOption>(TRANSPARENT_BG);
  const [customBgUrl, setCustomBgUrl] = useState<string | null>(null);
  const [customSolidColor, setCustomSolidColor] = useState('#2563EB');
  const [previewAfterUrl, setPreviewAfterUrl] = useState<string | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadSuccess, setDownloadSuccess] = useState(false);
  const [isResetting, setIsResetting] = useState(false);

  const reducedMotion = usePrefersReducedMotion();
  const { pushToast } = useToast();

  const workerRef = useRef<Worker | null>(null);
  const fullResCutoutRef = useRef<HTMLCanvasElement | null>(null);
  const sourceImgRef = useRef<HTMLImageElement | null>(null);

  const sourceObjectUrlRef = useRef<string | null>(null);
  const customBgObjectUrlRef = useRef<string | null>(null);
  const previewObjectUrlRef = useRef<string | null>(null);
  const customBgInputRef = useRef<HTMLInputElement>(null);
  const resetTimerRef = useRef<number | null>(null);
  const downloadSuccessTimerRef = useRef<number | null>(null);

  // Latest-state refs for persistent worker message handler
  const statusRef = useRef<ProcessStatus>('idle');
  statusRef.current = status;
  const preloadStatusRef = useRef<PreloadStatus>('idle');
  preloadStatusRef.current = preloadStatus;
  const backendUsedRef = useRef<'webgpu' | 'wasm' | ''>('');
  backendUsedRef.current = backendUsed;
  const qualityModeRef = useRef<QualityMode>('hd');
  qualityModeRef.current = qualityMode;
  const selectedBgRef = useRef<BackgroundOption>(TRANSPARENT_BG);
  selectedBgRef.current = selectedBg;
  const customBgUrlRef = useRef<string | null>(null);
  customBgUrlRef.current = customBgUrl;
  const photoSelectedAtRef = useRef<number>(0);
  const wasPreloadedOnSelectRef = useRef<boolean>(false);
  const extractSmallMsRef = useRef<number>(0);
  const skipNextBgEffectRef = useRef<boolean>(false);

  const inCriticalPhaseRef = useRef<boolean>(false);
  const forceModelRef = useRef<'modnet' | 'ormbg' | null>(
    isMobileOrSlowDevice() ? 'modnet' : null
  );
  const workerRetryAttemptedRef = useRef<boolean>(false);
  const isRecoveringRef = useRef<boolean>(false);
  const forceOrmbgRef = useRef<boolean>(isMobileOrSlowDevice());
  const watchdogFallbackUsedRef = useRef<boolean>(false);
  const autoRetryCountRef = useRef<number>(0);
  const noProgressWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastObservedLoadProgressRef = useRef<number>(-1);
  const dispatchRef = useRef<
    (
      img: HTMLImageElement,
      resetWorker?: boolean,
      cacheBust?: boolean,
      modeOverride?: QualityMode
    ) => void
  >(() => {});
  const startPreloadRef = useRef<
    (forceResetWorker?: boolean, cacheBust?: boolean) => void
  >(() => {});

  const clearPreloadWatchdog = useCallback(() => {
    if (noProgressWatchdogRef.current !== null) {
      clearTimeout(noProgressWatchdogRef.current);
      noProgressWatchdogRef.current = null;
    }
  }, []);

  const revokeUrl = (ref: React.MutableRefObject<string | null>) => {
    if (ref.current) {
      URL.revokeObjectURL(ref.current);
      ref.current = null;
    }
  };

  const updateLivePreview = useCallback(
    async (bg: BackgroundOption, bgImgUrl: string | null) => {
      const cutout = fullResCutoutRef.current;
      if (!cutout) return;
      try {
        const previewCanvas = await compositeCutoutOnBackground(
          cutout,
          bg,
          bgImgUrl,
          1200
        );
        const blob = await canvasToBlob(previewCanvas, 'image/png', 100);
        const nextUrl = URL.createObjectURL(blob);
        revokeUrl(previewObjectUrlRef);
        previewObjectUrlRef.current = nextUrl;
        setPreviewAfterUrl(nextUrl);
      } catch (err) {
        console.error('Preview update error:', err);
      }
    },
    []
  );

  const triggerWatchdogFallback = useCallback(
    async (reason: string) => {
      if (isRecoveringRef.current || preloadStatusRef.current === 'ready') return;
      isRecoveringRef.current = true;
      clearPreloadWatchdog();

      try {
        workerRef.current?.terminate();
        workerRef.current = null;
        inCriticalPhaseRef.current = false;
        // On watchdog fire: force MODNet (fast, 6.6MB model)
        forceModelRef.current = 'modnet';
        forceOrmbgRef.current = true;

        const isOffline =
          typeof navigator !== 'undefined' && navigator.onLine === false;

        if (!isOffline && autoRetryCountRef.current < MAX_AUTO_LOAD_RETRIES) {
          autoRetryCountRef.current += 1;
          watchdogFallbackUsedRef.current = true;
          lastObservedLoadProgressRef.current = -1;
          setPreloadStatus('loading');
          setPreloadProgress(0);
          const switchingMsg =
            autoRetryCountRef.current === 1
              ? 'Tez model (MODNet) par switch ho raha hai…'
              : 'AI dobara connect ho raha hai…';
          setPreloadStatusText(switchingMsg);
          setPreloadDetail(null);

          if (statusRef.current === 'processing') {
            setProgress(0);
            setStatusText(switchingMsg);
          }

          if (autoRetryCountRef.current >= 2) {
            await clearStaleServiceWorkerCaches(true);
          }

          if (statusRef.current === 'processing' && sourceImgRef.current) {
            isRecoveringRef.current = false;
            dispatchRef.current(
              sourceImgRef.current,
              false,
              true,
              qualityModeRef.current
            );
            return;
          }

          isRecoveringRef.current = false;
          startPreloadRef.current(false, true);
          return;
        }

        // Offline or repeated chunk retries exhausted: surface retry control cleanly
        if (statusRef.current === 'processing') {
          setStatus('error');
          setErrorMsg(
            isOffline
              ? 'Internet band lag raha hai. Connection on karke "Dobara Koshish Karein" dabayein.'
              : 'Model load nahi ho saka. "Dobara Koshish Karein" dabayein.'
          );
          setErrorDetail(reason);
        } else {
          setPreloadStatus('error');
          setPreloadStatusText(null);
          setPreloadDetail(reason);
        }
      } finally {
        isRecoveringRef.current = false;
      }
    },
    [clearPreloadWatchdog]
  );

  const scheduleNoProgressWatchdog = useCallback(() => {
    if (noProgressWatchdogRef.current !== null) {
      clearTimeout(noProgressWatchdogRef.current);
      noProgressWatchdogRef.current = null;
    }
    if (preloadStatusRef.current === 'ready') return;

    noProgressWatchdogRef.current = setTimeout(() => {
      if (preloadStatusRef.current === 'ready') return;

      // Never terminate during session creation / warmup phase
      if (inCriticalPhaseRef.current) {
        scheduleNoProgressWatchdog();
        return;
      }

      void triggerWatchdogFallback(
        `Model load had no progress for ${Math.round(NO_PROGRESS_WATCHDOG_MS / 1000)}s`
      );
    }, NO_PROGRESS_WATCHDOG_MS);
  }, [triggerWatchdogFallback]);

  const armLoadWatchdogs = useCallback(() => {
    clearPreloadWatchdog();
    if (preloadStatusRef.current === 'ready') return;
    scheduleNoProgressWatchdog();
  }, [clearPreloadWatchdog, scheduleNoProgressWatchdog]);

  const recoverFromWorkerFailure = useCallback(
    async (reason: string) => {
      if (isRecoveringRef.current) return;
      isRecoveringRef.current = true;
      clearPreloadWatchdog();

      try {
        workerRef.current?.terminate();
        workerRef.current = null;

        if (!workerRetryAttemptedRef.current) {
          workerRetryAttemptedRef.current = true;
          await clearStaleServiceWorkerCaches(false);

          if (statusRef.current === 'processing' && sourceImgRef.current) {
            setStatusText('AI engine dobara connect ho raha hai...');
            isRecoveringRef.current = false;
            dispatchRef.current(sourceImgRef.current, false, true);
            return;
          }

          isRecoveringRef.current = false;
          startPreloadRef.current(false, true);
          return;
        }

        // Second failure: likely stale cached index.html pointing to deleted worker hash on server
        let alreadyReloaded = false;
        try {
          alreadyReloaded = sessionStorage.getItem(SW_RELOAD_RECOVERY_KEY) === '1';
        } catch {
          alreadyReloaded = false;
        }

        if (!alreadyReloaded) {
          await clearStaleServiceWorkerCaches(false);
          try {
            sessionStorage.setItem(SW_RELOAD_RECOVERY_KEY, '1');
          } catch {
            // Ignore storage restrictions
          }
          window.location.reload();
          return;
        }

        if (statusRef.current === 'processing') {
          setStatus('error');
          setErrorMsg(
            'Background remove worker mein error aa gaya. "Dobara Koshish Karein" dabayein.'
          );
          setErrorDetail(reason);
        } else {
          setPreloadStatus('error');
          setPreloadStatusText(null);
          setPreloadDetail(reason);
        }
      } finally {
        isRecoveringRef.current = false;
      }
    },
    [clearPreloadWatchdog]
  );

  const attachWorkerHandlers = useCallback(
    (worker: Worker) => {
      worker.onmessage = async (event: MessageEvent<BgRemoveWorkerResponse>) => {
        const msg = event.data;

        if (msg.type === 'progress') {
          if (msg.stage === 'loading') {
            if (
              msg.phase === 'session_create' ||
              msg.phase === 'warmup' ||
              msg.progress >= 70
            ) {
              inCriticalPhaseRef.current = true;
            } else {
              inCriticalPhaseRef.current = false;
            }

            // Always reset watchdog on any progress or heartbeat message from the worker
            scheduleNoProgressWatchdog();

            const capped = Math.min(MAX_LOADING_PROGRESS, Math.max(0, msg.progress));
            if (capped > lastObservedLoadProgressRef.current) {
              lastObservedLoadProgressRef.current = capped;
            }
            setPreloadStatus((prev) => (prev === 'ready' ? 'ready' : 'loading'));
            setPreloadProgress((prev) => Math.max(prev, capped));
            if (statusRef.current === 'processing') {
              setProgress((prev) => Math.max(prev, capped));
              setStatusText(
                watchdogFallbackUsedRef.current && capped < 15
                  ? SWITCHING_STATUS_TEXT
                  : msg.statusText
              );
            }
          } else {
            inCriticalPhaseRef.current = false;
            clearPreloadWatchdog();
            if (statusRef.current === 'processing') {
              setProgress((prev) => Math.max(prev, msg.progress));
              setStatusText(msg.statusText);
            }
          }
        } else if (msg.type === 'ready') {
          inCriticalPhaseRef.current = false;
          clearPreloadWatchdog();
          workerRetryAttemptedRef.current = false;
          autoRetryCountRef.current = 0;
          try {
            sessionStorage.removeItem(SW_RELOAD_RECOVERY_KEY);
          } catch {
            // Ignore
          }
          setPreloadStatus('ready');
          setPreloadProgress(100);
          setPreloadStatusText(null);
          setPreloadDetail(null);
          setModelUsed(msg.modelName);
          setBackendUsed(msg.backend);
          if (msg.diagnostics) {
            (window as unknown as Record<string, unknown>).__BG_DIAG__ = msg.diagnostics;
          }
        } else if (msg.type === 'result') {
          inCriticalPhaseRef.current = false;
          clearPreloadWatchdog();
          workerRetryAttemptedRef.current = false;
          autoRetryCountRef.current = 0;
          try {
            sessionStorage.removeItem(SW_RELOAD_RECOVERY_KEY);
          } catch {
            // Ignore
          }
          const tCanvasStart = performance.now();
          const outCanvas = document.createElement('canvas');
          outCanvas.width = msg.width;
          outCanvas.height = msg.height;
          const ctx = outCanvas.getContext('2d');
          if (!ctx) {
            setStatus('error');
            setErrorMsg('Result canvas tayyar nahi ho saka.');
            return;
          }
          const clamped = new Uint8ClampedArray(msg.rgbaBuffer);
          ctx.putImageData(new ImageData(clamped, msg.width, msg.height), 0, 0);
          fullResCutoutRef.current = outCanvas;

          setPreloadStatus('ready');
          setPreloadProgress(100);
          setPreloadStatusText(null);
          setModelUsed(msg.modelUsed);
          setBackendUsed(msg.backend);
          setProgress(100);
          setStatusText('Tayyar hai!');

          const tPrevStart = performance.now();
          await updateLivePreview(selectedBgRef.current, customBgUrlRef.current);
          const tPrevEnd = performance.now();

          const measuredMs = wasPreloadedOnSelectRef.current
            ? Math.round(performance.now() - photoSelectedAtRef.current)
            : msg.elapsedMs;

          const profilePayload = {
            totalMs: measuredMs,
            extractSmallMs: extractSmallMsRef.current,
            canvasPutMs: Math.round(tPrevStart - tCanvasStart),
            previewCompositeMs: Math.round(tPrevEnd - tPrevStart),
            ...msg.profile,
          };
          (window as unknown as Record<string, unknown>).__BG_PROFILE__ = profilePayload;

          skipNextBgEffectRef.current = true;
          setElapsedMs(Math.max(100, measuredMs));
          setStatus('done');
          pushToast('success', 'Background saaf ho gaya!');
        } else if (msg.type === 'error') {
          inCriticalPhaseRef.current = false;
          clearPreloadWatchdog();
          const isOffline =
            typeof navigator !== 'undefined' && navigator.onLine === false;
          if (!isOffline && autoRetryCountRef.current < MAX_AUTO_LOAD_RETRIES) {
            void triggerWatchdogFallback(msg.detail ?? msg.message);
            return;
          }
          if (msg.isPreload && statusRef.current !== 'processing') {
            setPreloadStatus('error');
            setPreloadStatusText(null);
            setPreloadDetail(msg.detail ?? null);
          } else {
            setStatus('error');
            setErrorMsg(
              isOffline
                ? 'Internet connection band lag raha hai. Online ho kar "Dobara Koshish Karein" dabayein.'
                : msg.message
            );
            setErrorDetail(msg.detail ?? null);
          }
        }
      };

      worker.onerror = (evt) => {
        evt.preventDefault?.();
        void recoverFromWorkerFailure(evt.message || 'Worker script load error');
      };
    },
    [clearPreloadWatchdog, recoverFromWorkerFailure, scheduleNoProgressWatchdog, triggerWatchdogFallback, updateLivePreview]
  );

  const ensureWorker = useCallback(
    (cacheBust = false) => {
      if (!workerRef.current) {
        const url = cacheBust
            ? `${bgRemoveWorkerUrl}${bgRemoveWorkerUrl.includes('?') ? '&' : '?'}v=${Date.now()}`
          : bgRemoveWorkerUrl;
        const w = new Worker(url, { type: 'module' });
        attachWorkerHandlers(w);
        workerRef.current = w;
      }
      return workerRef.current;
    },
    [attachWorkerHandlers]
  );

  const startPreload = useCallback(
    (forceResetWorker = false, cacheBust = false) => {
      if (forceResetWorker && workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
        workerRetryAttemptedRef.current = false;
        watchdogFallbackUsedRef.current = false;
        autoRetryCountRef.current = 0;
        inCriticalPhaseRef.current = false;
      }
      if (preloadStatusRef.current === 'ready' && !forceResetWorker && !cacheBust) return;

      const mustForceOrmbg = forceOrmbgRef.current || isMobileOrSlowDevice();
      forceOrmbgRef.current = mustForceOrmbg;

      lastObservedLoadProgressRef.current = -1;
      setPreloadStatus('loading');
      setPreloadProgress((prev) =>
        forceResetWorker || cacheBust ? (watchdogFallbackUsedRef.current ? 0 : 2) : Math.max(2, Math.min(MAX_LOADING_PROGRESS, prev))
      );
      if (forceResetWorker) {
        setPreloadStatusText(null);
      }
      setPreloadDetail(null);

      // Ask browser for persistent storage so model cache isn't evicted on revisit
      try {
        void navigator.storage?.persist?.().catch(() => {});
      } catch {
        // Ignore on unsupported browsers
      }

      armLoadWatchdogs();

      try {
        const { dtype, numThreads, simd } = getBenchOverrides();
        const worker = ensureWorker(cacheBust);
        worker.postMessage({
          type: 'preload',
          forceModel: forceModelRef.current ?? undefined,
          forceOrmbg: mustForceOrmbg,
          bench: { dtype, numThreads, simd },
        });
      } catch (err) {
        void recoverFromWorkerFailure(err instanceof Error ? err.message : String(err));
      }
    },
    [armLoadWatchdogs, ensureWorker, recoverFromWorkerFailure]
  );
  startPreloadRef.current = startPreload;

  // Preload + warm up the AI model on EVERY page load (including reloads)
  useEffect(() => {
    let cancelled = false;
    let idleHandle: number | null = null;
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;

    const trigger = () => {
      if (!cancelled) startPreload(false, false);
    };

    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      idleHandle = (
        window as Window & {
          requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number;
        }
      ).requestIdleCallback(trigger, { timeout: 200 });
    } else {
      timeoutHandle = setTimeout(trigger, 50);
    }

    return () => {
      cancelled = true;
      clearPreloadWatchdog();
      if (
        idleHandle !== null &&
        typeof window !== 'undefined' &&
        'cancelIdleCallback' in window
      ) {
        (window as Window & { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(
          idleHandle
        );
      }
      if (timeoutHandle !== null) {
        clearTimeout(timeoutHandle);
      }
    };
  }, [clearPreloadWatchdog, startPreload]);

  // Clean up worker and blob URLs on unmount only
  useEffect(() => {
    return () => {
      clearPreloadWatchdog();
      if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
      if (downloadSuccessTimerRef.current) window.clearTimeout(downloadSuccessTimerRef.current);
      workerRef.current?.terminate();
      workerRef.current = null;
      revokeUrl(sourceObjectUrlRef);
      revokeUrl(customBgObjectUrlRef);
      revokeUrl(previewObjectUrlRef);
    };
  }, [clearPreloadWatchdog]);

  useEffect(() => {
    if (skipNextBgEffectRef.current) {
      skipNextBgEffectRef.current = false;
      return;
    }
    if (status === 'done' && fullResCutoutRef.current) {
      void updateLivePreview(selectedBg, customBgUrl);
    }
  }, [selectedBg, customBgUrl, status, updateLivePreview]);

  const dispatchRemovalToWorker = useCallback(
    (
      img: HTMLImageElement,
      resetWorker = false,
      cacheBust = false,
      modeOverride?: QualityMode
    ) => {
      // Browser worker fallback path (when server fails)
      try {
        const mode = modeOverride ?? qualityModeRef.current;
        const mustForceOrmbg = forceOrmbgRef.current || isMobileOrSlowDevice();
        forceOrmbgRef.current = mustForceOrmbg;

        const isReadyNow =
          preloadStatusRef.current === 'ready' && !resetWorker && !cacheBust;
        wasPreloadedOnSelectRef.current = isReadyNow;

        setStatus('processing');
        setProgress(
          isReadyNow
            ? 25
            : Math.min(MAX_LOADING_PROGRESS, Math.max(2, preloadProgress))
        );
        setStatusText(
          isReadyNow
            ? mode === 'hd'
              ? 'HD Quality mein background remove ho raha hai...'
              : 'AI background remove kar raha hai...'
            : watchdogFallbackUsedRef.current
              ? SWITCHING_STATUS_TEXT
              : 'Server busy hai — browser AI model tayyar ho raha hai...'
        );
        setErrorMsg(null);
        setErrorDetail(null);

        if ((resetWorker || cacheBust) && workerRef.current) {
          workerRef.current.terminate();
          workerRef.current = null;
          setPreloadStatus('loading');
          setPreloadProgress(watchdogFallbackUsedRef.current ? 0 : 2);
        }
        if (resetWorker) {
          workerRetryAttemptedRef.current = false;
          watchdogFallbackUsedRef.current = false;
          autoRetryCountRef.current = 0;
          setPreloadStatusText(null);
        }

        if (!isReadyNow) {
          armLoadWatchdogs();
        }

        const tExtract0 = performance.now();
        // Downscale large photos for fallback inference to max 1280 long side (448px mobile)
        const isMobileDevice = isMobileOrSlowDevice();
        const maxLong = isMobileDevice ? 448 : 1280;
        const smallImgData = extractImageData(img, maxLong);
        const isSameAsFull =
          smallImgData.width === img.naturalWidth &&
          smallImgData.height === img.naturalHeight;
        const fullImgData = isSameAsFull ? smallImgData : extractImageData(img);
        extractSmallMsRef.current = Math.round(performance.now() - tExtract0);

        const { dtype, numThreads, simd } = getBenchOverrides();
        const worker = ensureWorker(cacheBust);

        const smallBuffer = smallImgData.data.buffer.slice(
          smallImgData.data.byteOffset,
          smallImgData.data.byteOffset + smallImgData.data.byteLength
        ) as ArrayBuffer;

        const transferList: Transferable[] = [smallBuffer];
        let fullBuffer: ArrayBuffer | undefined;
        if (!isSameAsFull) {
          fullBuffer = fullImgData.data.buffer.slice(
            fullImgData.data.byteOffset,
            fullImgData.data.byteOffset + fullImgData.data.byteLength
          ) as ArrayBuffer;
          transferList.push(fullBuffer);
        }

        worker.postMessage(
          {
            type: 'remove-bg',
            rgbaBuffer: smallBuffer,
            width: smallImgData.width,
            height: smallImgData.height,
            fullRgbaBuffer: fullBuffer,
            fullWidth: fullImgData.width,
            fullHeight: fullImgData.height,
            qualityMode: mode,
            forceModel: forceModelRef.current ?? 'modnet',
            forceOrmbg: mustForceOrmbg,
            bench: { dtype, numThreads, simd },
          },
          transferList
        );
      } catch (err) {
        if (!workerRetryAttemptedRef.current) {
          void recoverFromWorkerFailure(err instanceof Error ? err.message : String(err));
          return;
        }
        setStatus('error');
        setErrorMsg('Photo process karne mein masla aaya. Dobara koshish karein.');
        setErrorDetail(err instanceof Error ? err.message : String(err));
      }
    },
    [armLoadWatchdogs, ensureWorker, preloadProgress, recoverFromWorkerFailure]
  );
  dispatchRef.current = dispatchRemovalToWorker;

  const handleQualityModeChange = useCallback(
    (nextMode: QualityMode) => {
      if (nextMode === qualityModeRef.current) return;
      setQualityMode(nextMode);
      qualityModeRef.current = nextMode;
      if (sourceImgRef.current && statusRef.current === 'done') {
        photoSelectedAtRef.current = performance.now();
        dispatchRemovalToWorker(sourceImgRef.current, false, false, nextMode);
      }
    },
    [dispatchRemovalToWorker]
  );

  const handleFileSelected = useCallback(
    async (file: File) => {
      photoSelectedAtRef.current = performance.now();
      setStatus('processing');
      setProgress(15);
      setStatusText('Server par background remove ho raha hai...');
      setErrorMsg(null);
      setErrorDetail(null);

      const tStart = performance.now();

      try {
        let uploadFile = file;

        // Pre-flight downscale/re-encode if >1600px or >1.5MB for fast mobile uploads
        const tempObjUrl = URL.createObjectURL(file);
        const img = await loadImageElement(tempObjUrl);
        URL.revokeObjectURL(tempObjUrl);

        sourceImgRef.current = img;
        const natW = img.naturalWidth;
        const natH = img.naturalHeight;

        const displayUrl = URL.createObjectURL(file);
        revokeUrl(sourceObjectUrlRef);
        sourceObjectUrlRef.current = displayUrl;

        const meta: LoadedImageMeta = {
          name: file.name || 'photo.png',
          sizeBytes: file.size,
          width: natW,
          height: natH,
          mimeType: file.type || 'image/png',
          objectUrl: displayUrl,
        };
        setImageMeta(meta);

        if (Math.max(natW, natH) > 1600 || file.size > 1.5 * 1024 * 1024) {
          const scale = Math.min(1, 1600 / Math.max(natW, natH));
          const reqW = Math.max(1, Math.round(natW * scale));
          const reqH = Math.max(1, Math.round(natH * scale));
          const canvas = document.createElement('canvas');
          canvas.width = reqW;
          canvas.height = reqH;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0, reqW, reqH);
            const blob = await new Promise<Blob | null>((resolve) =>
              canvas.toBlob(resolve, 'image/jpeg', 0.88)
            );
            if (blob) {
              uploadFile = new File([blob], file.name.replace(/\.[^/.]+$/, '') + '.jpg', {
                type: 'image/jpeg',
              });
            }
          }
        }

        // Call /api/remove with 25s timeout
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 25000);

        setProgress(45);
        const res = await fetch('/api/remove', {
          method: 'POST',
          body: uploadFile,
          headers: {
            'Content-Type': uploadFile.type || 'image/jpeg',
          },
          signal: controller.signal,
        });
        clearTimeout(timeoutId);

        if (!res.ok) {
          throw new Error(`Server returned status ${res.status}`);
        }

        const resultBlob = await res.blob();
        const resultImgUrl = URL.createObjectURL(resultBlob);
        const resultImg = await loadImageElement(resultImgUrl);

        const outW = resultImg.naturalWidth || natW;
        const outH = resultImg.naturalHeight || natH;
        const outCanvas = document.createElement('canvas');
        outCanvas.width = outW;
        outCanvas.height = outH;
        const ctx = outCanvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(resultImgUrl);
          throw new Error('Canvas context unavailable');
        }
        ctx.drawImage(resultImg, 0, 0, outW, outH);
        fullResCutoutRef.current = outCanvas;

        const tElapsed = Math.round(performance.now() - tStart);
        setElapsedMs(tElapsed);
        setModelUsed('Cloudflare AI');
        setBackendUsed('');
        setProgress(100);
        setStatusText('Tayyar hai!');

        if (selectedBgRef.current.type === 'transparent') {
          revokeUrl(previewObjectUrlRef);
          previewObjectUrlRef.current = resultImgUrl;
          setPreviewAfterUrl(resultImgUrl);
        } else {
          URL.revokeObjectURL(resultImgUrl);
          await updateLivePreview(selectedBgRef.current, customBgUrlRef.current);
        }
        skipNextBgEffectRef.current = true;
        setStatus('done');
        pushToast('success', 'Background saaf ho gaya!');
      } catch (err) {
        console.warn('Server background removal failed, falling back to browser worker:', err);
        // Fallback to browser worker engine
        if (sourceImgRef.current) {
          dispatchRemovalToWorker(sourceImgRef.current, true, true, qualityModeRef.current);
        } else {
          const msg = 'Background remove karne mein masla aaya. Dobara koshish karein.';
          setStatus('error');
          setErrorMsg(msg);
          setErrorDetail(err instanceof Error ? err.message : String(err));
          pushToast('error', msg);
        }
      }
    },
    [dispatchRemovalToWorker, pushToast, updateLivePreview]
  );

  const handleCustomBgFile = (file: File | null | undefined) => {
    if (!file || !isValidImageFile(file.type, file.name)) return;
    const url = URL.createObjectURL(file);
    revokeUrl(customBgObjectUrlRef);
    customBgObjectUrlRef.current = url;
    setCustomBgUrl(url);
    setSelectedBg({ id: 'custom', label: 'Custom Photo', type: 'custom', customUrl: url });
  };

  const handleDownload = async () => {
    const fullCutout = fullResCutoutRef.current;
    if (!imageMeta || !fullCutout) return;
    try {
      setIsDownloading(true);
      const fullCanvas = await compositeCutoutOnBackground(
        fullCutout,
        selectedBg,
        customBgUrl
      );
      const blob = await canvasToBlob(fullCanvas, 'image/png', 100);
      const suffix = selectedBg.type === 'transparent' ? 'no-bg' : `bg-${selectedBg.id}`;
      const filename = buildDownloadFilename(imageMeta.name, suffix, 'png');
      triggerBlobDownload(blob, filename);
      setDownloadSuccess(true);
      if (downloadSuccessTimerRef.current) window.clearTimeout(downloadSuccessTimerRef.current);
      downloadSuccessTimerRef.current = window.setTimeout(() => setDownloadSuccess(false), 1800);
      pushToast('success', 'PNG download shuru ho gayi!');
    } catch (err) {
      const msg = 'Download karne mein masla aaya. Dobara try karein.';
      setErrorMsg(msg);
      setErrorDetail(err instanceof Error ? err.message : String(err));
      pushToast('error', msg);
    } finally {
      setIsDownloading(false);
    }
  };

  const performReset = useCallback(() => {
    // Keep the loaded AI worker + cached model alive for fast repeat photos!
    revokeUrl(sourceObjectUrlRef);
    revokeUrl(previewObjectUrlRef);
    sourceImgRef.current = null;
    fullResCutoutRef.current = null;
    setImageMeta(null);
    setPreviewAfterUrl(null);
    setStatus('idle');
    setProgress(0);
    setStatusText('');
    setErrorMsg(null);
    setErrorDetail(null);
    setSelectedBg(TRANSPARENT_BG);
    setDownloadSuccess(false);
    setIsResetting(false);
  }, []);

  const handleReset = () => {
    if (reducedMotion) {
      performReset();
      return;
    }
    setIsResetting(true);
    if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
    resetTimerRef.current = window.setTimeout(performReset, 150);
  };

  const renderQualityToggle = () => (
    <div
      role="group"
      aria-label="Quality mode"
      data-testid="quality-toggle"
      className="relative inline-grid grid-cols-2 items-center p-0.5 rounded-full bg-slate-100 border border-slate-200/90 text-xs font-semibold"
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc(50%-2px)] rounded-full bg-white shadow-2xs transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]"
        style={{
          transform: qualityMode === 'fast' ? 'translateX(100%)' : 'translateX(0%)',
        }}
      />
      <button
        type="button"
        aria-pressed={qualityMode === 'hd'}
        onClick={() => handleQualityModeChange('hd')}
        className={`toggle-squash relative z-10 px-3 py-1 rounded-full cursor-pointer whitespace-nowrap ${
          qualityMode === 'hd'
            ? 'text-blue-700'
            : 'text-slate-600 hover:text-slate-900'
        }`}
      >
        HD Quality
      </button>
      <button
        type="button"
        aria-pressed={qualityMode === 'fast'}
        onClick={() => handleQualityModeChange('fast')}
        className={`toggle-squash relative z-10 px-3 py-1 rounded-full cursor-pointer whitespace-nowrap ${
          qualityMode === 'fast'
            ? 'text-blue-700'
            : 'text-slate-600 hover:text-slate-900'
        }`}
      >
        Tez
      </button>
    </div>
  );

  const renderPreloadStatusPill = () => {
    return (
      <div
        data-testid="ai-status-pill"
        className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-emerald-50 border border-emerald-200/90 text-emerald-800 text-xs sm:text-sm font-semibold"
      >
        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
        <span>AI Tayyar Hai ✓ Ab Photo Chunein</span>
      </div>
    );
  };

  if (!imageMeta) {
    return (
      <ImageDropzone
        onFileSelected={handleFileSelected}
        title="Photo Upload Karo"
        subtitle="Drag & drop karein, gallery se chunein, ya Ctrl+V se paste karein"
        accentNote="JPG · PNG · WEBP · Full-resolution HD PNG · Free & No Watermark"
        enablePaste={isActive}
        statusBanner={
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {renderPreloadStatusPill()}
            {renderQualityToggle()}
          </div>
        }
      />
    );
  }

  const aspectRatio = imageMeta.width / Math.max(1, imageMeta.height);

  return (
    <div
      className={`space-y-6 transition-all duration-150 ${
        isResetting ? 'opacity-0 scale-[0.97] pointer-events-none' : 'opacity-100 scale-100'
      }`}
    >
      {/* Processing state with skeleton shimmer handoff */}
      {status === 'processing' && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-3xl border border-slate-200 bg-white p-6 sm:p-10 shadow-[0_1px_3px_rgba(15,23,42,0.05),0_16px_40px_-20px_rgba(15,23,42,0.12)]"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-5 flex justify-center">
              <div className="relative w-full max-w-sm rounded-2xl overflow-hidden bg-slate-100 border border-slate-200">
                <img
                  src={imageMeta.objectUrl}
                  alt="Process ho rahi photo"
                  referrerPolicy="no-referrer"
                  className="w-full max-h-[340px] object-contain opacity-65"
                />
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-r from-transparent via-white/55 to-transparent animate-shimmer-sweep pointer-events-none"
                />
              </div>
            </div>

            <div className="lg:col-span-7 space-y-5">
              <div>
                <h2 className="text-xl sm:text-2xl font-bold text-slate-900 font-display tracking-tight">
                  Background Remove Ho Raha Hai
                </h2>
                <p className="mt-1.5 text-sm sm:text-base text-slate-600">
                  {statusText || 'AI background remove kar raha hai...'}
                </p>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-sm font-semibold text-slate-700 tabular-nums">
                  <span>Progress</span>
                  <OdometerText value={`${progress}%`} />
                </div>
                <div
                  role="progressbar"
                  aria-valuenow={progress}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="AI model loading progress"
                  className="w-full h-3 rounded-full bg-slate-100 overflow-hidden"
                >
                  <div
                    className="h-full rounded-full bg-blue-600 transition-[width] duration-200 ease-out"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>

              <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
                {preloadStatus === 'ready'
                  ? 'AI model tayyar hai — result abhi aane wala hai.'
                  : 'Pehli baar model browser cache mein save hota hai taake agli baar foran kaam kare.'}
              </p>

              <button
                type="button"
                onClick={handleReset}
                className="toggle-squash inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
                <span>Cancel Karo</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Error state with Retry */}
      {status === 'error' && (
        <div
          role="alert"
          className="rounded-3xl border border-rose-200 bg-white p-6 sm:p-8 shadow-sm"
        >
          <div className="flex flex-col sm:flex-row sm:items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
              <AlertCircle className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="flex-1 space-y-3">
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 font-display">
                Kaam Complete Nahi Ho Saka
              </h2>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                {errorMsg}
              </p>
              {errorDetail && (
                <details className="text-xs text-slate-500">
                  <summary className="cursor-pointer hover:text-slate-700 font-medium">
                    Technical tafseel dekhein
                  </summary>
                  <p className="animate-origin-pop origin-top-left mt-1.5 font-mono break-all bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                    {errorDetail}
                  </p>
                </details>
              )}
              <div className="pt-2 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => {
                    if (sourceImgRef.current) {
                      photoSelectedAtRef.current = performance.now();
                      forceModelRef.current = 'modnet';
                      autoRetryCountRef.current = 0;
                      inCriticalPhaseRef.current = false;
                      dispatchRemovalToWorker(sourceImgRef.current, true, true);
                    }
                  }}
                  className="toggle-squash inline-flex items-center gap-2 min-h-[46px] px-5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" aria-hidden="true" />
                  <span>Dobara Koshish Karein</span>
                </button>
                <button
                  type="button"
                  onClick={handleReset}
                  className="toggle-squash inline-flex items-center gap-2 min-h-[46px] px-5 rounded-xl border border-slate-200 text-slate-700 text-sm font-semibold hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                  <span>Nayi Photo Chunein</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Result workspace */}
      {status === 'done' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Before / After slider (never wrapped in TiltCard) */}
          <div className="lg:col-span-7 space-y-3">
            {previewAfterUrl ? (
              <BeforeAfterSlider
                beforeSrc={imageMeta.objectUrl}
                afterSrc={previewAfterUrl}
                beforeLabel="Pehle"
                afterLabel="Baad"
                aspectRatio={aspectRatio}
                checkerboardAfter={selectedBg.type === 'transparent'}
                altBefore="Original photo"
                altAfter="Background removed photo"
              />
            ) : (
              <SkeletonShimmer aspectRatio={aspectRatio} label="Preview tayyar ho raha hai..." />
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs sm:text-sm text-slate-500 tabular-nums">
              <span>
                <OdometerText value={`${imageMeta.width} × ${imageMeta.height} px`} /> ·{' '}
                <OdometerText value={formatFileSize(imageMeta.sizeBytes)} />
              </span>
              <span data-testid="bg-timing" className="inline-flex items-center gap-1">
                <span>
                  {modelUsed}
                  {backendUsed === 'webgpu' && modelUsed !== 'Cloudflare AI' ? ' (WEBGPU)' : ''} ·
                </span>
                <OdometerText value={`${(elapsedMs / 1000).toFixed(1)}s`} />
              </span>
            </div>
          </div>

          {/* Right: Background picker + Download */}
          <TiltCard
            maxDeg={1.6}
            className="lg:col-span-5 rounded-3xl border border-slate-200 bg-white p-5 sm:p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04),0_12px_32px_-16px_rgba(15,23,42,0.1)] space-y-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-slate-900 font-display">
                  Background Chunein
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Live preview dekhein aur full-resolution PNG download karein
                </p>
              </div>
              {renderQualityToggle()}
            </div>

            {/* Transparent */}
            <div className="space-y-2.5">
              <span className="text-xs font-semibold text-slate-500">Default</span>
              <button
                type="button"
                onClick={() => setSelectedBg(TRANSPARENT_BG)}
                className={`toggle-squash w-full flex items-center justify-between min-h-[48px] px-3.5 rounded-xl border cursor-pointer ${
                  selectedBg.id === 'transparent'
                    ? 'border-blue-600 bg-blue-50/50 text-blue-900'
                    : 'border-slate-200 hover:border-slate-300 text-slate-800'
                }`}
              >
                <span className="flex items-center gap-3">
                  <span className="w-8 h-8 rounded-lg bg-checkerboard border border-slate-300 shrink-0" />
                  <span className="text-sm font-semibold">Transparent (PNG)</span>
                </span>
                {selectedBg.id === 'transparent' && (
                  <Check className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
                )}
              </button>
            </div>

            {/* Solid colours */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500">Solid Colours</span>
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700 cursor-pointer">
                  <span>Custom Rang</span>
                  <input
                    type="color"
                    aria-label="Custom solid background color"
                    value={customSolidColor}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomSolidColor(val);
                      setSelectedBg({
                        id: 'custom-solid',
                        label: val,
                        type: 'solid',
                        color: val,
                      });
                    }}
                    className="w-6 h-6 rounded border border-slate-200 cursor-pointer bg-transparent p-0"
                  />
                </label>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {SOLID_BACKGROUNDS.map((bg) => {
                  const active = selectedBg.id === bg.id;
                  return (
                    <button
                      key={bg.id}
                      type="button"
                      title={bg.label}
                      aria-label={`${bg.label} background`}
                      aria-pressed={active}
                      onClick={() => setSelectedBg(bg)}
                      className={`toggle-squash h-11 rounded-xl border flex items-center justify-center cursor-pointer ${
                        active
                          ? 'border-blue-600 ring-2 ring-blue-600/20 scale-[1.02]'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                      style={{ backgroundColor: bg.color }}
                    >
                      {active && (
                        <Check
                          className={`w-4 h-4 ${
                            bg.id === 'black' || bg.id === 'cobalt' || bg.id === 'emerald' || bg.id === 'rose'
                              ? 'text-white'
                              : 'text-slate-900'
                          }`}
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Gradients */}
            <div className="space-y-2.5">
              <span className="text-xs font-semibold text-slate-500">Gradients</span>
              <div className="grid grid-cols-5 gap-2">
                {GRADIENT_BACKGROUNDS.map((bg) => {
                  const active = selectedBg.id === bg.id;
                  const gradientCss = `linear-gradient(${bg.gradientAngle ?? 135}deg, ${bg.gradient?.[0]}, ${bg.gradient?.[1]})`;
                  return (
                    <button
                      key={bg.id}
                      type="button"
                      title={bg.label}
                      aria-label={`${bg.label} gradient background`}
                      aria-pressed={active}
                      onClick={() => setSelectedBg(bg)}
                      className={`toggle-squash h-11 rounded-xl border flex items-center justify-center cursor-pointer ${
                        active
                          ? 'border-blue-600 ring-2 ring-blue-600/20 scale-[1.02]'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                      style={{ backgroundImage: gradientCss }}
                    >
                      {active && (
                        <Check
                          className={`w-4 h-4 ${
                            bg.id === 'grad-studio' ? 'text-slate-900' : 'text-white'
                          }`}
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom background photo upload */}
            <div className="space-y-2">
              <input
                ref={customBgInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                aria-label="Custom background photo upload"
                onChange={(e) => {
                  handleCustomBgFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => customBgInputRef.current?.click()}
                className={`toggle-squash w-full flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl border border-dashed text-sm font-semibold transition-colors cursor-pointer ${
                  selectedBg.type === 'custom'
                    ? 'border-blue-600 bg-blue-50/50 text-blue-700'
                    : 'border-slate-300 text-slate-700 hover:border-blue-400 hover:bg-slate-50'
                }`}
              >
                <ImagePlus className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  {customBgUrl ? 'Custom Photo Badlein' : 'Custom Background Photo Lagayein'}
                </span>
              </button>
            </div>

            {/* Primary Download & Reset */}
            <div className="pt-2 border-t border-slate-100 space-y-2.5">
              <MagneticButton
                type="button"
                disabled={isDownloading}
                onClick={() => void handleDownload()}
                className={`toggle-squash w-full inline-flex items-center justify-center gap-2 min-h-[50px] px-6 rounded-xl text-white text-base font-semibold cursor-pointer disabled:opacity-60 ${
                  downloadSuccess
                    ? 'bg-emerald-600 hover:bg-emerald-700 shadow-[0_6px_18px_-6px_rgba(5,150,105,0.5)]'
                    : 'bg-blue-600 hover:bg-blue-700 shadow-[0_6px_18px_-6px_rgba(37,99,235,0.55)]'
                }`}
              >
                {isDownloading ? (
                  <>
                    <Loader2 className="w-5 h-5 shrink-0 animate-spin" aria-hidden="true" />
                    <span>PNG Ban Raha Hai...</span>
                  </>
                ) : downloadSuccess ? (
                  <>
                    <AnimatedCheckmark className="w-5 h-5 text-white shrink-0" />
                    <span>Download Tayyar!</span>
                  </>
                ) : (
                  <>
                    <Download className="w-5 h-5 shrink-0" aria-hidden="true" />
                    <span>Download Karo (PNG)</span>
                  </>
                )}
              </MagneticButton>

              <button
                type="button"
                onClick={handleReset}
                className="toggle-squash w-full inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl border border-slate-200 text-slate-700 text-sm font-semibold hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Nayi Photo Chunein</span>
              </button>
            </div>
          </TiltCard>
        </div>
      )}
    </div>
  );
}
