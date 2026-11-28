---
name: substrate-canvas
description: "Spatial hooks and utilities for Substrate canvas surfaces: viewport (pan/zoom), selection, drag reorder, snapping, bounding box, coordinate maths, and hit testing. Use when building or extending a 2D/3D spatial surface. Triggers on: viewport, pan, zoom, snap to grid, bounding box, hit test, coordinate transform, canvas interaction, spatial, drag."
user-invocable: true
---

# Substrate canvas

Canvas utilities handle everything spatial – viewport transforms, coordinate systems, snapping, bounding box computation, and hit testing. These are the building blocks for any surface where users interact with positioned objects.

## When to use this skill

Use the canvas skill when you need to:

- Add pan/zoom to a surface
- Implement snap-to-grid or smart edge snapping
- Compute bounding boxes for selection or zoom-to-fit
- Convert between screen and world coordinates
- Build or extend hit testing
- Add spatial selection (click, shift-click, marquee)

For the app shell around the surface, see **substrate-scaffold**.
For non-spatial interaction (undo, clipboard, shortcuts), see **substrate-interaction**.

---

## Hooks

### useViewport

`registry/substrate/hooks/use-viewport.ts`

Generic pan/zoom state. Surface-agnostic – works for 2D canvas, node editors, or any pannable area.

**Returns**: `viewport` (x, y, zoom), `toWorld`, `toScreen`, `pan`, `zoomToPoint`, `zoomIn`, `zoomOut`, `resetZoom`, `zoomToFit`, `handleWheel`

**When to use**: Any surface that needs panning and zooming. Wire `handleWheel` to the container's `onWheel`, use `toWorld`/`toScreen` for coordinate transforms.

**Connects to**: `ZoomControls` (substrate-scaffold) reads `viewport.zoom` and calls `zoomIn`/`zoomOut`/`resetZoom`.

```tsx
const { viewport, handleWheel, zoomToFit } = useViewport({
  minZoom: 0.1,
  maxZoom: 10,
})
```

---

### useSelection

`registry/substrate/hooks/use-selection.ts`

Multi-select with modifier key support: plain click, ⌘-click toggle, shift-click range.

**Returns**: `selectedIds`, `select`, `setSelection`, `selectAll`, `deselectAll`, `isSelected`

**When to use**: Layer lists, node selections, element picking – any context where the user selects from a list or spatial layout.

**Connects to**: `LayerList` and `TreeList` (substrate-interaction) for list-based selection. Canvas hit-testing for spatial selection.

---

### useDragReorder

`registry/substrate/hooks/use-drag-reorder.ts`

Pointer-based list reordering using pointer capture. Calculates drop index from drag distance.

**Returns**: `getDragItemProps`, `dragIndex`, `dropIndex`, `isDragging`

**When to use**: Reorderable layer lists, timeline tracks, node port ordering.

**Connects to**: `LayerList` (substrate-interaction) for visual layer reordering.

---

### Canvas-specific hooks

These hooks are tightly coupled to the 2D canvas surface and its stores:

| Hook | File | Purpose |
| --- | --- | --- |
| `useCanvasTransform` | `hooks/use-canvas-transform.ts` | Screen ↔ world coordinate conversion using `document-store` camera |
| `useCanvasRenderer` | `hooks/use-canvas-renderer.ts` | Canvas 2D rendering loop with dirty flag and rAF |
| `useCanvasDrag` | `hooks/use-canvas-drag.ts` | Pointer-based drag tracking (start/move/end) |
| `useCanvasInteraction` | `hooks/use-canvas-interaction.ts` | Orchestrates tool-specific behaviour (select, create, pan) |
| `useHitTest` | `hooks/use-hit-test.ts` | Point-in-element and handle hit detection |
| `useKeyboardShortcuts` | `hooks/use-keyboard-shortcuts.ts` | Canvas-specific keyboard bindings, including ⌘] / ⌘[ (with ⌥ for front and back) for stacking order via the store's `arrange` |
| `useCanvasExport` | `hooks/use-canvas-export.ts` | `exportPng` and `exportSvg` for the selection or the whole board. Returns false when there is nothing to export |

These are typically used together inside a `DesignCanvas` or similar surface component. See **substrate-surfaces** for how they compose.

---

## Utilities

### snapToGrid / snapToGuides

`registry/substrate/lib/snap.ts`

Grid snapping and smart edge snapping.

| Function | Purpose |
| --- | --- |
| `snapToGrid(point, gridSize, options?)` | Snap a point to nearest grid intersection |
| `snapValueToGrid(value, gridSize, origin?)` | Snap a single number to grid |
| `snapToGuides(point, guides, options?)` | Snap to nearby guide lines (edges, centres) within a threshold |
| `snapBounds(box, targets, { threshold, gridSize?, edges? })` | Snap a whole moving box to other boxes' edges and centres, or to the grid when nothing is near. Returns `{ dx, dy, lines }`; draw `lines` as guides |
| `guidesFromBounds(boundsList, exclude?)` | Generate alignment guides from sibling element bounds |

**When to use**: `DesignCanvas` already snaps moves and resizes this way, so use these directly only on your own surfaces. For a box, `snapBounds` is the one to reach for: it handles all three edges on both axes and works out the guide lines. Pass the threshold in world units (screen pixels divided by zoom). For a resize, pass `edges` with only the edges the handle moves.

```ts
// During a drag on your own surface
const snap = snapBounds(draggedBox, otherBoxes, {
  threshold: 6 / camera.zoom,
  gridSize: showGrid ? 20 : undefined,
})
move(draggedBox.x + snap.dx, draggedBox.y + snap.dy)
drawGuides(snap.lines) // { axis, value, start, end } in the same space as the boxes
```

---

### groups

`registry/substrate/lib/groups.ts`

Pure helpers for nested groups. Groups hold element or group ids; the selection holds element ids.

| Function | Purpose |
| --- | --- |
| `selectionTarget(hitId, selectedIds, groups, { deep? })` | What a click on an element selects: its outermost group, or the next level down once the selection is inside a group. `deep` goes one level further, for a double-click |
| `leavesOf(id, groups)` | The elements inside a group at any depth, or `[id]` for an element |
| `selectionUnits(selectedIds, groups)` | The groups and loose elements a selection is made of |
| `groupUnits(groups, selectedIds, { id, name })` / `ungroup(groups, ids)` | Group a selection (nesting inside a shared parent group) or dissolve groups |
| `pruneGroups(groups, exists)` | Drop deleted ids and dissolve groups left with fewer than two children |
| `cloneGroups(groups, idMap, newId)` / `groupsWithin(groups, ids)` | Copy the groups wholly inside a set of copied elements, for duplicate and paste |
| `gatherOrder(order, leaves)` | Move a group's elements next to each other in the stacking order |
| `parentMap(groups)` / `ancestry(id, groups)` | Each id's parent, and the chain of groups around an id |

---

### text

`registry/substrate/lib/text.ts`

Line layout for text elements, shared by the renderer, the text editor and export. A text element grows to fit its longest line unless `textStyle.wrap` is on; then it keeps its width and wraps at spaces, breaking a word between letters only when it is wider than the box. Either way its height is its line count times `fontSize * lineHeight`.

| Function | Purpose |
| --- | --- |
| `textLines(el, content?, measure?)` | The lines as drawn: split at newlines, and wrapped to `el.width` when `wrap` is on |
| `fitTextBox(el, content?, { exact? })` | The box the text needs, in the element's unrotated frame; place it with `placeInRotatedFrame` when rotated. `exact` shrinks an auto-width box to its longest line |
| `wrapText(content, maxWidth, measure)` | The pure line breaker, for any measure function |
| `measureFor(style)` / `textFont(style)` | A measure for a text style's font (estimated without a document), and its CSS font shorthand |

After changing a text element's content or font outside the editor, refit it: `updateElement(id, { ...placeInRotatedFrame(el, el.rotation, fitTextBox(next)), textStyle })`.

---

### boundingBox

`registry/substrate/lib/bounding-box.ts`

Bounding box computation and spatial queries.

| Function | Purpose |
| --- | --- |
| `boundingBox(items)` | Union bounds of multiple Bounds |
| `boundingBoxFromPoints(points)` | Bounds from an array of Points |
| `expandBounds(bounds, padding)` | Expand uniformly |
| `expandBoundsBy(bounds, { top, right, bottom, left })` | Expand per-side |
| `containsPoint(bounds, point)` | Point-in-bounds test |
| `containsBounds(a, b)` | Does A fully contain B? |
| `boundsCenter(bounds)` | Centre point |
| `intersectBounds(a, b)` | Intersection or null |

**When to use**: Zoom-to-fit (compute union bounds → pass to `useViewport.zoomToFit`), marquee selection (test which elements intersect the selection rectangle), alignment distribution.

---

### math

`registry/substrate/lib/math.ts`

Core geometry functions.

| Function | Purpose |
| --- | --- |
| `rotatePoint(point, center, angleDeg)` | Rotate a point around a centre |
| `boundsCenter(bounds)` | Centre of a bounding box |
| `pointInBounds(point, bounds)` | Hit test |
| `pointInEllipseBounds(point, bounds)` | Ellipse hit test |
| `boundsOverlap(a, b)` | Overlap test |
| `normalizeBounds(start, end)` | Normalise a drag rectangle |
| `screenToWorld(point, camera)` / `worldToScreen(point, camera)` | Coordinate transforms |
| `clamp(value, min, max)` | Numeric clamp |
| `distance(a, b)` | Euclidean distance |
| `angleBetween(from, to)` / `normalizeAngle(deg)` / `snapAngle(deg, step)` | Angle of a line, wrapped to [-180, 180), snapped to a step. Degrees, positive clockwise on screen |
| `formatAngle(deg)` | An angle for display: whole degrees from -179° to 180°, never -0° |
| `selectionBounds(items)` | The upright box around several boxes, each with its own `rotation` |
| `scaleBoxWithin(box, rotation, from, to)` | Where a box goes when the selection box around it is resized from `from` to `to` |
| `rotateBoxAbout(box, rotation, pivot, delta)` | Turn a box about a pivot: returns its new `x`, `y` and `rotation` |
| `placeInRotatedFrame(box, rotation, next)` | Resize or move a rotated box in its own coordinates (e.g. grow it from its top-left corner) and get where it sits in the world |
| `rotatedCorners(bounds, rotation)` / `rotatedBounds(bounds, rotation)` | The corners of a rotated box, and the axis-aligned box that contains it (for marquee, fit and alignment) |
| `handlePosition(handle, bounds, rotation)` | Where a resize handle, or `"rotate"`, sits on a rotated box |
| `resizeBounds(start, handle, delta, rotation)` | Resize by dragging a handle. The opposite handle stays fixed, also when rotated |
| `HANDLE_SIZE`, `ROTATE_HANDLE_OFFSET`, `HANDLES` | Handle geometry shared by the renderer and hit-test |

---

### canvas export

`registry/substrate/canvas/export.ts` (installs to `components/substrate/export.ts`)

Export without the store, for any list of `DesignElement`s, back to front.

| Function | Purpose |
| --- | --- |
| `elementsToSvg(elements, { padding?, background? })` | A standalone SVG string, cropped to the elements. OKLCH colours become hex |
| `elementsToPng(elements, { padding?, background?, scale? })` | A PNG `Blob`, drawn by the canvas renderer without frame labels |
| `exportBounds(elements, padding?)` | The whole-pixel area an export covers, including rotation and stroke, or null if nothing is visible |
| `elementToSvg(element)` | One element as an SVG tag |
| `downloadFile(blobOrString, filename, type?)` | Save through a browser download |

`oklchToHex(color)` in `lib/color.ts` does the colour conversion and returns `{ hex, alpha }`, or null for colours that aren't OKLCH.

---

## Pixel images

### PixelGrid and pixel helpers

`registry/substrate/components/pixel-grid.tsx`, `registry/substrate/lib/pixel.ts`

An image is a flat, row-major array of CSS colours (`null` is transparent). `PixelGrid` draws one at `cellSize` CSS pixels per cell and calls `onStroke({ cells, phase })` with `"start"`, `"move"` and `"end"`; moves include every cell since the last one, so fast drags leave no gaps. Arrow keys move a cursor and Space paints, and `onHover` reports the cell under either cursor. The helpers (`setPixels`, `floodFill`, `lineCells`, `getPixel`, `usedColours`, `pixelsToCanvas`) are pure and return the same array when nothing changes.

**When to use**: Anything painted cell by cell at a fixed resolution: sprites, icons, tiles. See **pixel-editor** for tools, undo per stroke and export.

---

## Stores

### document-store

`registry/substrate/stores/document-store.ts`

Central store for the 2D canvas surface – elements, groups, selection, camera, history. Groups (`groups`, with `groupSelection`, `ungroupSelection` and `updateGroup`) are part of undo and redo and of `DocumentSnapshot`, where they are optional so older saved boards still load.

### tool-store

`registry/substrate/stores/tool-store.ts`

Active tool state. Read by both the surface (to change interaction mode) and the toolbar (to highlight the active tool).

---

## Recommended patterns

### Adding snap-to-grid to an existing surface

1. Import `snapToGrid` from `lib/snap`
2. In your drag handler, snap the position before applying it:
   ```ts
   const snapped = snapToGrid(worldPosition, gridSize)
   updateElement(id, { x: snapped.x, y: snapped.y })
   ```
3. Optionally add a `Toggle` in the toolbar for enabling/disabling snap

### Zoom-to-fit selection

```ts
const selected = elements.filter((el) => selectedIds.has(el.id))
const bounds = boundingBox(selected)
if (bounds) zoomToFit(expandBounds(bounds, 40))
```

### Smart alignment snapping

```ts
const siblings = elements.filter((el) => !selectedIds.has(el.id))
const guides = guidesFromBounds(siblings.map(toBounds))
const { point, snappedGuides } = snapToGuides(dragPos, guides, { threshold: 5 })
// Render snappedGuides as thin blue lines
```

---

## Cross-references

| Need | Skill |
| --- | --- |
| Zoom controls and status bar | **substrate-scaffold** |
| Layer list, tree list for structure panels | **substrate-interaction** |
| Controls inside property panes | **substrate-controls** |
| Surface architecture and rendering | **substrate-surfaces** |
| Node editor specifics | **substrate-nodes** |
