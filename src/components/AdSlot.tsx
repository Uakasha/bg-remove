interface AdSlotProps {
  size: '300x100' | '300x250';
  slotName: string;
  rotationVariant: number;
  className?: string;
}

export function AdSlot({
  size,
  slotName,
  rotationVariant,
  className = '',
}: AdSlotProps) {
  const heightClass = size === '300x100' ? 'min-h-[100px]' : 'min-h-[250px]';

  return (
    <aside
      aria-label="Advertisement"
      className={`w-full px-4 sm:px-6 flex justify-center ${className}`}
    >
      <div className="w-full max-w-[300px] flex flex-col items-center">
        <span className="mb-1 text-[10px] font-medium uppercase tracking-widest text-slate-400 select-none leading-none">
          Advertisement
        </span>
        <div
          data-testid={`ad-slot-${slotName}`}
          data-ad-size={size}
          data-ad-rotation={rotationVariant}
          className={`w-full max-w-[300px] ${heightClass} overflow-hidden rounded-xl border border-slate-100 bg-slate-50/70 flex items-center justify-center`}
        />
      </div>
    </aside>
  );
}
