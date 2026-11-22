---
name: audio
description: "Build sound tools with Substrate — synths, sound design tools, drum machines and audio visualisers — on the Web Audio API, with Waveform for the oscilloscope and spectrum and useControls for the parameters. Use when the app makes, shapes or shows sound. Triggers on: audio, sound, synth, synthesiser, Web Audio, AudioContext, oscillator, envelope, ADSR, filter, oscilloscope, spectrum, waveform, visualiser, drum machine, sequencer, piano keyboard, MIDI, sound design."
user-invocable: true
---

# Audio

Guide to building sound tools with Substrate: synths, sound design tools, drum machines and visualisers on the Web Audio API.

## When to use this surface

Use an audio surface when the app makes, shapes or shows sound: a synth played from the keyboard, a sound effect designer, a step sequencer, a visualiser for a microphone or a file. The parameters live in panels, the sound is shown live, and the keyboard is an instrument.

## Surface setup

### Install

```bash
npx substrate-kit add waveform controls keyboard-shortcuts shortcut-overlay
```

There is no npm dependency: the Web Audio API is built in. `npx create-substrate --surface audio` scaffolds the starter, with the synth engine in `src/synth.ts`.

### Layout

```
┌───────────────────────────────────┬────────────┐
│ Wave      (oscilloscope)          │ Oscillator │
│ Spectrum  (frequency bars)        │ Envelope   │
│                                   │ Filter     │
│        [ on-screen keyboard ]     │ Output     │
└───────────────────────────────────┴────────────┘
          [ −  Octave 3  +  |  Stop ]
```

## Architecture

```
key press / pointer → noteOn(note) ─┐
                                    ▼
voice (osc + osc → envelope) ─┐
voice ...                     ─┼→ filter → volume → AnalyserNode → speakers
                               │                        │
useControls values ─→ update() ┘                        └→ <Waveform analyser />
```

### The engine lives outside React

Keep the audio graph in a plain module (the starter's `createSynth(settings)` returns `noteOn`, `noteOff`, `allOff`, `update`, `close` and the `analyser`). React only holds the synth object and the list of held notes. Never create nodes in render, and never put an `AudioParam` value in React state.

### Starting audio

Browsers only let an `AudioContext` start from a user gesture: a click or a key press. Create the context **in the handler for the first note**, not on load, and call `context.resume()` on each note in case the browser suspended it. Until then, show what will happen ("Press a key or click the keyboard to play. Audio starts with the first note."), with the space for it reserved so nothing moves when audio starts.

### Voices and envelopes

Each note is a voice: oscillators into a `GainNode` whose gain is the envelope. Schedule the envelope on the audio clock, not with timers:

- **Attack:** `setValueAtTime(0.0001, now)` then `exponentialRampToValueAtTime(1, now + attack)`. Exponential ramps can't start or end at 0, hence the tiny value.
- **Decay to sustain:** `setTargetAtTime(sustain, peak, decay / 3)`. A third of the decay time gets about 95% of the way there.
- **Release:** `cancelScheduledValues(now)`, hold the current value, ramp to 0.0001 over the release, then `stop()` the oscillators just after. Without the stop, released voices keep running silently.

Parameter changes on running nodes use `setTargetAtTime(value, now, 0.01)`, so dragging a slider glides instead of clicking.

### Showing sound

`Waveform` draws from an `AnalyserNode` in its own frame loop, so audio never causes React renders:

```tsx
<Waveform analyser={synth?.analyser} mode="wave" className="h-40" />
<Waveform analyser={synth?.analyser} mode="spectrum" bars={64} className="h-24" />
```

Before there is an analyser it draws silence: a flat line, or flat bars. For a decoded clip, pass `data` (samples from -1 to 1, such as `audioBuffer.getChannelData(0)`) and a `playhead` from 0 to 1 instead.

## Wiring to Substrate chrome

### Keyboard

The computer keyboard is the instrument. The home row plays white keys and the row above plays black keys, as in most music software:

| Keys | Purpose |
| --- | --- |
| A S D F G H J K L ; | White keys, C upwards |
| W E T Y U O P | Black keys |
| Z / X | Octave down / up |
| Esc | Stop all notes |

Notes need keydown **and** keyup, so they use their own listeners rather than `createKeyboardShortcuts` (which only handles keydown). In them:

- Ignore `event.repeat`, modified keys, and keys typed into inputs.
- Remember which note each key started, and stop that note on keyup. If the octave changed in between, the key must still stop the note it started.
- Stop everything on window `blur`: keys released while the window is in the background never send keyup.
- Before changing octave, stop held notes, or they are stranded.

Register the octave and stop keys with `createKeyboardShortcuts`, and list everything in `ShortcutOverlay`. Don't give `useControls` sliders single-letter shortcuts here: every letter on the home rows is a note.

### On-screen keyboard

Render keys as elements with `data-note`. On `pointerdown`, capture the pointer, then on every `pointermove` find the key under it with `document.elementFromPoint(...).closest("[data-note]")` and switch notes when it changes, which gives glissandos. Release on `pointerup` and `pointercancel`. Mark held keys with `data-held`, whether a key, a click or code started them.

### Panels

One `useControls` call per section, rendered together with `<Controls />` in the right `Panel`:

```tsx
const envelope = useControls("Envelope", {
	attack: [0.01, 0, 2, 0.01],
	decay: [0.3, 0.01, 2, 0.01],
	sustain: [0.6, 0, 1, 0.01],
	release: [0.4, 0.01, 4, 0.01],
}, { persist: true })
```

Push changes into the running synth in an effect: `synth?.update(settings)`. Panels get versions and reset, which stand in for undo on parameters. Copying a panel's values gives an agent the tuned sound to paste back as the new defaults.

### Status bar

Whether audio is running (and the sample rate once it is), the waveform, and the held notes by name ("C3 D♯3"), with a fixed-width "No notes held" when there are none.

## Theming

- `Waveform` reads `--waveform-line` (falls back to `--foreground`), `--waveform-axis` (`--border`) and `--waveform-playhead` (`--primary`), and repaints when the theme changes.
- Put waveforms on `bg-background` cards with a `ring-1 ring-foreground/10` over the `bg-canvas` surface.
- Piano keys are content: white keys stay light and black keys dark in both themes, but give white keys a border that shows on dark (`dark:border-neutral-500`).

## Craft rules

The general rules are in **scaffold-playground**: 28px controls, named transitions, tokens in chrome, tabular numbers, labels on icon buttons, saved state restored before the first paint. On this surface also:

- **Never start audio on load.** The first note starts it, and the page says so.
- **No clicks or pops:** every gain change is a ramp or `setTargetAtTime`, never a jump.
- **No stuck notes:** keyup, pointerup, pointercancel, blur, octave changes and Esc all release.
- **Keep the master volume modest** (the starter scales it by 0.4) so a chord doesn't clip, and offer a volume control.
- **The visualiser never renders React.** `Waveform` has its own loop; don't copy analyser data into state.
- **Close the context** when the synth is replaced or the component unmounts.

### Before you say it's done

Some of these need a browser, and some need ears. If you can't run the app or hear it, do the checks you can, such as the build and typecheck, and finish your report with a plain list of the ones you couldn't do. Never say it works when you only know it compiles.

1. `npm run build` passes and the console is clean, before and after the first note.
2. Open it in light and dark. The waveforms, the keys and their labels are readable in both.
3. Play a note from the keyboard and from the screen. The oscilloscope and spectrum move; the status bar names the note.
4. Hold a chord, then release the keys in a different order. Every note stops.
5. Hold a key, switch to another window, come back: nothing is stuck. Change octave while holding: nothing is stuck.
6. Drag each parameter while a note sounds: it changes smoothly, without clicks.
7. Type in any text field: no notes play.
8. Reload. The parameters and the octave come back.

## What to build

- **Synth:** more oscillators, an LFO, presets, MIDI input with `navigator.requestMIDIAccess`
- **Sound effect designer:** one-shot sounds (jumps, coins, lasers) from a few parameters, export as WAV with `OfflineAudioContext`
- **Drum machine / step sequencer:** a grid of steps, scheduled ahead on the audio clock rather than with timers
- **Visualiser:** microphone input with `getUserMedia`, or a dropped file, into the same `Waveform`s
- **Sample editor:** a decoded clip in `Waveform` with `data` and `playhead`, trim and fade handles

## Related reference skills

- **scaffold-playground** — the craft rules and the checklist to run before you say it's done
- **substrate-controls** — useControls and Controls for the parameters
- **substrate-scaffold** — Toolbar, Panel, StatusBar
- **substrate-interaction** — createKeyboardShortcuts
- **substrate-feedback** — ShortcutOverlay, EmptyState
