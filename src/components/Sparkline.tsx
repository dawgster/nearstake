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
    return <svg role="img" aria-label={label} className={className} width={width} height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" />;
  }

  const min = Math.min(...usable);
  const max = Math.max(...usable);
  const span = max - min || 1;
  // Separate axes. A two-point series puts one end at the very top of the box,
  // and with only 2px of headroom the stroke sat on the panel's own border and
  // read as a line escaping its chart.
  const padX = 2;
  const padY = 6;
  const points = values.map((value, index) => {
    if (value === undefined || !Number.isFinite(value)) return undefined;
    const x = padX + (index / (values.length - 1)) * (width - padX * 2);
    const y = height - padY - ((value - min) / span) * (height - padY * 2);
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
    // preserveAspectRatio="none": the growth chart is sized by CSS to 100% x
    // 90px while its viewBox is 560 x 90, so the default "meet" scaled the
    // drawing down and centred it, leaving ~115px of dead space at each end and
    // a line that plainly did not belong to its box. Stretching is right for a
    // trend line — non-scaling-stroke keeps the stroke an honest 1.5px.
    <svg role="img" aria-label={label} className={className} width={width} height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
      {runs.filter((run) => run.length > 1).map((run, index) => (
        <polyline key={index} points={run.join(' ')} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" className={rising ? 'spark-up' : 'spark-down'} />
      ))}
    </svg>
  );
}
