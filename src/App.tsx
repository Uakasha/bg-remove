import { useState } from 'react';
import { AdSlot } from './components/AdSlot';
import { Link } from './components/Link';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ToastProvider } from './components/ToastStack';
import { BgRemovePage } from './pages/BgRemovePage';
import { HomePage } from './pages/HomePage';
import { TareeqaPage } from './pages/TareeqaPage';
import { Upscale4KPage } from './pages/Upscale4KPage';
import { useAppRoute } from './utils/router';

export default function App() {
  const route = useAppRoute();
  const [rotationSeed] = useState<number>(() => Math.floor(Math.random() * 4));

  return (
    <ToastProvider>
      <div className="min-h-screen flex flex-col bg-white text-slate-900 overflow-x-clip">
        {/* Compact Sticky Top Bar */}
        <header className="sticky top-0 z-30 h-14 sm:h-16 bg-white/90 backdrop-blur-md border-b border-slate-200/80">
          <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-3 sm:gap-8">
            <Link
              to="/"
              className="text-lg sm:text-xl font-extrabold font-display tracking-tight text-slate-900 whitespace-nowrap shrink-0"
            >
              BG Remove
            </Link>

            <nav
              aria-label="Primary navigation"
              className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600"
            >
              <Link
                to="/"
                className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 ${
                  route === '/' ? 'text-blue-600 font-semibold' : ''
                }`}
              >
                Home
              </Link>
              <Link
                to="/background-remove"
                className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 ${
                  route === '/background-remove' ? 'text-blue-600 font-semibold' : ''
                }`}
              >
                Background Remove
              </Link>
              <Link
                to="/4k-photo-converter"
                className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 ${
                  route === '/4k-photo-converter' ? 'text-blue-600 font-semibold' : ''
                }`}
              >
                4K Converter
              </Link>
              <Link
                to="/tareeqa"
                className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 ${
                  route === '/tareeqa' ? 'text-blue-600 font-semibold' : ''
                }`}
              >
                Tareeqa
              </Link>
            </nav>

            <PWAInstallButton />
          </div>
        </header>

        {/* Ad Slot 1: 300x100 below header/hero */}
        <AdSlot
          size="300x100"
          slotName="top-300x100"
          rotationVariant={rotationSeed % 4}
          className="pt-2.5 pb-1 bg-white"
        />

        <main id="top">
          {route === '/' && <HomePage />}
          {route === '/background-remove' && <BgRemovePage />}
          {route === '/4k-photo-converter' && <Upscale4KPage />}
          {route === '/tareeqa' && <TareeqaPage />}
        </main>

        {/* Ad Slot 2: 300x250 after main tool/content */}
        <AdSlot
          size="300x250"
          slotName="after-content-300x250"
          rotationVariant={(rotationSeed + 1) % 4}
          className="pt-4 pb-3 bg-white"
        />

        {/* Compact quick-links section separating mid-page ad slot */}
        <section
          aria-label="Quick tools"
          className="border-y border-slate-100 bg-slate-50/60 py-3 px-4 sm:px-6"
        >
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-center gap-2 sm:gap-3 text-xs font-semibold">
            <Link
              to="/background-remove"
              className={`px-3 py-1.5 rounded-lg border transition-colors ${
                route === '/background-remove'
                  ? 'border-blue-200 bg-blue-50 text-blue-700'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:text-blue-700'
              }`}
            >
              Background Remove
            </Link>
            <Link
              to="/4k-photo-converter"
              className={`px-3 py-1.5 rounded-lg border transition-colors ${
                route === '/4k-photo-converter'
                  ? 'border-blue-200 bg-blue-50 text-blue-700'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:text-blue-700'
              }`}
            >
              4K Photo Converter
            </Link>
            <Link
              to="/tareeqa"
              className={`px-3 py-1.5 rounded-lg border transition-colors ${
                route === '/tareeqa'
                  ? 'border-blue-200 bg-blue-50 text-blue-700'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:text-blue-700'
              }`}
            >
              Kaise Kaam Karta Hai
            </Link>
          </div>
        </section>

        {/* Ad Slot 3: 300x250 mid-page between sections */}
        <AdSlot
          size="300x250"
          slotName="mid-300x250"
          rotationVariant={(rotationSeed + 2) % 4}
          className="pt-3 pb-3 bg-white"
        />

        {/* Ad Slot 4: 300x100 above footer */}
        <AdSlot
          size="300x100"
          slotName="bottom-300x100"
          rotationVariant={(rotationSeed + 3) % 4}
          className="pt-1 pb-4 bg-white"
        />

        <footer className="mt-auto border-t border-slate-200/80 bg-white py-3.5 sm:py-5 px-4 sm:px-6">
          <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
            <nav
              aria-label="Footer navigation"
              className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-medium text-slate-600"
            >
              <Link
                to="/"
                className={`hover:text-slate-900 transition-colors ${
                  route === '/' ? 'text-blue-600 font-semibold' : ''
                }`}
              >
                Home
              </Link>
              <Link
                to="/background-remove"
                className={`hover:text-slate-900 transition-colors ${
                  route === '/background-remove' ? 'text-blue-600 font-semibold' : ''
                }`}
              >
                BG Remove
              </Link>
              <Link
                to="/4k-photo-converter"
                className={`hover:text-slate-900 transition-colors ${
                  route === '/4k-photo-converter' ? 'text-blue-600 font-semibold' : ''
                }`}
              >
                4K Converter
              </Link>
              <Link
                to="/tareeqa"
                className={`hover:text-slate-900 transition-colors ${
                  route === '/tareeqa' ? 'text-blue-600 font-semibold' : ''
                }`}
              >
                Tareeqa
              </Link>
            </nav>
            <p className="text-center sm:text-right text-[11px] sm:text-xs text-slate-500">
              Process ke baad photos save nahi hotin.
            </p>
          </div>
        </footer>
      </div>
    </ToastProvider>
  );
}
