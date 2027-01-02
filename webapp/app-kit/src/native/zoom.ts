/**
 * Applies a true page scale in Android WebView without triggering the 980px fallback viewport
 * or horizontal scrolling. Android's `WebView.setInitialScale(115)` operates in physical px
 * (where 100 = 1x physical px, not 1x device density), so high-DPI phones clamp it back to 1.0x.
 * Computing `width = floor(outerWidth / scale)` paired with `initial-scale=scale` gives exact
 * proportional scaling and reflow to the physical screen width.
 */
export function applyAndroidZoom(scale = 1.15): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (!Number.isFinite(scale) || scale <= 0) return;
  if (!/Android/i.test(navigator.userAgent)) return;

  let meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "viewport";
    document.head.appendChild(meta);
  }

  let lastOuter = 0;
  const apply = () => {
    const outer = Math.round(window.outerWidth || window.screen.width);
    if (!outer || outer === lastOuter) return;
    lastOuter = outer;
    const width = Math.max(200, Math.floor(outer / scale));
    meta!.setAttribute(
      "content",
      `width=${width}, initial-scale=${scale}, minimum-scale=${scale}, maximum-scale=${scale}, viewport-fit=cover`,
    );
  };

  apply();
  window.addEventListener("resize", apply);
  window.addEventListener("orientationchange", apply);
}
