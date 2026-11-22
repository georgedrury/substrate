"use client"

import { useEffect, useRef } from "react"
import { cn } from "@/lib/utils"

// ── Types ──

type WaveformMode = "wave" | "spectrum"

type WaveformProps = {
	/**
	 * Draw live from a Web Audio analyser. The component runs its own frame
	 * loop, so audio never causes React renders.
	 */
	analyser?: AnalyserNode | null
	/** Draw a fixed set of samples from -1 to 1 instead, e.g. a decoded clip */
	data?: ArrayLike<number> | null
	/** "wave" is an oscilloscope; "spectrum" shows frequency bars, flat until an analyser is given */
	mode?: WaveformMode
	/** Position of a playhead over `data`, from 0 to 1 */
	playhead?: number
	/** Number of bars in spectrum mode */
	bars?: number
}

function cssColour(el: Element, name: string, fallback: string): string {
	const styles = getComputedStyle(el)
	return styles.getPropertyValue(name).trim() || styles.getPropertyValue(fallback).trim() || "#888"
}

// Frequencies are heard logarithmically, so each bar covers a wider band
// than the one before it
function spectrumBars(bins: Uint8Array, count: number): number[] {
	const bars: number[] = []
	const max = bins.length
	for (let i = 0; i < count; i++) {
		const from = Math.floor(Math.pow(max, i / count))
		const to = Math.max(from + 1, Math.floor(Math.pow(max, (i + 1) / count)))
		let peak = 0
		for (let j = from; j < Math.min(to, max); j++) peak = Math.max(peak, bins[j])
		bars.push(peak / 255)
	}
	return bars
}

// ── Waveform ──

function Waveform({
	analyser,
	data,
	mode = "wave",
	playhead,
	bars = 48,
	className,
	"aria-label": ariaLabel,
	...props
}: WaveformProps & React.ComponentProps<"div">) {
	const containerRef = useRef<HTMLDivElement>(null)
	const canvasRef = useRef<HTMLCanvasElement>(null)

	useEffect(() => {
		const canvas = canvasRef.current
		const container = containerRef.current
		const ctx = canvas?.getContext("2d")
		if (!canvas || !container || !ctx) return

		let frame = 0
		let width = 0
		let height = 0
		const timeData = analyser ? new Float32Array(analyser.fftSize) : null
		const freqData = analyser ? new Uint8Array(analyser.frequencyBinCount) : null

		const resize = () => {
			const ratio = window.devicePixelRatio || 1
			width = container.clientWidth
			height = container.clientHeight
			canvas.width = Math.round(width * ratio)
			canvas.height = Math.round(height * ratio)
			ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
		}

		const drawWave = (samples: ArrayLike<number>, colour: string) => {
			const mid = height / 2
			ctx.strokeStyle = colour
			ctx.lineWidth = 1.5
			ctx.lineJoin = "round"
			ctx.beginPath()
			const count = samples.length
			if (count === 0) {
				ctx.moveTo(0, mid)
				ctx.lineTo(width, mid)
			} else if (count <= width * 2) {
				for (let i = 0; i < count; i++) {
					const x = (i / Math.max(1, count - 1)) * width
					const y = mid - Math.max(-1, Math.min(1, samples[i])) * (mid - 2)
					if (i === 0) ctx.moveTo(x, y)
					else ctx.lineTo(x, y)
				}
			} else {
				// More samples than pixels: draw each column's range so peaks stay visible
				const perColumn = count / width
				for (let x = 0; x < width; x++) {
					let low = 1
					let high = -1
					const end = Math.min(count, Math.floor((x + 1) * perColumn))
					for (let i = Math.floor(x * perColumn); i < end; i++) {
						low = Math.min(low, samples[i])
						high = Math.max(high, samples[i])
					}
					ctx.moveTo(x + 0.5, mid - high * (mid - 2))
					ctx.lineTo(x + 0.5, mid - low * (mid - 2) + 0.5)
				}
			}
			ctx.stroke()
		}

		const draw = () => {
			const line = cssColour(canvas, "--waveform-line", "--foreground")
			const axis = cssColour(canvas, "--waveform-axis", "--border")
			const head = cssColour(canvas, "--waveform-playhead", "--primary")
			ctx.clearRect(0, 0, width, height)

			// The centre line is the wave's zero; spectrum bars grow from the bottom instead
			if (mode !== "spectrum") {
				ctx.strokeStyle = axis
				ctx.lineWidth = 1
				ctx.beginPath()
				ctx.moveTo(0, Math.round(height / 2) + 0.5)
				ctx.lineTo(width, Math.round(height / 2) + 0.5)
				ctx.stroke()
			}

			if (mode === "spectrum") {
				// Without an analyser there is nothing to measure, so show silence
				let values: number[] = []
				if (analyser && freqData) {
					analyser.getByteFrequencyData(freqData)
					values = spectrumBars(freqData, bars)
				}
				const gap = 2
				const barWidth = Math.max(1, (width - gap * (bars - 1)) / bars)
				ctx.fillStyle = analyser ? line : axis
				for (let index = 0; index < bars; index++) {
					const barHeight = Math.max(1, (values[index] ?? 0) * (height - 4))
					ctx.fillRect(index * (barWidth + gap), height - barHeight, barWidth, barHeight)
				}
			} else if (analyser && timeData) {
				analyser.getFloatTimeDomainData(timeData)
				drawWave(timeData, line)
			} else {
				drawWave(data ?? [], line)
				if (playhead !== undefined) {
					const x = Math.round(Math.max(0, Math.min(1, playhead)) * width) + 0.5
					ctx.strokeStyle = head
					ctx.beginPath()
					ctx.moveTo(x, 0)
					ctx.lineTo(x, height)
					ctx.stroke()
				}
			}
		}

		const loop = () => {
			draw()
			frame = requestAnimationFrame(loop)
		}

		resize()
		const observer = new ResizeObserver(() => {
			resize()
			draw()
		})
		observer.observe(container)

		// Only a live analyser needs a frame loop; fixed data draws on change
		if (analyser) frame = requestAnimationFrame(loop)
		else draw()

		// Colours come from CSS variables, so repaint when the theme flips
		const themeObserver = new MutationObserver(() => draw())
		themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "style"] })

		return () => {
			cancelAnimationFrame(frame)
			observer.disconnect()
			themeObserver.disconnect()
		}
	}, [analyser, data, mode, playhead, bars])

	return (
		<div
			ref={containerRef}
			data-slot="waveform"
			role="img"
			aria-label={ariaLabel ?? (mode === "spectrum" ? "Frequency spectrum" : "Waveform")}
			className={cn("relative h-24 w-full overflow-hidden", className)}
			{...props}
		>
			<canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
		</div>
	)
}

export { Waveform, type WaveformProps, type WaveformMode }
