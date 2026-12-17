export function Placeholder({ title, blurb }: { title: string; blurb: string }) {
  return (
    <div className="px-8 py-7">
      <h1 className="text-[17px] font-semibold tracking-[-0.01em]">{title}</h1>
      <div className="mt-5 rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-5 py-8 text-center">
        <p className="text-[13.5px] font-medium">Not built yet</p>
        <p className="mx-auto mt-1 max-w-[46ch] text-[13px] text-[var(--text-muted)]">{blurb}</p>
      </div>
    </div>
  );
}
