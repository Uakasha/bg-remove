import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Download,
  ImagePlus,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  type BackgroundOption,
  type BgRemoveWorkerResponse,
  GRADIENT_BACKGROUNDS,
  type LoadedImageMeta,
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
import { BeforeAfterSlider } from './BeforeAfterSlider';
import { ImageDropzone } from './ImageDropzone';

type ProcessStatus = 'idle' | 'processing' | 'done' | 'error';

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

  const [selectedBg, setSelectedBg] = useState<BackgroundOption>(TRANSPARENT_BG);
  const [customBgUrl, setCustomBgUrl] = useState<string | null>(null);
  const [customSolidColor, setCustomSolidColor] = useState('#2563EB');
  const [previewAfterUrl, setPreviewAfterUrl] = useState<string | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);

  const workerRef = useRef<Worker | null>(null);
  const cutoutCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sourceObjectUrlRef = useRef<string | null>(null);
  const customBgObjectUrlRef = useRef<string | null>(null);
  const previewObjectUrlRef = useRef<string | null>(null);
  const customBgInputRef = useRef<HTMLInputElement>(null);

  const revokeUrl = (ref: React.MutableRefObject<string | null>) => {
    if (ref.current) {
      URL.revokeObjectURL(ref.current);
      ref.current = null;
    }
  };

  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
      revokeUrl(sourceObjectUrlRef);
      revokeUrl(customBgObjectUrlRef);
      revokeUrl(previewObjectUrlRef);
    };
  }, []);

  const ensureWorker = useCallback(() => {
    if (!workerRef.current) {
      workerRef.current = new Worker(
        new URL('../workers/bgRemoveWorker.ts', import.meta.url),
        { type: 'module' }
      );
    }
    return workerRef.current;
  }, []);

  const updateLivePreview = useCallback(
    async (bg: BackgroundOption, bgImgUrl: string | null) => {
      const cutout = cutoutCanvasRef.current;
      if (!cutout) return;
      try {
        const previewCanvas = await compositeCutoutOnBackground(
          cutout,
          bg,
          bgImgUrl,
          1400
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

  useEffect(() => {
    if (status === 'done' && cutoutCanvasRef.current) {
      void updateLivePreview(selectedBg, customBgUrl);
    }
  }, [selectedBg, customBgUrl, status, updateLivePreview]);

  const runRemoval = useCallback(
    async (meta: LoadedImageMeta, resetWorker = false) => {
      try {
        setStatus('processing');
        setProgress(2);
        setStatusText('AI engine start ho raha hai...');
        setErrorMsg(null);
        setErrorDetail(null);

        if (resetWorker && workerRef.current) {
          workerRef.current.terminate();
          workerRef.current = null;
        }

        const img = await loadImageElement(meta.objectUrl);
        const imgData = extractImageData(img);

        const worker = ensureWorker();

        worker.onmessage = async (event: MessageEvent<BgRemoveWorkerResponse>) => {
          const msg = event.data;
          if (msg.type === 'progress') {
            setProgress((prev) => Math.max(prev, msg.progress));
            setStatusText(msg.statusText);
          } else if (msg.type === 'result') {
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
            cutoutCanvasRef.current = outCanvas;

            setModelUsed(msg.modelUsed);
            setBackendUsed(msg.backend);
            setElapsedMs(msg.elapsedMs);
            setProgress(100);
            setStatusText('Tayyar hai!');
            setStatus('done');
            await updateLivePreview(selectedBg, customBgUrl);
          } else if (msg.type === 'error') {
            setStatus('error');
            setErrorMsg(msg.message);
            setErrorDetail(msg.detail ?? null);
          }
        };

        worker.onerror = (evt) => {
          setStatus('error');
          setErrorMsg(
            'Background remove worker mein error aa gaya. "Dobara Koshish Karein" dabayein.'
          );
          setErrorDetail(evt.message || 'Worker error');
        };

        const transferableBuffer = imgData.data.buffer.slice(
          imgData.data.byteOffset,
          imgData.data.byteOffset + imgData.data.byteLength
        ) as ArrayBuffer;

        worker.postMessage(
          {
            type: 'remove-bg',
            rgbaBuffer: transferableBuffer,
            width: imgData.width,
            height: imgData.height,
          },
          [transferableBuffer]
        );
      } catch (err) {
        setStatus('error');
        setErrorMsg('Photo process karne mein masla aaya. Dobara koshish karein.');
        setErrorDetail(err instanceof Error ? err.message : String(err));
      }
    },
    [ensureWorker, selectedBg, customBgUrl, updateLivePreview]
  );

  const handleFileSelected = useCallback(
    async (file: File) => {
      try {
        const objectUrl = URL.createObjectURL(file);
        const img = await loadImageElement(objectUrl);

        revokeUrl(sourceObjectUrlRef);
        revokeUrl(previewObjectUrlRef);
        sourceObjectUrlRef.current = objectUrl;
        cutoutCanvasRef.current = null;
        setPreviewAfterUrl(null);
        setSelectedBg(TRANSPARENT_BG);

        const meta: LoadedImageMeta = {
          name: file.name || 'photo.png',
          sizeBytes: file.size,
          width: img.naturalWidth,
          height: img.naturalHeight,
          mimeType: file.type || 'image/png',
          objectUrl,
        };
        setImageMeta(meta);
        void runRemoval(meta);
      } catch {
        setErrorMsg('Yeh photo khol nahi saki. Koi doosri JPG/PNG/WEBP file chunein.');
        setStatus('error');
      }
    },
    [runRemoval]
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
    const cutout = cutoutCanvasRef.current;
    if (!cutout || !imageMeta) return;
    try {
      setIsDownloading(true);
      const fullCanvas = await compositeCutoutOnBackground(
        cutout,
        selectedBg,
        customBgUrl
      );
      const blob = await canvasToBlob(fullCanvas, 'image/png', 100);
      const suffix = selectedBg.type === 'transparent' ? 'no-bg' : `bg-${selectedBg.id}`;
      const filename = buildDownloadFilename(imageMeta.name, suffix, 'png');
      triggerBlobDownload(blob, filename);
    } catch (err) {
      setErrorMsg('Download karne mein masla aaya. Dobara try karein.');
      setErrorDetail(err instanceof Error ? err.message : String(err));
    } finally {
      setIsDownloading(false);
    }
  };

  const handleReset = () => {
    workerRef.current?.terminate();
    workerRef.current = null;
    revokeUrl(sourceObjectUrlRef);
    revokeUrl(previewObjectUrlRef);
    cutoutCanvasRef.current = null;
    setImageMeta(null);
    setPreviewAfterUrl(null);
    setStatus('idle');
    setProgress(0);
    setStatusText('');
    setErrorMsg(null);
    setErrorDetail(null);
    setSelectedBg(TRANSPARENT_BG);
  };

  if (!imageMeta) {
    return (
      <ImageDropzone
        onFileSelected={handleFileSelected}
        title="Photo Upload Karo"
        subtitle="Drag & drop karein, gallery se chunein, ya Ctrl+V se paste karein"
        accentNote="JPG · PNG · WEBP · Full-resolution PNG · Free & No Watermark"
        enablePaste={isActive}
      />
    );
  }

  const aspectRatio = imageMeta.width / Math.max(1, imageMeta.height);

  return (
    <div className="space-y-6">
      {/* Processing state */}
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
                  className="w-full max-h-[340px] object-contain opacity-75"
                />
              </div>
            </div>

            <div className="lg:col-span-7 space-y-5">
              <div>
                <h2 className="text-xl sm:text-2xl font-bold text-slate-900 font-display tracking-tight">
                  Background Remove Ho Raha Hai
                </h2>
                <p className="mt-1.5 text-sm sm:text-base text-slate-600">
                  {statusText || 'AI model load ho raha hai...'}
                </p>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-sm font-semibold text-slate-700 tabular-nums">
                  <span>Progress</span>
                  <span>{progress}%</span>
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
                    className="h-full rounded-full bg-blue-600 transition-[width] duration-300 ease-out"
                    style={{ width: `${Math.max(4, progress)}%` }}
                  />
                </div>
              </div>

              <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
                Pehli baar model browser cache mein save hota hai taake agli baar foran kaam kare.
              </p>

              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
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
                  <p className="mt-1.5 font-mono break-all bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                    {errorDetail}
                  </p>
                </details>
              )}
              <div className="pt-2 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => void runRemoval(imageMeta, true)}
                  className="inline-flex items-center gap-2 min-h-[46px] px-5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 active:scale-[0.98] transition-all cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" aria-hidden="true" />
                  <span>Dobara Koshish Karein</span>
                </button>
                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex items-center gap-2 min-h-[46px] px-5 rounded-xl border border-slate-200 text-slate-700 text-sm font-semibold hover:bg-slate-50 transition-colors cursor-pointer"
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
      {status === 'done' && previewAfterUrl && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Before / After slider */}
          <div className="lg:col-span-7 space-y-3">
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
            <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs sm:text-sm text-slate-500 tabular-nums">
              <span>
                {imageMeta.width} × {imageMeta.height} px · {formatFileSize(imageMeta.sizeBytes)}
              </span>
              <span>
                {modelUsed}
                {backendUsed ? ` (${backendUsed.toUpperCase()})` : ''} · {(elapsedMs / 1000).toFixed(1)}s
              </span>
            </div>
          </div>

          {/* Right: Background picker + Download */}
          <div className="lg:col-span-5 rounded-3xl border border-slate-200 bg-white p-5 sm:p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04),0_12px_32px_-16px_rgba(15,23,42,0.1)] space-y-6">
            <div>
              <h2 className="text-base font-bold text-slate-900 font-display">
                Background Chunein
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Live preview dekhein aur full-resolution PNG download karein
              </p>
            </div>

            {/* Transparent */}
            <div className="space-y-2.5">
              <span className="text-xs font-semibold text-slate-500">Default</span>
              <button
                type="button"
                onClick={() => setSelectedBg(TRANSPARENT_BG)}
                className={`w-full flex items-center justify-between min-h-[48px] px-3.5 rounded-xl border transition-all cursor-pointer ${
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
                      className={`h-11 rounded-xl border transition-all flex items-center justify-center cursor-pointer ${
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
                      className={`h-11 rounded-xl border transition-all flex items-center justify-center cursor-pointer ${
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
                className={`w-full flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl border border-dashed text-sm font-semibold transition-colors cursor-pointer ${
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
              <button
                type="button"
                disabled={isDownloading}
                onClick={() => void handleDownload()}
                className="w-full inline-flex items-center justify-center gap-2 min-h-[50px] px-6 rounded-xl bg-blue-600 text-white text-base font-semibold hover:bg-blue-700 active:scale-[0.98] transition-all shadow-[0_6px_18px_-6px_rgba(37,99,235,0.55)] cursor-pointer disabled:opacity-60"
              >
                <Download className="w-5 h-5 shrink-0" aria-hidden="true" />
                <span>{isDownloading ? 'Export ho raha hai...' : 'Download Karo (PNG)'}</span>
              </button>

              <button
                type="button"
                onClick={handleReset}
                className="w-full inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl border border-slate-200 text-slate-700 text-sm font-semibold hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Nayi Photo Chunein</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
