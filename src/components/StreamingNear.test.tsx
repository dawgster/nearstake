import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StreamingNear } from '@/components/StreamingNear';

const NEAR = 10n ** 24n;

describe('StreamingNear', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts at the real balance and streams upward at the estimated rate', () => {
    render(<StreamingNear baseYocto={100n * NEAR} apyPercent={4.6} decimals={8} />);
    const value = screen.getByTitle(/Streaming the estimated reward accrual/);
    expect(value.textContent).toContain('≈ 100.00000000');

    // 100 NEAR at 4.6% for five minutes ≈ 0.00004375 NEAR.
    act(() => { vi.advanceTimersByTime(5 * 60 * 1000); });
    expect(value.textContent).toContain('≈ 100.00004375');
  });

  it('shows a static value without an APY estimate, denominated by the NEAR mark', () => {
    render(<StreamingNear baseYocto={100n * NEAR} apyPercent={undefined} />);
    expect(screen.getByText('100.00000000')).toBeInTheDocument();
    // The unit is the logo now, and it has to survive as an accessible name.
    expect(screen.getByRole('img', { name: 'NEAR' })).toBeInTheDocument();
    expect(screen.queryByTitle(/Streaming/)).not.toBeInTheDocument();
  });

  it('does not animate for users who prefer reduced motion', () => {
    const matchMediaSpy = vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
    render(<StreamingNear baseYocto={100n * NEAR} apyPercent={4.6} decimals={8} />);
    act(() => { vi.advanceTimersByTime(5 * 60 * 1000); });
    expect(screen.getByTitle(/Streaming/).textContent).toContain('100.00000000');
    matchMediaSpy.mockRestore();
  });
});
