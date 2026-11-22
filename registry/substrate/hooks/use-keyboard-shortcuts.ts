"use client"

import { useEffect, useRef, useCallback } from "react"
import { useDocumentStore } from "@/stores/substrate/document-store"
import { useToolStore } from "@/stores/substrate/tool-store"
import { useCanvasTransform } from "./use-canvas-transform"
import type { ToolType } from "@/lib/substrate/types"

const TOOL_KEYS: Record<string, ToolType> = {
  v: "select",
  h: "hand",
  r: "rectangle",
  o: "ellipse",
  l: "line",
  t: "text",
  f: "frame",
}

const ALL_TOOLS = Object.values(TOOL_KEYS)

export interface KeyboardShortcutOptions {
  /**
   * Tools the app offers. Only their keys switch tools, so a toolbar without
   * line or frame doesn't get a hidden L or F. Defaults to every tool.
   */
  tools?: readonly ToolType[]
}

export function useKeyboardShortcuts({ tools = ALL_TOOLS }: KeyboardShortcutOptions = {}) {
  const elementOrder = useDocumentStore((s) => s.elementOrder)
  const selectedIds = useDocumentStore((s) => s.selectedIds)
  const duplicateElements = useDocumentStore((s) => s.duplicateElements)
  const arrange = useDocumentStore((s) => s.arrange)
  const groupSelection = useDocumentStore((s) => s.groupSelection)
  const ungroupSelection = useDocumentStore((s) => s.ungroupSelection)
  const deleteElements = useDocumentStore((s) => s.deleteElements)
  const select = useDocumentStore((s) => s.select)
  const deselectAll = useDocumentStore((s) => s.deselectAll)
  const pushSnapshot = useDocumentStore((s) => s.pushSnapshot)
  const undo = useDocumentStore((s) => s.undo)
  const redo = useDocumentStore((s) => s.redo)

  const setTool = useToolStore((s) => s.setTool)
  const setTemporaryTool = useToolStore((s) => s.setTemporaryTool)
  const restoreTool = useToolStore((s) => s.restoreTool)

  const { zoomIn, zoomOut, resetZoom } = useCanvasTransform()
  const spaceHeldRef = useRef(false)
  // Read through a ref: an inline array is new every render and would
  // otherwise re-attach the listeners each time
  const toolsRef = useRef(tools)
  useEffect(() => {
    toolsRef.current = tools
  })

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable) {
        return
      }

      const meta = e.metaKey || e.ctrlKey

      if (e.code === "Space" && !spaceHeldRef.current && !meta) {
        e.preventDefault()
        spaceHeldRef.current = true
        setTemporaryTool("hand")
        return
      }

      if (!meta && !e.shiftKey && !e.altKey) {
        const tool = TOOL_KEYS[e.key.toLowerCase()]
        if (tool && toolsRef.current.includes(tool)) {
          setTool(tool)
          return
        }
      }

      // ⌘] and ⌘[ step the selection forward and backward; with ⌥, to the front
      // and back. Matched on e.code because ⌥ changes the character on a Mac.
      if (meta && (e.code === "BracketRight" || e.code === "BracketLeft")) {
        if (selectedIds.size === 0) return
        e.preventDefault()
        const up = e.code === "BracketRight"
        arrange(e.altKey ? (up ? "front" : "back") : up ? "forward" : "backward")
        return
      }

      // Enter edits a selected text element on the canvas
      if (e.key === "Enter" && !meta && !e.shiftKey && !e.altKey && selectedIds.size === 1) {
        const { elements, setEditingText } = useDocumentStore.getState()
        const id = [...selectedIds][0]
        if (elements[id]?.type === "text") {
          e.preventDefault()
          setEditingText(id)
          return
        }
      }

      // ⌘G groups the selection and ⇧⌘G ungroups it
      if (meta && e.key.toLowerCase() === "g") {
        if (selectedIds.size === 0) return
        e.preventDefault()
        if (e.shiftKey) ungroupSelection()
        else groupSelection()
        return
      }

      if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedIds.size > 0) {
          e.preventDefault()
          pushSnapshot()
          deleteElements([...selectedIds])
          deselectAll()
        }
        return
      }

      if (meta && e.key.toLowerCase() === "z") {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
        return
      }

      if (meta && e.key.toLowerCase() === "a") {
        e.preventDefault()
        select(elementOrder)
        return
      }

      if (meta && e.key.toLowerCase() === "d") {
        e.preventDefault()
        duplicateElements()
        return
      }

      if (e.key === "=" || e.key === "+") {
        e.preventDefault()
        zoomIn()
        return
      }
      if (e.key === "-") {
        e.preventDefault()
        zoomOut()
        return
      }
      if (meta && e.key === "0") {
        e.preventDefault()
        resetZoom()
        return
      }

      if (e.key === "Escape") {
        deselectAll()
        setTool("select")
        return
      }
    },
    [
      elementOrder, selectedIds, duplicateElements, deleteElements, arrange,
      groupSelection, ungroupSelection,
      select, deselectAll, pushSnapshot, undo, redo,
      setTool, setTemporaryTool, zoomIn, zoomOut, resetZoom,
    ]
  )

  const handleKeyUp = useCallback(
    (e: KeyboardEvent) => {
      if (e.code === "Space" && spaceHeldRef.current) {
        spaceHeldRef.current = false
        restoreTool()
      }
    },
    [restoreTool]
  )

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown)
    window.addEventListener("keyup", handleKeyUp)
    return () => {
      window.removeEventListener("keydown", handleKeyDown)
      window.removeEventListener("keyup", handleKeyUp)
    }
  }, [handleKeyDown, handleKeyUp])
}
