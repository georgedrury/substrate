"use client"

import { useEffect, useCallback, useRef } from "react"

type UseClipboardOptions<T> = {
	/** Return the items to copy from the current selection */
	onCopy: () => T[]
	/** Called when pasting – receives the deserialized items */
	onPaste: (items: T[]) => void
	/** Called when cutting – return items to copy, then they'll be removed */
	onCut?: () => T[]
	/** Custom serialization (defaults to JSON) */
	serialize?: (items: T[]) => string
	/**
	 * Custom deserialization (defaults to JSON). Throw for data that isn't
	 * yours, so pasting text copied from elsewhere is left alone.
	 */
	deserialize?: (data: string) => T[]
	/** Clipboard format the items are also stored under, next to plain text */
	dataType?: string
	/** Disable the hook */
	disabled?: boolean
}

function isEditable(target: EventTarget | null): boolean {
	const el = target as HTMLElement | null
	return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)
}

// Text selected on the page is the user's, so a copy should keep doing what
// the browser does with it
function hasTextSelection(): boolean {
	const selection = window.getSelection()
	return !!selection && !selection.isCollapsed && selection.toString().length > 0
}

/**
 * Copy, cut and paste for app data. Keyboard shortcuts go through the
 * browser's own copy, cut and paste events, so the system clipboard works
 * without a permission prompt. `copy`, `cut` and `paste` are also returned for
 * menu items; those use the async clipboard API, which may prompt to paste.
 */
function useClipboard<T>({
	onCopy,
	onPaste,
	onCut,
	serialize = (items) => JSON.stringify(items),
	deserialize = (data) => JSON.parse(data) as T[],
	dataType = "application/x-substrate+json",
	disabled,
}: UseClipboardOptions<T>) {
	// Used when the system clipboard can't be read or written
	const clipboardRef = useRef<string | null>(null)

	// Handlers change every render; the listeners read the latest ones
	const latest = useRef({ onCopy, onPaste, onCut, serialize, deserialize })
	useEffect(() => {
		latest.current = { onCopy, onPaste, onCut, serialize, deserialize }
	})

	const tryPaste = useCallback((data: string | null | undefined): boolean => {
		if (!data) return false
		let items: T[]
		try {
			items = latest.current.deserialize(data)
		} catch {
			return false
		}
		if (!Array.isArray(items) || items.length === 0) return false
		latest.current.onPaste(items)
		return true
	}, [])

	const copy = useCallback(() => {
		const items = latest.current.onCopy()
		if (items.length === 0) return
		clipboardRef.current = latest.current.serialize(items)
		navigator.clipboard?.writeText(clipboardRef.current).catch(() => {})
	}, [])

	const cut = useCallback(() => {
		const { onCut: cutItems, onCopy: copyItems, serialize: write } = latest.current
		const items = cutItems ? cutItems() : copyItems()
		if (items.length === 0) return
		clipboardRef.current = write(items)
		navigator.clipboard?.writeText(clipboardRef.current).catch(() => {})
	}, [])

	const paste = useCallback(async () => {
		let text: string | null = null
		try {
			text = await navigator.clipboard.readText()
		} catch {
			// Not allowed: fall back to what was copied here
		}
		if (!tryPaste(text)) tryPaste(clipboardRef.current)
	}, [tryPaste])

	useEffect(() => {
		if (disabled) return

		const write = (event: ClipboardEvent, items: T[]) => {
			const data = latest.current.serialize(items)
			clipboardRef.current = data
			event.clipboardData?.setData("text/plain", data)
			event.clipboardData?.setData(dataType, data)
			event.preventDefault()
		}

		const handleCopy = (event: ClipboardEvent) => {
			if (isEditable(event.target) || hasTextSelection()) return
			const items = latest.current.onCopy()
			if (items.length > 0) write(event, items)
		}

		const handleCut = (event: ClipboardEvent) => {
			if (isEditable(event.target) || hasTextSelection()) return
			const { onCut: cutItems, onCopy: copyItems } = latest.current
			// Read the items before they are removed
			if (copyItems().length === 0) return
			const items = cutItems ? cutItems() : copyItems()
			if (items.length > 0) write(event, items)
		}

		const handlePaste = (event: ClipboardEvent) => {
			if (isEditable(event.target)) return
			const data = event.clipboardData
			const pasted =
				tryPaste(data?.getData(dataType)) ||
				tryPaste(data?.getData("text/plain")) ||
				// Some browsers drop custom formats; what was copied here still works
				(!data?.getData("text/plain") && tryPaste(clipboardRef.current))
			if (pasted) event.preventDefault()
		}

		document.addEventListener("copy", handleCopy)
		document.addEventListener("cut", handleCut)
		document.addEventListener("paste", handlePaste)
		return () => {
			document.removeEventListener("copy", handleCopy)
			document.removeEventListener("cut", handleCut)
			document.removeEventListener("paste", handlePaste)
		}
	}, [dataType, disabled, tryPaste])

	return { copy, cut, paste }
}

export { useClipboard, type UseClipboardOptions }
