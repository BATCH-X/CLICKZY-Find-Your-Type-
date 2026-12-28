import { Check, ChevronDown, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { COUNTRIES } from '../constants/profileOptions.ts';

interface SingleCountrySelectorProps {
  multiple?: false;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label?: string;
}

interface MultiCountrySelectorProps {
  multiple: true;
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  label?: string;
}

type CountrySelectorProps = SingleCountrySelectorProps | MultiCountrySelectorProps;

export function CountrySelector(props: CountrySelectorProps) {
  const { placeholder = 'Search countries...', label = 'Country' } = props;
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  const filteredCountries = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return COUNTRIES;
    return COUNTRIES.filter((c) => c.toLowerCase().includes(term));
  }, [search]);

  const isSelected = (country: string) => {
    if (props.multiple) return props.value.includes(country);
    return props.value === country;
  };

  const handleToggle = (country: string) => {
    if (props.multiple) {
      if (props.value.includes(country)) {
        props.onChange(props.value.filter((c) => c !== country));
      } else {
        props.onChange([...props.value, country]);
      }
    } else {
      props.onChange(props.value === country ? '' : country);
      setOpen(false);
      setSearch('');
    }
  };

  const displaySummary = props.multiple
    ? props.value.length === 0
      ? 'Any country'
      : props.value.length <= 2
        ? props.value.join(', ')
        : `${props.value.length} countries selected`
    : props.value || 'Select country';

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-label={label}
        className="liquid-input flex h-11 w-full items-center justify-between gap-2 rounded-2xl px-4 text-left text-sm transition-colors"
      >
        <span
          className={`truncate ${
            (props.multiple ? props.value.length === 0 : !props.value)
              ? 'text-[var(--text-muted)]'
              : 'text-[var(--text-primary)]'
          }`}
        >
          {displaySummary}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          {((props.multiple && props.value.length > 0) || (!props.multiple && props.value)) && (
            <span
              role="button"
              tabIndex={0}
              aria-label="Clear country selection"
              onClick={(e) => {
                e.stopPropagation();
                if (props.multiple) props.onChange([]);
                else props.onChange('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  if (props.multiple) props.onChange([]);
                  else props.onChange('');
                }
              }}
              className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </span>
          )}
          <ChevronDown
            className={`h-4 w-4 text-[var(--text-muted)] transition-transform ${open ? 'rotate-180' : ''}`}
          />
        </div>
      </button>

      {props.multiple && props.value.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {props.value.map((country) => (
            <span
              key={country}
              className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)]"
            >
              {country}
              <button
                type="button"
                aria-label={`Remove ${country}`}
                onClick={() => props.onChange(props.value.filter((c) => c !== country))}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {open && (
        <div className="liquid-menu animate-glass-in absolute left-0 right-0 top-[calc(100%+6px)] z-50 overflow-hidden rounded-2xl p-2">
          <div className="liquid-inset flex h-9 items-center gap-2 rounded-xl px-3">
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <input
              type="text"
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={placeholder}
              className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
          </div>
          <ul className="mt-1.5 max-h-52 overflow-y-auto py-0.5" role="listbox">
            {props.multiple && (
              <li>
                <button
                  type="button"
                  onClick={() => {
                    props.onChange([]);
                    setOpen(false);
                  }}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
                >
                  <span>Any country</span>
                  {props.value.length === 0 && <Check className="h-3.5 w-3.5 text-[var(--accent)]" />}
                </button>
              </li>
            )}
            {filteredCountries.length === 0 ? (
              <li className="px-3 py-4 text-center text-xs text-[var(--text-muted)]">No matching countries</li>
            ) : (
              filteredCountries.map((country) => {
                const selected = isSelected(country);
                return (
                  <li key={country}>
                    <button
                      type="button"
                      onClick={() => handleToggle(country)}
                      className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs transition-colors ${
                        selected
                          ? 'bg-[var(--active-bg)] font-semibold text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <span>{country}</span>
                      {selected && <Check className="h-3.5 w-3.5 text-[var(--accent)]" />}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
