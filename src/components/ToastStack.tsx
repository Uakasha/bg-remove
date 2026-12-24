import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from 'react';
import { AlertCircle, X } from 'lucide-react';
import { AnimatedCheckmark } from './MotionPrimitives';

type ToastVariant = 'success' | 'error';

interface ToastItem {
  id: number;
  variant: ToastVariant;
  message: string;
}

interface ToastContextValue {
  pushToast: (variant: ToastVariant, message: string) => void;
}

const ToastContext = createContext<ToastContextValue>({
  pushToast: () => {},
});

let nextToastId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (variant: ToastVariant, message: string) => {
      const id = nextToastId++;
      setToasts((prev) => [...prev.slice(-2), { id, variant, message }]);
      window.setTimeout(() => {
        dismiss(id);
      }, 3200);
    },
    [dismiss]
  );

  return (
    <ToastContext.Provider value={{ pushToast }}>
      {children}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          aria-atomic="false"
          className="fixed bottom-4 right-4 left-4 sm:left-auto z-50 flex flex-col items-end gap-2 pointer-events-none"
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              role={t.variant === 'error' ? 'alert' : 'status'}
              className={`pointer-events-auto animate-toast-in w-full sm:w-auto sm:max-w-sm rounded-2xl border px-4 py-3 shadow-[0_12px_32px_-8px_rgba(15,23,42,0.18)] backdrop-blur-md flex items-center gap-3 ${
                t.variant === 'success'
                  ? 'bg-white/95 border-emerald-200 text-slate-900'
                  : 'bg-rose-50/95 border-rose-200 text-rose-900'
              }`}
            >
              {t.variant === 'success' ? (
                <span className="w-7 h-7 rounded-full bg-emerald-100 flex items-center justify-center shrink-0">
                  <AnimatedCheckmark className="w-4 h-4 text-emerald-600" />
                </span>
              ) : (
                <span className="w-7 h-7 rounded-full bg-rose-100 flex items-center justify-center shrink-0">
                  <AlertCircle className="w-4 h-4 text-rose-600" aria-hidden="true" />
                </span>
              )}
              <span className="text-xs sm:text-sm font-semibold flex-1 leading-snug">
                {t.message}
              </span>
              <button
                type="button"
                aria-label="Band karein"
                onClick={() => dismiss(t.id)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
