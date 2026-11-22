"use client"

import { useRef, useCallback } from "react"
import type { Point, Bounds, HandlePosition } from "@/lib/substrate/types"

export type DragType = "create" | "move" | "resize" | "rotate" | "marquee" | "pan"

export interface DragInfo {
  type: DragType
  startWorld: Point
  startScreen: Point
  currentWorld: Point
  currentScreen: Point
  handle?: HandlePosition
  /** Set for a rotate drag: the point everything turns about, in world space, and the pointer's angle from it at the start */
  rotate?: { center: Point; startAngle: number }
  elementStartPositions?: Record<string, { x: number; y: number; width: number; height: number }>
  /** Set for a rotate drag, and a resize of several elements: each element's box and rotation at the start */
  elementStartTransforms?: Record<string, Bounds & { rotation: number }>
  /** Set when several elements are resized or rotated: the box around them at the start, in world space */
  selectionStart?: Bounds
}

export function useCanvasDrag() {
  const dragRef = useRef<DragInfo | null>(null)

  const startDrag = useCallback((info: DragInfo) => {
    dragRef.current = info
  }, [])

  const updateDrag = useCallback((worldPoint: Point, screenPoint: Point) => {
    if (dragRef.current) {
      dragRef.current.currentWorld = worldPoint
      dragRef.current.currentScreen = screenPoint
    }
  }, [])

  const endDrag = useCallback((): DragInfo | null => {
    const info = dragRef.current
    dragRef.current = null
    return info
  }, [])

  const isDragging = useCallback(() => dragRef.current !== null, [])

  return { dragRef, startDrag, updateDrag, endDrag, isDragging }
}
