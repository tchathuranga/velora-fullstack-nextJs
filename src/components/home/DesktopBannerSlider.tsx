"use client";

import type { Banner } from "@/types";
import { PlaceholderImage } from "@/components/ui/PlaceholderImage";
import { SlideControls, SlideTrack, useBannerCarousel } from "@/components/home/BannerCarousel";

/** Homepage banner slider for tablets and desktops: a wide 19:5 strip showing each banner's desktop image. */
export function DesktopBannerSlider({ banners }: { banners: Banner[] }) {
  const { index, goTo } = useBannerCarousel(banners.length);

  return (
    <section aria-roledescription="carousel" aria-label="Featured banners" className="relative mt-6 overflow-hidden rounded-2xl shadow-sm">
      <SlideTrack index={index}>
        {banners.map((banner, i) => (
          <div
            key={banner.id}
            aria-hidden={i !== index}
            className="relative aspect-[19/5] w-full shrink-0 overflow-hidden"
          >
            <PlaceholderImage
              seed={banner.id}
              image={banner.imageUrl}
              label={banner.title}
              className="absolute inset-0 h-full w-full"
            />
            {/* The gradient also keeps the slide dots readable on light photos. */}
            <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/10 to-transparent" />
            {(banner.title || banner.subtitle) && (
              <div className="absolute inset-x-0 bottom-0 px-8 pb-8 text-white">
                {banner.title && <h2 className="text-2xl font-bold lg:text-3xl">{banner.title}</h2>}
                {banner.subtitle && <p className="mt-1 text-base text-white/85">{banner.subtitle}</p>}
              </div>
            )}
          </div>
        ))}
      </SlideTrack>

      <SlideControls banners={banners} index={index} goTo={goTo} size="lg" />
    </section>
  );
}
