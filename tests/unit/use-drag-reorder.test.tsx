// useDragReorder never reordered: pointer-up read dragIndex and dropIndex from
// the render where the drag began, so both were null. It also captured the
// pointer on the row, which swallowed clicks on buttons inside the row.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useDragReorder } from "@/hooks/substrate/use-drag-reorder"

const ROW_HEIGHT = 40

function List({ onButton }: { onButton: (name: string) => void }) {
	const [items, setItems] = useState(["A", "B", "C", "D"])
	const [clicks, setClicks] = useState<string[]>([])
	const { getDragItemProps } = useDragReorder({ items, onReorder: setItems })
	return (
		<div>
			{items.map((item, index) => (
				<div key={item} data-testid={`row-${item}`} {...getDragItemProps(index)} onClick={() => setClicks((c) => [...c, item])}>
					{item}
					<button type="button" onClick={(event) => { event.stopPropagation(); onButton(item) }}>
						toggle {item}
					</button>
				</div>
			))}
			<output data-testid="order">{items.join("")}</output>
			<output data-testid="clicks">{clicks.join("")}</output>
		</div>
	)
}

const order = () => screen.getByTestId("order").textContent
const clicks = () => screen.getByTestId("clicks").textContent

// The hook listens on window once the pointer goes down on a row
function drag(row: HTMLElement, dy: number) {
	fireEvent.pointerDown(row, { button: 0, clientY: 100 })
	act(() => {
		for (let step = 1; step <= 5; step++) {
			window.dispatchEvent(new MouseEvent("pointermove", { clientY: 100 + (dy * step) / 5 }))
		}
		window.dispatchEvent(new MouseEvent("pointerup", { clientY: 100 + dy }))
	})
	// The click a browser sends after the drag ends
	fireEvent.click(row)
}

beforeEach(() => {
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
		height: ROW_HEIGHT, width: 200, top: 0, left: 0, right: 200, bottom: ROW_HEIGHT, x: 0, y: 0, toJSON: () => ({}),
	} as DOMRect)
})
afterEach(() => {
	cleanup()
	vi.restoreAllMocks()
})

describe("useDragReorder", () => {
	it("moves a row down by the number of rows dragged", () => {
		render(<List onButton={() => {}} />)
		drag(screen.getByTestId("row-A"), ROW_HEIGHT * 2)
		expect(order()).toBe("BCAD")
	})

	it("moves a row up", () => {
		render(<List onButton={() => {}} />)
		drag(screen.getByTestId("row-D"), -ROW_HEIGHT * 3)
		expect(order()).toBe("DABC")
	})

	it("doesn't treat the end of a drag as a click on the row", () => {
		render(<List onButton={() => {}} />)
		drag(screen.getByTestId("row-A"), ROW_HEIGHT)
		expect(clicks()).toBe("")
	})

	it("ignores movement below the threshold, so a click still selects", () => {
		render(<List onButton={() => {}} />)
		drag(screen.getByTestId("row-B"), 2)
		expect(order()).toBe("ABCD")
		expect(clicks()).toBe("B")
	})

	it("never starts a drag from a button inside the row, and the button still works", () => {
		const onButton = vi.fn()
		render(<List onButton={onButton} />)
		drag(screen.getByRole("button", { name: "toggle C" }), ROW_HEIGHT * 2)
		expect(order()).toBe("ABCD")
		expect(onButton).toHaveBeenCalledWith("C")
	})
})
