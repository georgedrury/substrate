import type { Point, Bounds, Camera, Handle, HandlePosition } from "@/lib/substrate/types"

export function rotatePoint(point: Point, center: Point, angleDeg: number): Point {
  const rad = (angleDeg * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const dx = point.x - center.x
  const dy = point.y - center.y
  return {
    x: center.x + dx * cos - dy * sin,
    y: center.y + dx * sin + dy * cos,
  }
}

export function boundsCenter(bounds: Bounds): Point {
  return {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2,
  }
}

export function pointInBounds(point: Point, bounds: Bounds): boolean {
  return (
    point.x >= bounds.x &&
    point.x <= bounds.x + bounds.width &&
    point.y >= bounds.y &&
    point.y <= bounds.y + bounds.height
  )
}

export function pointInEllipseBounds(point: Point, bounds: Bounds): boolean {
  const cx = bounds.x + bounds.width / 2
  const cy = bounds.y + bounds.height / 2
  const rx = bounds.width / 2
  const ry = bounds.height / 2
  if (rx === 0 || ry === 0) return false
  const dx = (point.x - cx) / rx
  const dy = (point.y - cy) / ry
  return dx * dx + dy * dy <= 1
}

export function boundsOverlap(a: Bounds, b: Bounds): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  )
}

export function normalizeBounds(start: Point, end: Point): Bounds {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  }
}

export function screenToWorld(screenPoint: Point, camera: Camera): Point {
  return {
    x: (screenPoint.x - camera.x) / camera.zoom,
    y: (screenPoint.y - camera.y) / camera.zoom,
  }
}

export function worldToScreen(worldPoint: Point, camera: Camera): Point {
  return {
    x: worldPoint.x * camera.zoom + camera.x,
    y: worldPoint.y * camera.zoom + camera.y,
  }
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

export function distance(a: Point, b: Point): number {
  const dx = a.x - b.x
  const dy = a.y - b.y
  return Math.sqrt(dx * dx + dy * dy)
}

// ── Rotation ──
//
// Angles are in degrees, positive clockwise on screen (y points down), the
// same convention as an element's `rotation` and the canvas `rotate()` call.

/** Angle of the line from `from` to `to`, in degrees */
export function angleBetween(from: Point, to: Point): number {
  return (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI
}

/** Wrap an angle into [-180, 180) so rotations stay small numbers */
export function normalizeAngle(deg: number): number {
  return ((((deg + 180) % 360) + 360) % 360) - 180
}

export function snapAngle(deg: number, step = 15): number {
  return Math.round(deg / step) * step
}

/** An angle for display, as whole degrees from -179° to 180° */
export function formatAngle(deg: number): string {
  const whole = Math.round(normalizeAngle(deg))
  // normalizeAngle wraps 180 to -180, and rounding can leave -0
  const shown = whole === -180 ? 180 : whole === 0 ? 0 : whole
  return `${shown}°`
}

/** The four corners of a bounds rotated about its centre, clockwise from top left */
export function rotatedCorners(bounds: Bounds, rotation: number): Point[] {
  const center = boundsCenter(bounds)
  return [
    { x: bounds.x, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
    { x: bounds.x, y: bounds.y + bounds.height },
  ].map((corner) => (rotation === 0 ? corner : rotatePoint(corner, center, rotation)))
}

/** The axis-aligned box that contains a bounds once it is rotated */
export function rotatedBounds(bounds: Bounds, rotation: number): Bounds {
  if (rotation === 0) return bounds
  const corners = rotatedCorners(bounds, rotation)
  const xs = corners.map((c) => c.x)
  const ys = corners.map((c) => c.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

// ── Selection handles ──

export const HANDLE_SIZE = 8
/** How far the rotate handle floats above the top edge, in screen pixels */
export const ROTATE_HANDLE_OFFSET = 24

export const HANDLES: HandlePosition[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"]

const OPPOSITE: Record<HandlePosition, HandlePosition> = {
  nw: "se",
  n: "s",
  ne: "sw",
  e: "w",
  se: "nw",
  s: "n",
  sw: "ne",
  w: "e",
}

/**
 * Where a handle sits on a bounds, before rotation. The rotate handle floats
 * `rotateOffset` above the top edge: pass screen bounds with the default offset,
 * or world bounds with the offset converted to world units.
 */
export function handleLocalPosition(
  handle: Handle,
  bounds: Bounds,
  rotateOffset = ROTATE_HANDLE_OFFSET,
): Point {
  const { x, y, width, height } = bounds
  switch (handle) {
    case "nw": return { x, y }
    case "n": return { x: x + width / 2, y }
    case "ne": return { x: x + width, y }
    case "e": return { x: x + width, y: y + height / 2 }
    case "se": return { x: x + width, y: y + height }
    case "s": return { x: x + width / 2, y: y + height }
    case "sw": return { x, y: y + height }
    case "w": return { x, y: y + height / 2 }
    case "rotate": return { x: x + width / 2, y: y - rotateOffset }
  }
}

/** Where a handle is once the bounds are rotated about their centre */
export function handlePosition(
  handle: Handle,
  bounds: Bounds,
  rotation = 0,
  rotateOffset = ROTATE_HANDLE_OFFSET,
): Point {
  const local = handleLocalPosition(handle, bounds, rotateOffset)
  return rotation === 0 ? local : rotatePoint(local, boundsCenter(bounds), rotation)
}

/**
 * Resize a bounds by dragging one handle by `delta` (world units). The handle
 * opposite the one being dragged stays where it is, also when the bounds are
 * rotated: the drag is measured along the rotated axes, then the box is moved
 * so the opposite handle is back in place.
 *
 * With `keepAspect` (Shift, usually) the box keeps its proportions: a corner
 * follows whichever side the drag changed more, and an edge handle scales the
 * other side about its middle.
 */
export function resizeBounds(
  start: Bounds,
  handle: HandlePosition,
  delta: Point,
  rotation = 0,
  { keepAspect = false }: { keepAspect?: boolean } = {},
): Bounds {
  const rad = (rotation * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  // The drag, expressed along the element's own axes
  const dx = delta.x * cos + delta.y * sin
  const dy = -delta.x * sin + delta.y * cos

  let { x, y, width, height } = start
  switch (handle) {
    case "nw": x += dx; y += dy; width -= dx; height -= dy; break
    case "n": y += dy; height -= dy; break
    case "ne": y += dy; width += dx; height -= dy; break
    case "e": width += dx; break
    case "se": width += dx; height += dy; break
    case "s": height += dy; break
    case "sw": x += dx; width -= dx; height += dy; break
    case "w": x += dx; width -= dx; break
  }

  // A line has no height (or width), so it has no proportions to keep
  if (keepAspect && start.width > 0 && start.height > 0) {
    const horizontal = handle.includes("e") || handle.includes("w")
    const vertical = handle.includes("n") || handle.includes("s")
    const fx = width / start.width
    const fy = height / start.height
    let factor = horizontal && vertical ? (Math.abs(fx - 1) >= Math.abs(fy - 1) ? fx : fy) : horizontal ? fx : fy
    // Never below 1 unit on either side
    factor = Math.max(factor, 1 / start.width, 1 / start.height)
    width = start.width * factor
    height = start.height * factor
    x = handle.includes("w") ? start.x + start.width - width : horizontal ? start.x : start.x + (start.width - width) / 2
    y = handle.includes("n") ? start.y + start.height - height : vertical ? start.y : start.y + (start.height - height) / 2
  }

  // Never collapse below 1 unit: the dragged edge stops and the far edge stays.
  // Only a dragged left or top edge moves x or y; the others just stop growing.
  // A side that started at 0, like the height of a flat line, may stay at 0.
  const minWidth = Math.min(1, start.width)
  const minHeight = Math.min(1, start.height)
  if (width < minWidth) {
    if (handle.includes("w")) x = start.x + start.width - minWidth
    width = minWidth
  }
  if (height < minHeight) {
    if (handle.includes("n")) y = start.y + start.height - minHeight
    height = minHeight
  }

  const next: Bounds = { x, y, width, height }
  if (rotation === 0) return next

  const anchor = OPPOSITE[handle]
  const anchorBefore = handlePosition(anchor, start, rotation)
  const anchorLocalAfter = handleLocalPosition(anchor, next)
  const centreAfter = boundsCenter(next)
  // From the fixed handle to the new centre, turned into world space
  const ox = centreAfter.x - anchorLocalAfter.x
  const oy = centreAfter.y - anchorLocalAfter.y
  const centre = {
    x: anchorBefore.x + ox * cos - oy * sin,
    y: anchorBefore.y + ox * sin + oy * cos,
  }
  return { x: centre.x - width / 2, y: centre.y - height / 2, width, height }
}

// ── Transforming several elements together ──

/** The axis-aligned box around several boxes, each rotated about its own centre. Null when empty */
export function selectionBounds(items: Array<Bounds & { rotation: number }>): Bounds | null {
  if (items.length === 0) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const item of items) {
    const b = rotatedBounds(item, item.rotation)
    minX = Math.min(minX, b.x)
    minY = Math.min(minY, b.y)
    maxX = Math.max(maxX, b.x + b.width)
    maxY = Math.max(maxY, b.y + b.height)
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/**
 * Where a box goes when the selection around it is resized from `from` to
 * `to`. Its centre keeps its place relative to the selection, and its size
 * stretches along its own axes, so a rotated box stays a rotated box of the
 * same angle. Exact for upright boxes and for proportional resizes.
 */
export function scaleBoxWithin(box: Bounds, rotation: number, from: Bounds, to: Bounds): Bounds {
  const sx = from.width === 0 ? 1 : to.width / from.width
  const sy = from.height === 0 ? 1 : to.height / from.height
  const centre = boundsCenter(box)
  const x = to.x + (centre.x - from.x) * sx
  const y = to.y + (centre.y - from.y) * sy
  const rad = (rotation * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  // How much the box's own x and y axes stretch under the selection's scale
  const width = box.width * Math.hypot(sx * cos, sy * sin)
  const height = box.height * Math.hypot(sx * sin, sy * cos)
  return { x: x - width / 2, y: y - height / 2, width, height }
}

/** Turn a box about `pivot` by `delta` degrees: its centre swings round the pivot and its own rotation grows */
export function rotateBoxAbout(
  box: Bounds,
  rotation: number,
  pivot: Point,
  delta: number,
): { x: number; y: number; rotation: number } {
  const centre = rotatePoint(boundsCenter(box), pivot, delta)
  return {
    x: centre.x - box.width / 2,
    y: centre.y - box.height / 2,
    rotation: normalizeAngle(rotation + delta),
  }
}

/**
 * Change a rotated box's size or position while keeping its rotated frame.
 * `next` is the new box in the old box's own unrotated coordinates (for
 * example, the same top-left corner with a larger width); the result is where
 * it sits in the world once rotated about the old centre. With no rotation
 * this is `next`.
 */
export function placeInRotatedFrame(box: Bounds, rotation: number, next: Bounds): Bounds {
  if (rotation === 0) return next
  const centre = rotatePoint(boundsCenter(next), boundsCenter(box), rotation)
  return { x: centre.x - next.width / 2, y: centre.y - next.height / 2, width: next.width, height: next.height }
}
