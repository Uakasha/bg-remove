import { useState } from 'react';
import { Download, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className="toggle-squash inline-flex items-center gap-2 min-h-[40px] sm:min-h-[42px] px-3.5 sm:px-4 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 shadow-sm whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>App Install Karo</span>
      </button>

      {showGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="install-guide-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/40 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="animate-origin-pop origin-bottom sm:origin-top-right w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-white p-6 shadow-2xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 bg-slate-200 rounded-full mx-auto mb-4 sm:hidden" />
            <div className="flex items-start justify-between gap-4">
              <h2
                id="install-guide-title"
                className="text-lg font-bold text-slate-900 font-display"
              >
                BG Remove Install Karo
              </h2>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Band karein"
                className="toggle-squash min-w-[40px] min-h-[40px] -mt-1.5 -mr-1.5 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {isIOS ? (
              <ol className="mt-4 space-y-2.5 text-sm text-slate-600 leading-relaxed list-decimal list-inside">
                <li>
                  Safari mein neeche <strong className="text-slate-900">Share</strong> icon dabayein.
                </li>
                <li>
                  Scroll kar ke <strong className="text-slate-900">Add to Home Screen</strong> chunein.
                </li>
                <li>
                  Top-right par <strong className="text-slate-900">Add</strong> press kar dein.
                </li>
              </ol>
            ) : (
              <ol className="mt-4 space-y-2.5 text-sm text-slate-600 leading-relaxed list-decimal list-inside">
                <li>
                  Browser menu (<strong className="text-slate-900">⋮</strong>) ya address bar mein install icon kholein.
                </li>
                <li>
                  <strong className="text-slate-900">Install App</strong> ya{' '}
                  <strong className="text-slate-900">Add to Home Screen</strong> chunein.
                </li>
                <li>
                  App seedha aap ki home screen se tezi se khulegi.
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="toggle-squash mt-6 w-full min-h-[44px] rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Samajh Aa Gaya
            </button>
          </div>
        </div>
      )}
    </>
  );
}
