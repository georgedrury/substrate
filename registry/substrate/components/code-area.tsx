"use client"

import { useRef } from "react"
import { cn } from "@/lib/utils"

// ── Types ──

type CodeAreaError = {
	/** 1-based line number */
	line: number
	message: string
}

type CodeAreaProps = {
	value: string
	onChange: (value: string) => void
	/** Marked in the gutter and on the line; the first is shown under the code */
	errors?: CodeAreaError[]
	/** Spaces inserted by Tab */
	tabSize?: number
	readOnly?: boolean
	placeholder?: string
	/** Shown in the footer, e.g. "GLSL" */
	language?: string
}

// The gutter and the error highlights are positioned by line, so every line
// must be exactly this tall
const LINE_HEIGHT = 20
const PADDING_Y = 8

// insertText keeps the browser's own undo history; setRangeText is the fallback
function insert(textarea: HTMLTextAreaElement, text: string) {
	textarea.focus()
	const inserted = typeof document.execCommand === "function" && document.execCommand("insertText", false, text)
	if (!inserted) {
		textarea.setRangeText(text, textarea.selectionStart, textarea.selectionEnd, "end")
		textarea.dispatchEvent(new Event("input", { bubbles: true }))
	}
}

// ── CodeArea ──

function CodeArea({
	value,
	onChange,
	errors = [],
	tabSize = 2,
	readOnly,
	placeholder,
	language,
	className,
	"aria-label": ariaLabel,
	...props
}: CodeAreaProps & Omit<React.ComponentProps<"div">, "onChange">) {
	const textareaRef = useRef<HTMLTextAreaElement>(null)
	const gutterRef = useRef<HTMLDivElement>(null)
	const highlightRef = useRef<HTMLDivElement>(null)
	// After Escape, Tab moves focus on instead of indenting, so the field never traps the keyboard
	const releaseTab = useRef(false)

	const lineCount = value.split("\n").length
	const errorLines = new Map(errors.map((error) => [error.line, error.message]))
	const firstError = errors[0]

	const syncScroll = () => {
		const textarea = textareaRef.current
		if (!textarea) return
		const offset = `translateY(${-textarea.scrollTop}px)`
		if (gutterRef.current) gutterRef.current.style.transform = offset
		// Error rows span the full width, so they only follow vertical scrolling
		if (highlightRef.current) highlightRef.current.style.transform = offset
	}

	const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
		const textarea = event.currentTarget
		if (readOnly) return

		if (event.key === "Escape") {
			releaseTab.current = true
			return
		}

		if (event.key === "Tab" && !releaseTab.current && !event.metaKey && !event.ctrlKey && !event.altKey) {
			event.preventDefault()
			const indent = " ".repeat(tabSize)
			if (!event.shiftKey) {
				insert(textarea, indent)
				return
			}
			// Shift+Tab removes one indent from the start of the current line
			const start = value.lastIndexOf("\n", textarea.selectionStart - 1) + 1
			const leading = value.slice(start, start + tabSize).match(/^ */)?.[0].length ?? 0
			if (leading === 0) return
			const caret = textarea.selectionStart
			textarea.setSelectionRange(start, start + leading)
			insert(textarea, "")
			const back = Math.max(start, caret - leading)
			textarea.setSelectionRange(back, back)
			return
		}

		// A new line keeps the current line's indent
		if (event.key === "Enter" && !event.metaKey && !event.ctrlKey && !event.altKey) {
			const start = value.lastIndexOf("\n", textarea.selectionStart - 1) + 1
			const indent = value.slice(start).match(/^[ \t]*/)?.[0] ?? ""
			if (indent.length === 0) return
			event.preventDefault()
			insert(textarea, `\n${indent}`)
		}
	}

	return (
		<div
			data-slot="code-area"
			className={cn(
				"flex min-h-0 flex-col overflow-hidden rounded-md border border-input bg-input/20 font-mono text-xs",
				"focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50",
				className,
			)}
			{...props}
		>
			<div className="relative flex min-h-0 flex-1">
				{/* Line numbers */}
				<div
					aria-hidden
					className="relative w-10 shrink-0 overflow-hidden border-r border-border/60 bg-muted/40 text-right text-muted-foreground tabular-nums select-none"
				>
					<div ref={gutterRef} style={{ paddingTop: PADDING_Y, paddingBottom: PADDING_Y }}>
						{Array.from({ length: lineCount }, (_, index) => {
							const message = errorLines.get(index + 1)
							return (
								<div
									key={index}
									title={message}
									className={cn("pr-2", message && "bg-destructive/15 font-medium text-destructive")}
									style={{ height: LINE_HEIGHT, lineHeight: `${LINE_HEIGHT}px` }}
								>
									{index + 1}
								</div>
							)
						})}
					</div>
				</div>

				<div className="relative min-w-0 flex-1">
					{/* Error rows sit behind the transparent textarea */}
					<div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
						<div ref={highlightRef} style={{ paddingTop: PADDING_Y }}>
							{Array.from({ length: lineCount }, (_, index) => (
								<div
									key={index}
									className={cn(errorLines.has(index + 1) && "bg-destructive/10")}
									style={{ height: LINE_HEIGHT }}
								/>
							))}
						</div>
					</div>
					<textarea
						ref={textareaRef}
						value={value}
						onChange={(event) => onChange(event.target.value)}
						onKeyDown={handleKeyDown}
						onKeyUp={(event) => {
							if (event.key !== "Escape" && event.key !== "Tab") releaseTab.current = false
						}}
						onBlur={() => {
							releaseTab.current = false
						}}
						onScroll={syncScroll}
						readOnly={readOnly}
						placeholder={placeholder}
						aria-label={ariaLabel ?? "Code"}
						aria-invalid={errors.length > 0 || undefined}
						spellCheck={false}
						autoCapitalize="off"
						autoComplete="off"
						autoCorrect="off"
						wrap="off"
						className="absolute inset-0 resize-none overflow-auto bg-transparent px-3 whitespace-pre text-foreground caret-foreground outline-none placeholder:text-muted-foreground"
						style={{ lineHeight: `${LINE_HEIGHT}px`, paddingTop: PADDING_Y, paddingBottom: PADDING_Y, tabSize }}
					/>
				</div>
			</div>

			{(firstError || language) && (
				<div
					role={firstError ? "alert" : undefined}
					className={cn(
						"flex h-7 shrink-0 items-center gap-2 border-t border-border/60 px-3 font-sans",
						firstError ? "bg-destructive/10 text-destructive" : "text-muted-foreground",
					)}
				>
					{firstError ? (
						<span className="truncate">
							<span className="font-medium tabular-nums">Line {firstError.line}:</span> {firstError.message}
							{errors.length > 1 && ` (and ${errors.length - 1} more)`}
						</span>
					) : (
						<span>{language}</span>
					)}
				</div>
			)}
		</div>
	)
}

export { CodeArea, type CodeAreaProps, type CodeAreaError }
