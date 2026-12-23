import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, RotateCcw, Sparkles } from 'lucide-react';
import type { LoadedImageMeta } from '../types/studio';
import {
  canvasToBlob,
  loadImageElement,
  renderUpscaledCanvas,
  triggerBlobDownload,
} from '../utils/canvasOps';
import {
  buildDownloadFilename,
  calculateTargetDimensions,
  estimateEncodedBytes,
  extensionForFormat,
  formatFileSize,
  type OutputFormat,
  RESOLUTION_LONG_SIDE,
  type ResolutionPreset,
} from '../utils/imageMath';
import { BeforeAfterSlider } from './BeforeAfterSlider';
import { ImageDropzone } from './ImageDropzone';

const RESOLUTION_OPTIONS: { id: ResolutionPreset; label: string; pxLabel: string }[] = [
  { id: 'hd', label: 'HD', pxLabel: '1920px' },
  { id: '2k', label: '2K', pxLabel: '2560px' },
  { id: '4k', label: '4K', pxLabel: '3840px' },
];

const FORMAT_OPTIONS: { id: OutputFormat; label: string }[] = [
  { id: 'image/jpeg', label: 'JPG' },
  { id: 'image/png', label: 'PNG' },
  { id: 'image/webp', label: 'WEBP' },
];

export function Upscale4KTool({ isActive = true }: { isActive?: boolean }) {
  const [imageMeta, setImageMeta] = useState<LoadedImageMeta | null>(null);
  const [preset, setPreset] = useState<ResolutionPreset>('4k');
  const [format, setFormat] = useState<OutputFormat>('image/jpeg');
  const [quality, setQuality] = useState<number>(92);
  const [previewAfterUrl, setPreviewAfterUrl] = useState<string | null>(null);
  const [measuredBytes, setMeasuredBytes] = useState<number | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [isRenderingPreview, setIsRenderingPreview] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const sourceImgRef = useRef<HTMLImageElement | null>(null);
  const sourceObjectUrlRef = useRef<string | null>(null);
  const previewObjectUrlRef = useRef<string | null>(null);
  const estimateTimeoutRef = useRef<number | null>(null);

  const revokeUrl = (ref: React.MutableRefObject<string | null>) => {
    if (ref.current) {
      URL.revokeObjectURL(ref.current);
      ref.current = null;
    }
  };

  useEffect(() => {
    return () => {
      if (estimateTimeoutRef.current) window.clearTimeout(estimateTimeoutRef.current);
      revokeUrl(sourceObjectUrlRef);
      revokeUrl(previewObjectUrlRef);
    };
  }, []);

  const targetDims = useMemo(() => {
    if (!imageMeta) return null;
    return calculateTargetDimensions(
      imageMeta.width,
      imageMeta.height,
      RESOLUTION_LONG_SIDE[preset]
    );
  }, [imageMeta, preset]);

  const estimatedBytes = useMemo(() => {
    if (!targetDims) return 0;
    return estimateEncodedBytes(targetDims.width, targetDims.height, format, quality);
  }, [targetDims, format, quality]);

  // Render crisp enhanced preview canvas whenever source photo or resolution changes
  useEffect(() => {
    const img = sourceImgRef.current;
    if (!imageMeta || !img || !targetDims) return;

    let cancelled = false;
    setIsRenderingPreview(true);
    setErrorMsg(null);

    const timer = window.setTimeout(async () => {
      try {
        // Preview uses up to 1600px long side for instant mobile-smooth slider feedback
        const previewLong = Math.min(1600, RESOLUTION_LONG_SIDE[preset]);
        const previewDims = calculateTargetDimensions(
          imageMeta.width,
          imageMeta.height,
          previewLong
        );
        const canvas = renderUpscaledCanvas(img, previewDims.width, previewDims.height, {
          sharpenAmount: 0.3,
          contrast: 1.045,
          saturation: 1.06,
          fillWhiteForJpg: format === 'image/jpeg',
        });
        const blob = await canvasToBlob(canvas, format, quality);
        if (cancelled) return;
        const url = URL.createObjectURL(blob);
        revokeUrl(previewObjectUrlRef);
        previewObjectUrlRef.current = url;
        setPreviewAfterUrl(url);
      } catch (err) {
        if (!cancelled) {
          setErrorMsg('Preview banane mein masla aaya.');
          console.error(err);
        }
      } finally {
        if (!cancelled) setIsRenderingPreview(false);
      }
    }, 40);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [imageMeta, targetDims, preset, format, quality]);

  // Debounced exact size calculation for full target dimensions
  useEffect(() => {
    const img = sourceImgRef.current;
    if (!imageMeta || !img || !targetDims) {
      setMeasuredBytes(null);
      return;
    }

    setMeasuredBytes(null);
    if (estimateTimeoutRef.current) window.clearTimeout(estimateTimeoutRef.current);

    estimateTimeoutRef.current = window.setTimeout(async () => {
      try {
        // Measure on half-scale for very fast responsive estimate without stalling UI
        const sampleScale = format === 'image/png' ? 0.5 : 0.65;
        const sampleW = Math.max(1, Math.round(targetDims.width * sampleScale));
        const sampleH = Math.max(1, Math.round(targetDims.height * sampleScale));
        const c = document.createElement('canvas');
        c.width = sampleW;
        c.height = sampleH;
        const ctx = c.getContext('2d');
        if (!ctx) return;
        if (format === 'image/jpeg') {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, sampleW, sampleH);
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, sampleW, sampleH);
        const blob = await canvasToBlob(c, format, quality);
        const areaRatio = (targetDims.width * targetDims.height) / (sampleW * sampleH);
        // PNG/JPEG entropy scales slightly sublinearly with upscale area
        const scaleFactor = format === 'image/png' ? Math.pow(areaRatio, 0.88) : Math.pow(areaRatio, 0.82);
        setMeasuredBytes(Math.round(blob.size * scaleFactor));
      } catch {
        // Keep heuristic estimate silently
      }
    }, 280);
  }, [imageMeta, targetDims, format, quality]);

  const handleFileSelected = useCallback(async (file: File) => {
    try {
      const objectUrl = URL.createObjectURL(file);
      const img = await loadImageElement(objectUrl);

      revokeUrl(sourceObjectUrlRef);
      revokeUrl(previewObjectUrlRef);
      sourceObjectUrlRef.current = objectUrl;
      sourceImgRef.current = img;
      setPreviewAfterUrl(null);
      setErrorMsg(null);

      setImageMeta({
        name: file.name || 'photo.jpg',
        sizeBytes: file.size,
        width: img.naturalWidth,
        height: img.naturalHeight,
        mimeType: file.type || 'image/jpeg',
        objectUrl,
      });
    } catch {
      setErrorMsg('Photo load nahi ho saki. Koi doosri JPG, PNG ya WEBP chunein.');
    }
  }, []);

  const handleDownload = async () => {
    const img = sourceImgRef.current;
    if (!img || !imageMeta || !targetDims) return;
    try {
      setIsExporting(true);
      setErrorMsg(null);
      // Allow UI button state to paint before heavy 4K canvas work
      await new Promise((r) => setTimeout(r, 30));

      const fullCanvas = renderUpscaledCanvas(img, targetDims.width, targetDims.height, {
        sharpenAmount: 0.28,
        contrast: 1.045,
        saturation: 1.06,
        fillWhiteForJpg: format === 'image/jpeg',
      });
      const blob = await canvasToBlob(fullCanvas, format, quality);
      const ext = extensionForFormat(format);
      const filename = buildDownloadFilename(imageMeta.name, preset, ext);
      setMeasuredBytes(blob.size);
      triggerBlobDownload(blob, filename);
    } catch (err) {
      setErrorMsg('4K photo export karne mein masla aaya. Kam resolution ya JPG/WEBP try karein.');
      console.error(err);
    } finally {
      setIsExporting(false);
    }
  };

  const handleReset = () => {
    if (estimateTimeoutRef.current) window.clearTimeout(estimateTimeoutRef.current);
    revokeUrl(sourceObjectUrlRef);
    revokeUrl(previewObjectUrlRef);
    sourceImgRef.current = null;
    setImageMeta(null);
    setPreviewAfterUrl(null);
    setMeasuredBytes(null);
    setErrorMsg(null);
  };

  if (!imageMeta || !targetDims) {
    return (
      <ImageDropzone
        onFileSelected={handleFileSelected}
        title="4K Ke Liye Photo Upload Karo"
        subtitle="Drag & drop karein, gallery se chunein, ya Ctrl+V se paste karein"
        accentNote="HD (1920px) · 2K (2560px) · 4K (3840px) · JPG / PNG / WEBP · Free & No Watermark"
        enablePaste={isActive}
      />
    );
  }

  const aspectRatio = imageMeta.width / Math.max(1, imageMeta.height);
  const displayNewSize = measuredBytes ?? estimatedBytes;
  const outputExt = extensionForFormat(format).toUpperCase();
  const outputFilename = buildDownloadFilename(
    imageMeta.name,
    preset,
    extensionForFormat(format)
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left: Before / After slider */}
      <div className="lg:col-span-7 space-y-3">
        {previewAfterUrl ? (
          <BeforeAfterSlider
            beforeSrc={imageMeta.objectUrl}
            afterSrc={previewAfterUrl}
            beforeLabel="Pehle"
            afterLabel={`${preset.toUpperCase()} Baad`}
            aspectRatio={aspectRatio}
            altBefore="Original photo"
            altAfter={`Upscaled ${preset.toUpperCase()} photo`}
          />
        ) : (
          <div
            className="w-full rounded-2xl border border-slate-200 bg-slate-50 flex flex-col items-center justify-center gap-3 text-slate-500 text-sm"
            style={{ aspectRatio: String(Math.max(0.68, Math.min(1.85, aspectRatio))) }}
          >
            <Sparkles className="w-6 h-6 text-blue-600" aria-hidden="true" />
            <span>Enhanced preview tayyar ho raha hai...</span>
          </div>
        )}

        {/* Clear Original vs New Comparison Bar */}
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-2xl bg-slate-50 border border-slate-200/80 px-4 py-3">
            <p className="text-xs font-semibold text-slate-500">Pehle (Original)</p>
            <p className="mt-0.5 text-sm sm:text-base font-bold text-slate-900 tabular-nums">
              {imageMeta.width} × {imageMeta.height} px
            </p>
            <p className="text-xs text-slate-600 tabular-nums">
              Size: {formatFileSize(imageMeta.sizeBytes)}
            </p>
          </div>
          <div className="rounded-2xl bg-blue-50/70 border border-blue-200/80 px-4 py-3">
            <p className="text-xs font-semibold text-blue-700">
              Baad ({preset.toUpperCase()} · {outputExt})
            </p>
            <p
              data-testid="upscale-target-dims"
              className="mt-0.5 text-sm sm:text-base font-bold text-slate-900 tabular-nums"
            >
              {targetDims.width} × {targetDims.height} px
            </p>
            <p
              data-testid="upscale-target-size"
              className="text-xs text-slate-700 tabular-nums"
            >
              Andazan Size: ~{formatFileSize(displayNewSize)}
            </p>
          </div>
        </div>
      </div>

      {/* Right: Controls card */}
      <div className="lg:col-span-5 rounded-3xl border border-slate-200 bg-white p-5 sm:p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04),0_12px_32px_-16px_rgba(15,23,42,0.1)] space-y-6">
        <div>
          <h2 className="text-base font-bold text-slate-900 font-display">
            4K Conversion Settings
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Aspect ratio bilkul sahi rehta hai, photo khenchti nahi hai
          </p>
        </div>

        {/* Resolution preset buttons */}
        <div className="space-y-2.5">
          <span className="text-xs font-semibold text-slate-500">
            Resolution Chunein (Long Side)
          </span>
          <div className="grid grid-cols-3 gap-2">
            {RESOLUTION_OPTIONS.map((opt) => {
              const active = preset === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setPreset(opt.id)}
                  className={`min-h-[56px] px-2 py-2 rounded-xl border text-center transition-all cursor-pointer ${
                    active
                      ? 'border-blue-600 bg-blue-600 text-white shadow-sm'
                      : 'border-slate-200 bg-white text-slate-900 hover:border-blue-300 hover:bg-blue-50/40'
                  }`}
                >
                  <span className="block text-base font-bold font-display leading-tight">
                    {opt.label}
                  </span>
                  <span
                    className={`block text-xs tabular-nums mt-0.5 ${
                      active ? 'text-blue-100' : 'text-slate-500'
                    }`}
                  >
                    {opt.pxLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Format buttons */}
        <div className="space-y-2.5">
          <span className="text-xs font-semibold text-slate-500">File Format</span>
          <div className="grid grid-cols-3 gap-2 p-1 bg-slate-100 rounded-xl">
            {FORMAT_OPTIONS.map((opt) => {
              const active = format === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFormat(opt.id)}
                  className={`min-h-[42px] rounded-lg text-sm font-semibold transition-all cursor-pointer ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Quality slider (for JPG/WEBP) */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-sm">
            <label
              htmlFor="quality-range"
              className="text-xs font-semibold text-slate-500"
            >
              Quality
            </label>
            <span className="font-bold text-slate-900 tabular-nums text-xs">
              {format === 'image/png' ? '100% (Lossless)' : `${quality}%`}
            </span>
          </div>
          {format === 'image/png' ? (
            <p className="text-xs text-slate-500 bg-slate-50 rounded-xl px-3 py-2.5 border border-slate-200/70">
              PNG hamesha lossless quality mein save hoti hai.
            </p>
          ) : (
            <input
              id="quality-range"
              type="range"
              min={50}
              max={100}
              step={1}
              value={quality}
              onChange={(e) => setQuality(Number(e.target.value))}
              className="studio-slider w-full"
            />
          )}
        </div>

        {errorMsg && (
          <p
            role="alert"
            className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2.5"
          >
            {errorMsg}
          </p>
        )}

        {/* Action buttons */}
        <div className="pt-2 border-t border-slate-100 space-y-2.5">
          <button
            type="button"
            disabled={isExporting || isRenderingPreview}
            onClick={() => void handleDownload()}
            className="w-full inline-flex items-center justify-center gap-2 min-h-[50px] px-6 rounded-xl bg-blue-600 text-white text-base font-semibold hover:bg-blue-700 active:scale-[0.98] transition-all shadow-[0_6px_18px_-6px_rgba(37,99,235,0.55)] cursor-pointer disabled:opacity-60"
          >
            <Download className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>
              {isExporting
                ? `${preset.toUpperCase()} ban raha hai...`
                : `Download Karo (${preset.toUpperCase()} ${outputExt})`}
            </span>
          </button>

          <p className="text-center text-xs text-slate-500 truncate px-2">
            {outputFilename}
          </p>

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
  );
}
