---
name: pixel-editor
description: "Build grid-based image tools with Substrate — sprite editors, icon makers, tile and texture painters — using the PixelGrid component and pure pixel helpers. Use when the app edits an image cell by cell at a fixed resolution. Triggers on: pixel art, sprite, sprite editor, pixel editor, icon maker, tile editor, tileset, texture painter, favicon, palette, flood fill, pencil tool, eraser, eyedropper, mirror drawing, pixelated, PixelGrid."
user-invocable: true
---

# Pixel editor

Guide to building grid-based image tools with Substrate: sprite editors, icon makers, tile and texture painters.

## When to use this surface

Use a pixel editor when the user paints a small image cell by cell at a fixed resolution: sprites, icons, favicons, tiles, emoji, LED matrix patterns, cross-stitch charts. If the image is freeform (brushes, anti-aliasing, arbitrary resolution), use a 2D canvas instead (see **canvas-2d**).

## Surface setup

### Install

```bash
npx substrate-kit add pixel-grid swatch-palette colour-picker use-undoable keyboard-shortcuts
```

`pixel-grid` pulls in `pixel`, the image helpers. `npx create-substrate --surface pixel-editor` scaffolds the whole starter: tools, palette, previews, sizes, undo, export and saving.

### Mount

```tsx
import { useState } from "react"
import { PixelGrid, type PixelGridStroke } from "@/components/substrate/pixel-grid"
import { createPixels, setPixels } from "@/lib/substrate/pixel"

const SIZE = 16

export function SpriteEditor() {
	const [pixels, setPixelsState] = useState(() => createPixels(SIZE, SIZE))

	const handleStroke = ({ cells, phase }: PixelGridStroke) => {
		if (phase === "end") return
		setPixelsState((current) => setPixels(current, SIZE, SIZE, cells, "#38b764"))
	}

	return (
		<div className="flex flex-1 items-center justify-center bg-canvas">
			<PixelGrid aria-label="Sprite" width={SIZE} height={SIZE} pixels={pixels} cellSize={24} onStroke={handleStroke} />
		</div>
	)
}
```

## Architecture

An image is a flat, row-major array of CSS colours, `width * height` long, with `null` for transparent cells. Everything else follows from that:

```
Pixel[] in React state (one array per frame or layer)
  → PixelGrid draws it on a canvas and reports strokes
    → your tool turns a stroke into a new array with the pixel helpers
      → useUndoable keeps the previous arrays
```

### The pixel helpers

`@/lib/substrate/pixel` is pure: every function returns a new array and never changes the one it was given, so results go straight into state and onto the undo stack. When nothing changes, they return the original array, so `next === pixels` tells you a click did nothing.

| Helper | Use |
| --- | --- |
| `createPixels(w, h, fill?)` | A blank image |
| `getPixel(pixels, w, x, y)` | Read a cell (the eyedropper) |
| `setPixels(pixels, w, h, cells, colour)` | Paint cells; `null` erases |
| `lineCells(from, to)` | Every cell on a straight line (line tool, joining drag positions) |
| `floodFill(pixels, w, h, x, y, colour)` | The fill bucket, through edges, not corners |
| `usedColours(pixels)` | The colours in the image, most used first |
| `pixelsToCanvas(pixels, w, h, scale)` | A canvas for PNG export and previews |

### Strokes

`PixelGrid` calls `onStroke` with `phase` `"start"`, `"move"` and `"end"`. Each `"move"` carries every cell between the last position and the new one, so a fast drag never leaves gaps. Keyboard users get the same events: arrow keys move a cursor, Space or Enter paints. `onHover` reports the cell under the pointer or keyboard cursor for the status bar.

Tools are functions of a stroke. Write each one as a branch in your stroke handler:

- **Pencil / eraser:** `setPixels` with the colour or `null` on start and move.
- **Fill:** `floodFill` on start only.
- **Eyedropper:** `getPixel` on start, set the colour, then switch back to the pencil.
- **Line / rectangle:** keep the start cell, preview `lineCells(start, current)` on move, commit on end.
- **Mirror:** map each cell to `{ x: width - 1 - x, y }` as well, before painting.

## Wiring to Substrate chrome

### Toolbar

| Tool or action | Purpose | Shortcut |
| --- | --- | --- |
| Pencil | Paint cells | B |
| Eraser | Make cells transparent | E |
| Fill | Flood fill a region | G |
| Pick colour | Take a colour from the image | I |
| Mirror | Paint the reflection too | M |
| Grid | Show lines between cells | Shift+G |
| Undo / redo | | Cmd+Z / Cmd+Shift+Z |
| Clear | Empty the image, undoably | Cmd+Backspace |
| Export | Download a PNG | Cmd+E |

Put the tools in a `ToolbarToggleGroup`, and the toggles (mirror, grid) and actions as buttons after a separator. Register the keys with `createKeyboardShortcuts`; nothing installs them for you on this surface.

### Panels

- **Left — colour:** a `ColourPicker` for the current colour, a `SwatchPalette` of the project's palette, and a second `SwatchPalette` from `usedColours` so people can reuse what is already in the sprite.
- **Right — image:** previews at 1x, 2x and 4x from `pixelsToCanvas(...).toDataURL()` with `image-rendering: pixelated`, then the canvas size, and later frames or layers.

### Status bar

The active tool, the image size, the cursor's cell and the colour under it (from `onHover`), and `ZoomControls`.

## State, undo and persistence

- **One stroke is one undo step.** Keep the image from `"start"` and push it on `"end"`, and only if the stroke changed something. Pushing on every move fills the stack with single cells; pushing on every click leaves empty steps when someone clicks a cell that is already that colour.
- Keep the pixels being painted in a ref during the stroke and compare with `===`: the helpers return the same array when nothing changed.
- `useUndoable` holds whatever you give it. Snapshot the whole document (size and pixels together) so resizing undoes too, and pass the current document to `undo(current)` and `redo(current)`, or redo has nothing to restore.
- Fill, clear and resize are single steps: snapshot, then set.
- Save the document, zoom and current colour to `localStorage` on change, and read them in the `useState` initialiser so a reload never flashes the starter sprite.
- Resizing keeps the top-left corner. Undo is how people get back anything cropped, so make sure it works.

## Zoom

The zoom is `cellSize`, in CSS pixels per cell. Keep it a whole number so cells stay crisp, clamp it (4 to 48 is a good range), and fit it to the surface with the largest size where `cellSize * width` fits. Show it in `ZoomControls` as `cellSize / 16`, so 100% means 16px cells.

## Theming

`PixelGrid` reads its colours from CSS variables and repaints when the theme changes:

| Variable | Fallback | Used for |
| --- | --- | --- |
| `--pixel-grid-background` | `--background` | Light squares of the checkerboard |
| `--pixel-grid-check` | `--muted` | Dark squares of the checkerboard |
| `--pixel-grid-line` | `--border` | Lines between cells |
| `--pixel-grid-cursor` | `--foreground` | The cursor outline |

Sprites usually have near-black outlines, which vanish on a near-black checkerboard. In the dark theme, set the checks to mid grey, as most sprite editors do. The starter does:

```css
.dark {
	--pixel-grid-background: oklch(0.47 0 0);
	--pixel-grid-check: oklch(0.41 0 0);
	--pixel-grid-line: oklch(1 0 0 / 12%);
}
```

Use the same background behind previews, so they read the same as the grid.

## Craft rules

The general rules are in **scaffold-playground**: 28px controls, named transitions, tokens in chrome, tabular numbers, labels on icon buttons, saved state restored before the first paint. On this surface also:

- **Cells stay square and crisp.** Whole-number cell sizes, `image-rendering: pixelated` on every scaled preview, and exports drawn with `pixelsToCanvas` at a whole-number scale. Never let CSS scale the grid's canvas.
- **The image's colours are content, not chrome.** Palettes are hex; chrome around them still uses tokens.
- **Check both themes with real sprites:** dark outlines on the dark checkerboard, light highlights on the light one.
- **The status bar doesn't jump.** Give the cursor readout a fixed width, and show "Off canvas" rather than removing it.
- **Every tool has a key** and is listed in `ShortcutOverlay`, opened with `?`.
- **The grid is reachable by keyboard.** Keep `PixelGrid` focusable and don't swallow its arrow keys with global shortcuts.

### Before you say it's done

Some of these need a browser. If you can't run the app (no dev server or browser tool), do the checks you can, such as the build and typecheck, and finish your report with a plain list of the ones you couldn't do. Never say it works when you only know it compiles.

1. `npm run build` passes and the console is clean.
2. Open it in light and dark. The sprite's outlines, the grid lines and the previews are readable in both.
3. Paint, erase, fill, pick and mirror, then undo and redo each. A drag is one step. Clicking a cell that is already the current colour adds no step.
4. Drag fast across the grid: the line has no gaps.
5. Resize the canvas and undo: the cropped cells come back.
6. Tab to the grid, move with the arrow keys and paint with Space. Use every shortcut you listed.
7. Reload. The sprite, the zoom and the colour come back.
8. Export, and open the PNG: sharp edges, transparent where the grid shows checks.

## What to build

- **Sprite editor:** frames along a strip at the bottom, onion skinning, an animated preview, a sprite-sheet export
- **Icon maker:** fixed sizes (16, 32, 48), export to ICO or a set of PNGs
- **Tile editor:** a tileset on the left, a map painted with tiles in the middle; the same stroke model, one level up
- **Texture painter:** seamless wrap-around painting and a tiled preview
- **LED matrix designer:** a fixed palette, and export as a byte array for a microcontroller

## Related reference skills

- **scaffold-playground** — the craft rules and the checklist to run before you say it's done
- **substrate-scaffold** — Toolbar, Panel, Pane, StatusBar, ZoomControls
- **substrate-controls** — ColourPicker, SwatchPalette, Select
- **substrate-interaction** — useUndoable, createKeyboardShortcuts
- **substrate-feedback** — ShortcutOverlay, EmptyState
