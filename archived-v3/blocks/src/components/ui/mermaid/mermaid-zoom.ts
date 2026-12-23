/**
 * Zoom arithmetic for the Mermaid viewport. Pure — the component only keeps
 * state and applies these results, so the clamping and fit rules are unit-tested.
 */

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 4;
/** One click of the zoom buttons. */
export const ZOOM_STEP = 1.25;

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function zoomBy(zoom: number, factor: number): number {
  return clampZoom(zoom * factor);
}

export interface Size {
  width: number;
  height: number;
}

/** Max height of each inline frame size (rem → px), matching mermaidScrollVariants. */
export const SIZE_MAX_HEIGHT: Record<string, number> = { sm: 256, md: 384, lg: 576, full: Number.POSITIVE_INFINITY };

/**
 * Zoom that shows the whole diagram inside the frame. Never zooms in past 100%
 * (a small diagram should stay legible, not be blown up), and returns 1 when
 * either box is unknown so a missing measurement cannot collapse the diagram.
 */
export function fitZoom(container: Size, content: Size, padding = 12): number {
  if (container.width <= 0 || container.height <= 0 || content.width <= 0 || content.height <= 0) return 1;
  const available = {
    width: Math.max(1, container.width - padding * 2),
    height: Math.max(1, container.height - padding * 2),
  };
  const scale = Math.min(available.width / content.width, available.height / content.height);
  return clampZoom(Math.min(1, scale));
}

/** Scaled box size, so the scroll container knows how much to scroll. */
export function scaledBox(content: Size, zoom: number): Size {
  return { width: Math.round(content.width * zoom), height: Math.round(content.height * zoom) };
}

/** Does the diagram fit at 100% inside the frame? (decides whether to auto-fit on first paint) */
export function overflows(container: Size, content: Size): boolean {
  if (container.width <= 0 || container.height <= 0) return false;
  return content.width > container.width || content.height > container.height;
}

