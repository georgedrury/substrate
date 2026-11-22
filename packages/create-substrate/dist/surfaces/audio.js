export const audio = {
    components: [
        "toolbar",
        "panel",
        "waveform",
        "controls",
        "status-bar",
        "shortcut-overlay",
        "keyboard-shortcuts",
    ],
    app: () => `import { useEffect, useRef, useState } from "react"
import { Waveform } from "@/components/substrate/waveform"
import { Toolbar, ToolbarSeparator } from "@/components/substrate/toolbar"
import { Panel } from "@/components/substrate/panel"
import { Controls } from "@/components/substrate/controls"
import { useControls } from "@/hooks/substrate/use-controls"
import {
  StatusBar,
  StatusBarItem,
  StatusBarSection,
  StatusBarSeparator,
} from "@/components/substrate/status-bar"
import { ShortcutOverlay } from "@/components/substrate/shortcut-overlay"
import { createKeyboardShortcuts } from "@/lib/substrate/keyboard-shortcuts"
import { cn } from "@/lib/utils"
import { WAVES, createSynth, isWave, noteName, type Synth, type SynthSettings } from "./synth"
import { RiAddLine, RiStopFill, RiSubtractLine } from "@remixicon/react"

// The computer keyboard plays like a piano: the home row is white keys, the
// row above is black keys, as in most DAWs
const KEY_OFFSETS: Record<string, number> = {
  a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11,
  k: 12, o: 13, l: 14, p: 15, ";": 16,
}
const KEY_LABELS = Object.fromEntries(Object.entries(KEY_OFFSETS).map(([key, offset]) => [offset, key.toUpperCase()]))

// Two octaves on screen, starting at C
const KEY_COUNT = 25
const BLACK = new Set([1, 3, 6, 8, 10])
const MIN_OCTAVE = 1
const MAX_OCTAVE = 6
const OCTAVE_KEY = "substrate-audio-octave"

function isBlack(offset: number) {
  return BLACK.has(offset % 12)
}

const ACTION_BUTTON =
  "inline-flex h-7 min-w-7 items-center justify-center gap-1.5 rounded-sm px-2 text-xs font-medium outline-none transition-[color,background-color,box-shadow,transform] active:scale-[0.96] hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50"

const SHORTCUT_GROUPS = [
  {
    heading: "Play",
    shortcuts: [
      { key: "A S D F G H J K L", label: "White keys" },
      { key: "W E T Y U O P", label: "Black keys" },
      { key: "Z", label: "Octave down" },
      { key: "X", label: "Octave up" },
      { key: "Esc", label: "Stop all notes" },
      { key: "?", label: "Shortcuts" },
    ],
  },
]

function loadOctave(): number {
  const saved = Number(localStorage.getItem(OCTAVE_KEY))
  return saved >= MIN_OCTAVE && saved <= MAX_OCTAVE ? saved : 3
}

export default function App() {
  const [octave, setOctave] = useState(loadOctave)
  const [held, setHeld] = useState<Set<number>>(() => new Set())
  const [synth, setSynth] = useState<Synth | null>(null)

  // Each useControls call is one panel; <Controls /> renders them all, in
  // order. Values are saved, and every panel has versions and reset.
  const oscillator = useControls("Oscillator", {
    wave: { type: "select", options: WAVES, default: "sawtooth" },
    detune: [8, 0, 50, 1],
  }, { persist: true })
  const envelope = useControls("Envelope", {
    attack: [0.01, 0, 2, 0.01],
    decay: [0.3, 0.01, 2, 0.01],
    sustain: [0.6, 0, 1, 0.01],
    release: [0.4, 0.01, 4, 0.01],
  }, { persist: true })
  const filter = useControls("Filter", {
    cutoff: [2400, 80, 12000, 10],
    resonance: [1, 0.1, 20, 0.1],
  }, { persist: true })
  const output = useControls("Output", {
    volume: [0.6, 0, 1, 0.01],
  }, { persist: true })

  const settings: SynthSettings = {
    wave: isWave(oscillator.wave) ? oscillator.wave : "sawtooth",
    detune: oscillator.detune,
    ...envelope,
    ...filter,
    volume: output.volume,
  }

  // Key handlers read these, so they register once
  const live = useRef({ synth, settings, octave })
  live.current = { synth, settings, octave }

  useEffect(() => {
    localStorage.setItem(OCTAVE_KEY, String(octave))
  }, [octave])

  // Push control changes into the running synth
  const settingsKey = JSON.stringify(settings)
  useEffect(() => {
    synth?.update(live.current.settings)
  }, [synth, settingsKey])

  useEffect(() => () => synth?.close(), [synth])

  // Which note each computer key started, so releasing it after an octave
  // change still stops the right one
  const pressedKeys = useRef(new Map<string, number>())

  const noteOn = (note: number) => {
    // The first note is the user gesture that's allowed to start audio
    let current = live.current.synth
    if (!current) {
      current = createSynth(live.current.settings)
      live.current.synth = current
      setSynth(current)
    }
    current.noteOn(note)
    setHeld((notes) => new Set(notes).add(note))
  }

  const noteOff = (note: number) => {
    live.current.synth?.noteOff(note)
    setHeld((notes) => {
      if (!notes.has(note)) return notes
      const next = new Set(notes)
      next.delete(note)
      return next
    })
  }

  const stopAll = () => {
    live.current.synth?.allOff()
    pressedKeys.current.clear()
    setHeld(new Set())
  }

  const shiftOctave = (direction: 1 | -1) => {
    // Held notes would be stranded in the old octave, so let them go first
    stopAll()
    setOctave((current) => Math.max(MIN_OCTAVE, Math.min(MAX_OCTAVE, current + direction)))
  }

  useEffect(() => {
    const isTyping = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)

    const down = (event: KeyboardEvent) => {
      if (event.repeat || event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return
      const key = event.key.toLowerCase()
      const offset = KEY_OFFSETS[key]
      if (offset === undefined || pressedKeys.current.has(key)) return
      event.preventDefault()
      const note = (live.current.octave + 1) * 12 + offset
      pressedKeys.current.set(key, note)
      noteOn(note)
    }
    const up = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase()
      const note = pressedKeys.current.get(key)
      if (note === undefined) return
      pressedKeys.current.delete(key)
      noteOff(note)
    }
    // Keys released while the window is in the background never send keyup
    const blur = () => stopAll()

    window.addEventListener("keydown", down)
    window.addEventListener("keyup", up)
    window.addEventListener("blur", blur)
    const disposeShortcuts = createKeyboardShortcuts([
      { key: "z", handler: () => shiftOctave(-1) },
      { key: "x", handler: () => shiftOctave(1) },
      { key: "escape", handler: stopAll },
    ])
    return () => {
      window.removeEventListener("keydown", down)
      window.removeEventListener("keyup", up)
      window.removeEventListener("blur", blur)
      disposeShortcuts()
    }
    // Handlers read state through live and refs, so this registers once
  }, [])

  // Pointer playing: press a key, then slide across others like a glissando
  const pointerNote = useRef<number | null>(null)
  const noteAt = (x: number, y: number) => {
    const element = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-note]")
    return element ? Number(element.dataset.note) : null
  }
  const movePointerNote = (note: number | null) => {
    if (note === pointerNote.current) return
    if (pointerNote.current !== null) noteOff(pointerNote.current)
    pointerNote.current = note
    if (note !== null) noteOn(note)
  }

  const base = (octave + 1) * 12
  const whiteKeys = Array.from({ length: KEY_COUNT }, (_, offset) => offset).filter((offset) => !isBlack(offset))
  const heldNames = [...held].sort((a, b) => a - b).map(noteName)

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
      <div className="flex min-h-0 flex-1">
        <main className="flex min-w-0 flex-1 flex-col gap-4 bg-canvas p-6 pb-32">
          <section aria-label="Oscilloscope" className="flex min-h-0 flex-1 flex-col gap-1.5">
            <h2 className="text-xs font-medium text-muted-foreground">Wave</h2>
            <div className="relative min-h-24 flex-1 rounded-lg bg-background ring-1 ring-foreground/10">
              <Waveform analyser={synth?.analyser} mode="wave" className="absolute inset-0 h-full" />
              {!synth && (
                // Reserved over the flat line, so nothing moves when audio starts
                <p className="absolute inset-x-0 top-1/2 mt-3 text-center text-xs text-muted-foreground">
                  Press a key or click the keyboard to play. Audio starts with the first note.
                </p>
              )}
            </div>
          </section>
          <section aria-label="Spectrum" className="flex h-32 shrink-0 flex-col gap-1.5">
            <h2 className="text-xs font-medium text-muted-foreground">Spectrum</h2>
            <div className="relative flex-1 rounded-lg bg-background ring-1 ring-foreground/10">
              <Waveform analyser={synth?.analyser} mode="spectrum" bars={64} className="absolute inset-0 h-full" />
            </div>
          </section>

          {/* On-screen keyboard */}
          <div
            role="group"
            aria-label="Keyboard"
            className="relative mx-auto flex h-36 shrink-0 touch-none select-none"
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId)
              movePointerNote(noteAt(event.clientX, event.clientY))
            }}
            onPointerMove={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                movePointerNote(noteAt(event.clientX, event.clientY))
              }
            }}
            onPointerUp={() => movePointerNote(null)}
            onPointerCancel={() => movePointerNote(null)}
          >
            {whiteKeys.map((offset) => {
              const note = base + offset
              return (
                <div
                  key={offset}
                  data-note={note}
                  role="img"
                  aria-label={noteName(note) + (KEY_LABELS[offset] ? ", key " + KEY_LABELS[offset] : "")}
                  data-held={held.has(note) || undefined}
                  className="relative flex w-10 items-end justify-center rounded-b-md border border-neutral-300 bg-white dark:border-neutral-500 pb-2 text-[10px] font-medium text-neutral-400 transition-[background-color] duration-75 not-first:-ml-px data-held:bg-neutral-200 dark:bg-neutral-200 dark:data-held:bg-neutral-400"
                >
                  {KEY_LABELS[offset]}
                </div>
              )
            })}
            {Array.from({ length: KEY_COUNT }, (_, offset) => offset)
              .filter(isBlack)
              .map((offset) => {
                const note = base + offset
                // A black key sits over the line between two white keys
                const whitesBefore = whiteKeys.filter((white) => white < offset).length
                return (
                  <div
                    key={offset}
                    data-note={note}
                    role="img"
                    aria-label={noteName(note) + (KEY_LABELS[offset] ? ", key " + KEY_LABELS[offset] : "")}
                    data-held={held.has(note) || undefined}
                    className="absolute top-0 z-10 flex h-[60%] w-6 items-end justify-center rounded-b-md bg-neutral-900 pb-1.5 text-[10px] font-medium text-neutral-400 transition-[background-color] duration-75 data-held:bg-neutral-600"
                    style={{ left: whitesBefore * 39 - 12 }}
                  >
                    {KEY_LABELS[offset]}
                  </div>
                )
              })}
          </div>
        </main>

        <Panel position="right" className="shrink-0">
          <Controls />
        </Panel>
      </div>

      <Toolbar className="gap-1">
        <button
          type="button"
          aria-label="Octave down"
          title="Octave down (Z)"
          className={ACTION_BUTTON}
          disabled={octave <= MIN_OCTAVE}
          onClick={() => shiftOctave(-1)}
        >
          <RiSubtractLine className="size-4" />
        </button>
        <span className="w-16 text-center text-xs tabular-nums">Octave {octave}</span>
        <button
          type="button"
          aria-label="Octave up"
          title="Octave up (X)"
          className={ACTION_BUTTON}
          disabled={octave >= MAX_OCTAVE}
          onClick={() => shiftOctave(1)}
        >
          <RiAddLine className="size-4" />
        </button>
        <ToolbarSeparator />
        <button type="button" title="Stop all notes (Esc)" className={ACTION_BUTTON} disabled={held.size === 0} onClick={stopAll}>
          <RiStopFill className="size-4" />
          Stop
        </button>
      </Toolbar>

      <StatusBar>
        <StatusBarSection align="left">
          <StatusBarItem>{synth ? \`\${(synth.sampleRate / 1000).toFixed(1)} kHz\` : "Audio off"}</StatusBarItem>
          <StatusBarSeparator />
          <StatusBarItem className="capitalize">{settings.wave}</StatusBarItem>
        </StatusBarSection>
        <StatusBarSection align="right">
          <StatusBarItem className={cn(heldNames.length === 0 && "text-muted-foreground")}>
            {heldNames.length > 0 ? heldNames.join(" ") : "No notes held"}
          </StatusBarItem>
        </StatusBarSection>
      </StatusBar>

      <ShortcutOverlay groups={SHORTCUT_GROUPS} />
    </div>
  )
}
`,
    files: {
        "src/synth.ts": () => `// A small polyphonic synth on the Web Audio API. Each note is two detuned
// oscillators through its own envelope, into one shared filter, the master
// volume and an analyser that the Waveform components read.
//
//   voice (osc + osc → envelope) ─┐
//   voice (osc + osc → envelope) ─┼→ filter → volume → analyser → speakers
//   voice ...                     ─┘

export type Wave = "sawtooth" | "square" | "triangle" | "sine"

export const WAVES: Wave[] = ["sawtooth", "square", "triangle", "sine"]

export function isWave(value: string): value is Wave {
  return WAVES.some((wave) => wave === value)
}

export type SynthSettings = {
  wave: Wave
  /** Spread between the two oscillators, in cents */
  detune: number
  attack: number
  decay: number
  sustain: number
  release: number
  /** Low-pass cutoff in Hz */
  cutoff: number
  resonance: number
  volume: number
}

type Voice = {
  oscillators: OscillatorNode[]
  envelope: GainNode
}

/** MIDI note number to frequency, A4 (69) = 440 Hz */
export function noteFrequency(note: number): number {
  return 440 * Math.pow(2, (note - 69) / 12)
}

const NOTE_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"]

export function noteName(note: number): string {
  return \`\${NOTE_NAMES[note % 12]}\${Math.floor(note / 12) - 1}\`
}

// Keeps a ramp from starting at exactly zero, which exponential ramps can't do
const SILENT = 0.0001

/**
 * Browsers only allow audio to start from a user gesture (a click or a key
 * press), so create the synth in the handler for the first note, never on load.
 */
export function createSynth(settings: SynthSettings) {
  const context = new AudioContext()
  const filter = context.createBiquadFilter()
  filter.type = "lowpass"
  const volume = context.createGain()
  const analyser = context.createAnalyser()
  analyser.fftSize = 2048
  analyser.smoothingTimeConstant = 0.8
  filter.connect(volume)
  volume.connect(analyser)
  analyser.connect(context.destination)

  let current = settings
  const voices = new Map<number, Voice>()

  const update = (next: SynthSettings) => {
    current = next
    const now = context.currentTime
    // Short glides so dragging a slider doesn't click
    filter.frequency.setTargetAtTime(next.cutoff, now, 0.01)
    filter.Q.setTargetAtTime(next.resonance, now, 0.01)
    volume.gain.setTargetAtTime(next.volume * 0.4, now, 0.01)
    for (const voice of voices.values()) {
      voice.oscillators.forEach((oscillator, index) => {
        oscillator.type = next.wave
        oscillator.detune.setTargetAtTime(index === 0 ? -next.detune / 2 : next.detune / 2, now, 0.01)
      })
    }
  }

  const release = (voice: Voice, seconds: number) => {
    const now = context.currentTime
    const gain = voice.envelope.gain
    gain.cancelScheduledValues(now)
    gain.setValueAtTime(Math.max(gain.value, SILENT), now)
    gain.exponentialRampToValueAtTime(SILENT, now + Math.max(0.01, seconds))
    voice.oscillators.forEach((oscillator) => oscillator.stop(now + seconds + 0.05))
  }

  const noteOn = (note: number) => {
    if (voices.has(note)) return
    void context.resume()
    const now = context.currentTime
    const { attack, decay, sustain, wave, detune } = current

    const envelope = context.createGain()
    envelope.gain.setValueAtTime(SILENT, now)
    const peak = now + Math.max(0.005, attack)
    envelope.gain.exponentialRampToValueAtTime(1, peak)
    // setTargetAtTime approaches the sustain level; a third of the decay time
    // as the time constant gets it about 95% of the way there in "decay"
    envelope.gain.setTargetAtTime(Math.max(sustain, SILENT), peak, Math.max(0.005, decay) / 3)
    envelope.connect(filter)

    const oscillators = [-detune / 2, detune / 2].map((cents) => {
      const oscillator = context.createOscillator()
      oscillator.type = wave
      oscillator.frequency.value = noteFrequency(note)
      oscillator.detune.value = cents
      oscillator.connect(envelope)
      oscillator.start(now)
      return oscillator
    })
    voices.set(note, { oscillators, envelope })
  }

  const noteOff = (note: number) => {
    const voice = voices.get(note)
    if (!voice) return
    voices.delete(note)
    release(voice, current.release)
  }

  const allOff = () => {
    for (const [note, voice] of voices) {
      voices.delete(note)
      release(voice, 0.05)
    }
  }

  const close = () => {
    allOff()
    void context.close()
  }

  update(settings)
  return { analyser, sampleRate: context.sampleRate, update, noteOn, noteOff, allOff, close }
}

export type Synth = ReturnType<typeof createSynth>
`,
    },
};
//# sourceMappingURL=audio.js.map