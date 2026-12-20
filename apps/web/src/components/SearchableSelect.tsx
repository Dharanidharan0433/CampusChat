import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface SearchableOption {
  value: string;
  label: string;
  meta?: string;
}

export const ACADEMIC_DEPARTMENT_OPTIONS: SearchableOption[] = [
  { value: 'Computer Science', label: 'Computer Science', meta: 'CSE / CS' },
  { value: 'Information Technology', label: 'Information Technology', meta: 'IT' },
  { value: 'Electrical Engineering', label: 'Electrical Engineering', meta: 'EE' },
  { value: 'Electronics & Communication', label: 'Electronics & Communication', meta: 'ECE' },
  { value: 'Mechanical Engineering', label: 'Mechanical Engineering', meta: 'ME' },
  { value: 'Civil Engineering', label: 'Civil Engineering', meta: 'CE' },
  { value: 'Mathematics & Computing', label: 'Mathematics & Computing', meta: 'MNC' },
  { value: 'Data Science & AI', label: 'Data Science & AI', meta: 'DSAI' },
  { value: 'Physics', label: 'Physics', meta: 'PHY' },
  { value: 'Chemistry', label: 'Chemistry', meta: 'CHEM' },
  { value: 'Biotechnology', label: 'Biotechnology', meta: 'BT' },
  { value: 'Business Administration', label: 'Business Administration', meta: 'MBA / BBA' },
  { value: 'Economics', label: 'Economics', meta: 'ECON' },
  { value: 'Administration', label: 'Administration', meta: 'ADMIN' },
];

export function SearchableSelect({
  id,
  label,
  value,
  options,
  placeholder = 'Search or select...',
  allowCustom = true,
  onChange,
}: {
  id?: string;
  label?: string;
  value: string;
  options: SearchableOption[];
  placeholder?: string;
  allowCustom?: boolean;
  onChange: (nextValue: string, matched?: SearchableOption) => void;
}) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const containerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [draftQuery, setDraftQuery] = useState<string | null>(null);
  const query = draftQuery ?? value;

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        opt.value.toLowerCase().includes(q) ||
        (opt.meta && opt.meta.toLowerCase().includes(q)),
    );
  }, [options, query]);

  function handleSelect(opt: SearchableOption) {
    setDraftQuery(null);
    setOpen(false);
    onChange(opt.value, opt);
  }

  return (
    <div ref={containerRef} className="relative">
      {label && (
        <label htmlFor={inputId} className="block text-xs font-semibold mb-1">
          {label}
        </label>
      )}
      <div className="relative flex items-center">
        <Search className="w-3.5 h-3.5 text-[#71717A] absolute left-3 pointer-events-none" />
        <input
          id={inputId}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          value={query}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            if (!allowCustom) setDraftQuery(null);
          }}
          onChange={(e) => {
            const next = e.target.value;
            setDraftQuery(next);
            setOpen(true);
            if (allowCustom) {
              const exact = options.find(
                (o) =>
                  o.value.toLowerCase() === next.trim().toLowerCase() ||
                  o.label.toLowerCase() === next.trim().toLowerCase(),
              );
              onChange(next, exact);
            }
          }}
          placeholder={placeholder}
          className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] pl-8 pr-12 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
        />
        {query && (
          <button
            type="button"
            aria-label="Clear selection"
            onClick={() => {
              setDraftQuery(null);
              onChange('', undefined);
              setOpen(true);
            }}
            className="absolute right-7 p-1 text-[#71717A] hover:text-[var(--text-main)]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          type="button"
          aria-label="Toggle options"
          onClick={() => setOpen((prev) => !prev)}
          className="absolute right-2 p-1 text-[#71717A] hover:text-[var(--text-main)]"
        >
          <ChevronDown className="w-3.5 h-3.5" />
        </button>
      </div>

      {open && (
        <ul
          role="listbox"
          className="absolute z-50 mt-1 w-full max-h-48 overflow-y-auto rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-lg py-1"
        >
          {filtered.length === 0 ? (
            <li className="px-3 py-2 text-xs text-[#71717A]">
              {allowCustom && query.trim()
                ? `Use custom value "${query.trim()}"`
                : 'No matching options'}
            </li>
          ) : (
            filtered.map((opt) => {
              const selected =
                value.trim().toLowerCase() === opt.value.trim().toLowerCase() ||
                value.trim().toLowerCase() === opt.label.trim().toLowerCase();
              return (
                <li key={opt.value}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleSelect(opt)}
                    className="w-full px-3 py-2 text-left text-xs hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2"
                  >
                    <span className="truncate font-medium">
                      {opt.label}
                      {opt.meta ? <span className="ml-1.5 text-[#71717A]">({opt.meta})</span> : null}
                    </span>
                    {selected && <Check className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />}
                  </button>
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}
