import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'video[controls]',
  'details',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

// Deliberately not based on offsetWidth/getClientRects: those report zero for
// everything outside a real layout engine, which would silently collapse the
// trap to a single element under test.
function isHidden(element: HTMLElement) {
  if (element.hasAttribute('hidden') || element.getAttribute('aria-hidden') === 'true') return true;
  const style = window.getComputedStyle(element);
  return style.display === 'none' || style.visibility === 'hidden';
}

function focusableWithin(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE))
    .filter((element) => element === document.activeElement || !isHidden(element));
}

interface DialogOptions {
  open: boolean;
  onClose: () => void;
  /** Called for keys the dialog itself does not handle. */
  onKeyDown?: (event: KeyboardEvent) => void;
}

/**
 * Modal plumbing shared by the owner studio and the full profile: locks body
 * scroll, moves focus in, keeps Tab inside the dialog, closes on Escape, and
 * hands focus back to whatever opened it.
 *
 * The focus trap is the part that is easy to leave out and hard to notice —
 * without it Tab walks straight out into the page behind the overlay, which is
 * still fully interactive.
 */
export function useDialog<T extends HTMLElement>(
  { open, onClose, onKeyDown }: DialogOptions,
): { containerRef: RefObject<T | null>; initialFocusRef: RefObject<HTMLButtonElement | null> } {
  const containerRef = useRef<T>(null);
  const initialFocusRef = useRef<HTMLButtonElement>(null);
  // Kept in refs so changing handlers never re-run the effect and steal focus.
  const onCloseRef = useRef(onClose);
  const onKeyDownRef = useRef(onKeyDown);
  onCloseRef.current = onClose;
  onKeyDownRef.current = onKeyDown;

  useEffect(() => {
    if (!open) return undefined;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    const previousOverflow = document.body.style.overflow;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (event.key === 'Tab' && containerRef.current) {
        const focusable = focusableWithin(containerRef.current);
        if (!focusable.length) {
          event.preventDefault();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;
        // Wrap at both ends, and pull focus back in if it has escaped entirely.
        if (!containerRef.current.contains(active)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        } else if (event.shiftKey && active === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && active === last) {
          event.preventDefault();
          first.focus();
        }
        return;
      }

      onKeyDownRef.current?.(event);
    };

    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);
    const focusFrame = window.requestAnimationFrame(() => {
      const target = initialFocusRef.current
        ?? (containerRef.current ? focusableWithin(containerRef.current)[0] : undefined);
      target?.focus();
    });

    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      previouslyFocused?.focus();
    };
  }, [open]);

  return { containerRef, initialFocusRef };
}
