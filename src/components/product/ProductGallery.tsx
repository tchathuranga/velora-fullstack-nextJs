"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { PlaceholderImage } from "@/components/ui/PlaceholderImage";

export function ProductGallery({
  productId,
  icon,
  count,
  title,
  images,
  variationImages = [],
  focusImage,
}: {
  productId: string;
  icon: string;
  count: number;
  title: string;
  /** The listing's own (main) photos. */
  images?: string[];
  /** Photos uploaded for the variations (all of them). They follow the main photos in the gallery. */
  variationImages?: string[];
  /** A photo to jump to, e.g. the first photo of the variation the shopper just chose. */
  focusImage?: string;
}) {
  // Main photos first, then every variation photo that is not already one of them. Without uploads the placeholders stand in.
  const main: Array<string | undefined> = images?.length ? images : Array.from({ length: Math.max(count, 1) }, () => undefined);
  const extra = [...new Set(variationImages)].filter((url) => !images?.includes(url));
  const items: Array<string | undefined> = [...main, ...extra];
  const total = items.length;

  // The thumbnail the shopper clicked is remembered with the focus it was clicked under, so choosing another variation moves the gallery again.
  const focusIndex = focusImage ? items.indexOf(focusImage) : -1;
  const [picked, setPicked] = useState<{ index: number; focus?: string } | null>(null);
  const active = picked && picked.focus === focusImage && picked.index < total ? picked.index : Math.max(focusIndex, 0);

  const strip = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });
  const updateEdges = useCallback(() => {
    const el = strip.current;
    if (!el) return;
    setEdges({ start: el.scrollLeft > 4, end: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
  }, []);
  useEffect(() => {
    updateEdges();
    window.addEventListener("resize", updateEdges);
    return () => window.removeEventListener("resize", updateEdges);
  }, [updateEdges, total]);

  const showImage = (index: number) => {
    const next = (index + total) % total;
    setPicked({ index: next, focus: focusImage });
    // Keep the chosen thumbnail in view.
    const thumb = strip.current?.children[next] as HTMLElement | undefined;
    thumb?.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
  };

  const scrollBy = (direction: 1 | -1) => strip.current?.scrollBy({ left: direction * strip.current.clientWidth * 0.8, behavior: "smooth" });

  return (
    <div className="min-w-0">
      <div className="card group relative aspect-square w-full overflow-hidden">
        <PlaceholderImage seed={`${productId}-${active}`} icon={icon} image={items[active]} label={title} className="h-full w-full" />
        {total > 1 && (
          <>
            <button
              type="button"
              onClick={() => showImage(active - 1)}
              aria-label="Previous image"
              className="absolute left-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-slate-700 shadow hover:bg-white"
            >
              <ChevronLeft size={20} />
            </button>
            <button
              type="button"
              onClick={() => showImage(active + 1)}
              aria-label="Next image"
              className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-slate-700 shadow hover:bg-white"
            >
              <ChevronRight size={20} />
            </button>
          </>
        )}
      </div>
      <div className="relative mt-3">
        {edges.start && (
          <button
            type="button"
            onClick={() => scrollBy(-1)}
            aria-label="Scroll photos left"
            className="absolute left-0 top-1/2 z-10 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-[var(--color-border)] bg-white/95 text-slate-600 shadow-sm hover:bg-white"
          >
            <ChevronLeft size={16} />
          </button>
        )}
        <div
          ref={strip}
          onScroll={updateEdges}
          className="flex gap-2 overflow-x-auto overscroll-x-contain scroll-smooth pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {items.map((image, i) => (
            <button
              key={`${i}-${image ?? "placeholder"}`}
              type="button"
              onClick={() => showImage(i)}
              aria-label={`View image ${i + 1}`}
              className={clsx(
                "h-14 w-14 shrink-0 overflow-hidden rounded-lg border-2 transition",
                active === i ? "border-[var(--color-primary)]" : "border-transparent",
              )}
            >
              <PlaceholderImage seed={`${productId}-${i}`} icon={icon} image={image} className="h-full w-full" />
            </button>
          ))}
        </div>
        {edges.end && (
          <button
            type="button"
            onClick={() => scrollBy(1)}
            aria-label="Scroll photos right"
            className="absolute right-0 top-1/2 z-10 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-[var(--color-border)] bg-white/95 text-slate-600 shadow-sm hover:bg-white"
          >
            <ChevronRight size={16} />
          </button>
        )}
      </div>
    </div>
  );
}
