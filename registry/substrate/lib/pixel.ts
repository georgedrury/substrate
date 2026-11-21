/**
 * Pixel image helpers.
 *
 * An image is a flat, row-major array of cells, `width * height` long. Each
 * cell is a CSS colour, or `null` for a transparent cell. Every function here
 * is pure: it returns a new array and never changes the one it was given, so
 * results can go straight into React state and onto an undo stack.
 */

export type Pixel = string | null

export type Cell = { x: number; y: number }

export function createPixels(width: number, height: number, fill: Pixel = null): Pixel[] {
	return Array.from({ length: width * height }, () => fill)
}

export function inBounds(x: number, y: number, width: number, height: number): boolean {
	return x >= 0 && y >= 0 && x < width && y < height
}

export function getPixel(pixels: Pixel[], width: number, x: number, y: number): Pixel {
	return pixels[y * width + x] ?? null
}

/** Paint cells, skipping any outside the image. Returns the original array when nothing changes. */
export function setPixels(
	pixels: Pixel[],
	width: number,
	height: number,
	cells: Cell[],
	colour: Pixel,
): Pixel[] {
	let next: Pixel[] | null = null
	for (const { x, y } of cells) {
		if (!inBounds(x, y, width, height)) continue
		const index = y * width + x
		if (pixels[index] === colour) continue
		next ??= pixels.slice()
		next[index] = colour
	}
	return next ?? pixels
}

/**
 * Every cell on the straight line between two cells, both ends included
 * (Bresenham). Pointer events arrive far apart during a fast drag, so strokes
 * join consecutive positions with this to avoid gaps.
 */
export function lineCells(from: Cell, to: Cell): Cell[] {
	const cells: Cell[] = []
	let { x, y } = from
	const dx = Math.abs(to.x - x)
	const dy = -Math.abs(to.y - y)
	const sx = x < to.x ? 1 : -1
	const sy = y < to.y ? 1 : -1
	let error = dx + dy
	for (;;) {
		cells.push({ x, y })
		if (x === to.x && y === to.y) break
		const doubled = 2 * error
		if (doubled >= dy) {
			error += dy
			x += sx
		}
		if (doubled <= dx) {
			error += dx
			y += sy
		}
	}
	return cells
}

/**
 * Fill the region of matching cells around (x, y) with a colour, through
 * edges but not corners (4-connected). Returns the original array when the
 * start is outside the image or already that colour.
 */
export function floodFill(
	pixels: Pixel[],
	width: number,
	height: number,
	x: number,
	y: number,
	colour: Pixel,
): Pixel[] {
	if (!inBounds(x, y, width, height)) return pixels
	const target = getPixel(pixels, width, x, y)
	if (target === colour) return pixels

	const next = pixels.slice()
	const stack = [y * width + x]
	while (stack.length > 0) {
		const index = stack.pop() as number
		if (next[index] !== target) continue
		next[index] = colour
		const cx = index % width
		const cy = (index - cx) / width
		if (cx > 0) stack.push(index - 1)
		if (cx < width - 1) stack.push(index + 1)
		if (cy > 0) stack.push(index - width)
		if (cy < height - 1) stack.push(index + width)
	}
	return next
}

/** The distinct colours in an image, most used first */
export function usedColours(pixels: Pixel[]): string[] {
	const counts = new Map<string, number>()
	for (const pixel of pixels) {
		if (pixel) counts.set(pixel, (counts.get(pixel) ?? 0) + 1)
	}
	return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([colour]) => colour)
}

/**
 * Draw an image onto a new canvas, each cell `scale` pixels square, for
 * exporting as PNG. Transparent cells stay transparent. Browser only.
 */
export function pixelsToCanvas(pixels: Pixel[], width: number, height: number, scale = 1): HTMLCanvasElement {
	const canvas = document.createElement("canvas")
	canvas.width = width * scale
	canvas.height = height * scale
	const ctx = canvas.getContext("2d")
	if (!ctx) return canvas
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const pixel = pixels[y * width + x]
			if (!pixel) continue
			ctx.fillStyle = pixel
			ctx.fillRect(x * scale, y * scale, scale, scale)
		}
	}
	return canvas
}
