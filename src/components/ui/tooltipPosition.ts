/**
 * Returns the x translation needed to keep a centered, `width`-wide tooltip
 * inside the viewport. Pure so the clamping maths can be tested without a DOM.
 */
export function clampTooltipOffset(
  left: number,
  right: number,
  viewportWidth: number,
  padding = 8,
): number {
  if (left < padding) return padding - left;
  if (right > viewportWidth - padding) return viewportWidth - padding - right;
  return 0;
}
