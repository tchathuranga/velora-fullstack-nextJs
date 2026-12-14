"use client";

import { useEffect, useState } from "react";
import clsx from "clsx";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Banner } from "@/types";

const AUTOPLAY_MS = 4000;

/** Slide index with autoplay, shared by the desktop and mobile banner sliders. */
export function useBannerCarousel(count: number) {
  const [index, setIndex] = useState(0);
  // Bumped whenever the user navigates manually, so the autoplay effect below restarts its
  // timer from zero instead of advancing again right away.
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (count <= 1) return;
    const timer = setInterval(() => setIndex((i) => (i + 1) % count), AUTOPLAY_MS);
    return () => clearInterval(timer);
  }, [tick, count]);

  const safeIndex = count > 0 ? index % count : 0;

  const goTo = (next: number) => {
    if (count === 0) return;
    setIndex((next + count) % count);
    setTick((t) => t + 1);
  };

  return { index: safeIndex, goTo };
}

/** The sliding row of slides; each child should be one full-width slide. */
export function SlideTrack({ index, children }: { index: number; children: React.ReactNode }) {
  return (
    <div className="flex transition-transform duration-500 ease-out" style={{ transform: `translateX(-${index * 100}%)` }}>
      {children}
    </div>
  );
}

/** Previous / next arrows and the slide dots. Renders nothing for a single slide. */
export function SlideControls({
  banners,
  index,
  goTo,
  size,
}: {
  banners: Banner[];
  index: number;
  goTo: (next: number) => void;
  size: "sm" | "lg";
}) {
  if (banners.length <= 1) return null;

  const arrowClass = clsx(
    "absolute top-1/2 flex -translate-y-1/2 items-center justify-center rounded-full bg-white/80 text-slate-700 shadow transition hover:bg-white",
    size === "lg" ? "h-9 w-9" : "h-7 w-7",
  );

  return (
    <>
      <button
        type="button"
        aria-label="Previous slide"
        onClick={() => goTo(index - 1)}
        className={clsx(arrowClass, size === "lg" ? "left-3" : "left-2")}
      >
        <ChevronLeft size={size === "lg" ? 18 : 16} />
      </button>
      <button
        type="button"
        aria-label="Next slide"
        onClick={() => goTo(index + 1)}
        className={clsx(arrowClass, size === "lg" ? "right-3" : "right-2")}
      >
        <ChevronRight size={size === "lg" ? 18 : 16} />
      </button>

      <div className={clsx("absolute left-1/2 flex -translate-x-1/2", size === "lg" ? "bottom-3 gap-2" : "bottom-2 gap-1.5")}>
        {banners.map((banner, i) => (
          <button
            key={banner.id}
            type="button"
            aria-label={`Go to slide ${i + 1}`}
            onClick={() => goTo(i)}
            className={clsx(
              "rounded-full transition-all",
              size === "lg" ? "h-2" : "h-1.5",
              i === index
                ? clsx("bg-white", size === "lg" ? "w-6" : "w-4")
                : clsx("bg-white/50 hover:bg-white/75", size === "lg" ? "w-2" : "w-1.5"),
            )}
          />
        ))}
      </div>
    </>
  );
}
