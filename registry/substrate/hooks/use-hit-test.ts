"use client"

import { useCallback } from "react"
import { useDocumentStore } from "@/stores/substrate/document-store"
import { useCanvasTransform } from "./use-canvas-transform"
import { getElementAtPoint, getHandleAtPoint } from "@/components/substrate/hit-test"
import { worldToScreen, selectionBounds } from "@/lib/substrate/math"
import type { Point, Handle, Bounds } from "@/lib/substrate/types"

export function useHitTest() {
  const elements = useDocumentStore((s) => s.elements)
  const elementOrder = useDocumentStore((s) => s.elementOrder)
  const selectedIds = useDocumentStore((s) => s.selectedIds)
  const { toWorld, camera } = useCanvasTransform()

  const getElementAtScreenPoint = useCallback(
    (screenPoint: Point): string | null => {
      const worldPoint = toWorld(screenPoint)
      return getElementAtPoint(worldPoint, elements, elementOrder)
    },
    [toWorld, elements, elementOrder],
  )

  /** The handle under the pointer: a single element's own, or the shared box around several */
  const getHandleAtScreenPoint = useCallback(
    (screenPoint: Point): Handle | null => {
      const selected = [...selectedIds].map((id) => elements[id]).filter((el) => el !== undefined)
      if (selected.length === 0) return null
      const box = selected.length === 1 ? selected[0] : selectionBounds(selected)
      if (!box) return null
      const rotation = selected.length === 1 ? selected[0].rotation : 0

      const topLeft = worldToScreen({ x: box.x, y: box.y }, camera)
      const screenBounds: Bounds = {
        x: topLeft.x,
        y: topLeft.y,
        width: box.width * camera.zoom,
        height: box.height * camera.zoom,
      }

      return getHandleAtPoint(screenPoint, screenBounds, camera.zoom, rotation)
    },
    [selectedIds, elements, camera],
  )

  return { getElementAtScreenPoint, getHandleAtScreenPoint }
}
