"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { cn } from "@/lib/utils"
import { lineCells, type Cell, type Pixel } from "@/lib/substrate/pixel"

// ── Types ──

type PixelGridPhase = "start" | "move" | "end"

type PixelGridStroke = {
	/** Cells to paint in this event. A move joins the previous cell to the new one, so fast drags leave no gaps */
	cells: Cell[]
	phase: PixelGridPhase
}

type PixelGridProps = {
	/** Cells across */
	width: number
	/** Cells down */
	height: number
	/** Row-major colours, `width * height` long; `null` is transparent */
	pixels: Pixel[]
	/** On-screen size of one cell in CSS pixels; this is the zoom */
	cellSize?: number
	/** Draw lines between cells once they are big enough to read (8px and up) */
	showGrid?: boolean
	/** Called as a stroke starts, moves and ends. Push an undo snapshot on "start" */
	onStroke?: (stroke: PixelGridStroke) => void
	/** The cell under the pointer or keyboard cursor, or null when it leaves */
	onHover?: (cell: Cell | null) => void
	disabled?: boolean
}

// Lines and checks are only legible from this cell size up
const MIN_GRID_CELL = 8
const CHECK = 4

function cssColour(el: Element, name: string, fallback: string): string {
	const styles = getComputedStyle(el)
	return styles.getPropertyValue(name).trim() || styles.getPropertyValue(fallback).trim() || "#888"
}

// ── PixelGrid ──

function PixelGrid({
	width,
	height,
	pixels,
	cellSize = 16,
	showGrid = true,
	onStroke,
	onHover,
	disabled,
	className,
	"aria-label": ariaLabel,
	...props
}: PixelGridProps & Omit<React.ComponentProps<"div">, "onChange">) {
	const canvasRef = useRef<HTMLCanvasElement>(null)
	const lastCell = useRef<Cell | null>(null)
	const [cursor, setCursor] = useState<Cell | null>(null)

	const cssWidth = width * cellSize
	const cssHeight = height * cellSize

	// Redraw whenever the image, zoom, cursor or theme changes. The image is
	// small, so a full repaint is cheaper than tracking dirty cells.
	const draw = useCallback(() => {
		const canvas = canvasRef.current
		const ctx = canvas?.getContext("2d")
		if (!canvas || !ctx) return
		const ratio = window.devicePixelRatio || 1
		if (canvas.width !== Math.round(cssWidth * ratio)) canvas.width = Math.round(cssWidth * ratio)
		if (canvas.height !== Math.round(cssHeight * ratio)) canvas.height = Math.round(cssHeight * ratio)
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0)

		const base = cssColour(canvas, "--pixel-grid-background", "--background")
		const check = cssColour(canvas, "--pixel-grid-check", "--muted")
		const line = cssColour(canvas, "--pixel-grid-line", "--border")
		const ring = cssColour(canvas, "--pixel-grid-cursor", "--foreground")

		// Transparent cells show a checkerboard, as in every image editor
		ctx.fillStyle = base
		ctx.fillRect(0, 0, cssWidth, cssHeight)
		const checkSize = Math.max(CHECK, cellSize / 2)
		ctx.fillStyle = check
		for (let y = 0; y < cssHeight; y += checkSize) {
			for (let x = (Math.round(y / checkSize) % 2) * checkSize; x < cssWidth; x += checkSize * 2) {
				ctx.fillRect(x, y, checkSize, checkSize)
			}
		}

		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const pixel = pixels[y * width + x]
				if (!pixel) continue
				ctx.fillStyle = pixel
				ctx.fillRect(x * cellSize, y * cellSize, cellSize, cellSize)
			}
		}

		if (showGrid && cellSize >= MIN_GRID_CELL) {
			ctx.strokeStyle = line
			ctx.lineWidth = 1 / ratio
			ctx.beginPath()
			for (let x = 1; x < width; x++) {
				ctx.moveTo(x * cellSize, 0)
				ctx.lineTo(x * cellSize, cssHeight)
			}
			for (let y = 1; y < height; y++) {
				ctx.moveTo(0, y * cellSize)
				ctx.lineTo(cssWidth, y * cellSize)
			}
			ctx.stroke()
		}

		if (cursor) {
			ctx.strokeStyle = ring
			ctx.lineWidth = 2
			ctx.strokeRect(cursor.x * cellSize + 1, cursor.y * cellSize + 1, cellSize - 2, cellSize - 2)
		}
	}, [pixels, width, height, cellSize, cssWidth, cssHeight, showGrid, cursor])

	useEffect(() => {
		draw()
	}, [draw])

	// Colours come from CSS variables, so repaint when the theme flips
	useEffect(() => {
		const observer = new MutationObserver(() => draw())
		observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "style"] })
		return () => observer.disconnect()
	}, [draw])

	const moveCursor = (cell: Cell | null) => {
		setCursor(cell)
		onHover?.(cell)
	}

	const cellFromPointer = (event: React.PointerEvent): Cell | null => {
		const rect = event.currentTarget.getBoundingClientRect()
		const x = Math.floor(((event.clientX - rect.left) / rect.width) * width)
		const y = Math.floor(((event.clientY - rect.top) / rect.height) * height)
		return x >= 0 && y >= 0 && x < width && y < height ? { x, y } : null
	}

	const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
		if (disabled || event.button !== 0) return
		const cell = cellFromPointer(event)
		if (!cell) return
		event.currentTarget.setPointerCapture(event.pointerId)
		lastCell.current = cell
		moveCursor(cell)
		onStroke?.({ cells: [cell], phase: "start" })
	}

	const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
		const cell = cellFromPointer(event)
		if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
			if (cell?.x !== cursor?.x || cell?.y !== cursor?.y) moveCursor(cell)
			return
		}
		const previous = lastCell.current
		if (!cell || !previous || (cell.x === previous.x && cell.y === previous.y)) return
		lastCell.current = cell
		moveCursor(cell)
		onStroke?.({ cells: lineCells(previous, cell).slice(1), phase: "move" })
	}

	const endStroke = (event: React.PointerEvent<HTMLCanvasElement>) => {
		if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
		event.currentTarget.releasePointerCapture(event.pointerId)
		lastCell.current = null
		onStroke?.({ cells: [], phase: "end" })
	}

	// Arrow keys move a cursor; Space or Enter paints the cell under it
	const handleKeyDown = (event: React.KeyboardEvent<HTMLCanvasElement>) => {
		if (disabled) return
		const from = cursor ?? { x: 0, y: 0 }
		const step = event.shiftKey ? 4 : 1
		const moves: Record<string, Cell> = {
			ArrowLeft: { x: Math.max(0, from.x - step), y: from.y },
			ArrowRight: { x: Math.min(width - 1, from.x + step), y: from.y },
			ArrowUp: { x: from.x, y: Math.max(0, from.y - step) },
			ArrowDown: { x: from.x, y: Math.min(height - 1, from.y + step) },
		}
		if (moves[event.key]) {
			event.preventDefault()
			moveCursor(moves[event.key])
			return
		}
		if (event.key === " " || event.key === "Enter") {
			event.preventDefault()
			onStroke?.({ cells: [from], phase: "start" })
			onStroke?.({ cells: [], phase: "end" })
			if (!cursor) moveCursor(from)
		}
	}

	return (
		<div
			data-slot="pixel-grid"
			className={cn("inline-block rounded-sm ring-1 ring-foreground/10", className)}
			{...props}
		>
			<canvas
				ref={canvasRef}
				tabIndex={disabled ? -1 : 0}
				aria-label={ariaLabel ?? `Pixel grid, ${width} by ${height}`}
				aria-disabled={disabled || undefined}
				className="block cursor-crosshair touch-none rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
				style={{ width: cssWidth, height: cssHeight, imageRendering: "pixelated" }}
				onPointerDown={handlePointerDown}
				onPointerMove={handlePointerMove}
				onPointerUp={endStroke}
				onPointerCancel={endStroke}
				onPointerLeave={(event) => {
					if (!event.currentTarget.hasPointerCapture(event.pointerId)) moveCursor(null)
				}}
				onKeyDown={handleKeyDown}
				onBlur={() => {
					if (!lastCell.current) moveCursor(null)
				}}
			/>
		</div>
	)
}

export { PixelGrid, type PixelGridProps, type PixelGridStroke, type PixelGridPhase }
