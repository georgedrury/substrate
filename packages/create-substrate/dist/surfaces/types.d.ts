export type SurfaceType = "canvas-2d" | "3d-scene" | "animation" | "node-editor" | "data-vis" | "image-gen" | "pixel-editor" | "shader" | "audio" | "blank";
export interface SurfaceOption {
    value: SurfaceType;
    label: string;
    description: string;
}
export declare const SURFACE_OPTIONS: SurfaceOption[];
export interface SurfaceConfig {
    /** Registry components to install via shadcn */
    components: string[];
    /** Additional npm dependencies beyond the base */
    extraDeps?: Record<string, string>;
    /** Additional npm devDependencies */
    extraDevDeps?: Record<string, string>;
    /** Extra CSS variables for :root in globals.css */
    cssVars?: string;
    /** Extra CSS variables for .dark, overriding cssVars in the dark theme */
    cssVarsDark?: string;
    /** The main App.tsx content */
    app: () => string;
    /** Additional files to write (path relative to project root → content) */
    files?: Record<string, () => string>;
}
//# sourceMappingURL=types.d.ts.map