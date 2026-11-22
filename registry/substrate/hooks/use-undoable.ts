"use client"

import { useCallback, useRef, useState } from "react"

type UseUndoableOptions = {
	maxHistory?: number
}

type UseUndoableReturn<T> = {
	/** Push the current state onto the undo stack. Call before mutations. */
	pushSnapshot: (state: T) => void
	/**
	 * Undo: returns the previous state, or null if nothing to undo. Pass the
	 * current state so redo can bring it back; without it there is nothing to redo.
	 */
	undo: (current?: T) => T | null
	/** Redo: returns the next state, or null if nothing to redo. Pass the current state so it can be undone again. */
	redo: (current?: T) => T | null
	/** Whether there are states to undo to */
	canUndo: boolean
	/** Whether there are states to redo to */
	canRedo: boolean
	/** Number of undo states available */
	undoCount: number
	/** Number of redo states available */
	redoCount: number
	/** Clear all history */
	clear: () => void
}

function useUndoable<T>(options?: UseUndoableOptions): UseUndoableReturn<T> {
	const maxHistory = options?.maxHistory ?? 50
	const pastRef = useRef<T[]>([])
	const futureRef = useRef<T[]>([])
	// The stacks live in refs so undo and redo can return synchronously; the
	// counts are mirrored into state so rendering never reads a ref
	const [counts, setCounts] = useState({ undo: 0, redo: 0 })

	const rerender = useCallback(
		() =>
			setCounts({
				undo: pastRef.current.length,
				redo: futureRef.current.length,
			}),
		[],
	)

	const pushSnapshot = useCallback(
		(state: T) => {
			pastRef.current = [...pastRef.current.slice(-(maxHistory - 1)), state]
			futureRef.current = []
			rerender()
		},
		[maxHistory, rerender],
	)

	// The stacks only hold states the caller hands over, so undo and redo take
	// the current state and move it to the other stack
	const undo = useCallback(
		(current?: T): T | null => {
			if (pastRef.current.length === 0) return null
			const previous = pastRef.current[pastRef.current.length - 1]
			pastRef.current = pastRef.current.slice(0, -1)
			if (current !== undefined) futureRef.current = [current, ...futureRef.current]
			rerender()
			return previous
		},
		[rerender],
	)

	const redo = useCallback(
		(current?: T): T | null => {
			if (futureRef.current.length === 0) return null
			const next = futureRef.current[0]
			futureRef.current = futureRef.current.slice(1)
			if (current !== undefined) {
				pastRef.current = [...pastRef.current.slice(-(maxHistory - 1)), current]
			}
			rerender()
			return next
		},
		[maxHistory, rerender],
	)

	const clear = useCallback(() => {
		pastRef.current = []
		futureRef.current = []
		rerender()
	}, [rerender])

	return {
		pushSnapshot,
		undo,
		redo,
		canUndo: counts.undo > 0,
		canRedo: counts.redo > 0,
		undoCount: counts.undo,
		redoCount: counts.redo,
		clear,
	}
}

export { useUndoable, type UseUndoableOptions, type UseUndoableReturn }
