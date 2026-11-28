"use client"

import { useCallback, useRef, useState } from "react"
import { useDocumentStore } from "@/stores/substrate/document-store"
import { useToolStore } from "@/stores/substrate/tool-store"
import { useCanvasTransform } from "./use-canvas-transform"
import { useHitTest } from "./use-hit-test"
import { useCanvasDrag } from "./use-canvas-drag"
import { getElementsInBounds } from "@/components/substrate/hit-test"
import { GRID_SIZE } from "@/components/substrate/renderer"
import { snapBounds, type BoxEdge, type SnapLine } from "@/lib/substrate/snap"
import { leavesOf, selectionTarget } from "@/lib/substrate/groups"
import type { DragState } from "./use-canvas-renderer"
import {
  createRectangle,
  createEllipse,
  createText,
  createLine,
  createFrame,
} from "@/lib/substrate/element-factory"
import {
  normalizeBounds,
  distance,
  resizeBounds,
  rotatedBounds,
  angleBetween,
  normalizeAngle,
  snapAngle,
  boundsCenter,
  formatAngle,
  selectionBounds,
  scaleBoxWithin,
  rotateBoxAbout,
  placeInRotatedFrame,
} from "@/lib/substrate/math"
import { fitTextBox } from "@/lib/substrate/text"
import type { Point, Handle, DesignElement, Bounds, HandlePosition } from "@/lib/substrate/types"

// Holding shift while rotating snaps to this step, in degrees
const ROTATE_SNAP = 15

const DRAG_THRESHOLD = 3

// How close, in screen pixels, an edge has to come to another before it snaps
const SNAP_DISTANCE = 6

/**
 * Where to snap a drag. Moving elements line up with the edges and centres of
 * every other visible element, or with the grid when it is showing. Holding
 * Cmd or Ctrl skips snapping for that drag.
 */
function snapTargets(exclude: Set<string>): { targets: Bounds[]; gridSize?: number; threshold: number } | null {
  const { elements, elementOrder, showGrid, snapping, camera } = useDocumentStore.getState()
  if (!snapping) return null
  const targets: Bounds[] = []
  for (const id of elementOrder) {
    const el = elements[id]
    if (!el || !el.visible || exclude.has(id)) continue
    targets.push(rotatedBounds(el, el.rotation))
  }
  return { targets, gridSize: showGrid ? GRID_SIZE : undefined, threshold: SNAP_DISTANCE / camera.zoom }
}

// A resize moves only the edges its handle touches
function resizeEdges(handle: HandlePosition): { x: BoxEdge[]; y: BoxEdge[] } {
  return {
    x: handle.includes("e") ? ["end"] : handle.includes("w") ? ["start"] : [],
    y: handle.includes("s") ? ["end"] : handle.includes("n") ? ["start"] : [],
  }
}

export function useCanvasInteraction(
  markDirty: () => void,
  dragStateRef: React.RefObject<DragState>
) {
  const elements = useDocumentStore((s) => s.elements)
  const elementOrder = useDocumentStore((s) => s.elementOrder)
  const selectedIds = useDocumentStore((s) => s.selectedIds)
  const addElement = useDocumentStore((s) => s.addElement)
  const updateElement = useDocumentStore((s) => s.updateElement)
  const select = useDocumentStore((s) => s.select)
  const deselectAll = useDocumentStore((s) => s.deselectAll)
  const setHovered = useDocumentStore((s) => s.setHovered)
  const pushSnapshot = useDocumentStore((s) => s.pushSnapshot)

  const activeTool = useToolStore((s) => s.activeTool)
  const setTool = useToolStore((s) => s.setTool)

  const { toWorld, camera, pan, zoomToPoint } = useCanvasTransform()
  const { getElementAtScreenPoint, getHandleAtScreenPoint } = useHitTest()
  const { dragRef, startDrag, updateDrag, endDrag } = useCanvasDrag()
  // The handle under the pointer, for the cursor (and kept during a handle drag)
  const [activeHandle, setActiveHandle] = useState<Handle | null>(null)
  const pointerStartRef = useRef<Point | null>(null)
  const hasDraggedRef = useRef(false)

  const getCanvasPoint = useCallback(
    (e: React.PointerEvent | PointerEvent): Point => {
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
      return { x: e.clientX - rect.left, y: e.clientY - rect.top }
    },
    []
  )

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const screenPoint = getCanvasPoint(e)
      const worldPoint = toWorld(screenPoint)
      pointerStartRef.current = screenPoint
      hasDraggedRef.current = false

      ;(e.target as HTMLElement).setPointerCapture(e.pointerId)

      // The hand tool and the middle mouse button both pan
      if (activeTool === "hand" || e.button === 1) {
        if (e.button === 1) e.preventDefault()
        startDrag({
          type: "pan",
          startWorld: worldPoint,
          startScreen: screenPoint,
          currentWorld: worldPoint,
          currentScreen: screenPoint,
        })
        return
      }

      if (activeTool === "select") {
        // Handles first: a single element's own, or the box around several
        const handle = getHandleAtScreenPoint(screenPoint)
        const selected = [...selectedIds].filter((id) => elements[id])
        if (handle && selected.length > 0) {
          setActiveHandle(handle)
          const base = {
            startWorld: worldPoint,
            startScreen: screenPoint,
            currentWorld: worldPoint,
            currentScreen: screenPoint,
          }
          const transforms: Record<string, Bounds & { rotation: number }> = {}
          for (const id of selected) {
            const el = elements[id]
            transforms[id] = { x: el.x, y: el.y, width: el.width, height: el.height, rotation: el.rotation }
          }
          const single = selected.length === 1 ? elements[selected[0]] : null
          const box = single ?? selectionBounds(selected.map((id) => elements[id]))
          if (box) {
            if (handle === "rotate") {
              const center = boundsCenter(box)
              startDrag({
                ...base,
                type: "rotate",
                rotate: { center, startAngle: angleBetween(center, worldPoint) },
                elementStartTransforms: transforms,
                selectionStart: single ? undefined : box,
              })
            } else if (single) {
              startDrag({
                ...base,
                type: "resize",
                handle,
                elementStartPositions: {
                  [single.id]: { x: single.x, y: single.y, width: single.width, height: single.height },
                },
              })
            } else {
              startDrag({
                ...base,
                type: "resize",
                handle,
                elementStartTransforms: transforms,
                selectionStart: box,
              })
            }
            return
          }
        }

        // Check element hit. A grouped element picks up its group (see selectionTarget)
        const hitId = getElementAtScreenPoint(screenPoint)
        if (hitId) {
          const groups = useDocumentStore.getState().groups
          const target = leavesOf(selectionTarget(hitId, selectedIds, groups), groups).filter((id) => elements[id])
          const allSelected = target.every((id) => selectedIds.has(id))
          let idsToMove: Set<string> = selectedIds
          if (e.shiftKey) {
            const next = new Set(selectedIds)
            for (const id of target) {
              if (allSelected) next.delete(id)
              else next.add(id)
            }
            select([...next])
            idsToMove = next
          } else if (!allSelected) {
            select(target)
            idsToMove = new Set(target)
          }

          // Prepare for move
          const positions: Record<string, { x: number; y: number; width: number; height: number }> = {}
          for (const id of idsToMove) {
            const el = elements[id]
            if (el) positions[id] = { x: el.x, y: el.y, width: el.width, height: el.height }
          }

          startDrag({
            type: "move",
            startWorld: worldPoint,
            startScreen: screenPoint,
            currentWorld: worldPoint,
            currentScreen: screenPoint,
            elementStartPositions: positions,
          })
          return
        }

        // Empty space — start marquee
        deselectAll()
        startDrag({
          type: "marquee",
          startWorld: worldPoint,
          startScreen: screenPoint,
          currentWorld: worldPoint,
          currentScreen: screenPoint,
        })
        return
      }

      // Shape creation tools
      if (["rectangle", "ellipse", "line", "text", "frame"].includes(activeTool)) {
        startDrag({
          type: "create",
          startWorld: worldPoint,
          startScreen: screenPoint,
          currentWorld: worldPoint,
          currentScreen: screenPoint,
        })
        return
      }
    },
    [
      activeTool, getCanvasPoint, toWorld, getHandleAtScreenPoint,
      getElementAtScreenPoint, selectedIds, elements,
      select, deselectAll, startDrag,
    ]
  )

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const drag = dragRef.current
      if (!drag) {
        // Hover detection
        const screenPoint = getCanvasPoint(e)
        const hitId = getElementAtScreenPoint(screenPoint)
        setHovered(hitId)
        setActiveHandle(activeTool === "select" ? getHandleAtScreenPoint(screenPoint) : null)
        return
      }

      const screenPoint = getCanvasPoint(e)
      const worldPoint = toWorld(screenPoint)

      if (!hasDraggedRef.current && pointerStartRef.current) {
        if (distance(screenPoint, pointerStartRef.current) < DRAG_THRESHOLD) return
        hasDraggedRef.current = true
        // Snapshot once the drag really starts, so a click on a handle
        // doesn't leave an empty undo step
        if (drag.type === "move" || drag.type === "resize" || drag.type === "rotate") pushSnapshot()
      }

      updateDrag(worldPoint, screenPoint)

      switch (drag.type) {
        case "pan":
          pan(e.movementX, e.movementY)
          drag.currentScreen = screenPoint
          break

        case "move": {
          if (!drag.elementStartPositions) break
          let dx = worldPoint.x - drag.startWorld.x
          let dy = worldPoint.y - drag.startWorld.y
          let lines: SnapLine[] = []

          const moving = Object.keys(drag.elementStartPositions)
          const snap = e.metaKey || e.ctrlKey ? null : snapTargets(new Set(moving))
          if (snap) {
            // Snap the box around the whole selection, rotated shapes included
            const all = useDocumentStore.getState().elements
            const boxes = Object.entries(drag.elementStartPositions).map(([id, start]) =>
              rotatedBounds({ ...start, x: start.x + dx, y: start.y + dy }, all[id]?.rotation ?? 0),
            )
            const left = Math.min(...boxes.map((b) => b.x))
            const top = Math.min(...boxes.map((b) => b.y))
            const box = {
              x: left,
              y: top,
              width: Math.max(...boxes.map((b) => b.x + b.width)) - left,
              height: Math.max(...boxes.map((b) => b.y + b.height)) - top,
            }
            const snapped = snapBounds(box, snap.targets, snap)
            dx += snapped.dx
            dy += snapped.dy
            lines = snapped.lines
          }

          dragStateRef.current.snapLines = lines
          for (const [id, start] of Object.entries(drag.elementStartPositions)) {
            updateElement(id, { x: start.x + dx, y: start.y + dy })
          }
          break
        }

        case "resize": {
          if (!drag.handle) break
          const dx = worldPoint.x - drag.startWorld.x
          const dy = worldPoint.y - drag.startWorld.y
          const delta = { x: dx, y: dy }
          let lines: SnapLine[] = []

          // Several elements: resize the box around them, then fit each one into it
          if (drag.selectionStart && drag.elementStartTransforms) {
            const from = drag.selectionStart
            const ids = Object.keys(drag.elementStartTransforms)
            // Keeping proportions would pull a snapped edge off its guide, so Shift doesn't snap
            const snap = e.metaKey || e.ctrlKey || e.shiftKey ? null : snapTargets(new Set(ids))
            const keepAspect = { keepAspect: e.shiftKey }
            if (snap) {
              const provisional = resizeBounds(from, drag.handle, delta, 0, keepAspect)
              const snapped = snapBounds(provisional, snap.targets, { ...snap, edges: resizeEdges(drag.handle) })
              delta.x += snapped.dx
              delta.y += snapped.dy
              lines = snapped.lines
            }
            const to = resizeBounds(from, drag.handle, delta, 0, keepAspect)
            dragStateRef.current.snapLines = lines
            for (const [id, start] of Object.entries(drag.elementStartTransforms)) {
              updateElement(id, scaleBoxWithin(start, start.rotation, from, to))
            }
            break
          }

          if (!drag.elementStartPositions) break
          const [id, start] = Object.entries(drag.elementStartPositions)[0]
          const element = useDocumentStore.getState().elements[id]
          const rotation = element?.rotation ?? 0

          // A rotated edge doesn't move along an axis, so only upright shapes snap
          // Keeping proportions would pull a snapped edge off its guide, so Shift doesn't snap
          const snap = rotation !== 0 || e.metaKey || e.ctrlKey || e.shiftKey ? null : snapTargets(new Set([id]))
          const keepAspect = { keepAspect: e.shiftKey }
          if (snap) {
            const provisional = resizeBounds(start, drag.handle, delta, 0, keepAspect)
            const snapped = snapBounds(provisional, snap.targets, { ...snap, edges: resizeEdges(drag.handle) })
            delta.x += snapped.dx
            delta.y += snapped.dy
            lines = snapped.lines
          }

          dragStateRef.current.snapLines = lines
          const next = resizeBounds(start, drag.handle, delta, rotation, keepAspect)
          if (element?.type === "text") {
            // Resizing text fixes its width and wraps the lines to it; the height
            // follows the lines, growing away from the edge that isn't dragged
            const textStyle = { ...element.textStyle, wrap: true }
            const fitted = fitTextBox({ ...element, ...next, textStyle })
            const y = drag.handle.includes("n") ? next.y + next.height - fitted.height : next.y
            updateElement(id, { ...placeInRotatedFrame(next, rotation, { ...fitted, y }), textStyle })
          } else {
            updateElement(id, next)
          }
          break
        }

        case "rotate": {
          if (!drag.rotate || !drag.elementStartTransforms) break
          const { center, startAngle } = drag.rotate
          const turned = angleBetween(center, worldPoint) - startAngle
          const starts = Object.entries(drag.elementStartTransforms)

          if (drag.selectionStart) {
            // Several elements turn together about the centre of the box around them
            const delta = e.shiftKey ? snapAngle(turned, ROTATE_SNAP) : turned
            for (const [id, start] of starts) {
              updateElement(id, rotateBoxAbout(start, start.rotation, center, delta))
            }
            dragStateRef.current.selectionFrame = { bounds: drag.selectionStart, rotation: delta }
            dragStateRef.current.readout = { text: formatAngle(delta), at: screenPoint }
            break
          }

          // One element: snap its own angle, not the turn, so Shift lands on 0°, 15°, 30°...
          const [id, start] = starts[0]
          const target = start.rotation + turned
          const rotation = normalizeAngle(e.shiftKey ? snapAngle(target, ROTATE_SNAP) : target)
          updateElement(id, { rotation })
          dragStateRef.current.readout = { text: formatAngle(rotation), at: screenPoint }
          break
        }

        case "create":
          dragStateRef.current.isDragging = true
          dragStateRef.current.dragStart = drag.startWorld
          dragStateRef.current.dragCurrent = worldPoint
          dragStateRef.current.dragType = "create"
          break

        case "marquee":
          dragStateRef.current.isDragging = true
          dragStateRef.current.dragStart = drag.startWorld
          dragStateRef.current.dragCurrent = worldPoint
          dragStateRef.current.dragType = "marquee"
          break
      }

      markDirty()
    },
    [
      dragRef, getCanvasPoint, toWorld, getElementAtScreenPoint,
      setHovered, updateDrag, pan, updateElement, markDirty,
      pushSnapshot, dragStateRef, getHandleAtScreenPoint, activeTool,
    ]
  )

  const onPointerUp = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const drag = endDrag()
      dragStateRef.current.isDragging = false
      dragStateRef.current.dragStart = null
      dragStateRef.current.dragCurrent = null
      dragStateRef.current.dragType = null
      dragStateRef.current.snapLines = []
      dragStateRef.current.readout = null
      dragStateRef.current.selectionFrame = null

      if (!drag) return

      const screenPoint = getCanvasPoint(e)
      const worldPoint = toWorld(screenPoint)

      switch (drag.type) {
        case "create": {
          if (!hasDraggedRef.current) {
            // A click makes a default-size shape; a text note is a single line
            const bounds = {
              x: drag.startWorld.x,
              y: drag.startWorld.y,
              width: activeTool === "text" ? 160 : 100,
              height: activeTool === "line" ? 0 : activeTool === "text" ? 32 : 100,
            }
            const element = createElement(activeTool, bounds)
            if (element) {
              pushSnapshot()
              addElement(element)
              select([element.id])
              // New text goes straight into editing, with its placeholder selected
              if (element.type === "text") useDocumentStore.getState().setEditingText(element.id)
            }
          } else {
            const bounds = normalizeBounds(drag.startWorld, worldPoint)
            if (bounds.width < 2 && bounds.height < 2) break
            const element = createElement(activeTool, bounds)
            if (element) {
              pushSnapshot()
              addElement(element)
              select([element.id])
              // New text goes straight into editing, with its placeholder selected
              if (element.type === "text") useDocumentStore.getState().setEditingText(element.id)
            }
          }
          setTool("select")
          break
        }

        case "marquee": {
          const bounds = normalizeBounds(drag.startWorld, worldPoint)
          const ids = getElementsInBounds(bounds, elements, elementOrder)
          if (ids.length > 0) {
            // Touching any element of a group picks up the whole group
            const groups = useDocumentStore.getState().groups
            const picked = new Set(ids.flatMap((id) => leavesOf(selectionTarget(id, new Set(), groups), groups)))
            select([...picked].filter((id) => elements[id]), e.shiftKey)
          }
          break
        }

        case "move":
        case "resize":
          break
      }

      markDirty()
    },
    [
      endDrag, getCanvasPoint, toWorld, activeTool, addElement,
      select, setTool, pushSnapshot, elements, elementOrder, markDirty, dragStateRef,
    ]
  )

  // A double-click goes one level into a group, down to the element itself
  const onDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (activeTool !== "select") return
      const rect = e.currentTarget.getBoundingClientRect()
      const hitId = getElementAtScreenPoint({ x: e.clientX - rect.left, y: e.clientY - rect.top })
      if (!hitId) return
      const { groups, selectedIds: current, setEditingText } = useDocumentStore.getState()
      // A double-click on text that is already the selection edits it
      if (elements[hitId]?.type === "text" && current.size === 1 && current.has(hitId)) {
        setEditingText(hitId)
        return
      }
      const target = selectionTarget(hitId, current, groups, { deep: true })
      select(leavesOf(target, groups).filter((id) => elements[id]))
      markDirty()
    },
    [activeTool, getElementAtScreenPoint, select, elements, markDirty],
  )

  // A native listener (see DesignCanvas): React's onWheel is passive
  const onWheel = useCallback(
    (e: WheelEvent) => {
      e.preventDefault()
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
      const screenPoint = { x: e.clientX - rect.left, y: e.clientY - rect.top }

      if (e.ctrlKey || e.metaKey) {
        const delta = -e.deltaY * 0.01
        const newZoom = camera.zoom * (1 + delta)
        zoomToPoint(screenPoint, newZoom)
      } else {
        pan(-e.deltaX, -e.deltaY)
      }

      markDirty()
    },
    [camera.zoom, zoomToPoint, pan, markDirty]
  )

  return { onPointerDown, onPointerMove, onPointerUp, onDoubleClick, onWheel, activeHandle }
}

// ── Helpers ──

function createElement(tool: string, bounds: { x: number; y: number; width: number; height: number }): DesignElement | null {
  switch (tool) {
    case "rectangle": return createRectangle(bounds)
    case "ellipse": return createEllipse(bounds)
    case "text": return createText(bounds)
    case "line": return createLine(bounds)
    case "frame": return createFrame(bounds)
    default: return null
  }
}
