import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useDialog } from '@/hooks/useDialog';

function Dialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { containerRef, initialFocusRef } = useDialog<HTMLDivElement>({ open, onClose });
  return (
    <div>
      <button type="button">outside before</button>
      {open && (
        <div ref={containerRef} role="dialog" aria-modal="true" aria-label="Test dialog">
          <button ref={initialFocusRef} type="button">close</button>
          <input aria-label="field" />
          <button type="button">save</button>
        </div>
      )}
      <button type="button">outside after</button>
    </div>
  );
}

describe('useDialog', () => {
  it('moves focus into the dialog when it opens', async () => {
    render(<Dialog open onClose={() => undefined} />);
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'close' })).toHaveFocus());
  });

  it('keeps Tab inside the dialog instead of letting it walk into the page behind', async () => {
    const user = userEvent.setup();
    render(<Dialog open onClose={() => undefined} />);
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'close' })).toHaveFocus());

    await user.tab();
    expect(screen.getByLabelText('field')).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'save' })).toHaveFocus();

    // At the end of the dialog, Tab wraps to the start rather than escaping.
    await user.tab();
    expect(screen.getByRole('button', { name: 'close' })).toHaveFocus();
  });

  it('wraps backwards from the first element to the last', async () => {
    const user = userEvent.setup();
    render(<Dialog open onClose={() => undefined} />);
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'close' })).toHaveFocus());

    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'save' })).toHaveFocus();
  });

  it('closes on Escape', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Dialog open onClose={onClose} />);
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('locks body scroll while open and restores it on close', () => {
    const { rerender } = render(<Dialog open onClose={() => undefined} />);
    expect(document.body.style.overflow).toBe('hidden');
    rerender(<Dialog open={false} onClose={() => undefined} />);
    expect(document.body.style.overflow).not.toBe('hidden');
  });

  it('returns focus to whatever opened it', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Dialog open={false} onClose={() => undefined} />);
    const trigger = screen.getByRole('button', { name: 'outside before' });
    await user.click(trigger);
    expect(trigger).toHaveFocus();

    rerender(<Dialog open onClose={() => undefined} />);
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'close' })).toHaveFocus());

    rerender(<Dialog open={false} onClose={() => undefined} />);
    expect(trigger).toHaveFocus();
  });
});
