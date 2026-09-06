import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { rankPoolMatches } from '@/lib/poolSearch';

interface PoolAutocompleteProps {
  value: string;
  onChange: (value: string) => void;
  /** Enter on the input with no suggestion highlighted, e.g. run the owner check. */
  onSubmit?: () => void;
  /** Every account the field can suggest. Empty is fine — the input still works. */
  options: string[];
  placeholder?: string;
  id?: string;
  'aria-label'?: string;
}

/**
 * The studio's account field: a plain text input that suggests pools from the
 * current validator set.
 *
 * Suggestions only. The field never restricts what can be typed — the list
 * holds the accounts NEAR is validating with right now, and an owner whose pool
 * has just dropped out of the set still has a profile to edit. Nothing here
 * gates the owner check; that is `get_owner_id` on the chain, as before.
 */
export function PoolAutocomplete({ value, onChange, onSubmit, options, placeholder, id, ...rest }: PoolAutocompleteProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const listboxId = `${useId()}-pools`;

  const matches = useMemo(() => rankPoolMatches(options, value), [options, value]);
  // An exact hit is an answer, not a question: keeping the list open after the
  // owner picks their pool just covers the fields under it.
  const exact = matches.length === 1 && matches[0] === value.trim();
  const visible = open && matches.length > 0 && !exact;

  useEffect(() => {
    if (!visible) return undefined;
    // Pointer-down rather than click: a click that lands outside should close
    // the list before whatever it landed on reacts.
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [visible]);

  const choose = (option: string) => {
    onChange(option);
    setOpen(false);
    setActiveIndex(-1);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!matches.length) return;
      event.preventDefault();
      if (!visible) {
        setOpen(true);
        setActiveIndex(event.key === 'ArrowDown' ? 0 : matches.length - 1);
        return;
      }
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((index) => (index + step + matches.length) % matches.length);
      return;
    }
    if (event.key === 'Enter') {
      if (visible && activeIndex >= 0) {
        event.preventDefault();
        choose(matches[activeIndex]);
        return;
      }
      // Enter with nothing highlighted is "I meant what I typed".
      setOpen(false);
      onSubmit?.();
      return;
    }
    if (event.key === 'Escape' && visible) {
      // Stops the studio's own Escape handling from firing on a keypress the
      // owner meant for the list.
      event.stopPropagation();
      setOpen(false);
      setActiveIndex(-1);
    }
  };

  return (
    <div className="pool-autocomplete" ref={wrapperRef}>
      <input
        {...rest}
        id={id}
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        role="combobox"
        aria-expanded={visible}
        aria-controls={listboxId}
        aria-autocomplete="list"
        aria-activedescendant={visible && activeIndex >= 0 ? `${listboxId}-${activeIndex}` : undefined}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
          setActiveIndex(-1);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {visible && (
        <ul className="pool-options" id={listboxId} role="listbox" aria-label="Matching staking pools">
          {matches.map((option, index) => (
            <li
              key={option}
              id={`${listboxId}-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              className={index === activeIndex ? 'active' : undefined}
              // The input must keep focus, or blur closes the list before the
              // click that chose an option ever lands.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(option)}
              onMouseEnter={() => setActiveIndex(index)}
            >
              {option}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
