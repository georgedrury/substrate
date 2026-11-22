// A custom trigger used to be wrapped in a div, which took the trigger role
// (aria-haspopup, the click handler) but couldn't be focused, so the picker
// was unreachable from the keyboard. axe flagged it in two starters.
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { ColourPicker, ColourSwatch } from "@/components/substrate/colour-picker"

afterEach(cleanup)

// jsdom has no ResizeObserver, which the popover's positioning needs
class NoopResizeObserver {
	observe() {}
	unobserve() {}
	disconnect() {}
}
globalThis.ResizeObserver ??= NoopResizeObserver

describe("ColourPicker trigger", () => {
	it("uses a custom trigger as the trigger itself", () => {
		render(
			<ColourPicker value="#ef4444" onChange={() => {}}>
				<button type="button">
					<ColourSwatch colour="#ef4444" />
					Pick colour
				</button>
			</ColourPicker>,
		)
		const trigger = screen.getByRole("button", { name: "Pick colour" })
		expect(trigger.getAttribute("aria-haspopup")).toBe("dialog")
		expect(document.querySelectorAll("[aria-haspopup]")).toHaveLength(1)
	})

	it("names the default swatch button and the popover", () => {
		render(<ColourPicker value="#6366f1" onChange={() => {}} triggerLabel="Fill, #6366f1" />)
		const trigger = screen.getByRole("button", { name: "Fill, #6366f1" })
		expect(trigger.tagName).toBe("BUTTON")
		fireEvent.click(trigger)
		expect(screen.getByRole("dialog", { name: "Fill, #6366f1" })).toBeTruthy()
	})
})
