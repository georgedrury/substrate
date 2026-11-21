// Undo once restored the camera from the snapshot, so every undo snapped pan
// and zoom back to wherever they were at the last edit; and selection kept ids
// of elements the undo removed. History covers document content only.
import { beforeEach, describe, expect, it } from "vitest"
import { useDocumentStore } from "@/stores/substrate/document-store"
import { createRectangle } from "@/lib/substrate/element-factory"

const store = () => useDocumentStore.getState()

beforeEach(() => {
	useDocumentStore.setState({
		elements: {},
		elementOrder: [],
		camera: { x: 0, y: 0, zoom: 1 },
		showGrid: false,
		selectedIds: new Set(),
		hoveredId: null,
		past: [],
		future: [],
	})
})

function addRect() {
	const rect = createRectangle({ x: 10, y: 10, width: 50, height: 50 })
	store().pushSnapshot()
	store().addElement(rect)
	return rect
}

describe("document store history", () => {
	it("keeps the camera when undoing and redoing", () => {
		addRect()
		store().setCamera({ x: 120, y: -40, zoom: 2.5 })

		store().undo()
		expect(store().elementOrder).toHaveLength(0)
		expect(store().camera).toEqual({ x: 120, y: -40, zoom: 2.5 })

		store().redo()
		expect(store().elementOrder).toHaveLength(1)
		expect(store().camera).toEqual({ x: 120, y: -40, zoom: 2.5 })
	})

	it("keeps the grid setting when undoing", () => {
		addRect()
		store().toggleGrid()
		store().undo()
		expect(store().showGrid).toBe(true)
	})

	it("drops removed elements from the selection and hover", () => {
		const rect = addRect()
		store().select([rect.id])
		store().setHovered(rect.id)

		store().undo()
		expect(store().selectedIds.has(rect.id)).toBe(false)
		expect(store().hoveredId).toBeNull()
	})

	it("records duplicate as one undo step and drops the copies from the selection", () => {
		const rect = addRect()
		store().select([rect.id])
		store().duplicateElements()
		expect(store().elementOrder).toHaveLength(2)

		store().undo()
		expect(store().elementOrder).toEqual([rect.id])
		expect(store().selectedIds.size).toBe(0)
	})
})
