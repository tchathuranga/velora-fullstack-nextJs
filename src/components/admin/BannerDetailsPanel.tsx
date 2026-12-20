"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Monitor, Smartphone } from "lucide-react";
import { Banner } from "@/types";
import { ImageDropzone } from "@/components/ui/ImageDropzone";
import { EditableName } from "@/components/admin/EditableName";
import { fileToDataUrl } from "@/lib/image";

type ImageTarget = "desktop" | "mobile";

/** Each slot matches the frame its storefront slider draws (see DesktopBannerSlider / MobileBannerSlider). */
const SLOTS: Record<
  ImageTarget,
  { title: string; icon: typeof Monitor; ratio: number; ratioLabel: string; aspectClassName: string; recommended: string; maxDimension: number }
> = {
  desktop: {
    title: "Desktop & tablet image",
    icon: Monitor,
    ratio: 19 / 5,
    ratioLabel: "19:5",
    aspectClassName: "aspect-[19/5]",
    recommended: "1920 × 505 px",
    maxDimension: 1920,
  },
  mobile: {
    title: "Mobile image",
    icon: Smartphone,
    ratio: 16 / 9,
    ratioLabel: "16:9",
    aspectClassName: "aspect-[16/9]",
    recommended: "1200 × 675 px",
    maxDimension: 1200,
  },
};

/** How far (as a fraction) an image's shape may stray from its frame before we warn that it will be noticeably cropped. */
const RATIO_TOLERANCE = 0.1;

export function BannerDetailsPanel({
  banner,
  onUpdate,
  onUpdateImage,
  onDelete,
}: {
  banner: Banner;
  onUpdate: (fields: { title?: string; subtitle?: string }) => void;
  onUpdateImage: (imageUrl: string | undefined, target: ImageTarget) => Promise<unknown>;
  onDelete: () => void;
}) {
  return (
    <div className="p-6">
      <EditableName
        value={banner.title}
        allowEmpty
        placeholder="No title"
        onSave={(title) => onUpdate({ title })}
        onDelete={onDelete}
        deleteLabel="Delete banner"
      />

      <div className="mt-4">
        <span className="mb-1.5 block text-sm font-medium text-slate-700">Subtitle</span>
        <EditableName size="sm" allowEmpty placeholder="No subtitle" value={banner.subtitle} onSave={(subtitle) => onUpdate({ subtitle })} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[3fr_2fr]">
        <BannerImageField
          key={`${banner.id}-desktop`}
          target="desktop"
          bannerTitle={banner.title}
          image={banner.imageUrl ?? null}
          onChange={(url) => onUpdateImage(url, "desktop")}
          note="Shown on screens 640 px and wider, with the title and subtitle over it."
        />
        <BannerImageField
          key={`${banner.id}-mobile`}
          target="mobile"
          bannerTitle={banner.title}
          image={banner.mobileImageUrl ?? null}
          onChange={(url) => onUpdateImage(url, "mobile")}
          note={
            banner.mobileImageUrl
              ? "Shown on phones. No text is drawn over it, so put any wording into the artwork."
              : "Not set: phones show the desktop image, cropped to 16:9. Upload phone-sized artwork for the best fit."
          }
        />
      </div>
    </div>
  );
}

function BannerImageField({
  target,
  bannerTitle,
  image,
  onChange,
  note,
}: {
  target: ImageTarget;
  bannerTitle: string;
  image: string | null;
  onChange: (imageUrl: string | undefined) => Promise<unknown>;
  note: string;
}) {
  const slot = SLOTS[target];
  const Icon = slot.icon;
  const [busy, setBusy] = useState(false);
  const size = useImageSize(image);

  const mismatch = size !== null && Math.abs(size.width / size.height / slot.ratio - 1) > RATIO_TOLERANCE;

  const handleFile = async (file: File | null) => {
    setBusy(true);
    try {
      await onChange(file ? await fileToDataUrl(file, slot.maxDimension) : undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-slate-700">
        <Icon size={15} className="text-[var(--color-muted)]" />
        {slot.title}
      </div>
      <p className="mb-2 text-xs text-[var(--color-muted)]">
        {slot.ratioLabel} · recommended {slot.recommended}
      </p>

      <ImageDropzone
        label={`Upload ${target} banner${bannerTitle ? ` for “${bannerTitle}”` : ""}`}
        aspectClassName={slot.aspectClassName}
        preview={image}
        busy={busy}
        onFileSelect={handleFile}
      />

      {mismatch && size && (
        <p className="mt-1.5 flex items-start gap-1.5 text-xs text-amber-700">
          <AlertTriangle size={13} className="mt-px shrink-0" />
          This image is {size.width} × {size.height} px, not {slot.ratioLabel}, so its edges will be cropped. The preview
          above shows what will be visible.
        </p>
      )}
      <p className="mt-1.5 text-xs text-[var(--color-muted)]">{note}</p>
    </div>
  );
}

/** Natural pixel size of an image URL, or null while it loads / when there is none. */
function useImageSize(src: string | null) {
  const [size, setSize] = useState<{ src: string; width: number; height: number } | null>(null);

  useEffect(() => {
    if (!src) return;
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (!cancelled && img.naturalWidth > 0 && img.naturalHeight > 0) {
        setSize({ src, width: img.naturalWidth, height: img.naturalHeight });
      }
    };
    img.src = src;
    return () => {
      cancelled = true;
    };
  }, [src]);

  // Ignore a size measured for a previous image.
  return size && src && size.src === src ? size : null;
}
