export type SurfaceType =
  | "canvas-2d"
  | "3d-scene"
  | "animation"
  | "node-editor"
  | "data-vis"
  | "image-gen"
  | "pixel-editor"
  | "shader"
  | "audio"
  | "blank"

export interface SurfaceOption {
  value: SurfaceType
  label: string
  description: string
}

export const SURFACE_OPTIONS: SurfaceOption[] = [
  { value: "canvas-2d", label: "2D canvas", description: "Shape editors, whiteboards, diagram tools" },
  { value: "3d-scene", label: "3D scene", description: "Product viewers, scene builders, material editors" },
  { value: "animation", label: "Animation", description: "Keyframe editors, motion graphics, easing explorers" },
  { value: "node-editor", label: "Node editor", description: "Visual programming, shader graphs, data pipelines" },
  { value: "data-vis", label: "Data vis", description: "Charts, dashboards, analytics explorers" },
  { value: "image-gen", label: "Image generation", description: "AI image tools, prompt-driven workflows" },
  { value: "pixel-editor", label: "Pixel editor", description: "Sprite editors, icon makers, tile and texture tools" },
  { value: "shader", label: "Shader playground", description: "Live GLSL editing, generative backgrounds, effect tuning" },
  { value: "audio", label: "Audio", description: "Synths, sound design tools, visualisers" },
  { value: "blank", label: "Blank", description: "Scaffold only — bring your own surface" },
]

export interface SurfaceConfig {
  /** Registry components to install via shadcn */
  components: string[]
  /** Additional npm dependencies beyond the base */
  extraDeps?: Record<string, string>
  /** Additional npm devDependencies */
  extraDevDeps?: Record<string, string>
  /** Extra CSS variables for :root in globals.css */
  cssVars?: string
  /** Extra CSS variables for .dark, overriding cssVars in the dark theme */
  cssVarsDark?: string
  /** The main App.tsx content */
  app: () => string
  /** Additional files to write (path relative to project root → content) */
  files?: Record<string, () => string>
}
