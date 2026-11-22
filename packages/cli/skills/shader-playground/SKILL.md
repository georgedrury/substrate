---
name: shader-playground
description: "Build live-coding tools with Substrate — GLSL shader playgrounds, generative backgrounds, effect tuners — with CodeArea for the code, a WebGL preview, and uniforms from useControls. Use when the user edits code and sees the result render as they type. Triggers on: shader, GLSL, fragment shader, WebGL, shader playground, Shadertoy-like, generative art, gradient generator, uniforms, live coding, code editor, compile errors, playground."
user-invocable: true
---

# Shader playground

Guide to building live-coding tools with Substrate: GLSL playgrounds, generative backgrounds, effect tuners, and any tool where code on one side renders on the other.

## When to use this surface

Use a shader playground when the user writes code and watches it run: fragment shaders, generative art sketches, CSS or SVG filter editors, small DSLs. For shaders on 3D objects inside a scene, start from **3d-scene** and add a material editor instead. For node-based shader graphs, see **substrate-nodes**.

## Surface setup

### Install

```bash
npx substrate-kit add code-area controls select keyboard-shortcuts shortcut-overlay
```

There is no extra npm dependency: the preview is plain WebGL. `npx create-substrate --surface shader` scaffolds the starter, with `src/renderer.ts` (the WebGL renderer) and `src/shaders.ts` (the prelude and presets).

### Layout

```
┌─────────────────┬──────────────────────┬──────────┐
│ Preset ▾  Reset │                      │ Uniforms │
│                 │       Preview        │  speed   │
│  CodeArea       │   (WebGL canvas)     │  scale   │
│                 │                      │  colours │
│  Line 9: ...    │                      │          │
└─────────────────┴──────────────────────┴──────────┘
                 [ ▶  ↺  | Export ]
```

The editor is wider than a standard `Panel` (code needs 60 or more characters), so it is its own `aside` with the panel's border and background: `w-[min(44vw,520px)] border-r bg-panel`.

## Architecture

```
source (React state, one per preset)
  → debounce ~150ms → renderer.compile(source)
      ├─ builds: swap in the new program, clear errors
      └─ fails:  keep the last good program, return errors → CodeArea
uniform values (useControls) ─┐
pointer, time, theme colour ──┴→ frame loop → renderer.draw(uniforms)
```

### The renderer

Keep WebGL out of React. The starter's `createRenderer(canvas)` returns `compile(source)`, `draw(uniforms)` and `dispose()`:

- It draws one triangle that covers the viewport; the fragment shader does everything.
- `compile` only replaces the running program when the new one links. **A typo never blanks the preview**: the last good shader keeps running and the errors go to the editor.
- A prelude is prepended to every shader (precision and the uniform declarations), so presets and user code can use the uniforms without declaring them.

### Errors

Compilers report lines like `ERROR: 0:14: 'foo' : undeclared identifier`. The line number counts the prelude, so subtract the prelude's line count before passing errors to `CodeArea`:

```tsx
<CodeArea
	aria-label="Fragment shader"
	value={source}
	onChange={setSource}
	errors={errors} // [{ line, message }], 1-based, in the user's code
	language="GLSL fragment shader"
/>
```

`CodeArea` marks the lines in the gutter, tints them, and shows the first message in its footer as an alert. Tab and Shift+Tab indent and outdent through the browser's own undo, Enter keeps the indent, and Escape lets the next Tab leave the field.

### The frame loop

Run one `requestAnimationFrame` loop in an effect that mounts once. It reads everything through a ref (playing, time, speed, uniforms, pointer), so slider changes never restart it. While paused, draw only when something changed (a uniform, the pointer, a resize, a compile): a full-screen shader at 60fps when nothing moves wastes the GPU. Report fps and time to React state twice a second, not every frame.

Cap the pixel ratio at 2 when sizing the canvas. A full-screen shader at 3x is 9 times the fragments of 1x for little visible gain.

## Wiring to Substrate chrome

### Toolbar

| Action | Purpose | Shortcut |
| --- | --- | --- |
| Play / pause | Stop time; the shader still answers the pointer and the controls | P |
| Restart | Set time back to zero | R |
| Export | Download the current frame as PNG | Cmd+E |

Single-letter shortcuts must be ignored while typing in the editor; `createKeyboardShortcuts` does that by default. Don't use Space for play: people type spaces. Export needs `ignoreInputs: false` so it works from the editor, and the WebGL context needs `preserveDrawingBuffer: true` for `toDataURL` to read the last frame.

### Uniforms panel

Describe uniforms with `useControls` and render them with `<Controls />` in the right `Panel`. The values feed the frame loop through its ref:

```tsx
const uniforms = useControls("Uniforms", {
	speed: [1, 0, 4, 0.05],
	scale: [6, 1, 24, 0.5],
	primary: "#6366f1",
	secondary: "#f59e0b",
}, { persist: true, shortcuts: { speed: { key: "s" }, scale: { key: "a" } } })
```

Colours arrive as hex; convert to 0–1 channels for `uniform3fv`. To add a uniform: add it to the config, declare it in the prelude, look up its location and set it in `draw`. Say which uniforms exist under the controls, so people know what they can use.

### Presets

A `Select` above the editor switches presets. **Each preset keeps its own edits**, so switching never throws work away, and a "Reset code" button (disabled until edited) puts the original back. Mark an edited preset in the trigger.

### Status bar

Compile status on the left ("Compiled", or "2 errors, showing the last good shader" in `text-destructive`), and fps, time and canvas resolution on the right, all `tabular-nums`.

## State and persistence

- Save the sources per preset and the current preset to `localStorage`; read them in the `useState` initialiser.
- `useControls` with `persist: true` saves uniforms, and gives versions and reset.
- Typing undo is the browser's, inside `CodeArea`. Replacing the source from code (a preset, a reset) is outside that history, which is why presets keep their edits and reset is a deliberate button.

## Theming

- Chrome follows the tokens as usual. The editor uses `bg-panel`; the preview sits on `bg-canvas`.
- Pass the theme's canvas colour to the shader as `u_background`, so presets that use it sit on the same surface as the app. The tokens are `oklch()`, so convert by painting the computed `background-color` onto a 1×1 2D canvas and reading the pixel, and repeat when the `class` on `<html>` changes.
- The shader's own colours are content. Check the presets in both themes anyway: one built on `u_background` changes with the theme; one built on fixed colours must look right on both.

## Craft rules

The general rules are in **scaffold-playground**: 28px controls, named transitions, tokens in chrome, tabular numbers, labels on icon buttons, saved state restored before the first paint. On this surface also:

- **Never blank the preview on an error.** Keep the last good program; show the error on its line.
- **Errors point at the user's line,** never at the prelude's. Test with an error on the first and the last line.
- **Debounce compiling** by 100–200ms, so half-typed words don't flash errors.
- **Respect reduced motion:** start paused when `prefers-reduced-motion: reduce` is set. The shader is still drawn and still answers the pointer.
- **No shortcut fires while typing** except ones with a modifier.
- **Handle no WebGL.** If `getContext("webgl")` returns null, show an `EmptyState` that says so, and disable export.
- **Keep starter code under about 60 characters a line,** so it fits the editor without scrolling sideways.

### Before you say it's done

Some of these need a browser. If you can't run the app (no dev server or browser tool), do the checks you can, such as the build and typecheck, and finish your report with a plain list of the ones you couldn't do. Never say it works when you only know it compiles.

1. `npm run build` passes and the console is clean.
2. Open it in light and dark and look at every preset in both.
3. Type an error: the preview keeps running, the right line is marked, the status bar says so. Fix it: "Compiled" comes back.
4. Edit a preset, switch to another and back: the edit is still there. Reset puts the original back.
5. Drag each uniform while paused and while playing; the preview follows. Move the pointer over the preview.
6. Type P and R in the editor: they are typed, not run. Press Escape then Tab to leave the editor. Use every shortcut you listed.
7. Reload. The code, the preset and the uniforms come back.
8. Export, and open the PNG: it is the frame on screen, not black.

## What to build

- **Shader playground:** multiple buffers, texture inputs, a gallery of saved shaders
- **Gradient and background generator:** a few uniforms on sliders, export to PNG or CSS
- **Effect tuner:** post-processing on an uploaded image (`sampler2D` uniform), before and after
- **Generative poster tool:** a seed, a palette, print-size export
- **Code-to-visual DSL:** the same layout for any language that renders, such as SVG filters or a small pattern language

## Related reference skills

- **scaffold-playground** — the craft rules and the checklist to run before you say it's done
- **substrate-controls** — useControls and Controls for uniforms, Select for presets, CodeArea for code
- **substrate-scaffold** — Toolbar, Panel, StatusBar
- **substrate-feedback** — EmptyState for no WebGL, ShortcutOverlay
- **3d-scene** — when the shader belongs on a mesh in a scene
