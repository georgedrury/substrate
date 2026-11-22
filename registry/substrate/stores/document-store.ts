import { create } from "zustand"
import type { DesignElement, Camera, Group } from "@/lib/substrate/types"
import { generateId } from "@/lib/substrate/id"
import {
  cloneGroups,
  gatherOrder,
  groupUnits,
  leavesOf,
  parentMap,
  pruneGroups,
  selectionUnits,
  ungroup,
  type Groups,
} from "@/lib/substrate/groups"

const MAX_HISTORY = 50

// ── Snapshot (what gets saved for undo/redo) ──

export interface DocumentSnapshot {
  elements: Record<string, DesignElement>
  elementOrder: string[]
  /** Optional so boards saved before groups existed still load */
  groups?: Record<string, Group>
  camera: Camera
  showGrid: boolean
}

// Undo and redo cover the document's content only. Pan, zoom and the grid are
// view state: undoing an edit must not move the viewport back to where it was
// when that edit was made.
export interface HistoryEntry {
  elements: Record<string, DesignElement>
  elementOrder: string[]
  groups: Groups
}

// ── Stacking order ──

export type ArrangeCommand = "forward" | "backward" | "front" | "back"

/**
 * Move `ids` within a back-to-front `order`. Forward and backward move each one
 * past the next element that isn't moving, so several selected elements keep
 * their order among themselves; front and back move them all to the end.
 */
export function arrangeOrder(order: string[], ids: Set<string>, command: ArrangeCommand): string[] {
  const moving = order.filter((id) => ids.has(id))
  const staying = order.filter((id) => !ids.has(id))
  if (command === "front") return [...staying, ...moving]
  if (command === "back") return [...moving, ...staying]

  const next = [...order]
  if (command === "forward") {
    // From the top down, so a moving element never jumps another moving one
    for (let i = next.length - 2; i >= 0; i--) {
      if (ids.has(next[i]) && !ids.has(next[i + 1])) [next[i], next[i + 1]] = [next[i + 1], next[i]]
    }
  } else {
    for (let i = 1; i < next.length; i++) {
      if (ids.has(next[i]) && !ids.has(next[i - 1])) [next[i - 1], next[i]] = [next[i], next[i - 1]]
    }
  }
  return next
}

/**
 * `arrangeOrder` for a board with groups. The selection's groups and elements
 * move among their siblings (the other members of the group they are in, or
 * the other top-level groups and elements), and every sibling moves as one
 * block, so a group's elements stay together and nothing slips into the middle
 * of a group.
 */
export function arrangeWithGroups(
  order: string[],
  groups: Groups,
  ids: Set<string>,
  command: ArrangeCommand,
): string[] {
  if (Object.keys(groups).length === 0) return arrangeOrder(order, ids, command)
  const units = selectionUnits(ids, groups)
  if (units.length === 0) return order
  const parents = parentMap(groups)
  const parent = parents.get(units[0])
  const siblings = parent
    ? groups[parent].children
    : [...order, ...Object.keys(groups)].filter((id) => !parents.has(id))

  const index = new Map(order.map((id, i) => [id, i]))
  const blocks = new Map<string, string[]>()
  for (const sibling of siblings) {
    const block = leavesOf(sibling, groups)
      .filter((id) => index.has(id))
      .sort((a, b) => index.get(a)! - index.get(b)!)
    if (block.length > 0) blocks.set(sibling, block)
  }
  const backToFront = [...blocks.keys()].sort((a, b) => index.get(blocks.get(a)![0])! - index.get(blocks.get(b)![0])!)
  const arranged = arrangeOrder(backToFront, new Set(units), command)

  // Refill the places the siblings' elements held, block by block in the new order
  const places = [...blocks.values()].flat().map((id) => index.get(id)!).sort((a, b) => a - b)
  const refill = arranged.flatMap((sibling) => blocks.get(sibling)!)
  const result = [...order]
  places.forEach((place, k) => {
    result[place] = refill[k]
  })
  return result
}

// ── State + Actions ──

interface DocumentState extends DocumentSnapshot {
  groups: Groups

  // Selection
  selectedIds: Set<string>
  hoveredId: string | null
  /** The text element being edited on the canvas, if any. View state: not part of undo */
  editingTextId: string | null

  // History
  past: HistoryEntry[]
  future: HistoryEntry[]

  // Element actions
  addElement: (element: DesignElement) => void
  updateElement: (id: string, changes: Partial<DesignElement>) => void
  deleteElements: (ids: string[]) => void
  reorderElement: (id: string, newIndex: number) => void
  /**
   * Bring forward, send backward, bring to front or send to back (the
   * selection by default). Records its own undo step, and none if nothing moves.
   */
  arrange: (command: ArrangeCommand, ids?: string[]) => void
  /** Replace the whole stacking order, e.g. after a drag-to-reorder in a layer list */
  setElementOrder: (order: string[]) => void
  /** Clone elements (the selection by default), offset and selected. Records its own undo step. */
  duplicateElements: (ids?: string[]) => void
  /**
   * Add copies of `items` (from a clipboard) on top, moved by `offset`, and
   * select them. Ids are replaced, so pasting twice never clashes. Pass the
   * `groups` the items were in (see `groupsWithin`) to paste them grouped.
   * Records its own undo step.
   */
  pasteElements: (items: DesignElement[], offset?: { x: number; y: number }, groups?: Groups) => void

  // Group actions
  /**
   * Group the selection (or `ids`) so it selects and moves as one. Inside a
   * group, the new group nests in it. Gathers the members next to each other
   * in the stacking order. Records its own undo step; does nothing for fewer
   * than two units.
   */
  groupSelection: (ids?: string[]) => void
  /** Dissolve the groups the selection (or `ids`) is made of. The elements stay selected. Records its own undo step. */
  ungroupSelection: (ids?: string[]) => void
  /** Rename a group, or change its children. Call pushSnapshot() first to make it undoable */
  updateGroup: (id: string, changes: Partial<Omit<Group, "id">>) => void

  // Camera actions
  setCamera: (camera: Partial<Camera>) => void
  toggleGrid: () => void
  /** Snap moving and resizing elements to other elements and the grid (hold Cmd or Ctrl to skip) */
  snapping: boolean
  toggleSnapping: () => void

  // Selection actions
  select: (ids: string[], append?: boolean) => void
  deselectAll: () => void
  toggleSelection: (id: string) => void
  setHovered: (id: string | null) => void
  /** Start editing a text element on the canvas (it becomes the selection), or pass null to stop */
  setEditingText: (id: string | null) => void

  // History actions
  pushSnapshot: () => void
  undo: () => void
  redo: () => void
  loadState: (snapshot: DocumentSnapshot) => void
}

// "Group 3" after "Group 1" and "Group 2", never reusing a name still in use
function nextGroupName(groups: Groups): string {
  const numbers = Object.values(groups).map((g) => Number(/^Group (\d+)$/.exec(g.name)?.[1] ?? 0))
  return `Group ${Math.max(0, ...numbers) + 1}`
}

function takeSnapshot(state: DocumentState): HistoryEntry {
  return {
    elements: state.elements,
    elementOrder: state.elementOrder,
    groups: state.groups,
  }
}

// Ids of elements that undo or redo removed must not stay selected or hovered
function applyHistoryEntry(
  entry: HistoryEntry,
  state: DocumentState,
): Pick<DocumentState, "elements" | "elementOrder" | "groups" | "selectedIds" | "hoveredId" | "editingTextId"> {
  const selectedIds = new Set([...state.selectedIds].filter((id) => entry.elements[id]))
  return {
    elements: entry.elements,
    elementOrder: entry.elementOrder,
    groups: entry.groups,
    selectedIds: selectedIds.size === state.selectedIds.size ? state.selectedIds : selectedIds,
    hoveredId: state.hoveredId && entry.elements[state.hoveredId] ? state.hoveredId : null,
    editingTextId: state.editingTextId && entry.elements[state.editingTextId] ? state.editingTextId : null,
  }
}

export const useDocumentStore = create<DocumentState>()((set, get) => ({
  // Initial state
  elements: {},
  elementOrder: [],
  groups: {},
  camera: { x: 0, y: 0, zoom: 1 },
  showGrid: false,

  selectedIds: new Set<string>(),
  hoveredId: null,
  editingTextId: null,

  past: [],
  future: [],

  // ── Element actions ──

  addElement: (element) =>
    set((s) => ({
      elements: { ...s.elements, [element.id]: element },
      elementOrder: [...s.elementOrder, element.id],
    })),

  updateElement: (id, changes) =>
    set((s) => {
      const existing = s.elements[id]
      if (!existing) return s
      return {
        elements: {
          ...s.elements,
          [id]: { ...existing, ...changes } as DesignElement,
        },
      }
    }),

  deleteElements: (ids) =>
    set((s) => {
      const idSet = new Set(ids)
      const elements = { ...s.elements }
      for (const id of ids) delete elements[id]
      return {
        elements,
        elementOrder: s.elementOrder.filter((id) => !idSet.has(id)),
        // Groups lose the deleted elements, and dissolve once fewer than two children are left
        groups: pruneGroups(s.groups, (id) => id in elements),
        editingTextId: s.editingTextId && idSet.has(s.editingTextId) ? null : s.editingTextId,
      }
    }),

  reorderElement: (id, newIndex) =>
    set((s) => {
      const order = s.elementOrder.filter((eid) => eid !== id)
      order.splice(newIndex, 0, id)
      return { elementOrder: order }
    }),

  arrange: (command, ids) =>
    set((s) => {
      const moving = new Set(ids ?? s.selectedIds)
      const elementOrder = arrangeWithGroups(s.elementOrder, s.groups, moving, command)
      if (elementOrder.every((id, i) => id === s.elementOrder[i])) return s
      return {
        elementOrder,
        past: [...s.past.slice(-(MAX_HISTORY - 1)), takeSnapshot(s)],
        future: [],
      }
    }),

  setElementOrder: (order) =>
    set((s) => {
      const known = order.filter((id) => s.elements[id])
      const seen = new Set(known)
      // Anything the caller left out keeps its place at the end rather than vanishing
      return { elementOrder: [...known, ...s.elementOrder.filter((id) => !seen.has(id))] }
    }),

  duplicateElements: (ids) =>
    set((s) => {
      const source = new Set(ids ?? s.selectedIds)
      // Walk the stacking order so copies keep their relative z-order
      const originals = s.elementOrder.filter((id) => source.has(id))
      if (originals.length === 0) return s

      const elements = { ...s.elements }
      const elementOrder = [...s.elementOrder]
      const copies: string[] = []
      const idMap = new Map<string, string>()
      for (const id of originals) {
        const el = s.elements[id]
        const copyId = generateId()
        elements[copyId] = { ...el, id: copyId, name: `${el.name} Copy`, x: el.x + 20, y: el.y + 20 } as DesignElement
        elementOrder.push(copyId)
        copies.push(copyId)
        idMap.set(id, copyId)
      }

      return {
        elements,
        elementOrder,
        // Groups wholly inside what was duplicated come along
        groups: { ...s.groups, ...cloneGroups(s.groups, idMap, generateId) },
        selectedIds: new Set(copies),
        past: [...s.past.slice(-(MAX_HISTORY - 1)), takeSnapshot(s)],
        future: [],
      }
    }),

  pasteElements: (items, offset = { x: 0, y: 0 }, groups = {}) =>
    set((s) => {
      if (items.length === 0) return s
      const elements = { ...s.elements }
      const pasted: string[] = []
      const idMap = new Map<string, string>()
      for (const item of items) {
        const id = generateId()
        elements[id] = { ...item, id, x: item.x + offset.x, y: item.y + offset.y } as DesignElement
        pasted.push(id)
        idMap.set(item.id, id)
      }
      return {
        elements,
        elementOrder: [...s.elementOrder, ...pasted],
        groups: { ...s.groups, ...cloneGroups(groups, idMap, generateId) },
        selectedIds: new Set(pasted),
        past: [...s.past.slice(-(MAX_HISTORY - 1)), takeSnapshot(s)],
        future: [],
      }
    }),

  // ── Group actions ──

  groupSelection: (ids) =>
    set((s) => {
      const selected = (ids ?? [...s.selectedIds]).filter((id) => s.elements[id])
      const id = generateId()
      const groups = groupUnits(s.groups, selected, { id, name: nextGroupName(s.groups) })
      if (groups === s.groups) return s
      return {
        groups,
        elementOrder: gatherOrder(s.elementOrder, leavesOf(id, groups)),
        past: [...s.past.slice(-(MAX_HISTORY - 1)), takeSnapshot(s)],
        future: [],
      }
    }),

  ungroupSelection: (ids) =>
    set((s) => {
      const units = selectionUnits(ids ?? s.selectedIds, s.groups).filter((unit) => s.groups[unit])
      if (units.length === 0) return s
      return {
        groups: ungroup(s.groups, units),
        past: [...s.past.slice(-(MAX_HISTORY - 1)), takeSnapshot(s)],
        future: [],
      }
    }),

  updateGroup: (id, changes) =>
    set((s) => {
      const existing = s.groups[id]
      if (!existing) return s
      return { groups: { ...s.groups, [id]: { ...existing, ...changes } } }
    }),

  // ── Camera actions ──

  setCamera: (camera) =>
    set((s) => ({ camera: { ...s.camera, ...camera } })),

  toggleGrid: () =>
    set((s) => ({ showGrid: !s.showGrid })),

  snapping: true,
  toggleSnapping: () =>
    set((s) => ({ snapping: !s.snapping })),

  // ── Selection actions ──

  select: (ids, append) =>
    set((s) => {
      if (append) {
        const next = new Set(s.selectedIds)
        for (const id of ids) next.add(id)
        return { selectedIds: next }
      }
      return { selectedIds: new Set(ids) }
    }),

  deselectAll: () =>
    set((s) => {
      if (s.selectedIds.size === 0) return s
      return { selectedIds: new Set<string>() }
    }),

  toggleSelection: (id) =>
    set((s) => {
      const next = new Set(s.selectedIds)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return { selectedIds: next }
    }),

  setHovered: (id) =>
    set((s) => {
      if (s.hoveredId === id) return s
      return { hoveredId: id }
    }),

  setEditingText: (id) =>
    set((s) => {
      if (id === null) return s.editingTextId === null ? s : { editingTextId: null }
      if (s.elements[id]?.type !== "text") return s
      return { editingTextId: id, selectedIds: new Set([id]) }
    }),

  // ── History actions ──

  pushSnapshot: () =>
    set((s) => ({
      past: [...s.past.slice(-(MAX_HISTORY - 1)), takeSnapshot(s)],
      future: [],
    })),

  undo: () => {
    const s = get()
    if (s.past.length === 0) return
    const previous = s.past[s.past.length - 1]
    set({
      ...applyHistoryEntry(previous, s),
      past: s.past.slice(0, -1),
      future: [takeSnapshot(s), ...s.future],
    })
  },

  redo: () => {
    const s = get()
    if (s.future.length === 0) return
    const next = s.future[0]
    set({
      ...applyHistoryEntry(next, s),
      past: [...s.past, takeSnapshot(s)],
      future: s.future.slice(1),
    })
  },

  loadState: (snapshot) =>
    set({
      ...snapshot,
      groups: snapshot.groups ?? {},
    }),
}))
