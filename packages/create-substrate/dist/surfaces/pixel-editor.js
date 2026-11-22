export const pixelEditor = {
    components: [
        "toolbar",
        "panel",
        "pane",
        "pixel-grid",
        "pixel",
        "swatch-palette",
        "colour-picker",
        "select",
        "status-bar",
        "zoom-controls",
        "shortcut-overlay",
        "use-undoable",
        "keyboard-shortcuts",
    ],
    cssVars: `  /* Pixel grid */
  --pixel-grid-background: oklch(0.985 0 0);
  --pixel-grid-check: oklch(0.93 0 0);`,
    cssVarsDark: `  /* Pixel grid: mid grey, so dark outlines stay visible */
  --pixel-grid-background: oklch(0.47 0 0);
  --pixel-grid-check: oklch(0.41 0 0);
  --pixel-grid-line: oklch(1 0 0 / 12%);`,
    app: () => `import { useEffect, useMemo, useRef, useState, type ElementType } from "react"
import { PixelGrid, type PixelGridStroke } from "@/components/substrate/pixel-grid"
import {
  Toolbar,
  ToolbarSeparator,
  ToolbarToggle,
  ToolbarToggleGroup,
} from "@/components/substrate/toolbar"
import { Panel } from "@/components/substrate/panel"
import { Pane, PaneContent, PaneHeader, PaneLabel } from "@/components/substrate/pane"
import { SwatchPalette } from "@/components/substrate/swatch-palette"
import { ColourPicker, ColourSwatch } from "@/components/substrate/colour-picker"
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/substrate/select"
import {
  StatusBar,
  StatusBarItem,
  StatusBarSection,
  StatusBarSeparator,
} from "@/components/substrate/status-bar"
import { ZoomControls } from "@/components/substrate/zoom-controls"
import { ShortcutOverlay } from "@/components/substrate/shortcut-overlay"
import { useUndoable } from "@/hooks/substrate/use-undoable"
import { createKeyboardShortcuts } from "@/lib/substrate/keyboard-shortcuts"
import {
  createPixels,
  floodFill,
  getPixel,
  pixelsToCanvas,
  setPixels,
  usedColours,
  type Cell,
  type Pixel,
} from "@/lib/substrate/pixel"
import {
  RiArrowGoBackLine,
  RiArrowGoForwardLine,
  RiDeleteBinLine,
  RiDownloadLine,
  RiEraserLine,
  RiGridLine,
  RiPaintFill,
  RiPencilLine,
  RiSipLine,
  RiFlipHorizontalLine,
} from "@remixicon/react"

type Tool = "pencil" | "eraser" | "fill" | "picker"

type ToolDefinition = {
  value: Tool
  icon: ElementType
  label: string
  shortcut: string
}

const TOOLS: ToolDefinition[] = [
  { value: "pencil", icon: RiPencilLine, label: "Pencil", shortcut: "B" },
  { value: "eraser", icon: RiEraserLine, label: "Eraser", shortcut: "E" },
  { value: "fill", icon: RiPaintFill, label: "Fill", shortcut: "G" },
  { value: "picker", icon: RiSipLine, label: "Pick colour", shortcut: "I" },
]

function isTool(value: string): value is Tool {
  return TOOLS.some((tool) => tool.value === value)
}

const SIZES = [16, 24, 32, 48]

// Sixteen colours that work as a sprite palette: darks, skin and earth
// tones, greens, blues and two brights. Replace them with your own.
const PALETTE = [
  "#1a1c2c", "#5d275d", "#b13e53", "#ef7d57",
  "#ffcd75", "#a7f070", "#38b764", "#257179",
  "#29366f", "#3b5dc9", "#41a6f6", "#73eff7",
  "#f4f4f4", "#94b0c2", "#566c86", "#333c57",
]

// A cactus in a pot, so the grid isn't empty. Each letter is a palette colour.
const SEED_KEY: Record<string, string> = {
  o: "#1a1c2c", g: "#38b764", l: "#a7f070", d: "#257179",
  p: "#b13e53", r: "#ef7d57", y: "#ffcd75",
}
const SEED = [
  "................",
  ".......oo.......",
  "......oglo......",
  "......oglo..oo..",
  "..oo..oglo.oglo.",
  ".oglo.ogloogldo.",
  ".ogldoogldogldo.",
  ".oglddogldoddo..",
  "..oddddglddoo...",
  "...oooogldo.....",
  "......ogldo.....",
  "....oooooooo....",
  "....opppppro....",
  ".....opppro.....",
  ".....oprrro.....",
  "......oooo......",
]

type Sprite = { size: number; pixels: Pixel[] }

const STORAGE_KEY = "substrate-pixel-editor"
const MIN_CELL = 4
const MAX_CELL = 48

function seedSprite(): Sprite {
  const size = SEED.length
  const pixels = createPixels(size, size)
  SEED.forEach((row, y) =>
    [...row].forEach((char, x) => {
      pixels[y * size + x] = SEED_KEY[char] ?? null
    }),
  )
  return { size, pixels }
}

type Saved = Sprite & { cellSize: number; colour: string }

// Read saved work before the first render, so a reload never flashes the seed
function loadSaved(): Saved {
  const fallback = { ...seedSprite(), cellSize: 24, colour: PALETTE[6] }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return fallback
    const saved: Partial<Saved> = JSON.parse(raw)
    if (
      typeof saved.size !== "number" ||
      !Array.isArray(saved.pixels) ||
      saved.pixels.length !== saved.size * saved.size
    ) {
      return fallback
    }
    return {
      size: saved.size,
      pixels: saved.pixels,
      cellSize: typeof saved.cellSize === "number" ? saved.cellSize : fallback.cellSize,
      colour: typeof saved.colour === "string" ? saved.colour : fallback.colour,
    }
  } catch {
    return fallback
  }
}

// Changing the size keeps the drawing anchored to the top-left corner
function resize(sprite: Sprite, size: number): Sprite {
  const pixels = createPixels(size, size)
  for (let y = 0; y < Math.min(size, sprite.size); y++) {
    for (let x = 0; x < Math.min(size, sprite.size); x++) {
      pixels[y * size + x] = getPixel(sprite.pixels, sprite.size, x, y)
    }
  }
  return { size, pixels }
}

// With mirroring on, every cell is also painted at its reflection across the
// vertical centre line
function withMirror(cells: Cell[], size: number, mirror: boolean): Cell[] {
  if (!mirror) return cells
  return cells.flatMap((cell) => [cell, { x: size - 1 - cell.x, y: cell.y }])
}

const ACTION_BUTTON =
  "inline-flex h-7 min-w-7 items-center justify-center rounded-sm px-2 outline-none transition-[color,background-color,box-shadow,transform] active:scale-[0.96] hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 data-active:bg-accent data-active:text-accent-foreground"

const SHORTCUT_GROUPS = [
  {
    heading: "Tools",
    shortcuts: [
      ...TOOLS.map((tool) => ({ key: tool.shortcut, label: tool.label })),
      { key: "M", label: "Mirror drawing" },
      { key: "⇧G", label: "Show grid" },
    ],
  },
  {
    heading: "Edit",
    shortcuts: [
      { key: "⌘Z", label: "Undo" },
      { key: "⌘⇧Z", label: "Redo" },
      { key: "⌘⌫", label: "Clear" },
      { key: "⌘E", label: "Export PNG" },
    ],
  },
  {
    heading: "View",
    shortcuts: [
      { key: "⌘=", label: "Zoom in" },
      { key: "⌘-", label: "Zoom out" },
      { key: "⌘0", label: "Zoom to fit" },
      { key: "← ↑ → ↓", label: "Move the cursor (grid focused)" },
      { key: "Space", label: "Paint at the cursor" },
      { key: "?", label: "Shortcuts" },
    ],
  },
]

export default function App() {
  const [initial] = useState(loadSaved)
  const [sprite, setSprite] = useState<Sprite>({ size: initial.size, pixels: initial.pixels })
  const [cellSize, setCellSize] = useState(initial.cellSize)
  const [colour, setColour] = useState(initial.colour)
  const [tool, setTool] = useState<Tool>("pencil")
  const [mirror, setMirror] = useState(false)
  const [showGrid, setShowGrid] = useState(true)
  const [hover, setHover] = useState<Cell | null>(null)
  const history = useUndoable<Sprite>({ maxHistory: 100 })
  const surfaceRef = useRef<HTMLDivElement>(null)

  const { size, pixels } = sprite

  // Save on every change; the image is small enough to write whole
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ size, pixels, cellSize, colour }))
  }, [size, pixels, cellSize, colour])

  // Shortcuts read the latest state through a ref, so they register once
  const latest = useRef({ sprite, history, tool })
  latest.current = { sprite, history, tool }

  // Every edit that should be undoable goes through here
  const commit = (next: Sprite) => {
    if (next === sprite || next.pixels === sprite.pixels) return
    history.pushSnapshot(sprite)
    setSprite(next)
  }

  const undo = () => {
    const { sprite: current, history: h } = latest.current
    const previous = h.undo(current)
    if (previous) setSprite(previous)
  }

  const redo = () => {
    const { sprite: current, history: h } = latest.current
    const next = h.redo(current)
    if (next) setSprite(next)
  }

  const clear = () => {
    const { sprite: current, history: h } = latest.current
    if (current.pixels.every((pixel) => pixel === null)) return
    h.pushSnapshot(current)
    setSprite({ size: current.size, pixels: createPixels(current.size, current.size) })
  }

  const exportPng = () => {
    const { sprite: current } = latest.current
    // 16 screen pixels per cell keeps the edges sharp at any size
    const canvas = pixelsToCanvas(current.pixels, current.size, current.size, 16)
    const link = document.createElement("a")
    link.download = \`sprite-\${current.size}x\${current.size}.png\`
    link.href = canvas.toDataURL("image/png")
    link.click()
  }

  // Largest whole cell size that fits the surface, leaving room for the toolbar
  const fitCellSize = () => {
    const surface = surfaceRef.current
    if (!surface) return cellSize
    const available = Math.min(surface.clientWidth - 64, surface.clientHeight - 160)
    return Math.max(MIN_CELL, Math.min(MAX_CELL, Math.floor(available / latest.current.sprite.size)))
  }

  const zoomBy = (direction: 1 | -1) =>
    setCellSize((current) => Math.max(MIN_CELL, Math.min(MAX_CELL, current + direction * 4)))

  useEffect(
    () =>
      createKeyboardShortcuts([
        ...TOOLS.map((definition) => ({
          key: definition.shortcut.toLowerCase(),
          handler: () => setTool(definition.value),
        })),
        { key: "m", handler: () => setMirror((on) => !on) },
        { key: "g", shift: true, handler: () => setShowGrid((on) => !on) },
        { key: "z", meta: true, shift: true, handler: redo },
        { key: "z", ctrl: true, shift: true, handler: redo },
        { key: "z", meta: true, handler: undo },
        { key: "z", ctrl: true, handler: undo },
        { key: "y", ctrl: true, handler: redo },
        { key: "backspace", meta: true, handler: clear },
        { key: "backspace", ctrl: true, handler: clear },
        { key: "e", meta: true, handler: exportPng },
        { key: "e", ctrl: true, handler: exportPng },
        { key: "=", meta: true, handler: () => zoomBy(1) },
        { key: "=", ctrl: true, handler: () => zoomBy(1) },
        { key: "-", meta: true, handler: () => zoomBy(-1) },
        { key: "-", ctrl: true, handler: () => zoomBy(-1) },
        { key: "0", meta: true, handler: () => setCellSize(fitCellSize()) },
        { key: "0", ctrl: true, handler: () => setCellSize(fitCellSize()) },
      ]),
    // Handlers read state through latest, so this registers once
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  // One stroke is one undo step. The sprite from "start" is pushed on "end",
  // and only if the stroke changed something, so a click that paints nothing
  // new leaves no empty step. The ref holds the pixels as painted so far.
  const strokeRef = useRef<{ base: Sprite; pixels: Pixel[] } | null>(null)

  const handleStroke = ({ cells, phase }: PixelGridStroke) => {
    if (phase === "end") {
      const stroke = strokeRef.current
      strokeRef.current = null
      if (stroke && stroke.pixels !== stroke.base.pixels) history.pushSnapshot(stroke.base)
      return
    }
    if (cells.length === 0) return
    const [first] = cells

    if (tool === "picker") {
      const picked = getPixel(pixels, size, first.x, first.y)
      if (picked) {
        setColour(picked)
        setTool("pencil")
      }
      return
    }

    if (tool === "fill") {
      if (phase !== "start") return
      const paint = (current: Pixel[]) =>
        withMirror([first], size, mirror).reduce(
          (result, cell) => floodFill(result, size, size, cell.x, cell.y, colour),
          current,
        )
      commit({ size, pixels: paint(pixels) })
      return
    }

    const paint = tool === "eraser" ? null : colour
    const targets = withMirror(cells, size, mirror)
    if (phase === "start") strokeRef.current = { base: sprite, pixels }
    const stroke = strokeRef.current
    if (!stroke) return
    const next = setPixels(stroke.pixels, size, size, targets, paint)
    if (next === stroke.pixels) return
    stroke.pixels = next
    setSprite({ size, pixels: next })
  }

  const changeSize = (value: string) => {
    const next = Number(value)
    if (!SIZES.includes(next) || next === size) return
    history.pushSnapshot(sprite)
    setSprite(resize(sprite, next))
  }

  const colours = useMemo(() => usedColours(pixels), [pixels])
  const hoverColour = hover ? getPixel(pixels, size, hover.x, hover.y) : null
  const activeTool = TOOLS.find((definition) => definition.value === tool)

  // The preview redraws from the same pixels the grid shows
  const preview = useMemo(() => pixelsToCanvas(pixels, size, size, 4).toDataURL(), [pixels, size])

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
      <div className="flex min-h-0 flex-1">
        <Panel position="left" className="shrink-0">
          <Pane>
            <PaneHeader>
              <PaneLabel>Colour</PaneLabel>
            </PaneHeader>
            <PaneContent className="space-y-3">
              <div className="flex items-center gap-2">
                <ColourPicker value={colour} onChange={setColour}>
                  <ColourSwatch colour={colour} className="cursor-pointer" />
                </ColourPicker>
                <span className="font-mono text-[11px] text-muted-foreground uppercase">{colour}</span>
              </div>
              <SwatchPalette colours={PALETTE} value={colour} onSelect={setColour} columns={8} />
            </PaneContent>
          </Pane>
          <Pane>
            <PaneHeader>
              <PaneLabel>In this sprite</PaneLabel>
              <span className="text-[11px] text-muted-foreground tabular-nums">{colours.length}</span>
            </PaneHeader>
            <PaneContent>
              {colours.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  Colours you paint with appear here, most used first.
                </p>
              ) : (
                <SwatchPalette colours={colours} value={colour} onSelect={setColour} columns={8} />
              )}
            </PaneContent>
          </Pane>
        </Panel>

        <div
          ref={surfaceRef}
          className="relative flex min-w-0 flex-1 items-center justify-center overflow-auto bg-canvas p-8 pb-32"
        >
          <PixelGrid
            aria-label={\`Sprite, \${size} by \${size}\`}
            width={size}
            height={size}
            pixels={pixels}
            cellSize={cellSize}
            showGrid={showGrid}
            onStroke={handleStroke}
            onHover={setHover}
            className="shrink-0 shadow-sm"
          />
        </div>

        <Panel position="right" className="shrink-0">
          <Pane>
            <PaneHeader>
              <PaneLabel>Preview</PaneLabel>
            </PaneHeader>
            <PaneContent className="flex items-end gap-3">
              {[1, 2, 4].map((scale) => (
                <figure key={scale} className="flex flex-col items-center gap-1">
                  <img
                    src={preview}
                    alt={\`Sprite at \${scale}x\`}
                    width={size * scale}
                    height={size * scale}
                    className="rounded-xs ring-1 ring-foreground/10"
                    style={{ imageRendering: "pixelated", background: "var(--pixel-grid-background)" }}
                  />
                  <figcaption className="text-[11px] text-muted-foreground tabular-nums">{scale}x</figcaption>
                </figure>
              ))}
            </PaneContent>
          </Pane>
          <Pane>
            <PaneHeader>
              <PaneLabel>Canvas</PaneLabel>
            </PaneHeader>
            <PaneContent className="space-y-2">
              <Select value={String(size)} onValueChange={changeSize}>
                <SelectTrigger aria-label="Canvas size">
                  {size} × {size}
                </SelectTrigger>
                <SelectContent>
                  {SIZES.map((option) => (
                    <SelectItem key={option} value={String(option)}>
                      {option} × {option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                Resizing keeps the top-left corner. Undo brings back anything cropped.
              </p>
            </PaneContent>
          </Pane>
        </Panel>
      </div>

      <Toolbar className="gap-1">
        <ToolbarToggleGroup
          value={tool}
          onValueChange={(value) => {
            // Radix sends "" when the active tool is clicked again; keep it
            if (isTool(value)) setTool(value)
          }}
        >
          {TOOLS.map((definition) => (
            <ToolbarToggle
              key={definition.value}
              value={definition.value}
              tooltip={definition.label}
              shortcut={definition.shortcut}
              aria-label={definition.label}
            >
              <definition.icon className="size-4" />
            </ToolbarToggle>
          ))}
        </ToolbarToggleGroup>
        <ToolbarSeparator />
        <button
          type="button"
          aria-label="Mirror drawing"
          aria-pressed={mirror}
          title="Mirror drawing (M)"
          data-active={mirror || undefined}
          className={ACTION_BUTTON}
          onClick={() => setMirror((on) => !on)}
        >
          <RiFlipHorizontalLine className="size-4" />
        </button>
        <button
          type="button"
          aria-label="Show grid"
          aria-pressed={showGrid}
          title="Show grid (⇧G)"
          data-active={showGrid || undefined}
          className={ACTION_BUTTON}
          onClick={() => setShowGrid((on) => !on)}
        >
          <RiGridLine className="size-4" />
        </button>
        <ToolbarSeparator />
        <button type="button" aria-label="Undo" title="Undo (⌘Z)" disabled={!history.canUndo} className={ACTION_BUTTON} onClick={undo}>
          <RiArrowGoBackLine className="size-4" />
        </button>
        <button type="button" aria-label="Redo" title="Redo (⌘⇧Z)" disabled={!history.canRedo} className={ACTION_BUTTON} onClick={redo}>
          <RiArrowGoForwardLine className="size-4" />
        </button>
        <button type="button" aria-label="Clear" title="Clear (⌘⌫)" className={ACTION_BUTTON} onClick={clear}>
          <RiDeleteBinLine className="size-4" />
        </button>
        <ToolbarSeparator />
        <button type="button" title="Export PNG (⌘E)" className={\`\${ACTION_BUTTON} gap-1.5 text-xs font-medium\`} onClick={exportPng}>
          <RiDownloadLine className="size-4" />
          Export
        </button>
      </Toolbar>

      <StatusBar>
        <StatusBarSection align="left">
          <StatusBarItem>{activeTool?.label}</StatusBarItem>
          {mirror && (
            <>
              <StatusBarSeparator />
              <StatusBarItem>Mirrored</StatusBarItem>
            </>
          )}
          <StatusBarSeparator />
          <StatusBarItem className="tabular-nums">
            {size} × {size}
          </StatusBarItem>
        </StatusBarSection>
        <StatusBarSection align="center">
          {/* Fixed width so the bar doesn't shift as the cursor moves */}
          <StatusBarItem className="w-32 justify-center tabular-nums">
            {hover ? (
              <>
                <span>
                  {hover.x}, {hover.y}
                </span>
                <span
                  aria-hidden
                  className="ml-2 inline-block size-2.5 rounded-xs ring-1 ring-foreground/20"
                  style={{ background: hoverColour ?? "transparent" }}
                />
              </>
            ) : (
              <span className="text-muted-foreground">Off canvas</span>
            )}
          </StatusBarItem>
        </StatusBarSection>
        <StatusBarSection align="right">
          <ZoomControls
            zoom={cellSize / 16}
            onZoomChange={(zoom) => setCellSize(Math.max(MIN_CELL, Math.min(MAX_CELL, Math.round(zoom * 16))))}
            onZoomToFit={() => setCellSize(fitCellSize())}
            min={MIN_CELL / 16}
            max={MAX_CELL / 16}
            step={0.25}
          />
        </StatusBarSection>
      </StatusBar>

      <ShortcutOverlay groups={SHORTCUT_GROUPS} />
    </div>
  )
}
`,
};
//# sourceMappingURL=pixel-editor.js.map