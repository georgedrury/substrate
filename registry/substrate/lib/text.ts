/**
 * Line layout for text elements, shared by the renderer, the text editor and
 * export so all three break lines in the same places.
 *
 * ```ts
 * const lines = textLines(el)          // the lines as drawn, wrapped if textStyle.wrap
 * const box = fitTextBox(el, content)  // the box the text needs, in the element's own frame
 * ```
 *
 * A text element either grows to fit its longest line (the default) or, with
 * `textStyle.wrap`, keeps its width and breaks lines at spaces to fit it, as
 * CSS `white-space: pre-wrap` does. Either way its height follows its lines.
 */

import type { Bounds, TextElement, TextStyle } from "@/lib/substrate/types"

/** Measures the width of a string in the current font */
export type MeasureText = (text: string) => number

/** The CSS font shorthand for a text style */
export function textFont(style: TextStyle): string {
	return `${style.fontWeight} ${style.fontSize}px ${style.fontFamily}`
}

/**
 * Breaks `content` into lines no wider than `maxWidth`. Explicit newlines
 * always break. A line breaks after the last space that fits; the spaces at a
 * break are dropped, as they hang off the end in CSS. A word wider than the
 * whole line breaks between letters. Leading spaces on a paragraph are kept.
 */
export function wrapText(content: string, maxWidth: number, measure: MeasureText): string[] {
	const lines: string[] = []
	for (const paragraph of content.split("\n")) {
		if (measure(paragraph) <= maxWidth) {
			lines.push(paragraph)
			continue
		}
		let line = ""
		// Words and the runs of spaces between them, in order
		for (const token of paragraph.split(/(\s+)/)) {
			if (token === "") continue
			// Spaces always fit, since they hang off the end of the line
			const candidate = line + token
			if (measure(candidate.trimEnd()) <= maxWidth) {
				line = candidate
				continue
			}
			if (line.trim() !== "") lines.push(line.trimEnd())
			line = ""
			// A word too wide for any line breaks between letters
			for (const char of token) {
				if (line !== "" && measure(line + char) > maxWidth) {
					lines.push(line)
					line = ""
				}
				line += char
			}
		}
		lines.push(line.trimEnd())
	}
	return lines
}

let measuringContext: CanvasRenderingContext2D | null = null

/**
 * A measure for `style`'s font. Uses a canvas when a document is available;
 * otherwise estimates 0.55 of the font size per character, which is close for
 * most proportional fonts.
 */
export function measureFor(style: TextStyle): MeasureText {
	if (typeof document !== "undefined") {
		measuringContext ??= document.createElement("canvas").getContext("2d")
		const ctx = measuringContext
		if (ctx) {
			const font = textFont(style)
			return (text) => {
				ctx.font = font
				return ctx.measureText(text).width
			}
		}
	}
	return (text) => text.length * style.fontSize * 0.55
}

/**
 * The lines of a text element as drawn: its content split at newlines, and
 * wrapped to its width when `textStyle.wrap` is on. Pass `measure` to reuse a
 * context that already has the font set.
 */
export function textLines(
	el: Pick<TextElement, "width" | "textStyle">,
	content: string = el.textStyle.content,
	measure: MeasureText = measureFor(el.textStyle)
): string[] {
	if (!el.textStyle.wrap) return content.split("\n")
	return wrapText(content, el.width, measure)
}

/**
 * The box a text element needs for `content`, in its own unrotated frame (use
 * placeInRotatedFrame to place it when rotated). Always as tall as its lines.
 * Wrapping text keeps its width. Otherwise the box is at least as wide as the
 * widest line, or exactly as wide with `exact`; centred and right-aligned text
 * grow to the left as well, so the words stay where they are.
 */
export function fitTextBox(
	el: TextElement,
	content: string = el.textStyle.content,
	{ exact = false }: { exact?: boolean } = {}
): Bounds {
	const { fontSize, lineHeight, textAlign, wrap } = el.textStyle
	const measure = measureFor(el.textStyle)
	const lines = textLines(el, content, measure)
	const height = lines.length * fontSize * lineHeight
	if (wrap) return { x: el.x, y: el.y, width: el.width, height }

	const widest = Math.ceil(Math.max(0, ...lines.map(measure)))
	const width = exact ? Math.max(1, widest) : Math.max(el.width, widest)
	const grow = width - el.width
	const x = textAlign === "center" ? el.x - grow / 2 : textAlign === "right" ? el.x - grow : el.x
	return { x, y: el.y, width, height }
}
