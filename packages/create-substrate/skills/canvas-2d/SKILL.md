---
name: canvas-2d
description: "Build spatial 2D tools with Substrate — shape editors, diagram builders, whiteboards, and Figma-like design surfaces using the DesignCanvas component. Use when the app involves objects on an infinite pannable/zoomable plane. Triggers on: canvas, 2D, design canvas, shape editor, diagram, whiteboard, map builder, pan, zoom, infinite canvas, Figma-like, flat shapes."
user-invocable: true
---

# 2D canvas

Guide to building spatial 2D tools with Substrate — shape editors, diagram builders, whiteboard apps, and Figma-like design surfaces.

## When to use this surface

Use a 2D canvas when the app involves objects on an infinite pannable/zoomable plane: design tools, diagram editors, whiteboard apps, map builders, node graphs, or any tool where users place, select, and manipulate flat shapes and elements.

## Surface setup

This is Substrate's default surface. The `DesignCanvas` component provides a full 2D rendering pipeline out of the box.

### Install

```bash
npx substrate-kit add design-canvas
```

This pulls in the canvas renderer, hit-test system, interaction hooks, transform utilities, and all required stores.

### Mount

```tsx
import { DesignCanvas } from "@/components/substrate/design-canvas"

export default function PlaygroundPage() {
	return (
		<div className="h-screen w-screen bg-canvas">
			<DesignCanvas />
		</div>
	)
}
```

## Architecture

The 2D canvas uses a layered pipeline:

```
Pure renderer functions (canvas/renderer.ts)
  → useCanvasRenderer (rAF loop with dirty flag)
    → useCanvasInteraction (state machine for pointer events)
      → useCanvasDrag (ref-based drag tracking, no re-renders)
        → useCanvasTransform (screen ↔ world coordinate conversion)
          → useHitTest (spatial queries)
            → useDocumentStore (element CRUD + undo/redo)
```

### Rendering

The renderer uses the Canvas 2D API directly — no React reconciliation in the render loop. Renderer functions are pure: they take a context, camera, and element data, and draw. The `useCanvasRenderer` hook runs a `requestAnimationFrame` loop that only repaints when `markDirty()` has been called.

### Coordinate systems

- **Screen space** — pixel coordinates relative to the canvas element
- **World space** — infinite canvas coordinates, affected by camera pan/zoom

Always convert pointer events to world space before hit-testing or element manipulation. Use `screenToWorld()` and `worldToScreen()` from `useCanvasTransform`.

### State

`useDocumentStore` holds the element map, element order, selection set, and history stack. All mutations go through store actions. Call `pushSnapshot()` before any mutation to enable undo/redo.

## Wiring to Substrate chrome

### Toolbar

The default tool set for a 2D canvas:

| Tool      | Purpose                       | Shortcut |
| --------- | ----------------------------- | -------- |
| Select    | Click/drag to select elements | V        |
| Hand      | Pan the canvas                | H        |
| Rectangle | Draw rectangles               | R        |
| Ellipse   | Draw ellipses                 | O        |
| Line      | Draw lines                    | L        |
| Text      | Place text elements           | T        |
| Frame     | Draw frame containers         | F        |

`DesignCanvas` handles these keys itself. If your toolbar drops a tool, pass the tools you keep, `<DesignCanvas tools={["select", "hand", "rectangle", "ellipse", "text"]} />`, so its key stops working too. Don't edit `use-keyboard-shortcuts` for this.

For drag-to-reorder in the layers list, run `npx substrate-kit docs use-drag-reorder`: it has a layer list example with the document store and undo.

### Panels

See the `composing-panels` skill for full details. In summary:

- **Left panel** — layers list (render order, visibility toggles, selection)
- **Right panel** — properties inspector (transform, fill, stroke, opacity, type-specific properties)

### Interactions

See the `wire-interactions` skill for the full state machine. Key patterns:

- Click to select, shift-click to multi-select
- Drag on empty space with select tool → marquee selection
- Drag on selected element → move
- Drag on resize handle → resize (Shift keeps proportions: a corner follows the side you dragged more, an edge scales the other side about its middle)
- Drag on the rotate handle → rotate (Shift snaps to 15°), with the angle shown beside the pointer
- ⌘C, ⌘X, ⌘V copy, cut and paste the selection through the system clipboard (`useCanvasClipboard`, mounted by `DesignCanvas`). Pasted copies get new ids, sit on top and are selected; each paste of the same copy steps 20 down and right, and a paste straight after a cut lands in place. The store's `pasteElements(items, offset)` does the same for your own menus
- ⌘] and ⌘[ bring the selection forward and send it backward one step; ⌥⌘] and ⌥⌘[ bring it to the front and send it to the back. Several selected elements keep their order among themselves. For menus, call the store's `arrange(command, ids?)` (`"forward" | "backward" | "front" | "back"`, the selection by default); it records one undo step and none when nothing moves
- ⌘G groups the selection and ⇧⌘G ungroups it (store: `groupSelection(ids?)`, `ungroupSelection(ids?)`). A click on a grouped element selects its outermost group; a double-click goes one level in, down to the element itself, and further clicks stay inside that group until you click outside it. The marquee picks up whole groups. Groups nest, and copy, paste and duplicate keep them
- Moving and resizing snap to other elements' edges and centres, with red guide lines, and to the grid when it is showing. Hold Cmd or Ctrl to place freely; `toggleSnapping()` in the store turns it off. Rotated shapes snap when moved but not when resized
- Drag with shape tool → create new element
- Middle-click or hand tool → pan

## State, undo and persistence

`useDocumentStore` holds the board: `elements`, `elementOrder` (back to front), `camera`, `showGrid`, the selection and the history.

- **Undo and redo cover elements and their order only.** Pan, zoom and the grid are view state, so undoing an edit never moves the viewport.
- **Call `pushSnapshot()` before every mutation that should be undoable,** including property edits. For a scrub or drag, snapshot once at the start (`onStart`), not on every change.
- **Composite actions** record their own undo step: `duplicateElements(ids?)` clones the selection (or the given ids), `arrange(command, ids?)` changes stacking order, and `setElementOrder(ids)` replaces the stacking order. Call `pushSnapshot()` yourself before `setElementOrder`.
- **Zoom** with `useCanvasTransform`: `setZoom(zoom)` and `zoomIn`/`zoomOut` zoom around the middle of the canvas, and `zoomToFit()` frames every visible element. Wire `ZoomControls` to `setZoom` and `zoomToFit`; setting `camera.zoom` directly zooms around the world origin and drifts.

To remember the board across reloads, restore before the first render and save on change:

```ts
import { useDocumentStore, type DocumentSnapshot } from "@/stores/substrate/document-store"

const KEY = "my-board"

// Call before the first render so the saved board is there on first paint
export function restoreBoard(): boolean {
  const raw = localStorage.getItem(KEY)
  if (!raw) return false
  try {
    useDocumentStore.getState().loadState(JSON.parse(raw) as DocumentSnapshot)
    return true
  } catch {
    return false
  }
}

// Returns an unsubscribe function
export function persistBoard(): () => void {
  let timer: number | undefined
  return useDocumentStore.subscribe((state, prev) => {
    const changed =
      state.elements !== prev.elements ||
      state.elementOrder !== prev.elementOrder ||
      state.groups !== prev.groups ||
      state.camera !== prev.camera ||
      state.showGrid !== prev.showGrid
    if (!changed) return
    window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      const snapshot: DocumentSnapshot = {
        elements: state.elements,
        elementOrder: state.elementOrder,
        groups: state.groups,
        camera: state.camera,
        showGrid: state.showGrid,
      }
      localStorage.setItem(KEY, JSON.stringify(snapshot))
    }, 300)
  })
}
```

Selection and history are not saved, which is usually what you want. Seed a starter board with `addElement` only when `restoreBoard()` returns `false`, and give the starter shapes theme-safe colours.

## Groups

Groups are stored apart from elements, in the store's `groups` (`Record<string, Group>`, where `Group` is `{ id, name, children }` and children are element or group ids). They have no geometry and are never drawn or hit-tested; the selection always holds element ids, and groups only decide what a click picks up. So everything that works on a selection (move, resize, rotate, arrange, delete, export) works on groups unchanged.

- `lib/groups.ts` has the pure logic: `selectionTarget(hitId, selectedIds, groups, { deep? })` is what a click selects, `leavesOf(id, groups)` the elements inside a group, `selectionUnits(selectedIds, groups)` what a selection is made of (for outlines and layer highlighting), and `parentMap`, `ancestry`, `groupsWithin`
- Deleting elements tidies groups: a group left with fewer than two children dissolves
- To show groups in a layer list, walk `groups` from the top-level ids (those with no parent in `parentMap(groups)`), placing each group at its topmost element's position. The docs demo's `layers-panel.tsx` does this with `LayerItem`'s `depth`
- Grouping gathers the members next to each other in `elementOrder`. `arrange` keeps them together (it uses `arrangeWithGroups`): a selected group moves as one block, a loose element steps past a whole group rather than into it, and inside a group the selection moves only among that group's members

## Export

`useCanvasExport()` (registry item `use-canvas-export`) returns `exportPng(options?)` and `exportSvg(options?)`, which download the selection, or the whole board when nothing is selected. Wire them to a command palette, a menu or a shortcut; `DesignCanvas` doesn't bind one, and ⇧⌘E is the usual choice for PNG.

- Each returns `false` and downloads nothing when nothing visible is in scope; show a toast so the click doesn't look broken
- Options: `scope` (`"auto" | "selection" | "board"`), `filename`, `padding`, `background` (transparent by default) and, for PNG, `scale` (default 2)
- The output is cropped to the rotated, stroked elements and leaves out the grid, selection, guides and frame labels. The PNG is drawn by the canvas renderer, so a new element type you add to `renderElement` exports as PNG too; add an `elementToSvg` case in `canvas/export.ts` for SVG
- SVG colours in OKLCH are written as hex so other tools can open them

## Current limits

- **Rotation and resizing** work on one element or several. One element gets its own box, which turns with it; resizing a rotated shape keeps the opposite corner fixed. Several selected elements share one upright box: resizing it scales their positions and sizes, and the rotate handle turns them about its centre (the readout shows the turn). A rotated shape in a multi-selection keeps its angle when the box is stretched unevenly, so it stretches along its own axes rather than skewing. Text is resized as a box; the font size doesn't change, and resizing a text box turns on wrapping (below)
- **Text** is edited on the canvas (`CanvasTextEditor`, mounted by `DesignCanvas`): the text tool goes straight into editing with the placeholder selected, a double-click on a selected text or Enter edits it, and Escape, ⌘Enter or clicking away commits. The commit is one undo step and fits the box to the text (growing to the left for centred and right-aligned text); committing empty text deletes the element. Text has two widths, set by `textStyle.wrap`. Off (the default), the box grows to fit its longest line. On, the box keeps its width and lines wrap at spaces to fit it, with the height following the lines; dragging a text box's handle turns it on, as in Figma. Lines are laid out by `lib/substrate/text`, which the renderer, the editor and export share, so they break in the same places. Never draw text lines yourself with `content.split("\n")`: call `textLines(el)`, or wrapped text renders unwrapped. While editing, the store's `editingTextId` is set and the canvas leaves that text to the textarea
- **Hidden and locked layers** (`visible: false`, `locked: true`) are skipped by hit-testing, so they can't be selected on the canvas.

## Extending the canvas

### Custom elements

To add a new element type (e.g. star, arrow, image), follow the `create-custom-tool` skill. The pipeline is: type definition → factory → renderer → hit-test → interaction → shortcut → cursor → toolbar.

### Custom rendering

For specialised visuals (gradients, patterns, blend modes, filters), modify the renderer functions in `canvas/renderer.ts`. Each element type has its own render case — add drawing logic there.

### Canvas overlays

For UI elements that sit on top of the canvas (selection indicators, context menus, floating labels), render them as absolutely positioned DOM elements rather than drawing them on the canvas. Convert world positions to screen positions for placement.

## Theming

The canvas background is driven by the `--canvas` CSS variable, read at render time via `getComputedStyle`. Grid dots use `--canvas-foreground`. See the `theming` skill for the full token table.

## What to build

Some examples of what this surface enables:

- **Design tool** — shape creation, styling, alignment, export (the default Substrate experience)
- **Diagram editor** — nodes and connectors with auto-routing, swimlanes, labels
- **Whiteboard** — freeform drawing, sticky notes, image placement, real-time collaboration
- **Map builder** — tile-based or freeform map editor for games or floor plans
- **Node graph** — visual programming interface with typed ports and connections
- **Wireframe tool** — UI component blocks with snap-to-grid and responsive breakpoints

## Related reference skills

- **scaffold-playground** — the craft rules and the checklist to run before you say it's done
- **substrate-canvas** — full catalogue of spatial hooks (useViewport, useSelection, useDragReorder) and utilities (snapToGrid, boundingBox, math)
- **substrate-scaffold** — Toolbar, Panel, StatusBar, ZoomControls for the app shell
- **substrate-controls** — NumberInput, Slider, ColourPicker, ActionControls for property panes
- **substrate-interaction** — useUndoable, useClipboard, createKeyboardShortcuts, LayerList
