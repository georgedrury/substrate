"use client"

import { useState } from "react"
import { CodeArea, type CodeAreaError } from "@/registry/substrate/components/code-area"

const START = `{
  "name": "Sunset",
  "colours": ["#ff7a59", "#ffb86b", "#6b5bff"],
  "angle": 135
}`

// JSON.parse reports a character position; turn it into a line for the gutter
function validate(source: string): CodeAreaError[] {
	try {
		JSON.parse(source)
		return []
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error)
		const position = Number(message.match(/position (\d+)/)?.[1])
		const line = Number.isFinite(position) ? source.slice(0, position).split("\n").length : 1
		return [{ line, message: message.replace(/^JSON\.parse: /, "") }]
	}
}

export default function CodeAreaDemo() {
	const [source, setSource] = useState(START)

	return (
		<CodeArea
			aria-label="Gradient settings"
			className="h-56 w-full max-w-md"
			value={source}
			onChange={setSource}
			errors={validate(source)}
			language="JSON"
		/>
	)
}
