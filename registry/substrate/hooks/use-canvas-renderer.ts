"use client"

import { useEffect, useRef, useCallback } from "react"
import { useDocumentStore } from "@/stores/substrate/document-store"
import { useToolStore } from "@/stores/substrate/tool-store"
import {
	renderGrid,
	renderElement,
	renderSelectionBox,
	renderResizeHandles,
	renderRotateHandle,
	renderCreationPreview,
	renderMarquee,
	renderSnapLines,
	renderReadout,
} from "@/components/substrate/renderer"
import { worldToScreen, selectionBounds } from "@/lib/substrate/math"
import { leavesOf, selectionUnits } from "@/lib/substrate/groups"
import type { SnapLine } from "@/lib/substrate/snap"
import type { Point, Bounds } from "@/lib/substrate/types"

/** What the interaction hook shares with the renderer during a drag */
export interface DragState {
	isDragging: boolean
	dragStart: Point | null
	dragCurrent: Point | null
	dragType: "create" | "marquee" | null
	/** Guides for the current move or resize, in world space */
	snapLines: SnapLine[]
	/** A label that follows the pointer during a drag, such as the angle while rotating. Screen space */
	readout: { text: string; at: Point } | null
	/** While several elements are rotated together, the box around them as it turns. World space */
	selectionFrame: { bounds: Bounds; rotation: number } | null
}

export function useCanvasRenderer(
	canvasRef: React.RefObject<HTMLCanvasElement | null>,
	containerRef: React.RefObject<HTMLDivElement | null>,
) {
	const elements = useDocumentStore((s) => s.elements)
	const elementOrder = useDocumentStore((s) => s.elementOrder)
	const camera = useDocumentStore((s) => s.camera)
	const showGrid = useDocumentStore((s) => s.showGrid)
	const selectedIds = useDocumentStore((s) => s.selectedIds)
	const groups = useDocumentStore((s) => s.groups)
	const editingTextId = useDocumentStore((s) => s.editingTextId)
	const activeTool = useToolStore((s) => s.activeTool)
	const dirtyRef = useRef(true)
	const dragStateRef = useRef<DragState>({
		isDragging: false,
		dragStart: null,
		dragCurrent: null,
		dragType: null,
		snapLines: [],
		readout: null,
		selectionFrame: null,
	})

	const markDirty = useCallback(() => {
		dirtyRef.current = true
	}, [])

	// Mark dirty when state changes
	useEffect(() => {
		dirtyRef.current = true
	}, [elements, elementOrder, camera, showGrid, selectedIds, groups, editingTextId])

	// Handle resize
	useEffect(() => {
		const canvas = canvasRef.current
		const container = containerRef.current
		if (!canvas || !container) return

		const observer = new ResizeObserver(() => {
			const dpr = window.devicePixelRatio || 1
			const rect = container.getBoundingClientRect()
			canvas.width = rect.width * dpr
			canvas.height = rect.height * dpr
			canvas.style.width = `${rect.width}px`
			canvas.style.height = `${rect.height}px`
			dirtyRef.current = true
		})

		observer.observe(container)
		return () => observer.disconnect()
	}, [canvasRef, containerRef])

	// Canvas colours come from CSS variables, so repaint when the theme changes
	useEffect(() => {
		const repaint = () => {
			dirtyRef.current = true
		}
		const observer = new MutationObserver(repaint)
		observer.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ["class", "style", "data-theme"],
		})
		const media = window.matchMedia("(prefers-color-scheme: dark)")
		media.addEventListener("change", repaint)
		return () => {
			observer.disconnect()
			media.removeEventListener("change", repaint)
		}
	}, [])

	// Render loop
	useEffect(() => {
		let rafId: number

		function render() {
			rafId = requestAnimationFrame(render)

			if (!dirtyRef.current) return
			dirtyRef.current = false

			const canvas = canvasRef.current
			if (!canvas) return
			const ctx = canvas.getContext("2d")
			if (!ctx) return

			const dpr = window.devicePixelRatio || 1
			const width = canvas.width / dpr
			const height = canvas.height / dpr

			// Clear
			ctx.save()
			ctx.scale(dpr, dpr)
			ctx.clearRect(0, 0, width, height)
			ctx.fillStyle = getComputedStyle(canvas).getPropertyValue("--canvas").trim() || "oklch(0.97 0 0)"
			ctx.fillRect(0, 0, width, height)

			// Camera transform
			ctx.save()
			ctx.translate(camera.x, camera.y)
			ctx.scale(camera.zoom, camera.zoom)

			// Grid
			if (showGrid) {
				const canvasFg = getComputedStyle(canvas).getPropertyValue("--canvas-foreground").trim() || undefined
				renderGrid(ctx, camera, width, height, canvasFg)
			}

			// Elements
			for (const id of elementOrder) {
				const el = elements[id]
				// Text being edited is shown by the editor's textarea instead
				if (el && id !== editingTextId) renderElement(ctx, el)
			}

			// Creation preview (in world space)
			const drag = dragStateRef.current
			if (
				drag.isDragging &&
				drag.dragStart &&
				drag.dragCurrent &&
				drag.dragType === "create"
			) {
				renderCreationPreview(ctx, activeTool, drag.dragStart, drag.dragCurrent)
			}

			renderSnapLines(ctx, drag.snapLines, camera.zoom)

			ctx.restore() // Back to screen space

			// Selection UI (screen space)
			const toScreenBounds = (b: Bounds): Bounds => {
				const topLeft = worldToScreen({ x: b.x, y: b.y }, camera)
				return { x: topLeft.x, y: topLeft.y, width: b.width * camera.zoom, height: b.height * camera.zoom }
			}
			const selected = [...selectedIds].map((id) => elements[id]).filter((el) => el !== undefined)
			// Outline each unit of the selection: an element in its own box, a group in the box around it.
			// A selection that is one group is outlined by the shared box alone.
			const units = selectionUnits(selected.map((el) => el.id), groups)
			if (units.length > 1 || !groups[units[0]]) {
				for (const unit of units) {
					const el = elements[unit]
					if (el) {
						renderSelectionBox(ctx, toScreenBounds(el), camera.zoom, el.rotation)
						continue
					}
					const box = selectionBounds(leavesOf(unit, groups).map((id) => elements[id]).filter((m) => m !== undefined))
					if (box) renderSelectionBox(ctx, toScreenBounds(box), camera.zoom, 0)
				}
			}
			if (selected.length === 1 && selected[0].id !== editingTextId) {
				const el = selected[0]
				renderResizeHandles(ctx, toScreenBounds(el), camera.zoom, el.rotation)
				renderRotateHandle(ctx, toScreenBounds(el), camera.zoom, el.rotation)
			} else if (selected.length > 1) {
				// Several elements share one box, which turns with them during a rotate
				const frame = drag.selectionFrame ?? { bounds: selectionBounds(selected), rotation: 0 }
				if (frame.bounds) {
					const screen = toScreenBounds(frame.bounds)
					renderSelectionBox(ctx, screen, camera.zoom, frame.rotation)
					renderResizeHandles(ctx, screen, camera.zoom, frame.rotation)
					renderRotateHandle(ctx, screen, camera.zoom, frame.rotation)
				}
			}

			// Marquee selection (screen space)
			if (
				drag.isDragging &&
				drag.dragStart &&
				drag.dragCurrent &&
				drag.dragType === "marquee"
			) {
				const screenStart = worldToScreen(drag.dragStart, camera)
				const screenEnd = worldToScreen(drag.dragCurrent, camera)
				const marqueeBounds: Bounds = {
					x: Math.min(screenStart.x, screenEnd.x),
					y: Math.min(screenStart.y, screenEnd.y),
					width: Math.abs(screenEnd.x - screenStart.x),
					height: Math.abs(screenEnd.y - screenStart.y),
				}
				renderMarquee(ctx, marqueeBounds)
			}

			if (drag.readout) renderReadout(ctx, drag.readout.text, drag.readout.at, width, height)

			ctx.restore() // dpr scale
		}

		rafId = requestAnimationFrame(render)
		return () => cancelAnimationFrame(rafId)
	}, [
		canvasRef,
		elements,
		elementOrder,
		camera,
		showGrid,
		selectedIds,
		groups,
		editingTextId,
		activeTool,
	])

	return { markDirty, dragStateRef }
}
