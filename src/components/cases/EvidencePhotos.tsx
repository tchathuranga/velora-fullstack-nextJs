"use client";

import { useRef, useState } from "react";
import { ImagePlus, Loader2, X } from "lucide-react";
import { uploadImage } from "@/lib/upload";
import { getErrorMessage } from "@/Redux/api";

/** Up to `max` photos uploaded straight away; the hosted URLs are handed to `onChange`. */
export function EvidencePhotos({
  images,
  onChange,
  max = 5,
  label = "Upload image",
  required,
  hint,
}: {
  images: string[];
  onChange: (images: string[]) => void;
  max?: number;
  label?: string;
  required?: boolean;
  hint?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const add = async (list: FileList | null) => {
    if (!list?.length) return;
    setError("");
    setBusy(true);
    try {
      const files = Array.from(list).slice(0, max - images.length);
      const urls = await Promise.all(files.map((f) => uploadImage(f, "case")));
      onChange([...images, ...urls].slice(0, max));
    } catch (err) {
      setError(err instanceof Error && !("status" in err) ? err.message : getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <p className="mb-1.5 text-sm font-medium text-slate-700">
        {label}
        {required && <span className="text-[var(--color-danger)]"> *</span>}
        <span className="ml-1 font-normal text-[var(--color-muted)]">
          ({images.length}/{max})
        </span>
      </p>
      <div className="flex flex-wrap gap-2">
        {images.map((src) => (
          <div key={src} className="relative h-20 w-20">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt="Evidence" className="h-full w-full rounded-lg object-cover" />
            <button
              type="button"
              onClick={() => onChange(images.filter((i) => i !== src))}
              aria-label="Remove photo"
              className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-slate-800 text-white"
            >
              <X size={12} />
            </button>
          </div>
        ))}
        {images.length < max && (
          <button
            type="button"
            onClick={() => input.current?.click()}
            disabled={busy}
            className="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-[var(--color-border)] text-xs text-[var(--color-muted)] hover:border-[var(--color-primary)] hover:text-[var(--color-primary)]"
          >
            {busy ? <Loader2 size={18} className="animate-spin" /> : <ImagePlus size={18} />}
            Add photo
          </button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        className="hidden"
        onChange={(e) => {
          add(e.target.files);
          e.target.value = "";
        }}
      />
      {hint && <p className="mt-1 text-xs text-[var(--color-muted)]">{hint}</p>}
      {error && <p className="mt-1 text-xs text-[var(--color-danger)]">{error}</p>}
    </div>
  );
}
