"use client"

import { useMemo } from "react"
import { useDocumentStore } from "@/stores/substrate/document-store"
import {
	downloadFile,
	elementsToPng,
	elementsToSvg,
	type PngExportOptions,
} from "@/components/substrate/export"
import type { DesignElement } from "@/lib/substrate/types"

/** "auto" exports the selection when there is one and the whole board otherwise */
export type ExportScope = "auto" | "selection" | "board"

export interface CanvasExportOptions extends PngExportOptions {
	scope?: ExportScope
	/** Without an extension. Defaults to the element's name, or "selection" or "board" */
	filename?: string
}

/** The visible elements to export, back to front, and a file name for them */
function exportTarget(scope: ExportScope): { elements: DesignElement[]; name: string } {
	const { elements, elementOrder, selectedIds } = useDocumentStore.getState()
	const useSelection = scope === "selection" || (scope === "auto" && selectedIds.size > 0)
	const ids = useSelection ? elementOrder.filter((id) => selectedIds.has(id)) : elementOrder
	const picked = ids.map((id) => elements[id]).filter((el) => el && el.visible)
	const name =
		useSelection && picked.length === 1
			? picked[0].name.trim().replace(/[\\/:*?"<>|]+/g, "-") || "selection"
			: useSelection
				? "selection"
				: "board"
	return { elements: picked, name }
}

/**
 * Download the board or the selection as PNG or SVG. Each call returns false,
 * and downloads nothing, when there is nothing visible to export.
 *
 * ```tsx
 * const { exportPng, exportSvg } = useCanvasExport()
 * <button onClick={() => exportPng({ scale: 2 })}>Export PNG</button>
 * ```
 */
export function useCanvasExport() {
	return useMemo(
		() => ({
			exportPng: async ({ scope = "auto", filename, ...options }: CanvasExportOptions = {}) => {
				const { elements, name } = exportTarget(scope)
				if (elements.length === 0) return false
				downloadFile(await elementsToPng(elements, options), `${filename ?? name}.png`)
				return true
			},
			exportSvg: ({ scope = "auto", filename, ...options }: CanvasExportOptions = {}) => {
				const { elements, name } = exportTarget(scope)
				if (elements.length === 0) return false
				downloadFile(elementsToSvg(elements, options), `${filename ?? name}.svg`)
				return true
			},
		}),
		[],
	)
}
