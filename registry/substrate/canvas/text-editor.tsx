"use client"

import { useEffect, useRef, useState } from "react"
import { useDocumentStore } from "@/stores/substrate/document-store"
import { placeInRotatedFrame, worldToScreen } from "@/lib/substrate/math"
import { fitTextBox, textFont } from "@/lib/substrate/text"
import type { Camera, TextElement } from "@/lib/substrate/types"

// The renderer's colour for text without a fill
const DEFAULT_INK = "oklch(0.6 0 0)"

let measuring: CanvasRenderingContext2D | null = null

/**
 * The font measurements needed to line a textarea up with the canvas text, in
 * world units: where the canvas puts the baseline below a line's top (it draws
 * from the top of the em box), and the font's ascent and descent (which CSS
 * centres in each line).
 */
function measure(font: string) {
	measuring ??= document.createElement("canvas").getContext("2d")
	if (!measuring) return null
	measuring.font = font
	measuring.textBaseline = "top"
	// Positive upwards from the "top" baseline, so the alphabetic baseline is negative
	const baseline = -measuring.measureText("").alphabeticBaseline
	measuring.textBaseline = "alphabetic"
	const sample = measuring.measureText("Hg")
	return { baseline, ascent: sample.fontBoundingBoxAscent, descent: sample.fontBoundingBoxDescent }
}

/**
 * Edits the text element in the store's `editingTextId` in place, with a
 * textarea over the canvas that matches its font, zoom and rotation. Escape,
 * ⌘Enter or clicking away commits as one undo step and fits the box to the
 * text (keeping its width if it wraps); committing it empty deletes the element. Mounted by DesignCanvas.
 */
export function CanvasTextEditor() {
	const id = useDocumentStore((s) => s.editingTextId)
	const element = useDocumentStore((s) => (s.editingTextId ? s.elements[s.editingTextId] : undefined))
	const camera = useDocumentStore((s) => s.camera)
	if (!id || element?.type !== "text") return null
	// Keyed so each edit starts from the element's own text
	return <TextEditorField key={id} element={element} camera={camera} />
}

function TextEditorField({ element, camera }: { element: TextElement; camera: Camera }) {
	const [value, setValue] = useState(element.textStyle.content)
	const ref = useRef<HTMLTextAreaElement>(null)
	const committed = useRef(false)

	useEffect(() => {
		ref.current?.focus()
		ref.current?.select()
	}, [])

	const commit = () => {
		if (committed.current) return
		committed.current = true
		const { pushSnapshot, updateElement, deleteElements, setEditingText } = useDocumentStore.getState()
		if (value.trim() === "") {
			pushSnapshot()
			deleteElements([element.id])
		} else if (value !== element.textStyle.content) {
			const box = fitTextBox(element, value)
			pushSnapshot()
			updateElement(element.id, {
				...placeInRotatedFrame(element, element.rotation, box),
				textStyle: { ...element.textStyle, content: value },
			})
		}
		setEditingText(null)
	}

	const { fontSize, fontFamily, fontWeight, lineHeight, textAlign, wrap } = element.textStyle
	const box = fitTextBox(element, value)
	const metrics = measure(textFont(element.textStyle))
	const lineBox = fontSize * lineHeight
	// CSS puts a line's baseline half the leading plus the ascent below its top;
	// move the textarea so that lands where the canvas draws the baseline
	const shift = metrics ? metrics.baseline - (lineBox - metrics.ascent - metrics.descent) / 2 - metrics.ascent : 0
	const zoom = camera.zoom
	const topLeft = worldToScreen({ x: box.x, y: box.y + shift }, camera)
	// The textarea turns about the element's centre, like the canvas text
	const origin = {
		x: (element.x + element.width / 2 - box.x) * zoom,
		y: (element.y + element.height / 2 - box.y - shift) * zoom,
	}
	const colour = element.fill?.color ?? DEFAULT_INK

	return (
		<textarea
			ref={ref}
			data-slot="canvas-text-editor"
			aria-label="Edit text"
			value={value}
			wrap={wrap ? "soft" : "off"}
			spellCheck={false}
			onChange={(e) => setValue(e.target.value)}
			onBlur={commit}
			onKeyDown={(e) => {
				if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
					e.preventDefault()
					commit()
				}
			}}
			className="absolute m-0 resize-none overflow-hidden border-0 bg-transparent p-0 outline-none"
			style={{
				left: topLeft.x,
				top: topLeft.y,
				width: box.width * zoom,
				height: box.height * zoom,
				font: `${fontWeight} ${fontSize * zoom}px ${fontFamily}`,
				lineHeight: `${lineBox * zoom}px`,
				textAlign,
				// Wrapping matches wrapText: at spaces, and between letters for a word wider than the box
				whiteSpace: wrap ? "pre-wrap" : "pre",
				overflowWrap: wrap ? "break-word" : undefined,
				color: colour,
				caretColor: colour,
				opacity: element.opacity * (element.fill?.opacity ?? 1),
				transform: element.rotation ? `rotate(${element.rotation}deg)` : undefined,
				transformOrigin: `${origin.x}px ${origin.y}px`,
			}}
		/>
	)
}
