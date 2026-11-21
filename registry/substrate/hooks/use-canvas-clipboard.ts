"use client"

import { useRef } from "react"
import { useDocumentStore } from "@/stores/substrate/document-store"
import { useClipboard } from "./use-clipboard"
import type { DesignElement } from "@/lib/substrate/types"

// Each paste of the same copy lands this much further down and to the right
const PASTE_OFFSET = 20
const PAYLOAD_TYPE = "substrate/design-elements"
const CLIPBOARD_FORMAT = "application/x-substrate-design+json"

type Payload = { type: typeof PAYLOAD_TYPE; elements: DesignElement[] }

function serialize(elements: DesignElement[]): string {
	const payload: Payload = { type: PAYLOAD_TYPE, elements }
	return JSON.stringify(payload)
}

// Anything that isn't a payload we wrote (text copied from elsewhere, other
// JSON) is rejected, so pasting it into the canvas does nothing
function deserialize(data: string): DesignElement[] {
	const parsed: unknown = JSON.parse(data)
	if (typeof parsed !== "object" || parsed === null) throw new Error("not a payload")
	const payload = parsed as Partial<Payload>
	if (payload.type !== PAYLOAD_TYPE || !Array.isArray(payload.elements)) throw new Error("not a payload")
	const valid = payload.elements.every(
		(el) =>
			typeof el === "object" &&
			el !== null &&
			typeof el.type === "string" &&
			[el.x, el.y, el.width, el.height].every((n) => typeof n === "number" && Number.isFinite(n)),
	)
	if (!valid) throw new Error("malformed elements")
	return payload.elements
}

// The selection, back to front, so pasted copies keep their stacking order
function selectedInOrder(): DesignElement[] {
	const { elements, elementOrder, selectedIds } = useDocumentStore.getState()
	return elementOrder.filter((id) => selectedIds.has(id)).map((id) => elements[id])
}

/**
 * Copy, cut and paste for the design canvas. Pasted elements get new ids, sit
 * on top, are selected, and step down and right on each paste of the same copy
 * (a paste straight after cut lands in place). Text fields and selected page
 * text keep the browser's own behaviour.
 */
export function useCanvasClipboard() {
	// Pastes since the last copy or cut
	const pastes = useRef(0)

	return useClipboard<DesignElement>({
		onCopy: () => {
			const items = selectedInOrder()
			if (items.length > 0) pastes.current = 0
			return items
		},
		onCut: () => {
			const items = selectedInOrder()
			if (items.length === 0) return items
			const { pushSnapshot, deleteElements, deselectAll } = useDocumentStore.getState()
			pushSnapshot()
			deleteElements(items.map((el) => el.id))
			deselectAll()
			// The first paste after a cut puts the elements back where they were
			pastes.current = -1
			return items
		},
		onPaste: (items) => {
			pastes.current += 1
			const step = pastes.current * PASTE_OFFSET
			useDocumentStore.getState().pasteElements(items, { x: step, y: step })
		},
		serialize,
		deserialize,
		dataType: CLIPBOARD_FORMAT,
	})
}
