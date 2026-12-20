"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { Input } from "@/components/ui/Input";

export interface PickerOption {
  id: string;
  name: string;
  /** Shown under the name and searched too, e.g. the email. */
  hint?: string;
}

const MAX_SHOWN = 20;

/** Type to find one seller or buyer, then choose it. */
export function FilterPicker({
  id,
  label,
  placeholder,
  options,
  value,
  onChange,
}: {
  id: string;
  label: string;
  placeholder: string;
  options: PickerOption[];
  value: string;
  onChange: (id: string | null) => void;
}) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const q = text.trim().toLowerCase();
  const matches = q ? options.filter((o) => `${o.name} ${o.hint ?? ""}`.toLowerCase().includes(q)) : options;

  if (value) {
    const chosen = options.find((o) => o.id === value);
    return (
      <div>
        <span className="mb-1.5 block text-sm font-medium text-slate-700">{label}</span>
        <div className="input-base flex items-center justify-between gap-2">
          <span className="truncate font-medium text-[var(--color-primary)]">{chosen?.name ?? `Selected ${label.toLowerCase()}`}</span>
          <button
            type="button"
            aria-label={`Clear the ${label.toLowerCase()} filter`}
            onClick={() => onChange(null)}
            className="text-slate-500 hover:text-slate-800"
          >
            <X size={16} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="relative"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
      }}
    >
      <Input
        id={id}
        label={label}
        autoComplete="off"
        placeholder={placeholder}
        value={text}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
      />
      {open && (
        <ul className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-[var(--color-border)] bg-white py-1 shadow-lg">
          {matches.length === 0 && <li className="px-3 py-2 text-sm text-[var(--color-muted)]">No matches.</li>}
          {matches.slice(0, MAX_SHOWN).map((o) => (
            <li key={o.id}>
              <button
                type="button"
                // Keeps the focus in the box, so the list is still there when the click lands.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setText("");
                  setOpen(false);
                  onChange(o.id);
                }}
                className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-50 focus:bg-slate-50"
              >
                <span className="block truncate font-medium text-slate-800">{o.name}</span>
                {o.hint && <span className="block truncate text-xs text-[var(--color-muted)]">{o.hint}</span>}
              </button>
            </li>
          ))}
          {matches.length > MAX_SHOWN && (
            <li className="px-3 py-2 text-xs text-[var(--color-muted)]">{matches.length - MAX_SHOWN} more. Type to narrow the list.</li>
          )}
        </ul>
      )}
    </div>
  );
}
