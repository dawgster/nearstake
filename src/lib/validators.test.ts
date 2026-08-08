import { describe, expect, it } from 'vitest';
import { excludeCaptureCoalition, orderCandidatesAcrossStakeBands } from './validators';
import type { StakeBand } from '@/types';

interface Candidate {
  id: string;
  band: StakeBand;
}

function candidates(band: StakeBand, count: number): Candidate[] {
  return Array.from({ length: count }, (_, index) => ({ id: `${band}-${index}`, band }));
}

describe('validator discovery ordering', () => {
  it('removes the complete top coalition that reaches the capture threshold', () => {
    const ranked = ['largest.near', 'second.near', 'threshold-breaker.near', 'eligible.near', 'smaller.near'];
    expect(excludeCaptureCoalition(ranked, 3)).toEqual(['eligible.near', 'smaller.near']);
    expect(excludeCaptureCoalition(ranked, undefined)).toEqual(ranked);
  });

  it('keeps every compatible validator while mixing the first ten across stake bands', () => {
    const input = [
      ...candidates('established', 4),
      ...candidates('mid-sized', 6),
      ...candidates('emerging', 9),
    ];

    const ordered = orderCandidatesAcrossStakeBands(input);
    expect(ordered).toHaveLength(19);
    expect(new Set(ordered.map((candidate) => candidate.id)).size).toBe(19);
    expect(ordered.slice(0, 10).filter((candidate) => candidate.band === 'established')).toHaveLength(2);
    expect(ordered.slice(0, 10).filter((candidate) => candidate.band === 'mid-sized')).toHaveLength(3);
    expect(ordered.slice(0, 10).filter((candidate) => candidate.band === 'emerging')).toHaveLength(5);
  });
});
