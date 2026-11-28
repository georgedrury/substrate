/**
 * Export design elements to SVG or PNG.
 *
 * ```ts
 * const svg = elementsToSvg(elements)                  // a standalone SVG file as a string
 * const png = await elementsToPng(elements, { scale: 2 }) // a Blob, drawn by the canvas renderer
 * downloadFile(png, "board.png")
 * ```
 *
 * Both crop to the elements, including rotation and stroke width, and leave
 * out editor chrome such as frame labels and selection. Pass elements back to
 * front, as in `elementOrder`; hidden elements are skipped.
 */

import type { Bounds, DesignElement, TextElement } from "@/lib/substrate/types"
import { rotatedBounds } from "@/lib/substrate/math"
import { boundingBox } from "@/lib/substrate/bounding-box"
import { oklchToHex } from "@/lib/substrate/color"
import { renderElement } from "@/components/substrate/renderer"
import { textLines } from "@/lib/substrate/text"

export interface ExportOptions {
	/** Space around the elements, in world units. Default 0 */
	padding?: number
	/** Fill behind the elements. Default transparent */
	background?: string | null
}

export interface PngExportOptions extends ExportOptions {
	/** Pixels per world unit. Default 2, for sharp images on retina screens */
	scale?: number
}

// The renderer's colours for text without a fill and lines without a stroke
const DEFAULT_INK = "oklch(0.6 0 0)"
const DEFAULT_LINE_WIDTH = 2

/** Half the width of the stroke an element is drawn with, which reaches outside its box */
function strokeReach(el: DesignElement): number {
	if (el.stroke) return el.stroke.width / 2
	return el.type === "line" ? DEFAULT_LINE_WIDTH / 2 : 0
}

/**
 * The whole-pixel area that contains the visible elements once rotated and
 * stroked, plus padding. Null when nothing is visible.
 */
export function exportBounds(elements: DesignElement[], padding = 0): Bounds | null {
	const boxes = elements
		.filter((el) => el.visible)
		.map((el) => {
			const reach = strokeReach(el)
			const box = { x: el.x - reach, y: el.y - reach, width: el.width + reach * 2, height: el.height + reach * 2 }
			return rotatedBounds(box, el.rotation)
		})
	const union = boundingBox(boxes)
	if (!union) return null
	const x = Math.floor(union.x - padding)
	const y = Math.floor(union.y - padding)
	return {
		x,
		y,
		width: Math.max(1, Math.ceil(union.x + union.width + padding) - x),
		height: Math.max(1, Math.ceil(union.y + union.height + padding) - y),
	}
}

// ── SVG ──

const num = (n: number) => String(Math.round(n * 100) / 100)

function escapeXml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
}

/** A colour as SVG attributes, converting OKLCH to hex so other tools can read it */
function paint(name: "fill" | "stroke", color: string, opacity: number): string {
	const converted = oklchToHex(color)
	const value = converted?.hex ?? color
	const alpha = opacity * (converted?.alpha ?? 1)
	const attrs = `${name}="${escapeXml(value)}"`
	return alpha < 1 ? `${attrs} ${name}-opacity="${num(alpha)}"` : attrs
}

function paintAttributes(el: DesignElement): string {
	const parts: string[] = []
	if (el.type === "text") {
		parts.push(el.fill ? paint("fill", el.fill.color, el.fill.opacity) : paint("fill", DEFAULT_INK, 1))
	} else if (el.type === "line") {
		parts.push('fill="none"')
	} else {
		parts.push(el.fill ? paint("fill", el.fill.color, el.fill.opacity) : 'fill="none"')
	}

	if (el.stroke) {
		parts.push(paint("stroke", el.stroke.color, el.stroke.opacity), `stroke-width="${num(el.stroke.width)}"`)
	} else if (el.type === "line") {
		parts.push(paint("stroke", DEFAULT_INK, 1), `stroke-width="${DEFAULT_LINE_WIDTH}"`)
	}
	return parts.join(" ")
}

let measuringContext: CanvasRenderingContext2D | null = null

/**
 * How far below the top of a text element the canvas puts the first line's
 * alphabetic baseline. The canvas draws text from the top of the em box, which
 * SVG can't express in every browser, so each line is placed on its baseline
 * instead. Measured from the font when a document is available, otherwise
 * 0.8 of the font size, which is close for most fonts.
 */
function baselineOffset(el: TextElement): number {
	const { fontSize, fontWeight, fontFamily } = el.textStyle
	if (typeof document !== "undefined") {
		measuringContext ??= document.createElement("canvas").getContext("2d")
		if (measuringContext) {
			measuringContext.font = `${fontWeight} ${fontSize}px ${fontFamily}`
			measuringContext.textBaseline = "top"
			// Positive upwards from the "top" baseline, so the alphabetic baseline is negative
			const offset = -measuringContext.measureText("").alphabeticBaseline
			if (Number.isFinite(offset)) return offset
		}
	}
	return fontSize * 0.8
}

function commonAttributes(el: DesignElement): string {
	const parts: string[] = []
	if (el.rotation !== 0) {
		const cx = el.x + el.width / 2
		const cy = el.y + el.height / 2
		parts.push(`transform="rotate(${num(el.rotation)} ${num(cx)} ${num(cy)})"`)
	}
	if (el.opacity < 1) parts.push(`opacity="${num(el.opacity)}"`)
	return parts.length > 0 ? ` ${parts.join(" ")}` : ""
}

/** One element as an SVG tag, or an empty string if it is hidden */
export function elementToSvg(el: DesignElement): string {
	if (!el.visible) return ""
	const common = commonAttributes(el)
	const paints = paintAttributes(el)

	switch (el.type) {
		case "rectangle":
		case "frame": {
			const r = Math.min(el.cornerRadius, el.width / 2, el.height / 2)
			const rx = r > 0 ? ` rx="${num(r)}"` : ""
			return `<rect x="${num(el.x)}" y="${num(el.y)}" width="${num(el.width)}" height="${num(el.height)}"${rx} ${paints}${common}/>`
		}
		case "ellipse":
			return `<ellipse cx="${num(el.x + el.width / 2)}" cy="${num(el.y + el.height / 2)}" rx="${num(el.width / 2)}" ry="${num(el.height / 2)}" ${paints}${common}/>`
		case "line":
			return `<line x1="${num(el.x)}" y1="${num(el.y)}" x2="${num(el.x + el.width)}" y2="${num(el.y + el.height)}" ${paints}${common}/>`
		case "text": {
			const { textStyle } = el
			const anchor = { left: "start", center: "middle", right: "end" }[textStyle.textAlign]
			const x = textStyle.textAlign === "center" ? el.x + el.width / 2 : textStyle.textAlign === "right" ? el.x + el.width : el.x
			const lineHeight = textStyle.fontSize * textStyle.lineHeight
			const baseline = el.y + baselineOffset(el)
			const lines = textLines(el)
				.map((line, i) => `<tspan x="${num(x)}" y="${num(baseline + i * lineHeight)}">${escapeXml(line)}</tspan>`)
				.join("")
			return `<text font-family="${escapeXml(textStyle.fontFamily)}" font-size="${num(textStyle.fontSize)}" font-weight="${textStyle.fontWeight}" text-anchor="${anchor}" xml:space="preserve" ${paints}${common}>${lines}</text>`
		}
	}
}

/** A standalone SVG file containing the elements, cropped to them */
export function elementsToSvg(elements: DesignElement[], { padding = 0, background = null }: ExportOptions = {}): string {
	const bounds = exportBounds(elements, padding) ?? { x: 0, y: 0, width: 1, height: 1 }
	const { x, y, width, height } = bounds
	const body = elements.map(elementToSvg).filter(Boolean)
	if (background) body.unshift(`<rect x="${x}" y="${y}" width="${width}" height="${height}" ${paint("fill", background, 1)}/>`)
	return [
		`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${x} ${y} ${width} ${height}">`,
		...body.map((line) => `  ${line}`),
		"</svg>",
		"",
	].join("\n")
}

// ── PNG ──

/** Draw the elements into an offscreen canvas with the canvas renderer and encode it as PNG */
export function elementsToPng(
	elements: DesignElement[],
	{ padding = 0, background = null, scale = 2 }: PngExportOptions = {},
): Promise<Blob> {
	const bounds = exportBounds(elements, padding) ?? { x: 0, y: 0, width: 1, height: 1 }
	const canvas = document.createElement("canvas")
	canvas.width = Math.round(bounds.width * scale)
	canvas.height = Math.round(bounds.height * scale)
	const ctx = canvas.getContext("2d")
	if (!ctx) return Promise.reject(new Error("Canvas 2D isn't available"))

	if (background) {
		ctx.fillStyle = background
		ctx.fillRect(0, 0, canvas.width, canvas.height)
	}
	ctx.scale(scale, scale)
	ctx.translate(-bounds.x, -bounds.y)
	for (const el of elements) renderElement(ctx, el, { frameLabels: false })

	return new Promise((resolve, reject) => {
		canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Couldn't encode the PNG"))), "image/png")
	})
}

/** Save a Blob or a string as a file through the browser's download */
export function downloadFile(data: Blob | string, filename: string, type = "image/svg+xml") {
	const blob = typeof data === "string" ? new Blob([data], { type }) : data
	const url = URL.createObjectURL(blob)
	const link = document.createElement("a")
	link.href = url
	link.download = filename
	link.click()
	// Revoking straight away can cancel the download in some browsers
	setTimeout(() => URL.revokeObjectURL(url), 1000)
}
