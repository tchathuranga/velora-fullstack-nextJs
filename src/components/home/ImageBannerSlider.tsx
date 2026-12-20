"use client";

import { useBanners } from "@/context/BannersContext";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { DesktopBannerSlider } from "@/components/home/DesktopBannerSlider";
import { MobileBannerSlider } from "@/components/home/MobileBannerSlider";

/** Tailwind's `sm` breakpoint: from here up the wide desktop banner is shown, below it the phone banner. */
const DESKTOP_QUERY = "(min-width: 640px)";

/**
 * The homepage banner slider. Mounts exactly one of the two sliders for the current screen size, so phones only ever
 * render the mobile artwork and larger screens the desktop artwork, and it switches live on resize or rotation.
 */
export function ImageBannerSlider() {
  const { banners, loading } = useBanners();
  const isDesktop = useMediaQuery(DESKTOP_QUERY);

  // `isDesktop` is null until the browser has reported the screen size.
  if (loading || banners.length === 0 || isDesktop === null) return null;

  return isDesktop ? <DesktopBannerSlider banners={banners} /> : <MobileBannerSlider banners={banners} />;
}
