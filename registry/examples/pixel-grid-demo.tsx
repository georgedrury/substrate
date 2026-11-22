"use client"

import { useState } from "react"
import { RiPencilLine, RiPaintFill, RiEraserLine } from "@remixicon/react"
import { PixelGrid, type PixelGridStroke } from "@/registry/substrate/components/pixel-grid"
import { SwatchPalette } from "@/registry/substrate/components/swatch-palette"
import { ToggleGroup, ToggleGroupItem } from "@/registry/substrate/components/toggle-group"
import { createPixels, floodFill, setPixels, type Pixel } from "@/registry/substrate/lib/pixel"

const SIZE = 12
const PALETTE = ["#1f2937", "#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#a855f7", "#f472b6", "#f8fafc"]

// A small heart so the grid isn't empty
const HEART = [
	"............",
	"..##....##..",
	".####..####.",
	"############",
	"############",
	"############",
	".##########.",
	"..########..",
	"...######...",
	"....####....",
	".....##.....",
	"............",
]

function startingPixels(): Pixel[] {
	const pixels = createPixels(SIZE, SIZE)
	HEART.forEach((row, y) => [...row].forEach((char, x) => {
		if (char === "#") pixels[y * SIZE + x] = "#ef4444"
	}))
	return pixels
}

type Tool = "pencil" | "fill" | "eraser"

export default function PixelGridDemo() {
	const [pixels, setPixelsState] = useState(startingPixels)
	const [colour, setColour] = useState(PALETTE[4])
	const [tool, setTool] = useState<Tool>("pencil")

	const handleStroke = ({ cells, phase }: PixelGridStroke) => {
		if (phase === "end" || cells.length === 0) return
		if (tool === "fill") {
			if (phase === "start") setPixelsState((current) => floodFill(current, SIZE, SIZE, cells[0].x, cells[0].y, colour))
			return
		}
		const paint = tool === "eraser" ? null : colour
		setPixelsState((current) => setPixels(current, SIZE, SIZE, cells, paint))
	}

	return (
		<div className="flex flex-wrap items-start gap-6">
			<PixelGrid
				aria-label="Sprite"
				width={SIZE}
				height={SIZE}
				pixels={pixels}
				cellSize={20}
				onStroke={handleStroke}
			/>
			<div className="flex w-44 flex-col gap-3">
				<ToggleGroup
					type="single"
					value={tool}
					onValueChange={(value) => value && setTool(value as Tool)}
					aria-label="Tool"
				>
					<ToggleGroupItem value="pencil" aria-label="Pencil">
						<RiPencilLine />
					</ToggleGroupItem>
					<ToggleGroupItem value="fill" aria-label="Fill">
						<RiPaintFill />
					</ToggleGroupItem>
					<ToggleGroupItem value="eraser" aria-label="Eraser">
						<RiEraserLine />
					</ToggleGroupItem>
				</ToggleGroup>
				<SwatchPalette colours={PALETTE} value={colour} onSelect={setColour} columns={4} />
			</div>
		</div>
	)
}
