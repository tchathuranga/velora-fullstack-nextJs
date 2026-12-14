/**
 * Fills its (positioned) parent with a cover photo. On phones the photo fills the strip; from `sm` up it is shown whole
 * (never cropped) over a blurred copy of itself, so the strip keeps its size whatever shape the photo is.
 */
export function CoverImage({ src, alt = "" }: { src: string; alt?: string }) {
  return (
    <>
      <div
        aria-hidden
        className="absolute inset-0 hidden scale-110 bg-cover bg-center blur-xl sm:block"
        style={{ backgroundImage: `url(${src})` }}
      />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={alt} className="absolute inset-0 h-full w-full object-cover sm:object-contain" />
    </>
  );
}
