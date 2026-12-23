export interface Bar {
  /** Shown below the first and the last bar. */
  label: string;
  value: number;
  /** For the pointer and for screen readers. */
  title: string;
}

/** One bar for each day or so. */
function BarChart({ bars, label }: { bars: Bar[]; label: string }) {
  const most = Math.max(1, ...bars.map((b) => b.value));
  return (
    <figure data-slot="bar-chart" aria-label={label} className="grid gap-1.5 rounded-[10px] border border-outline bg-card p-4 font-sans">
      <ul className="flex h-28 items-end gap-0.5">
        {bars.map((b) => (
          <li key={b.label} title={b.title} aria-label={b.title} className="flex h-full min-w-0 flex-1 items-end">
            <span className={b.value ? "w-full min-h-0.5 rounded-t-[2px] bg-ion-deep" : "h-px w-full bg-ink/15"} style={b.value ? { height: `${(b.value / most) * 100}%` } : undefined} />
          </li>
        ))}
      </ul>
      <figcaption className="flex justify-between text-xs text-ink-muted">
        <span>{bars[0]?.label}</span>
        <span>{bars.at(-1)?.label}</span>
      </figcaption>
    </figure>
  );
}

export { BarChart };
