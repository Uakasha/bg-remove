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

        <main id="top" className="flex-1">
          {route === '/' && <HomePage />}
          {route === '/background-remove' && <BgRemovePage />}
          {route === '/4k-photo-converter' && <Upscale4KPage />}
          {route === '/tareeqa' && <TareeqaPage />}
        </main>

        <aside
          aria-label="Advertisement"
          className="px-4 sm:px-6 pt-6 pb-8 bg-white"
        >
          <div className="mx-auto w-full max-w-[300px] flex flex-col items-center">
            <span className="mb-1.5 text-[10px] font-medium uppercase tracking-widest text-slate-400 select-none">
              Advertisement
            </span>
            <div
              data-testid="ad-slot-banner"
              className="w-full max-w-[300px] min-h-[250px] overflow-hidden rounded-xl border border-slate-100 bg-slate-50/60 flex items-center justify-center"
            />
          </div>
        </aside>

        <footer className="border-t border-slate-200/80 bg-white py-3.5 sm:py-5 px-4 sm:px-6">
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
