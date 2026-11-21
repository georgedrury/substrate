"use client"

import { useEffect, useRef, useState } from "react"
import { RiPlayFill, RiStopFill } from "@remixicon/react"
import { Waveform, type WaveformMode } from "@/registry/substrate/components/waveform"
import { ToggleGroup, ToggleGroupItem } from "@/registry/substrate/components/toggle-group"

// Browsers only let audio start from a click, so the graph is built on Play
export default function WaveformDemo() {
	const [analyser, setAnalyser] = useState<AnalyserNode | null>(null)
	const [mode, setMode] = useState<WaveformMode>("wave")
	const audio = useRef<{ context: AudioContext; oscillators: OscillatorNode[] } | null>(null)

	const stop = () => {
		audio.current?.oscillators.forEach((oscillator) => oscillator.stop())
		void audio.current?.context.close()
		audio.current = null
		setAnalyser(null)
	}

	const play = () => {
		const context = new AudioContext()
		const gain = context.createGain()
		gain.gain.value = 0.08
		const node = context.createAnalyser()
		node.fftSize = 2048
		// A soft chord: three detuned waves
		const oscillators = [220, 277.18, 329.63].map((frequency, index) => {
			const oscillator = context.createOscillator()
			oscillator.type = index === 0 ? "sawtooth" : "triangle"
			oscillator.frequency.value = frequency
			oscillator.connect(gain)
			oscillator.start()
			return oscillator
		})
		gain.connect(node)
		node.connect(context.destination)
		audio.current = { context, oscillators }
		setAnalyser(node)
	}

	useEffect(() => () => stop(), [])

	return (
		<div className="flex w-full max-w-lg flex-col gap-3">
			<div className="flex items-center gap-2">
				<button
					type="button"
					onClick={analyser ? stop : play}
					className="inline-flex h-7 items-center gap-1.5 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground transition-[background-color,transform] hover:bg-primary/90 active:scale-[0.96]"
				>
					{analyser ? <RiStopFill className="size-3.5" /> : <RiPlayFill className="size-3.5" />}
					{analyser ? "Stop" : "Play chord"}
				</button>
				<ToggleGroup
					type="single"
					value={mode}
					onValueChange={(value) => value && setMode(value as WaveformMode)}
					aria-label="View"
				>
					<ToggleGroupItem value="wave">Wave</ToggleGroupItem>
					<ToggleGroupItem value="spectrum">Spectrum</ToggleGroupItem>
				</ToggleGroup>
			</div>
			<Waveform analyser={analyser} mode={mode} className="h-28 rounded-md bg-muted/40" />
		</div>
	)
}
