/**
 * Grid snapping and smart edge snapping utilities for canvas surfaces.
 *
 * ```ts
 * // Basic grid snap
 * snapToGrid({ x: 37, y: 63 }, 10) // → { x: 40, y: 60 }
 *
 * // Snap with edge awareness
 * snapToGuides({ x: 102, y: 200 }, guides, { threshold: 5 })
 * ```
 */

import type { Point, Bounds } from "@/lib/substrate/types"

// ── Grid snapping ──

type SnapToGridOptions = {
	/** Offset the grid origin */
	origin?: Point
}

/**
 * Snap a point to the nearest grid intersection.
 */
function snapToGrid(point: Point, gridSize: number, options?: SnapToGridOptions): Point {
	const ox = options?.origin?.x ?? 0
	const oy = options?.origin?.y ?? 0
	return {
		x: Math.round((point.x - ox) / gridSize) * gridSize + ox,
		y: Math.round((point.y - oy) / gridSize) * gridSize + oy,
	}
}

/**
 * Snap a single value to the nearest grid line.
 */
function snapValueToGrid(value: number, gridSize: number, origin = 0): number {
	return Math.round((value - origin) / gridSize) * gridSize + origin
}

// ── Guide / edge snapping ──

type Guide = {
	/** Axis this guide sits on */
	axis: "x" | "y"
	/** Position of the guide line */
	value: number
}

type SnapToGuidesOptions = {
	/** Maximum pixel distance for a guide to attract (default: 5) */
	threshold?: number
}

type SnapResult = {
	/** The snapped point */
	point: Point
	/** Which guides were snapped to (empty if none) */
	snappedGuides: Guide[]
}

/**
 * Snap a point to nearby guide lines (smart edges, alignment lines, etc.).
 * Only snaps an axis if a guide is within the threshold.
 */
function snapToGuides(
	point: Point,
	guides: Guide[],
	options?: SnapToGuidesOptions,
): SnapResult {
	const threshold = options?.threshold ?? 5
	let x = point.x
	let y = point.y
	let bestDx = threshold + 1
	let bestDy = threshold + 1
	const snappedGuides: Guide[] = []

	for (const guide of guides) {
		if (guide.axis === "x") {
			const dx = Math.abs(point.x - guide.value)
			if (dx < bestDx) {
				bestDx = dx
				x = guide.value
			}
		} else {
			const dy = Math.abs(point.y - guide.value)
			if (dy < bestDy) {
				bestDy = dy
				y = guide.value
			}
		}
	}

	// Collect all guides that matched the best snap distance
	if (bestDx <= threshold) {
		for (const g of guides) {
			if (g.axis === "x" && Math.abs(point.x - g.value) === bestDx) snappedGuides.push(g)
		}
	} else {
		x = point.x
	}

	if (bestDy <= threshold) {
		for (const g of guides) {
			if (g.axis === "y" && Math.abs(point.y - g.value) === bestDy) snappedGuides.push(g)
		}
	} else {
		y = point.y
	}

	return { point: { x, y }, snappedGuides }
}

/**
 * Generate alignment guides from a set of bounds (edges + centres).
 * Useful for snapping elements to siblings.
 */
function guidesFromBounds(boundsList: Bounds[], exclude?: Bounds): Guide[] {
	const guides: Guide[] = []
	for (const b of boundsList) {
		if (b === exclude) continue
		guides.push(
			{ axis: "x", value: b.x },
			{ axis: "x", value: b.x + b.width / 2 },
			{ axis: "x", value: b.x + b.width },
			{ axis: "y", value: b.y },
			{ axis: "y", value: b.y + b.height / 2 },
			{ axis: "y", value: b.y + b.height },
		)
	}
	return guides
}

// ── Snapping a moving box ──

type BoxEdge = "start" | "center" | "end"

/** A guide line to draw while snapping, in the same space as the bounds */
type SnapLine = {
	axis: "x" | "y"
	/** Where the line sits on its axis */
	value: number
	/** Extent along the other axis, covering the moving box and what it lines up with */
	start: number
	end: number
}

type SnapBoundsOptions = {
	/** Largest distance that snaps to another element, in the bounds' units */
	threshold: number
	/** When set, positions with no element nearby snap to this grid */
	gridSize?: number
	/** Which edges of the moving box can snap. Default: all three on both axes */
	edges?: { x: BoxEdge[]; y: BoxEdge[] }
}

type BoundsSnap = {
	/** How far to move the box to snap it */
	dx: number
	dy: number
	/** Lines to draw for element snaps (grid snaps draw none) */
	lines: SnapLine[]
}

const ALL_EDGES: BoxEdge[] = ["start", "center", "end"]
// Floating point from rotated bounds and zoom shouldn't stop a match
const MATCH_EPSILON = 0.5

function edgeValue(bounds: Bounds, axis: "x" | "y", edge: BoxEdge): number {
	const start = axis === "x" ? bounds.x : bounds.y
	const size = axis === "x" ? bounds.width : bounds.height
	return edge === "start" ? start : edge === "center" ? start + size / 2 : start + size
}

function snapAxis(
	moving: Bounds,
	targets: Bounds[],
	axis: "x" | "y",
	edges: BoxEdge[],
	threshold: number,
	gridSize?: number,
): { offset: number; toElement: boolean } {
	if (edges.length === 0) return { offset: 0, toElement: false }
	const positions = edges.map((edge) => edgeValue(moving, axis, edge))

	let best: number | null = null
	for (const target of targets) {
		for (const edge of ALL_EDGES) {
			const value = edgeValue(target, axis, edge)
			for (const position of positions) {
				const offset = value - position
				if (Math.abs(offset) <= threshold && (best === null || Math.abs(offset) < Math.abs(best))) {
					best = offset
				}
			}
		}
	}
	if (best !== null) return { offset: best, toElement: true }

	// With the grid on, the first snappable edge always lands on a grid line
	if (gridSize) {
		const position = positions[0]
		return { offset: Math.round(position / gridSize) * gridSize - position, toElement: false }
	}
	return { offset: 0, toElement: false }
}

function linesFor(moved: Bounds, targets: Bounds[], axis: "x" | "y", edges: BoxEdge[]): SnapLine[] {
	const cross = axis === "x" ? "y" : "x"
	const lines = new Map<number, SnapLine>()
	for (const edge of edges) {
		const value = edgeValue(moved, axis, edge)
		for (const target of targets) {
			const lined = ALL_EDGES.some((targetEdge) => Math.abs(edgeValue(target, axis, targetEdge) - value) <= MATCH_EPSILON)
			if (!lined) continue
			const key = Math.round(value * 100) / 100
			const span = [
				edgeValue(moved, cross, "start"),
				edgeValue(moved, cross, "end"),
				edgeValue(target, cross, "start"),
				edgeValue(target, cross, "end"),
			]
			const existing = lines.get(key)
			lines.set(key, {
				axis,
				value,
				start: Math.min(existing?.start ?? Infinity, ...span),
				end: Math.max(existing?.end ?? -Infinity, ...span),
			})
		}
	}
	return [...lines.values()]
}

/**
 * Snap a moving box to other elements' edges and centres, or to the grid when
 * nothing is close. Each axis snaps on its own. Returns the offset to apply and
 * the guide lines to show.
 *
 * ```ts
 * const snap = snapBounds(dragged, others, { threshold: 6 / zoom, gridSize: showGrid ? 20 : undefined })
 * move(dragged.x + snap.dx, dragged.y + snap.dy)
 * ```
 */
function snapBounds(moving: Bounds, targets: Bounds[], options: SnapBoundsOptions): BoundsSnap {
	const edges = options.edges ?? { x: ALL_EDGES, y: ALL_EDGES }
	const x = snapAxis(moving, targets, "x", edges.x, options.threshold, options.gridSize)
	const y = snapAxis(moving, targets, "y", edges.y, options.threshold, options.gridSize)
	const moved: Bounds = { ...moving, x: moving.x + x.offset, y: moving.y + y.offset }
	return {
		dx: x.offset,
		dy: y.offset,
		lines: [
			...(x.toElement ? linesFor(moved, targets, "x", edges.x) : []),
			...(y.toElement ? linesFor(moved, targets, "y", edges.y) : []),
		],
	}
}

export {
	snapToGrid,
	snapValueToGrid,
	snapToGuides,
	guidesFromBounds,
	snapBounds,
	type Guide,
	type BoxEdge,
	type SnapLine,
	type SnapBoundsOptions,
	type BoundsSnap,
	type SnapToGridOptions,
	type SnapToGuidesOptions,
	type SnapResult,
}
