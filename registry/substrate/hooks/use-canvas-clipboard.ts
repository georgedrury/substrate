"use client"

import { useRef } from "react"
import { useDocumentStore } from "@/stores/substrate/document-store"
import { useClipboard } from "./use-clipboard"
import { groupsWithin, type Groups } from "@/lib/substrate/groups"
import type { DesignElement } from "@/lib/substrate/types"

// Each paste of the same copy lands this much further down and to the right
const PASTE_OFFSET = 20
const PAYLOAD_TYPE = "substrate/design-elements"
const CLIPBOARD_FORMAT = "application/x-substrate-design+json"

/** What one copy holds: the elements, back to front, and the groups wholly inside them */
type Clip = { elements: DesignElement[]; groups: Groups }

type Payload = { type: typeof PAYLOAD_TYPE; elements: DesignElement[]; groups?: Groups }

// The clipboard carries one clip, or none when nothing is selected
function serialize(clips: Clip[]): string {
	const clip = clips[0] ?? { elements: [], groups: {} }
	const payload: Payload = { type: PAYLOAD_TYPE, elements: clip.elements, groups: clip.groups }
	return JSON.stringify(payload)
}

// Anything that isn't a payload we wrote (text copied from elsewhere, other
// JSON) is rejected, so pasting it into the canvas does nothing
function deserialize(data: string): Clip[] {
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
	// Payloads from before groups existed have none
	const groups = typeof payload.groups === "object" && payload.groups !== null ? payload.groups : {}
	return [{ elements: payload.elements, groups }]
}

// The selection, back to front so pasted copies keep their stacking order, with its groups
function selectedClip(): Clip[] {
	const { elements, elementOrder, selectedIds, groups } = useDocumentStore.getState()
	const items = elementOrder.filter((id) => selectedIds.has(id)).map((id) => elements[id])
	if (items.length === 0) return []
	return [{ elements: items, groups: groupsWithin(groups, items.map((el) => el.id)) }]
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

	return useClipboard<Clip>({
		onCopy: () => {
			const clips = selectedClip()
			if (clips.length > 0) pastes.current = 0
			return clips
		},
		onCut: () => {
			const clips = selectedClip()
			if (clips.length === 0) return clips
			const { pushSnapshot, deleteElements, deselectAll } = useDocumentStore.getState()
			pushSnapshot()
			deleteElements(clips[0].elements.map((el) => el.id))
			deselectAll()
			// The first paste after a cut puts the elements back where they were
			pastes.current = -1
			return clips
		},
		onPaste: (clips) => {
			const clip = clips[0]
			if (!clip || clip.elements.length === 0) return
			pastes.current += 1
			const step = pastes.current * PASTE_OFFSET
			useDocumentStore.getState().pasteElements(clip.elements, { x: step, y: step }, clip.groups)
		},
		serialize,
		deserialize,
		dataType: CLIPBOARD_FORMAT,
	})
}
