import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Link } from '../components/Link';
import { ScrambleText } from '../components/MotionPrimitives';
import { Upscale4KTool } from '../components/Upscale4KTool';

export function Upscale4KPage() {
  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-3 pb-4 sm:py-6">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3 sm:mb-5">
        <div className="flex items-center gap-2.5 min-w-0">
          <Link
            to="/"
            aria-label="Home par jayein"
            className="toggle-squash inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50 shrink-0"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          </Link>
          <div className="min-w-0">
            <h1 className="text-lg sm:text-2xl font-extrabold font-display tracking-tight text-slate-900 truncate">
              <ScrambleText text="4K Photo Converter" />
            </h1>
          </div>
        </div>

        <Link
          to="/background-remove"
          className="toggle-squash inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0"
        >
          <span>BG Remove</span>
          <ArrowRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
        </Link>
      </div>

      <Upscale4KTool isActive />
    </div>
  );
}
