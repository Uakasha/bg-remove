import { useState } from 'react';
import { Layers, Maximize2, ShieldCheck } from 'lucide-react';
import { BgRemoveTool } from './components/BgRemoveTool';
import { PWAInstallButton } from './components/PWAInstallButton';
import { Upscale4KTool } from './components/Upscale4KTool';
import type { ActiveTool } from './types/studio';

export default function App() {
  const [activeTool, setActiveTool] = useState<ActiveTool>('bg-remove');

  const scrollToWorkspace = (tool: ActiveTool) => {
    setActiveTool(tool);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen flex flex-col bg-white text-slate-900">
      {/* Compact Sticky Top Bar (3-zone contract) */}
      <header className="sticky top-0 z-30 h-16 bg-white/90 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-4 sm:gap-8">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="text-lg sm:text-xl font-extrabold font-display tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            BG Remove
          </a>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600"
          >
            <button
              type="button"
              onClick={() => scrollToWorkspace('bg-remove')}
              className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTool === 'bg-remove' ? 'text-blue-600 font-semibold' : ''
              }`}
            >
              Background Remove
            </button>
            <button
              type="button"
              onClick={() => scrollToWorkspace('upscale-4k')}
              className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTool === 'upscale-4k' ? 'text-blue-600 font-semibold' : ''
              }`}
            >
              4K Converter
            </button>
            <a
              href="#how-it-works"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Tareeqa
            </a>
          </nav>

          <PWAInstallButton />
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Clean White Hero with both tool tabs directly visible (zero scroll to switch) */}
        <section className="pt-5 pb-6 sm:pt-7 sm:pb-8 px-4 sm:px-6">
          <div className="max-w-6xl mx-auto">
            <div className="text-center max-w-3xl mx-auto">
              <h1 className="text-3xl sm:text-4xl lg:text-[2.6rem] font-extrabold font-display tracking-tight text-slate-900 leading-[1.14] [text-wrap:balance]">
                {activeTool === 'bg-remove'
                  ? 'Photo ka Background Saaf Karein'
                  : 'Photo ko 4K Ultra Clear Banayein'}
              </h1>

              {/* Requested Roman Urdu privacy note */}
              <p className="mt-2.5 inline-flex items-start sm:items-center justify-center gap-1.5 text-xs sm:text-sm text-slate-600 leading-relaxed max-w-2xl lg:max-w-none">
                <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
                <span>
                  Photo background remove karne ke liye secure server par jati hai, process ke baad save nahi hoti.
                </span>
              </p>

              {/* Two clear switchable tool tabs right in the hero */}
              <div
                role="tablist"
                aria-label="Tools chunein"
                className="mt-5 grid grid-cols-2 p-1.5 rounded-2xl bg-slate-100 border border-slate-200/70 w-full max-w-lg mx-auto shadow-2xs"
              >
                <button
                  role="tab"
                  type="button"
                  id="tab-bg-remove"
                  aria-selected={activeTool === 'bg-remove'}
                  aria-controls="panel-bg-remove"
                  onClick={() => setActiveTool('bg-remove')}
                  className={`inline-flex items-center justify-center gap-1.5 sm:gap-2 min-h-[48px] px-2 sm:px-5 rounded-xl text-[13px] sm:text-sm font-semibold transition-all duration-150 whitespace-nowrap cursor-pointer ${
                    activeTool === 'bg-remove'
                      ? 'bg-white text-blue-600 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Layers className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Background Remove</span>
                </button>
                <button
                  role="tab"
                  type="button"
                  id="tab-upscale-4k"
                  aria-selected={activeTool === 'upscale-4k'}
                  aria-controls="panel-upscale-4k"
                  onClick={() => setActiveTool('upscale-4k')}
                  className={`inline-flex items-center justify-center gap-1.5 sm:gap-2 min-h-[48px] px-2 sm:px-5 rounded-xl text-[13px] sm:text-sm font-semibold transition-all duration-150 whitespace-nowrap cursor-pointer ${
                    activeTool === 'upscale-4k'
                      ? 'bg-white text-blue-600 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Maximize2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>4K Photo Converter</span>
                </button>
              </div>
            </div>

            {/* Active Tool Workspace directly below hero tabs */}
            <div className="mt-7 sm:mt-8">
              <div
                id="panel-bg-remove"
                role="tabpanel"
                aria-labelledby="tab-bg-remove"
                hidden={activeTool !== 'bg-remove'}
              >
                <BgRemoveTool isActive={activeTool === 'bg-remove'} />
              </div>
              <div
                id="panel-upscale-4k"
                role="tabpanel"
                aria-labelledby="tab-upscale-4k"
                hidden={activeTool !== 'upscale-4k'}
              >
                <Upscale4KTool isActive={activeTool === 'upscale-4k'} />
              </div>
            </div>
          </div>
        </section>

        {/* Quiet, clean 3-step editorial guide below the fold */}
        <section
          id="how-it-works"
          className="border-t border-slate-100 bg-slate-50/50 py-14 px-4 sm:px-6"
        >
          <div className="max-w-6xl mx-auto">
            <h2 className="text-xl sm:text-2xl font-bold font-display text-slate-900 tracking-tight">
              Kaise Kaam Karta Hai
            </h2>
            <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-8">
              <div className="space-y-2">
                <p className="text-sm font-bold text-blue-600 tabular-nums">01.</p>
                <h3 className="text-base font-bold text-slate-900 font-display">
                  Photo Upload Karo
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Gallery se photo chunein, drag &amp; drop karein, ya clipboard se paste karein. JPG, PNG aur WEBP sab support hain.
                </p>
              </div>
              <div className="space-y-2">
                <p className="text-sm font-bold text-blue-600 tabular-nums">02.</p>
                <h3 className="text-base font-bold text-slate-900 font-display">
                  Fast Cloudflare AI Processing
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Cloudflare AI AI-powered engine se foran background remove karta hai — agar server busy ho to browser backup engine automatically kaam karta hai.
                </p>
              </div>
              <div className="space-y-2">
                <p className="text-sm font-bold text-blue-600 tabular-nums">03.</p>
                <h3 className="text-base font-bold text-slate-900 font-display">
                  Full Resolution Download Karo
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Pehle aur Baad slider se check karein, pasand ka background ya format chunein, aur seedha bina watermark download karein.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200/80 bg-white py-6 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <p className="font-semibold text-slate-700">BG Remove</p>
          <p>
            Photo background remove karne ke liye secure server par jati hai, process ke baad save nahi hoti.
          </p>
        </div>
      </footer>
    </div>
  );
}
