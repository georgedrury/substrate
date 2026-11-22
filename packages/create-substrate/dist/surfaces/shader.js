export const shader = {
    components: [
        "toolbar",
        "panel",
        "pane",
        "code-area",
        "controls",
        "select",
        "status-bar",
        "shortcut-overlay",
        "empty-state",
        "keyboard-shortcuts",
    ],
    app: () => `import { useEffect, useRef, useState } from "react"
import { CodeArea } from "@/components/substrate/code-area"
import { Toolbar, ToolbarSeparator } from "@/components/substrate/toolbar"
import { Panel } from "@/components/substrate/panel"
import { Controls } from "@/components/substrate/controls"
import { useControls } from "@/hooks/substrate/use-controls"
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/substrate/select"
import {
  StatusBar,
  StatusBarItem,
  StatusBarSection,
  StatusBarSeparator,
} from "@/components/substrate/status-bar"
import { ShortcutOverlay } from "@/components/substrate/shortcut-overlay"
import {
  EmptyState,
  EmptyStateDescription,
  EmptyStateIcon,
  EmptyStateTitle,
} from "@/components/substrate/empty-state"
import { createKeyboardShortcuts } from "@/lib/substrate/keyboard-shortcuts"
import { PRESETS, isPresetName, type PresetName } from "./shaders"
import {
  createRenderer,
  cssColourToRgb,
  hexToRgb,
  type Renderer,
  type ShaderError,
} from "./renderer"
import {
  RiArrowGoBackLine,
  RiDownloadLine,
  RiPauseFill,
  RiPlayFill,
  RiRestartLine,
  RiErrorWarningLine,
} from "@remixicon/react"

const STORAGE_KEY = "substrate-shader"
// Recompiling on every keystroke is fine for small shaders; the pause just
// stops half-typed words flashing errors
const COMPILE_DELAY = 150

type Saved = { preset: PresetName; sources: Record<PresetName, string> }

function originalSources(): Record<PresetName, string> {
  return {
    flow: PRESETS.flow.source,
    plasma: PRESETS.plasma.source,
    rings: PRESETS.rings.source,
  }
}

// Each preset keeps its own edits, so switching presets never throws work
// away. Read before the first render so a reload doesn't flash the original.
function loadSaved(): Saved {
  const fallback: Saved = { preset: "flow", sources: originalSources() }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return fallback
    const saved: Partial<Saved> = JSON.parse(raw)
    const preset = typeof saved.preset === "string" && isPresetName(saved.preset) ? saved.preset : "flow"
    return { preset, sources: { ...fallback.sources, ...saved.sources } }
  } catch {
    return fallback
  }
}

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches

const ACTION_BUTTON =
  "inline-flex h-7 min-w-7 items-center justify-center gap-1.5 rounded-sm px-2 text-xs font-medium outline-none transition-[color,background-color,box-shadow,transform] active:scale-[0.96] hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50"

const SHORTCUT_GROUPS = [
  {
    heading: "Preview",
    shortcuts: [
      { key: "P", label: "Play or pause" },
      { key: "R", label: "Restart time" },
      { key: "⌘E", label: "Export PNG" },
    ],
  },
  {
    heading: "Editor",
    shortcuts: [
      { key: "Tab", label: "Indent" },
      { key: "⇧Tab", label: "Outdent" },
      { key: "Esc", label: "Let Tab leave the editor" },
      { key: "⌘Z", label: "Undo typing" },
      { key: "?", label: "Shortcuts" },
    ],
  },
]

type Stats = { fps: number; time: number; width: number; height: number }

export default function App() {
  const [initial] = useState(loadSaved)
  const [preset, setPreset] = useState<PresetName>(initial.preset)
  const [sources, setSources] = useState(initial.sources)
  const [errors, setErrors] = useState<ShaderError[]>([])
  const [playing, setPlaying] = useState(() => !prefersReducedMotion())
  const [supported, setSupported] = useState(true)
  const [stats, setStats] = useState<Stats>({ fps: 0, time: 0, width: 0, height: 0 })

  // Uniforms are generated from this config. Edit it to add your own, then
  // pass them to the shader in renderer.ts.
  const uniforms = useControls(
    "Uniforms",
    {
      speed: [1, 0, 4, 0.05],
      scale: [6, 1, 24, 0.5],
      primary: "#6366f1",
      secondary: "#f59e0b",
    },
    { persist: true, shortcuts: { speed: { key: "s" }, scale: { key: "a" } } },
  )

  const source = sources[preset]
  const edited = source !== PRESETS[preset].source

  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rendererRef = useRef<Renderer | null>(null)
  const needsDraw = useRef(true)
  // The frame loop reads these instead of React state, so it never restarts
  const live = useRef({ playing, time: 0, speed: uniforms.speed, uniforms, mouse: [0.5, 0.5] as [number, number] })
  live.current.playing = playing
  live.current.speed = uniforms.speed
  live.current.uniforms = uniforms

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ preset, sources }))
  }, [preset, sources])

  // Uniform changes are visible even while paused
  useEffect(() => {
    needsDraw.current = true
  }, [uniforms])

  // Set up WebGL once, then run the frame loop
  useEffect(() => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (!canvas || !container) return
    const renderer = createRenderer(canvas)
    if (!renderer) {
      setSupported(false)
      return
    }
    rendererRef.current = renderer

    // The background uniform follows the canvas token, so presets that use it
    // sit on the same surface as the rest of the app in both themes
    let background = cssColourToRgb(getComputedStyle(container).backgroundColor)
    const themeObserver = new MutationObserver(() => {
      background = cssColourToRgb(getComputedStyle(container).backgroundColor)
      needsDraw.current = true
    })
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] })

    const resize = () => {
      // Cap the pixel ratio: a full-screen shader at 3x is a lot of fragments
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.max(1, Math.round(container.clientWidth * ratio))
      canvas.height = Math.max(1, Math.round(container.clientHeight * ratio))
      needsDraw.current = true
    }
    resize()
    const resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(container)

    let frame = 0
    let last = performance.now()
    let frames = 0
    let lastReport = last
    const loop = (now: number) => {
      const state = live.current
      const delta = (now - last) / 1000
      last = now
      if (state.playing) state.time += delta * state.speed
      if (state.playing || needsDraw.current) {
        needsDraw.current = false
        frames++
        renderer.draw({
          time: state.time,
          mouse: state.mouse,
          scale: state.uniforms.scale,
          primary: hexToRgb(state.uniforms.primary),
          secondary: hexToRgb(state.uniforms.secondary),
          background,
        })
      }
      // Report to the status bar twice a second, not every frame
      if (now - lastReport >= 500) {
        setStats({
          fps: state.playing ? Math.round((frames * 1000) / (now - lastReport)) : 0,
          time: state.time,
          width: canvas.width,
          height: canvas.height,
        })
        frames = 0
        lastReport = now
      }
      frame = requestAnimationFrame(loop)
    }
    frame = requestAnimationFrame(loop)

    return () => {
      cancelAnimationFrame(frame)
      resizeObserver.disconnect()
      themeObserver.disconnect()
      renderer.dispose()
      rendererRef.current = null
    }
  }, [])

  // Recompile shortly after typing stops. A failed compile keeps the last
  // good shader on screen and marks the errors in the editor.
  useEffect(() => {
    const timer = setTimeout(() => {
      const renderer = rendererRef.current
      if (!renderer) return
      setErrors(renderer.compile(source))
      needsDraw.current = true
    }, COMPILE_DELAY)
    return () => clearTimeout(timer)
  }, [source, supported])

  const restart = () => {
    live.current.time = 0
    needsDraw.current = true
  }

  const exportPng = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const link = document.createElement("a")
    link.download = \`shader-\${preset}.png\`
    link.href = canvas.toDataURL("image/png")
    link.click()
  }

  useEffect(
    () =>
      createKeyboardShortcuts([
        { key: "p", handler: () => setPlaying((on) => !on) },
        { key: "r", handler: restart },
        { key: "e", meta: true, handler: exportPng, ignoreInputs: false },
        { key: "e", ctrl: true, handler: exportPng, ignoreInputs: false },
      ]),
    // exportPng reads refs and the preset name only for the file name
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [preset],
  )

  const resetPreset = () => setSources((current) => ({ ...current, [preset]: PRESETS[preset].source }))

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
      <div className="flex min-h-0 flex-1">
        {/* Editor */}
        <aside className="flex w-[min(44vw,520px)] shrink-0 flex-col gap-2 border-r bg-panel p-3 text-panel-foreground">
          <div className="flex items-center gap-2">
            <Select
              value={preset}
              onValueChange={(value) => {
                if (isPresetName(value)) setPreset(value)
              }}
            >
              <SelectTrigger aria-label="Preset" className="w-44">
                {PRESETS[preset].label}
                {edited && <span className="text-muted-foreground"> (edited)</span>}
              </SelectTrigger>
              <SelectContent>
                {Object.entries(PRESETS).map(([value, { label }]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <button
              type="button"
              className={\`\${ACTION_BUTTON} ml-auto\`}
              disabled={!edited}
              onClick={resetPreset}
              title="Put back the preset's original code"
            >
              <RiArrowGoBackLine className="size-3.5" />
              Reset code
            </button>
          </div>
          <CodeArea
            aria-label="Fragment shader"
            className="min-h-0 flex-1"
            value={source}
            onChange={(value) => setSources((current) => ({ ...current, [preset]: value }))}
            errors={errors}
            language="GLSL fragment shader"
          />
        </aside>

        {/* Preview */}
        <div
          ref={containerRef}
          className="relative min-w-0 flex-1 bg-canvas"
          onPointerMove={(event) => {
            const rect = event.currentTarget.getBoundingClientRect()
            // GL's y axis points up, so flip it to match gl_FragCoord
            live.current.mouse = [
              (event.clientX - rect.left) / rect.width,
              1 - (event.clientY - rect.top) / rect.height,
            ]
            needsDraw.current = true
          }}
        >
          <canvas ref={canvasRef} aria-label="Shader preview" className="absolute inset-0 size-full" />
          {!supported && (
            <div className="absolute inset-0 flex items-center justify-center">
              <EmptyState>
                <EmptyStateIcon>
                  <RiErrorWarningLine />
                </EmptyStateIcon>
                <EmptyStateTitle>WebGL isn't available</EmptyStateTitle>
                <EmptyStateDescription>
                  This browser couldn't create a WebGL context. Check that hardware acceleration is on, then reload.
                </EmptyStateDescription>
              </EmptyState>
            </div>
          )}
        </div>

        <Panel position="right" className="shrink-0">
          <Controls panel="Uniforms" />
          <div className="space-y-1 px-3 text-[11px] text-muted-foreground">
            <p>
              Every shader can read <code className="font-mono">u_time</code>,{" "}
              <code className="font-mono">u_resolution</code>, <code className="font-mono">u_mouse</code>,{" "}
              <code className="font-mono">u_scale</code> and the three colours.
            </p>
            <p>
              <code className="font-mono">u_background</code> is the canvas colour, so it follows the theme.
            </p>
          </div>
        </Panel>
      </div>

      <Toolbar className="gap-1">
        <button
          type="button"
          aria-label={playing ? "Pause" : "Play"}
          title={playing ? "Pause (P)" : "Play (P)"}
          className={ACTION_BUTTON}
          onClick={() => setPlaying((on) => !on)}
        >
          {playing ? <RiPauseFill className="size-4" /> : <RiPlayFill className="size-4" />}
        </button>
        <button type="button" aria-label="Restart time" title="Restart time (R)" className={ACTION_BUTTON} onClick={restart}>
          <RiRestartLine className="size-4" />
        </button>
        <ToolbarSeparator />
        <button type="button" title="Export PNG (⌘E)" className={ACTION_BUTTON} onClick={exportPng} disabled={!supported}>
          <RiDownloadLine className="size-4" />
          Export
        </button>
      </Toolbar>

      <StatusBar>
        <StatusBarSection align="left">
          {errors.length > 0 ? (
            <StatusBarItem className="text-destructive">
              {errors.length} error{errors.length === 1 ? "" : "s"}, showing the last good shader
            </StatusBarItem>
          ) : (
            <StatusBarItem>{supported ? "Compiled" : "WebGL unavailable"}</StatusBarItem>
          )}
        </StatusBarSection>
        <StatusBarSection align="right">
          <StatusBarItem>{playing ? \`\${stats.fps} fps\` : "Paused"}</StatusBarItem>
          <StatusBarSeparator />
          <StatusBarItem>{stats.time.toFixed(1)}s</StatusBarItem>
          <StatusBarSeparator />
          <StatusBarItem>
            {stats.width} × {stats.height}
          </StatusBarItem>
        </StatusBarSection>
      </StatusBar>

      <ShortcutOverlay groups={SHORTCUT_GROUPS} />
    </div>
  )
}
`,
    files: {
        "src/shaders.ts": () => `// Every shader gets these lines first, so presets and your own code can use
// the uniforms without declaring them. Errors are reported against your code,
// so the playground subtracts PRELUDE_LINES from the compiler's line numbers.
export const PRELUDE = [
  "precision highp float;",
  "uniform vec2 u_resolution; // canvas size in pixels",
  "uniform vec2 u_mouse;      // pointer position, 0 to 1",
  "uniform float u_time;      // seconds, scaled by Speed",
  "uniform float u_scale;",
  "uniform vec3 u_primary;",
  "uniform vec3 u_secondary;",
  "uniform vec3 u_background;",
  "",
].join("\\n")

export const PRELUDE_LINES = PRELUDE.split("\\n").length - 1

export type PresetName = "flow" | "plasma" | "rings"

export const PRESETS: Record<PresetName, { label: string; source: string }> = {
  flow: {
    label: "Gradient flow",
    source: [
      "// A gradient between the two colours, bent by sine waves.",
      "// Edit anything: it recompiles as you type.",
      "",
      "void main() {",
      "  vec2 uv = gl_FragCoord.xy / u_resolution;",
      "  float wave = sin(uv.x * u_scale + u_time) * 0.5 + 0.5;",
      "  wave += sin(uv.y * u_scale * 0.7 - u_time * 0.8) * 0.25;",
      "  wave = clamp(wave, 0.0, 1.0);",
      "  vec3 colour = mix(u_primary, u_secondary, wave);",
      "  float glow = 0.02 / max(distance(uv, u_mouse), 0.02);",
      "  gl_FragColor = vec4(colour + glow * 0.3, 1.0);",
      "}",
      "",
    ].join("\\n"),
  },
  plasma: {
    label: "Plasma",
    source: [
      "// Classic plasma: four sine fields added together.",
      "",
      "void main() {",
      "  vec2 uv = gl_FragCoord.xy - 0.5 * u_resolution;",
      "  uv = uv / u_resolution.y * u_scale;",
      "  float v = sin(uv.x + u_time);",
      "  v += sin((uv.y + u_time) * 0.5);",
      "  v += sin((uv.x + uv.y + u_time) * 0.5);",
      "  vec2 drift = vec2(sin(u_time * 0.3), cos(u_time * 0.5));",
      "  v += sin(length(uv + drift) + u_time);",
      "  float t = v * 0.25 + 0.5;",
      "  vec3 tint = mix(u_primary, u_secondary, t);",
      "  vec3 colour = mix(u_background, tint, smoothstep(0.1, 0.9, t));",
      "  gl_FragColor = vec4(colour, 1.0);",
      "}",
      "",
    ].join("\\n"),
  },
  rings: {
    label: "Rings",
    source: [
      "// Rings spreading from the pointer. Move over the preview.",
      "",
      "void main() {",
      "  vec2 uv = gl_FragCoord.xy / u_resolution;",
      "  vec2 p = uv - u_mouse;",
      "  p.x *= u_resolution.x / u_resolution.y;",
      "  float d = length(p);",
      "  float bands = fract(d * u_scale - u_time);",
      "  float ring = smoothstep(0.45, 0.5, bands);",
      "  vec3 tint = mix(u_primary, u_secondary, d);",
      "  vec3 colour = mix(u_background, tint, ring);",
      "  gl_FragColor = vec4(colour, 1.0);",
      "}",
      "",
    ].join("\\n"),
  },
}

export function isPresetName(value: string): value is PresetName {
  // Own keys only, so names like "toString" from the prototype don't count
  return Object.prototype.hasOwnProperty.call(PRESETS, value)
}
`,
        "src/renderer.ts": () => `import { PRELUDE, PRELUDE_LINES } from "./shaders"

export type ShaderError = { line: number; message: string }

export type Uniforms = {
  time: number
  mouse: [number, number]
  scale: number
  primary: [number, number, number]
  secondary: [number, number, number]
  background: [number, number, number]
}

const VERTEX = \`attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}\`

const UNIFORM_NAMES = ["u_resolution", "u_mouse", "u_time", "u_scale", "u_primary", "u_secondary", "u_background"] as const

type Program = {
  program: WebGLProgram
  locations: Record<(typeof UNIFORM_NAMES)[number], WebGLUniformLocation | null>
}

// Compiler logs look like "ERROR: 0:14: 'foo' : undeclared identifier".
// Line numbers count the prelude, so take it off to point at the user's code.
export function parseErrors(log: string): ShaderError[] {
  const errors: ShaderError[] = []
  for (const raw of log.split("\\n")) {
    const match = raw.match(/^(?:ERROR|WARNING):\\s*\\d+:(\\d+):\\s*(.*)$/)
    if (!match) continue
    errors.push({
      line: Math.max(1, Number(match[1]) - PRELUDE_LINES),
      message: match[2].trim(),
    })
  }
  if (errors.length === 0 && log.trim()) errors.push({ line: 1, message: log.trim() })
  return errors
}

/**
 * A full-screen fragment shader renderer. compile() swaps in a new program
 * only when it builds, so a typo never blanks the preview: the last good
 * shader keeps running and the errors come back for the editor.
 */
export function createRenderer(canvas: HTMLCanvasElement) {
  // preserveDrawingBuffer lets toDataURL read the last frame for export
  const gl = canvas.getContext("webgl", { preserveDrawingBuffer: true, antialias: false })
  if (!gl) return null

  const buffer = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  // One triangle that covers the whole viewport
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)

  let current: Program | null = null

  const compileShader = (type: number, source: string): { shader: WebGLShader | null; log: string } => {
    const shader = gl.createShader(type)
    if (!shader) return { shader: null, log: "Could not create a shader" }
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return { shader, log: "" }
    const log = gl.getShaderInfoLog(shader) ?? "Unknown compile error"
    gl.deleteShader(shader)
    return { shader: null, log }
  }

  const compile = (fragmentSource: string): ShaderError[] => {
    const vertex = compileShader(gl.VERTEX_SHADER, VERTEX)
    const fragment = compileShader(gl.FRAGMENT_SHADER, PRELUDE + fragmentSource)
    if (!vertex.shader || !fragment.shader) {
      if (vertex.shader) gl.deleteShader(vertex.shader)
      return parseErrors(fragment.log || vertex.log)
    }

    const program = gl.createProgram()
    if (!program) return [{ line: 1, message: "Could not create a program" }]
    gl.attachShader(program, vertex.shader)
    gl.attachShader(program, fragment.shader)
    gl.bindAttribLocation(program, 0, "a_position")
    gl.linkProgram(program)
    gl.deleteShader(vertex.shader)
    gl.deleteShader(fragment.shader)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program) ?? "Link failed"
      gl.deleteProgram(program)
      return parseErrors(log)
    }

    if (current) gl.deleteProgram(current.program)
    const locations = Object.fromEntries(
      UNIFORM_NAMES.map((name) => [name, gl.getUniformLocation(program, name)]),
    ) as Program["locations"]
    current = { program, locations }
    return []
  }

  const draw = (uniforms: Uniforms) => {
    if (!current) return
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.useProgram(current.program)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    const { locations } = current
    gl.uniform2f(locations.u_resolution, canvas.width, canvas.height)
    gl.uniform2f(locations.u_mouse, uniforms.mouse[0], uniforms.mouse[1])
    gl.uniform1f(locations.u_time, uniforms.time)
    gl.uniform1f(locations.u_scale, uniforms.scale)
    gl.uniform3fv(locations.u_primary, uniforms.primary)
    gl.uniform3fv(locations.u_secondary, uniforms.secondary)
    gl.uniform3fv(locations.u_background, uniforms.background)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  const dispose = () => {
    if (current) gl.deleteProgram(current.program)
    gl.deleteBuffer(buffer)
    current = null
  }

  return { compile, draw, dispose }
}

export type Renderer = NonNullable<ReturnType<typeof createRenderer>>

/** "#rrggbb" to 0–1 channels for a vec3 uniform */
export function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace("#", "")
  const full = value.length === 3 ? [...value].map((char) => char + char).join("") : value.slice(0, 6)
  const number = Number.parseInt(full, 16)
  if (Number.isNaN(number)) return [0, 0, 0]
  return [((number >> 16) & 255) / 255, ((number >> 8) & 255) / 255, (number & 255) / 255]
}

/**
 * Any CSS colour, including the theme's oklch() tokens, to 0–1 channels.
 * Painting it onto a 1×1 canvas lets the browser do the conversion.
 */
export function cssColourToRgb(colour: string): [number, number, number] {
  const canvas = document.createElement("canvas")
  canvas.width = 1
  canvas.height = 1
  const ctx = canvas.getContext("2d")
  if (!ctx) return [0, 0, 0]
  ctx.fillStyle = colour
  ctx.fillRect(0, 0, 1, 1)
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
  return [r / 255, g / 255, b / 255]
}
`,
    },
};
//# sourceMappingURL=shader.js.map