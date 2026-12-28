// Pure helpers for rectangles. Screen rectangles are in DIP (logical pixels).

export function normalizeRect(rect, bounds) {
  const x1 = Math.max(0, Math.min(rect.x, rect.x + rect.width))
  const y1 = Math.max(0, Math.min(rect.y, rect.y + rect.height))
  const x2 = Math.min(bounds.width, Math.max(rect.x, rect.x + rect.width))
  const y2 = Math.min(bounds.height, Math.max(rect.y, rect.y + rect.height))
  return {
    x: Math.round(x1),
    y: Math.round(y1),
    width: Math.max(0, Math.round(x2) - Math.round(x1)),
    height: Math.max(0, Math.round(y2) - Math.round(y1)),
  }
}

const BAR_GAP = 14

/** Where the control bar goes so that it is outside the recorded area, or null if there is no room. */
export function barPositionOutside(region, bar, workArea) {
  const x = Math.round(
    Math.min(
      Math.max(region.x + region.width / 2 - bar.width / 2, workArea.x),
      workArea.x + workArea.width - bar.width,
    ),
  )
  const below = region.y + region.height + BAR_GAP
  if (below + bar.height <= workArea.y + workArea.height) return { x, y: Math.round(below) }
  const above = region.y - BAR_GAP - bar.height
  if (above >= workArea.y) return { x, y: Math.round(above) }
  return null
}

export const DEFAULT_WEBCAM = { x: 0.78, y: 0.68, w: 0.2 }

export function webcamHeightRatio(shape) {
  return shape === 'circle' ? 1 : 3 / 4
}

/**
 * Webcam layout relative to the recorded region: x and w are fractions of its
 * width, y is a fraction of its height. Falls back to the bottom right corner.
 */
export function webcamLayout(bubble, region) {
  if (!bubble || !region) return { ...DEFAULT_WEBCAM }
  const cx = bubble.x + bubble.width / 2
  const cy = bubble.y + bubble.height / 2
  const inside =
    cx >= region.x && cx <= region.x + region.width && cy >= region.y && cy <= region.y + region.height
  if (!inside) return { ...DEFAULT_WEBCAM }
  return {
    x: (bubble.x - region.x) / region.width,
    y: (bubble.y - region.y) / region.height,
    w: Math.min(bubble.width / region.width, 1),
  }
}

const even = (n) => Math.max(2, Math.round(n / 2) * 2)

/** Webcam rectangle in output pixels, kept fully inside the video. */
export function webcamPixels(layout, shape, video) {
  const ratio = webcamHeightRatio(shape)
  const width = even(Math.min(layout.w * video.width, video.width, video.height / ratio))
  const height = even(width * ratio)
  const clamp = (v, max) => Math.round(Math.min(Math.max(v, 0), Math.max(0, max)))
  return {
    width,
    height,
    x: clamp(layout.x * video.width, video.width - width),
    y: clamp(layout.y * video.height, video.height - height),
  }
}
