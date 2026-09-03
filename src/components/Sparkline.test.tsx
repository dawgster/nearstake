import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { Sparkline } from '@/components/Sparkline';

function draw(values: Array<number | undefined>, width = 560, height = 90) {
  const { container } = render(<Sparkline values={values} width={width} height={height} label="trend" />);
  const svg = container.querySelector('svg')!;
  const points = [...container.querySelectorAll('polyline')].flatMap((line) => (
    (line.getAttribute('points') ?? '').split(' ').filter(Boolean).map((pair) => {
      const [x, y] = pair.split(',').map(Number);
      return { x, y };
    })
  ));
  return { svg, points };
}

describe('Sparkline', () => {
  it('stretches to its box instead of being letterboxed inside it', () => {
    // The growth chart is 560x90 in viewBox units but sized by CSS to the
    // panel's full width. Under the default "meet" the drawing was scaled down
    // and centred, leaving ~115px of dead space at each end — the line visibly
    // did not belong to the box it was drawn in.
    const { svg } = draw([1, 2, 3]);
    expect(svg.getAttribute('preserveAspectRatio')).toBe('none');
    expect(svg.querySelector('polyline')?.getAttribute('vector-effect')).toBe('non-scaling-stroke');
  });

  it('spans the full width and keeps the stroke clear of the top and bottom edges', () => {
    // A two-point series puts one end at the extreme of the range. With 2px of
    // headroom the stroke sat on the panel's own border and read as overflow.
    const { points } = draw([100, 101]);
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);

    expect(Math.min(...xs)).toBeLessThanOrEqual(2);
    expect(Math.max(...xs)).toBeGreaterThanOrEqual(558);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(5);
    expect(Math.max(...ys)).toBeLessThanOrEqual(85);
  });

  it('breaks the line across a missing sample rather than inventing a value', () => {
    const { points } = draw([1, undefined, 3]);
    expect(points).toHaveLength(0); // two isolated points, no run of 2+
  });

  it('renders an empty labelled chart when there is nothing to plot', () => {
    const { svg } = draw([undefined]);
    expect(svg.getAttribute('aria-label')).toBe('trend');
    expect(svg.querySelector('polyline')).toBeNull();
  });
});
