import { ArrowLeft, Layers, Maximize2, ShieldCheck } from 'lucide-react';
import { Link } from '../components/Link';
import { ScrambleText, TiltCard } from '../components/MotionPrimitives';

export function TareeqaPage() {
  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 sm:py-8">
      <div className="flex items-center gap-2.5 mb-5">
        <Link
          to="/"
          aria-label="Home par jayein"
          className="toggle-squash inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50 shrink-0"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
        </Link>
        <h1 className="text-xl sm:text-3xl font-extrabold font-display tracking-tight text-slate-900">
          <ScrambleText text="Kaise Kaam Karta Hai" />
        </h1>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6">
        <TiltCard className="space-y-2 rounded-2xl bg-white border border-slate-200 p-5 shadow-2xs">
          <p className="text-sm font-bold text-blue-600 tabular-nums">01.</p>
          <h2 className="text-base font-bold text-slate-900 font-display">
            Photo Upload Karo
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Gallery se photo chunein, drag &amp; drop karein, ya clipboard se paste karein. JPG, PNG aur WEBP sab support hain.
          </p>
        </TiltCard>
        <TiltCard className="space-y-2 rounded-2xl bg-white border border-slate-200 p-5 shadow-2xs">
          <p className="text-sm font-bold text-blue-600 tabular-nums">02.</p>
          <h2 className="text-base font-bold text-slate-900 font-display">
            Fast Cloudflare AI Processing
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Cloudflare AI engine seconds mein foreground alag karta hai — agar server busy ho to browser backup engine automatically kaam karta hai.
          </p>
        </TiltCard>
        <TiltCard className="space-y-2 rounded-2xl bg-white border border-slate-200 p-5 shadow-2xs">
          <p className="text-sm font-bold text-blue-600 tabular-nums">03.</p>
          <h2 className="text-base font-bold text-slate-900 font-display">
            Full Resolution Download Karo
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Pehle aur Baad slider se check karein, pasand ka background ya format chunein, aur seedha bina watermark download karein.
          </p>
        </TiltCard>
      </div>

      <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-2.5 text-xs sm:text-sm text-slate-600">
          <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Photo background remove karne ke liye secure server par jati hai, process ke baad save nahi hoti. 4K conversion aap ke device par hi hoti hai.
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Link
            to="/background-remove"
            className="toggle-squash inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-blue-600 text-white text-xs sm:text-sm font-semibold hover:bg-blue-700"
          >
            <Layers className="w-4 h-4" aria-hidden="true" />
            <span>BG Remove</span>
          </Link>
          <Link
            to="/4k-photo-converter"
            className="toggle-squash inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs sm:text-sm font-semibold hover:bg-slate-50"
          >
            <Maximize2 className="w-4 h-4" aria-hidden="true" />
            <span>4K Converter</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
