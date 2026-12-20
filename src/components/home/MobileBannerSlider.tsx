"use client";

import { useRef } from "react";
import type { Banner } from "@/types";
import { PlaceholderImage } from "@/components/ui/PlaceholderImage";
import { SlideControls, SlideTrack, useBannerCarousel } from "@/components/home/BannerCarousel";

/** Horizontal finger travel (px) that counts as a swipe rather than a tap. */
const SWIPE_THRESHOLD = 40;

/**
 * Homepage banner slider for phones: a 16:9 frame showing each banner's mobile image (or its desktop image when no
 * mobile one was uploaded), with swipe navigation. Phone artwork carries its own text, so no title overlay is drawn.
 */
export function MobileBannerSlider({ banners }: { banners: Banner[] }) {
  const { index, goTo } = useBannerCarousel(banners.length);
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  return (
    <section
      aria-roledescription="carousel"
      aria-label="Featured banners"
      className="relative mt-4 overflow-hidden rounded-xl shadow-sm"
      onTouchStart={(e) => {
        const t = e.touches[0];
        touchStart.current = { x: t.clientX, y: t.clientY };
      }}
      onTouchEnd={(e) => {
        const start = touchStart.current;
        touchStart.current = null;
        if (!start || banners.length <= 1) return;
        const t = e.changedTouches[0];
        const dx = t.clientX - start.x;
        const dy = t.clientY - start.y;
        // Ignore mostly-vertical movement so scrolling the page never changes the slide.
        if (Math.abs(dx) < SWIPE_THRESHOLD || Math.abs(dx) < Math.abs(dy)) return;
        goTo(dx < 0 ? index + 1 : index - 1);
      }}
    >
      <SlideTrack index={index}>
        {banners.map((banner, i) => (
          <div key={banner.id} aria-hidden={i !== index} className="relative aspect-[16/9] w-full shrink-0 overflow-hidden">
            <PlaceholderImage
              seed={banner.id}
              image={banner.mobileImageUrl ?? banner.imageUrl}
              label={banner.title}
              className="absolute inset-0 h-full w-full"
            />
            {/* A light shade at the bottom keeps the slide dots readable on light photos. */}
            <div className="absolute inset-x-0 bottom-0 h-1/4 bg-gradient-to-t from-black/40 to-transparent" />
          </div>
        ))}
      </SlideTrack>

      <SlideControls banners={banners} index={index} goTo={goTo} size="sm" />
    </section>
  );
}
