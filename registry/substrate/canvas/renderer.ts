import type {
	DesignElement,
	RectangleElement,
	EllipseElement,
	TextElement,
	LineElement,
	FrameElement,
	Camera,
	Bounds,
	Point,
	ToolType,
} from "@/lib/substrate/types"
import { HANDLES, HANDLE_SIZE, handleLocalPosition } from "@/lib/substrate/math"
import type { SnapLine } from "@/lib/substrate/snap"
import { textFont, textLines } from "@/lib/substrate/text"

// ── Grid ──

/** Spacing of the grid dots, which snapping also uses, in world units */
export const GRID_SIZE = 20

export function renderGrid(
	ctx: CanvasRenderingContext2D,
	camera: Camera,
	width: number,
	height: number,
	color?: string,
) {
	const gridSize = GRID_SIZE
	const dotSize = 1

	const startX = Math.floor(-camera.x / camera.zoom / gridSize) * gridSize
	const startY = Math.floor(-camera.y / camera.zoom / gridSize) * gridSize
	const endX =
		startX + Math.ceil(width / camera.zoom / gridSize) * gridSize + gridSize
	const endY =
		startY + Math.ceil(height / camera.zoom / gridSize) * gridSize + gridSize

	ctx.fillStyle = color || "oklch(0.75 0 0)"

	for (let x = startX; x <= endX; x += gridSize) {
		for (let y = startY; y <= endY; y += gridSize) {
			ctx.beginPath()
			ctx.arc(x, y, dotSize / camera.zoom, 0, Math.PI * 2)
			ctx.fill()
		}
	}
}

// ── Element Rendering ──

function applyElementTransform(
	ctx: CanvasRenderingContext2D,
	el: DesignElement,
) {
	if (el.rotation !== 0) {
		const cx = el.x + el.width / 2
		const cy = el.y + el.height / 2
		ctx.translate(cx, cy)
		ctx.rotate((el.rotation * Math.PI) / 180)
		ctx.translate(-cx, -cy)
	}
	if (el.opacity < 1) {
		ctx.globalAlpha = el.opacity
	}
}

function applyFill(ctx: CanvasRenderingContext2D, el: DesignElement) {
	if (el.fill) {
		ctx.fillStyle = el.fill.color
		ctx.globalAlpha = el.opacity * el.fill.opacity
	}
}

function applyStroke(ctx: CanvasRenderingContext2D, el: DesignElement) {
	if (el.stroke) {
		ctx.strokeStyle = el.stroke.color
		ctx.lineWidth = el.stroke.width
		ctx.globalAlpha = el.opacity * el.stroke.opacity
	}
}

function renderRectangle(ctx: CanvasRenderingContext2D, el: RectangleElement) {
	const r = Math.min(el.cornerRadius, el.width / 2, el.height / 2)

	if (r > 0) {
		ctx.beginPath()
		ctx.roundRect(el.x, el.y, el.width, el.height, r)
		if (el.fill) {
			applyFill(ctx, el)
			ctx.fill()
		}
		if (el.stroke) {
			applyStroke(ctx, el)
			ctx.stroke()
		}
	} else {
		if (el.fill) {
			applyFill(ctx, el)
			ctx.fillRect(el.x, el.y, el.width, el.height)
		}
		if (el.stroke) {
			applyStroke(ctx, el)
			ctx.strokeRect(el.x, el.y, el.width, el.height)
		}
	}
}

function renderEllipse(ctx: CanvasRenderingContext2D, el: EllipseElement) {
	const cx = el.x + el.width / 2
	const cy = el.y + el.height / 2
	ctx.beginPath()
	ctx.ellipse(cx, cy, el.width / 2, el.height / 2, 0, 0, Math.PI * 2)
	if (el.fill) {
		applyFill(ctx, el)
		ctx.fill()
	}
	if (el.stroke) {
		applyStroke(ctx, el)
		ctx.stroke()
	}
}

function renderText(ctx: CanvasRenderingContext2D, el: TextElement) {
	const { textStyle } = el
	ctx.font = textFont(textStyle)
	ctx.textAlign = textStyle.textAlign
	ctx.textBaseline = "top"

	if (el.fill) {
		applyFill(ctx, el)
	} else {
		ctx.fillStyle = "oklch(0.6 0 0)"
	}

	const lineHeight = textStyle.fontSize * textStyle.lineHeight
	const lines = textLines(el, textStyle.content, (text) => ctx.measureText(text).width)

	let textX = el.x
	if (textStyle.textAlign === "center") textX = el.x + el.width / 2
	else if (textStyle.textAlign === "right") textX = el.x + el.width

	for (let i = 0; i < lines.length; i++) {
		ctx.fillText(lines[i], textX, el.y + i * lineHeight)
	}
}

function renderLine(ctx: CanvasRenderingContext2D, el: LineElement) {
	ctx.beginPath()
	ctx.moveTo(el.x, el.y)
	ctx.lineTo(el.x + el.width, el.y + el.height)

	if (el.stroke) {
		applyStroke(ctx, el)
	} else {
		ctx.strokeStyle = "oklch(0.6 0 0)"
		ctx.lineWidth = 2
	}
	ctx.stroke()
}

function renderFrame(ctx: CanvasRenderingContext2D, el: FrameElement, label: boolean) {
	const r = Math.min(el.cornerRadius, el.width / 2, el.height / 2)

	if (label) {
		ctx.font = "11px sans-serif"
		ctx.fillStyle = "oklch(0.556 0 0)"
		ctx.textAlign = "left"
		ctx.textBaseline = "bottom"
		ctx.fillText(el.name, el.x, el.y - 4)
	}

	// Frame body
	if (r > 0) {
		ctx.beginPath()
		ctx.roundRect(el.x, el.y, el.width, el.height, r)
		if (el.fill) {
			applyFill(ctx, el)
			ctx.fill()
		}
		if (el.stroke) {
			applyStroke(ctx, el)
			ctx.stroke()
		}
	} else {
		if (el.fill) {
			applyFill(ctx, el)
			ctx.fillRect(el.x, el.y, el.width, el.height)
		}
		if (el.stroke) {
			applyStroke(ctx, el)
			ctx.strokeRect(el.x, el.y, el.width, el.height)
		}
	}
}

export interface RenderElementOptions {
	/** Draw a frame's name above it. Exports leave it out. Default true */
	frameLabels?: boolean
}

export function renderElement(
	ctx: CanvasRenderingContext2D,
	el: DesignElement,
	{ frameLabels = true }: RenderElementOptions = {},
) {
	if (!el.visible) return

	ctx.save()
	applyElementTransform(ctx, el)

	switch (el.type) {
		case "rectangle":
			renderRectangle(ctx, el)
			break
		case "ellipse":
			renderEllipse(ctx, el)
			break
		case "text":
			renderText(ctx, el)
			break
		case "line":
			renderLine(ctx, el)
			break
		case "frame":
			renderFrame(ctx, el, frameLabels)
			break
	}

	ctx.restore()
}

// ── Selection UI (drawn in screen space) ──
//
// `bounds` is the element's box in screen space. The selection box and its
// handles turn with the element, so they are drawn in a context rotated about
// the box centre.

const SELECTION_COLOUR = "oklch(0.6 0.2 250)"

function withRotation(
	ctx: CanvasRenderingContext2D,
	bounds: Bounds,
	rotation: number,
	draw: () => void,
) {
	ctx.save()
	ctx.translate(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
	ctx.rotate((rotation * Math.PI) / 180)
	// From here on, (0, 0) is the centre of the box
	draw()
	ctx.restore()
}

export function renderSelectionBox(
	ctx: CanvasRenderingContext2D,
	bounds: Bounds,
	_zoom: number,
	rotation = 0,
) {
	withRotation(ctx, bounds, rotation, () => {
		ctx.strokeStyle = SELECTION_COLOUR
		ctx.lineWidth = 1.5
		ctx.setLineDash([])
		ctx.strokeRect(-bounds.width / 2, -bounds.height / 2, bounds.width, bounds.height)
	})
}

export function renderResizeHandles(
	ctx: CanvasRenderingContext2D,
	bounds: Bounds,
	_zoom: number,
	rotation = 0,
) {
	const half = HANDLE_SIZE / 2
	const centred: Bounds = {
		x: -bounds.width / 2,
		y: -bounds.height / 2,
		width: bounds.width,
		height: bounds.height,
	}

	withRotation(ctx, bounds, rotation, () => {
		ctx.fillStyle = "white"
		ctx.strokeStyle = SELECTION_COLOUR
		ctx.lineWidth = 1.5
		ctx.setLineDash([])

		for (const handle of HANDLES) {
			const pos = handleLocalPosition(handle, centred)
			ctx.fillRect(pos.x - half, pos.y - half, HANDLE_SIZE, HANDLE_SIZE)
			ctx.strokeRect(pos.x - half, pos.y - half, HANDLE_SIZE, HANDLE_SIZE)
		}
	})
}

/** The round handle that floats above the selection and turns it when dragged */
export function renderRotateHandle(
	ctx: CanvasRenderingContext2D,
	bounds: Bounds,
	_zoom: number,
	rotation = 0,
) {
	const centred: Bounds = {
		x: -bounds.width / 2,
		y: -bounds.height / 2,
		width: bounds.width,
		height: bounds.height,
	}

	withRotation(ctx, bounds, rotation, () => {
		const top = handleLocalPosition("n", centred)
		const handle = handleLocalPosition("rotate", centred)

		ctx.strokeStyle = SELECTION_COLOUR
		ctx.lineWidth = 1.5
		ctx.setLineDash([])
		ctx.beginPath()
		ctx.moveTo(top.x, top.y)
		ctx.lineTo(handle.x, handle.y)
		ctx.stroke()

		ctx.fillStyle = "white"
		ctx.beginPath()
		ctx.arc(handle.x, handle.y, HANDLE_SIZE / 2 + 1, 0, Math.PI * 2)
		ctx.fill()
		ctx.stroke()
	})
}

// ── Snap guides (drawn in world space) ──

const SNAP_COLOUR = "oklch(0.63 0.24 15)"

/** The lines showing what a moving or resizing element lined up with */
export function renderSnapLines(ctx: CanvasRenderingContext2D, lines: SnapLine[], zoom: number) {
	if (lines.length === 0) return
	ctx.save()
	ctx.strokeStyle = SNAP_COLOUR
	// One screen pixel at any zoom
	ctx.lineWidth = 1 / zoom
	ctx.setLineDash([])
	ctx.beginPath()
	for (const line of lines) {
		if (line.axis === "x") {
			ctx.moveTo(line.value, line.start)
			ctx.lineTo(line.value, line.end)
		} else {
			ctx.moveTo(line.start, line.value)
			ctx.lineTo(line.end, line.value)
		}
	}
	ctx.stroke()
	ctx.restore()
}

// ── Readout (drawn in screen space) ──

/**
 * A small label beside the pointer, such as the angle while rotating. Kept
 * inside the canvas, flipping to the other side of the pointer near an edge.
 */
export function renderReadout(
	ctx: CanvasRenderingContext2D,
	text: string,
	at: Point,
	canvasWidth: number,
	canvasHeight: number,
) {
	const offset = 16
	const padX = 6
	const height = 20
	ctx.save()
	ctx.font = "500 11px system-ui, sans-serif"
	const width = Math.ceil(ctx.measureText(text).width) + padX * 2
	let x = at.x + offset
	let y = at.y + offset
	if (x + width > canvasWidth) x = at.x - offset - width
	if (y + height > canvasHeight) y = at.y - offset - height
	ctx.fillStyle = "oklch(0.25 0 0 / 0.9)"
	ctx.beginPath()
	ctx.roundRect(x, y, width, height, 4)
	ctx.fill()
	ctx.fillStyle = "white"
	ctx.textAlign = "left"
	ctx.textBaseline = "middle"
	ctx.fillText(text, x + padX, y + height / 2)
	ctx.restore()
}

// ── Creation Preview ──

export function renderCreationPreview(
	ctx: CanvasRenderingContext2D,
	toolType: ToolType,
	start: Point,
	end: Point,
) {
	const x = Math.min(start.x, end.x)
	const y = Math.min(start.y, end.y)
	const w = Math.abs(end.x - start.x)
	const h = Math.abs(end.y - start.y)

	ctx.save()
	ctx.strokeStyle = "oklch(0.6 0.2 250)"
	ctx.lineWidth = 1
	ctx.setLineDash([4, 4])
	ctx.fillStyle = "oklch(0.6 0.2 250 / 0.1)"

	switch (toolType) {
		case "rectangle":
		case "frame":
		case "text":
			ctx.fillRect(x, y, w, h)
			ctx.strokeRect(x, y, w, h)
			break
		case "ellipse": {
			const cx = x + w / 2
			const cy = y + h / 2
			ctx.beginPath()
			ctx.ellipse(cx, cy, w / 2, h / 2, 0, 0, Math.PI * 2)
			ctx.fill()
			ctx.stroke()
			break
		}
		case "line":
			ctx.beginPath()
			ctx.moveTo(start.x, start.y)
			ctx.lineTo(end.x, end.y)
			ctx.stroke()
			break
	}

	ctx.restore()
}

// ── Marquee Selection ──

export function renderMarquee(ctx: CanvasRenderingContext2D, bounds: Bounds) {
	ctx.save()
	ctx.fillStyle = "oklch(0.6 0.2 250 / 0.08)"
	ctx.strokeStyle = "oklch(0.6 0.2 250)"
	ctx.lineWidth = 1
	ctx.setLineDash([4, 4])
	ctx.fillRect(bounds.x, bounds.y, bounds.width, bounds.height)
	ctx.strokeRect(bounds.x, bounds.y, bounds.width, bounds.height)
	ctx.restore()
}
