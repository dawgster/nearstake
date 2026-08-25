interface SparklineProps {
  values: Array<number | undefined>;
  width?: number;
  height?: number;
  /** Accessible label describing what the line shows. */
  label: string;
  className?: string;
}

/**
 * Minimal inline-SVG trend line. Undefined values create gaps rather than
 * plotting as zero — a missing sample is not a crash in the metric. Designed
 * for the paper-and-ink system: one ink stroke, no grid, no axes.
 */
export function Sparkline({ values, width = 120, height = 32, label, className }: SparklineProps) {
  const usable = values.filter((value): value is number => value !== undefined && Number.isFinite(value));
  if (usable.length < 2) {
    return <svg role="img" aria-label={label} className={className} width={width} height={height} viewBox={`0 0 ${width} ${height}`} />;
  }

  const min = Math.min(...usable);
  const max = Math.max(...usable);
  const span = max - min || 1;
  const pad = 2;
  const points = values.map((value, index) => {
    if (value === undefined || !Number.isFinite(value)) return undefined;
    const x = pad + (index / (values.length - 1)) * (width - pad * 2);
    const y = height - pad - ((value - min) / span) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  // One polyline per contiguous run, so gaps break the line instead of
  // drawing a false connection across missing samples.
  const runs: string[][] = [[]];
  for (const point of points) {
    if (point === undefined) {
      if (runs.at(-1)!.length) runs.push([]);
    } else {
      runs.at(-1)!.push(point);
    }
  }

  const lastValue = usable.at(-1)!;
  const rising = lastValue >= usable[0];

  return (
    <svg role="img" aria-label={label} className={className} width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      {runs.filter((run) => run.length > 1).map((run, index) => (
        <polyline key={index} points={run.join(' ')} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" className={rising ? 'spark-up' : 'spark-down'} />
      ))}
    </svg>
  );
}
