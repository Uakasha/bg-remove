import { useCallback, useEffect, useRef, useState } from 'react';
import { Upload, Image as ImageIcon, AlertCircle } from 'lucide-react';
import { isValidImageFile } from '../utils/imageMath';
import { SAMPLE_IMAGES } from '../types/studio';
import { MagneticButton } from './MotionPrimitives';

interface ImageDropzoneProps {
  onFileSelected: (file: File) => void;
  title?: string;
  subtitle?: string;
  accentNote?: string;
  enablePaste?: boolean;
  disabled?: boolean;
  statusBanner?: React.ReactNode;
}

export function ImageDropzone({
  onFileSelected,
  title = 'Photo Upload Karo',
  subtitle = 'Drag & drop karein, gallery se chunein, ya Ctrl+V se paste karein',
  accentNote = 'JPG · PNG · WEBP',
  enablePaste = true,
  disabled = false,
  statusBanner,
}: ImageDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loadingSampleId, setLoadingSampleId] = useState<string | null>(null);

  const validateAndEmit = useCallback(
    (file: File | null | undefined) => {
      if (!file) return;
      if (!isValidImageFile(file.type, file.name)) {
        setErrorMsg(
          'Sirf JPG, PNG ya WEBP photo select karein.'
        );
        return;
      }
      setErrorMsg(null);
      onFileSelected(file);
    },
    [onFileSelected]
  );

  // Global clipboard paste support when this dropzone is active
  useEffect(() => {
    if (!enablePaste || disabled) return;
    const handlePaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            event.preventDefault();
            validateAndEmit(blob);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [enablePaste, disabled, validateAndEmit]);

  const handleSampleClick = async (sample: (typeof SAMPLE_IMAGES)[number]) => {
    if (disabled || loadingSampleId) return;
    try {
      setErrorMsg(null);
      setLoadingSampleId(sample.id);
      const res = await fetch(sample.url);
      if (!res.ok) throw new Error('Sample photo load nahi hui.');
      const blob = await res.blob();
      const file = new File([blob], sample.fileName, { type: sample.mimeType });
      validateAndEmit(file);
    } catch {
      setErrorMsg('Sample photo load nahi ho saki. Apni photo upload karein.');
    } finally {
      setLoadingSampleId(null);
    }
  };

  return (
    <div className="w-full">
      {statusBanner && (
        <div className="mb-2.5 sm:mb-3.5 flex justify-center">{statusBanner}</div>
      )}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (disabled) return;
          const file = e.dataTransfer.files?.[0];
          validateAndEmit(file);
        }}
        className={`relative rounded-2xl sm:rounded-3xl border-2 border-dashed transition-all duration-200 px-4 py-5 sm:px-6 sm:py-10 text-center ${
          isDragging
            ? 'border-blue-600 bg-blue-50/75 -translate-y-1.5 scale-[1.015] shadow-[0_22px_48px_-16px_rgba(37,99,235,0.22)]'
            : 'border-slate-200 bg-slate-50/70 hover:border-blue-300 hover:bg-blue-50/30'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="sr-only"
          aria-label={title}
          onChange={(e) => {
            const file = e.target.files?.[0];
            validateAndEmit(file);
            e.target.value = '';
          }}
        />

        <div
          className={`mx-auto w-11 h-11 sm:w-14 sm:h-14 rounded-xl sm:rounded-2xl bg-white border border-slate-200/80 shadow-xs flex items-center justify-center text-blue-600 mb-3 sm:mb-4 transition-transform duration-200 ${
            isDragging ? '-translate-y-1 scale-110' : ''
          }`}
        >
          <Upload className="w-5 h-5 sm:w-6 sm:h-6" aria-hidden="true" />
        </div>

        <h2 className="text-lg sm:text-2xl font-bold text-slate-900 font-display tracking-tight">
          {title}
        </h2>
        <p className="mt-1 sm:mt-2 text-xs sm:text-base text-slate-600 max-w-lg mx-auto leading-relaxed">
          {subtitle}
        </p>

        <div className="mt-4 sm:mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
          <MagneticButton
            type="button"
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
            className="toggle-squash w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[46px] sm:min-h-[48px] px-7 rounded-xl bg-blue-600 text-white text-sm sm:text-base font-semibold hover:bg-blue-700 shadow-[0_6px_18px_-6px_rgba(37,99,235,0.55)] cursor-pointer disabled:opacity-50"
          >
            <ImageIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Gallery Se Chunein</span>
          </MagneticButton>
        </div>

        <p className="mt-2.5 sm:mt-4 text-[11px] sm:text-xs text-slate-500 tracking-wide">
          {accentNote}
        </p>

        {errorMsg && (
          <div
            role="alert"
            className="mt-3 sm:mt-4 inline-flex items-center gap-2 text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-4 py-2.5"
          >
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {/* Quick sample photos for one-click trial */}
      <div className="mt-3 sm:mt-5 flex flex-col sm:flex-row items-center justify-center gap-2 sm:gap-3">
        <span className="text-xs font-medium text-slate-500 whitespace-nowrap">
          Ya sample photo try karein:
        </span>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {SAMPLE_IMAGES.map((sample) => (
            <button
              key={sample.id}
              type="button"
              disabled={disabled || loadingSampleId !== null}
              onClick={() => handleSampleClick(sample)}
              className="toggle-squash group inline-flex items-center gap-2 min-h-[42px] sm:min-h-[44px] pl-1.5 pr-3 py-1 rounded-xl bg-white border border-slate-200 hover:border-blue-400 hover:bg-blue-50/40 cursor-pointer disabled:opacity-60 shadow-2xs"
            >
              <img
                src={sample.url}
                alt=""
                aria-hidden="true"
                referrerPolicy="no-referrer"
                className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg object-cover shrink-0 bg-slate-100"
              />
              <span className="text-xs font-semibold text-slate-700 group-hover:text-blue-700 whitespace-nowrap">
                {loadingSampleId === sample.id ? 'Load ho rahi hai...' : sample.label}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
