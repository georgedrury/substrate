// The one-shot agent removed line and frame from its toolbar, but L and F still
// switched to them, so it edited the installed hook. DesignCanvas now passes
// the toolbar's tools and only their keys work.
import { cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { useKeyboardShortcuts } from "@/hooks/substrate/use-keyboard-shortcuts"
import { useToolStore } from "@/stores/substrate/tool-store"
import type { ToolType } from "@/lib/substrate/types"

const press = (key: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key }))
const tool = () => useToolStore.getState().activeTool

beforeEach(() => {
	useToolStore.setState({ activeTool: "select", previousTool: null })
})

// Each test's listeners must go with it, or the next test hears two hooks
afterEach(cleanup)

describe("useKeyboardShortcuts tools", () => {
	it("answers every tool key by default", () => {
		renderHook(() => useKeyboardShortcuts())
		press("l")
		expect(tool()).toBe("line")
		press("f")
		expect(tool()).toBe("frame")
	})

	it("ignores keys for tools the app doesn't offer", () => {
		renderHook(() => useKeyboardShortcuts({ tools: ["select", "hand", "rectangle", "ellipse", "text"] }))
		press("l")
		expect(tool()).toBe("select")
		press("f")
		expect(tool()).toBe("select")
		press("r")
		expect(tool()).toBe("rectangle")
	})

	it("follows a changed tool list without remounting", () => {
		const { rerender } = renderHook(({ tools }) => useKeyboardShortcuts({ tools }), {
			initialProps: { tools: ["select", "rectangle"] as ToolType[] },
		})
		press("t")
		expect(tool()).toBe("select")
		rerender({ tools: ["select", "rectangle", "text"] })
		press("t")
		expect(tool()).toBe("text")
	})
})
