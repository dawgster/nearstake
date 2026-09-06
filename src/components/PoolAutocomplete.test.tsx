import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { PoolAutocomplete } from '@/components/PoolAutocomplete';

const POOLS = ['staked.poolv1.near', 'zolanear.pool.near', 'nearstake.poolv1.near'];

function Harness({ options = POOLS, onSubmit }: { options?: string[]; onSubmit?: () => void }) {
  const [value, setValue] = useState('');
  return <PoolAutocomplete value={value} onChange={setValue} options={options} onSubmit={onSubmit} aria-label="Staking pool account" />;
}

const field = () => screen.getByRole('combobox', { name: /staking pool account/i });

describe('PoolAutocomplete', () => {
  it('suggests pools as the owner types', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(field(), 'zola');
    expect(screen.getByRole('option', { name: 'zolanear.pool.near' })).toBeInTheDocument();
  });

  it('fills the field when a suggestion is clicked, and closes', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(field(), 'zola');
    await user.click(screen.getByRole('option', { name: 'zolanear.pool.near' }));
    expect(field()).toHaveValue('zolanear.pool.near');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('walks the list with the arrow keys and takes the highlighted one on Enter', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    await user.type(field(), 'near');
    await user.keyboard('{ArrowDown}{ArrowDown}');
    const active = screen.getAllByRole('option')[1];
    expect(field()).toHaveAttribute('aria-activedescendant', active.id);
    await user.keyboard('{Enter}');
    expect(field()).toHaveValue(active.textContent);
    // Enter that picked a suggestion is not also a submit.
    expect(onSubmit).not.toHaveBeenCalled();
  });

  // The field is free text: an owner whose pool just left the validator set
  // must still be able to type it and press Enter.
  it('submits what was typed when no suggestion is highlighted', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    await user.type(field(), 'dropped-out.pool.near{Enter}');
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(field()).toHaveValue('dropped-out.pool.near');
  });

  it('closes on Escape without changing what was typed', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(field(), 'zola');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(field()).toHaveValue('zola');
  });

  it('stays a plain input when the validator set could not be read', async () => {
    const user = userEvent.setup();
    render(<Harness options={[]} />);
    await user.type(field(), 'zolanear.pool.near');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(field()).toHaveValue('zolanear.pool.near');
  });

  it('does not sit open over the form once the value is an exact match', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(field(), 'zolanear.pool.near');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});
