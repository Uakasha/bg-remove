import { ArrowRight, HelpCircle, Layers, Maximize2, ShieldCheck } from 'lucide-react';
import { Link } from '../components/Link';
import { ScrambleText, TiltCard } from '../components/MotionPrimitives';

export function HomePage() {
  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 sm:py-10">
      <div className="text-center max-w-2xl mx-auto">
        <h1 className="text-2xl sm:text-4xl lg:text-[2.6rem] font-extrabold font-display tracking-tight text-slate-900 leading-[1.14] [text-wrap:balance]">
          <ScrambleText text="AI Photo Studio" />
        </h1>
        <p className="mt-1.5 sm:mt-2.5 text-xs sm:text-base text-slate-600 leading-relaxed">
          Background remove aur 4K photo conversion — tez, saaf aur bina watermark.
        </p>
        <p className="mt-1.5 inline-flex items-center justify-center gap-1.5 text-[11px] sm:text-xs text-slate-500">
          <ShieldCheck className="w-3.5 h-3.5 text-blue-600 shrink-0" aria-hidden="true" />
          <span>Photos process ke baad save nahi hotin.</span>
        </p>
      </div>

      {/* Primary real route cards for each tool */}
      <div className="mt-4 sm:mt-8 grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-5">
        <TiltCard maxDeg={1.5}>
          <Link
            to="/background-remove"
            data-testid="home-card-bg-remove"
            className="toggle-squash group flex flex-col justify-between h-full rounded-2xl sm:rounded-3xl border border-slate-200 bg-white p-4 sm:p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04),0_12px_28px_-18px_rgba(15,23,42,0.12)] hover:border-blue-400 hover:shadow-[0_16px_36px_-18px_rgba(37,99,235,0.22)] transition-all"
          >
            <div>
              <div className="flex items-center justify-between gap-3">
                <span className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                  <Layers className="w-5 h-5 sm:w-6 sm:h-6" aria-hidden="true" />
                </span>
                <span className="text-[11px] font-semibold text-blue-700 bg-blue-50 border border-blue-100 px-2.5 py-1 rounded-lg">
                  Transparent PNG
                </span>
              </div>
              <h2 className="mt-3 sm:mt-4 text-lg sm:text-xl font-bold text-slate-900 font-display tracking-tight group-hover:text-blue-600 transition-colors">
                Background Remove
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-slate-600 leading-relaxed">
                Seconds mein background hatayein — white, gradient ya custom photo lagayein.
              </p>
            </div>
            <div className="mt-3.5 sm:mt-5 flex items-center justify-between pt-3 border-t border-slate-100 text-xs sm:text-sm font-semibold text-blue-600">
              <span>Tool Kholein</span>
              <ArrowRight
                className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-1"
                aria-hidden="true"
              />
            </div>
          </Link>
        </TiltCard>

        <TiltCard maxDeg={1.5}>
          <Link
            to="/4k-photo-converter"
            data-testid="home-card-4k"
            className="toggle-squash group flex flex-col justify-between h-full rounded-2xl sm:rounded-3xl border border-slate-200 bg-white p-4 sm:p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04),0_12px_28px_-18px_rgba(15,23,42,0.12)] hover:border-blue-400 hover:shadow-[0_16px_36px_-18px_rgba(37,99,235,0.22)] transition-all"
          >
            <div>
              <div className="flex items-center justify-between gap-3">
                <span className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl bg-slate-100 border border-slate-200/80 text-slate-800 flex items-center justify-center shrink-0">
                  <Maximize2 className="w-5 h-5 sm:w-6 sm:h-6" aria-hidden="true" />
                </span>
                <span className="text-[11px] font-semibold text-slate-700 bg-slate-100 border border-slate-200 px-2.5 py-1 rounded-lg">
                  HD · 2K · 4K
                </span>
              </div>
              <h2 className="mt-3 sm:mt-4 text-lg sm:text-xl font-bold text-slate-900 font-display tracking-tight group-hover:text-blue-600 transition-colors">
                4K Photo Converter
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-slate-600 leading-relaxed">
                Photo ko 4K resolution aur JPG, PNG ya WEBP mein ultra-clear banayein.
              </p>
            </div>
            <div className="mt-3.5 sm:mt-5 flex items-center justify-between pt-3 border-t border-slate-100 text-xs sm:text-sm font-semibold text-blue-600">
              <span>Tool Kholein</span>
              <ArrowRight
                className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-1"
                aria-hidden="true"
              />
            </div>
          </Link>
        </TiltCard>
      </div>

      {/* Compact single-row link to dedicated Tareeqa / guide route */}
      <div className="mt-4 sm:mt-7 flex justify-center">
        <Link
          to="/tareeqa"
          className="toggle-squash inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 bg-slate-50/80 hover:bg-slate-100 text-xs sm:text-sm font-medium text-slate-700 transition-colors"
        >
          <HelpCircle className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
          <span>Kaise Kaam Karta Hai aur Privacy</span>
          <ArrowRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
