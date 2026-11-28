// Checks the canvas geometry in registry/substrate/lib/math.ts, chiefly that
// resizing a rotated box keeps the opposite handle fixed and puts the dragged
// corner under the pointer. Run with: npm run test:geometry
import {
	HANDLES,
	angleBetween,
	formatAngle,
	handlePosition,
	normalizeAngle,
	resizeBounds,
	placeInRotatedFrame,
	rotateBoxAbout,
	rotatePoint,
	rotatedBounds,
	rotatedCorners,
	scaleBoxWithin,
	selectionBounds,
	snapAngle,
} from "../registry/substrate/lib/math"
import { snapBounds } from "../registry/substrate/lib/snap"
import { arrangeOrder, arrangeWithGroups } from "../registry/substrate/stores/document-store"
import { elementToSvg, elementsToSvg, exportBounds } from "../registry/substrate/canvas/export"
import { oklchToHex } from "../registry/substrate/lib/color"
import { createLine, createRectangle, createText } from "../registry/substrate/lib/element-factory"
import {
	ancestry,
	cloneGroups,
	gatherOrder,
	groupUnits,
	groupsWithin,
	leavesOf,
	pruneGroups,
	selectionTarget,
	selectionUnits,
	ungroup,
	type Groups,
} from "../registry/substrate/lib/groups"
import type { HandlePosition } from "../registry/substrate/types"
import { createPixels, floodFill, lineCells, setPixels, usedColours } from "../registry/substrate/lib/pixel"
import { fitTextBox, textLines, wrapText } from "../registry/substrate/lib/text"

const OPPOSITE: Record<HandlePosition, HandlePosition> = {
	nw: "se", n: "s", ne: "sw", e: "w", se: "nw", s: "n", sw: "ne", w: "e",
}

// A fixed seed keeps a failure reproducible
let seed = 12345
function random(low: number, high: number): number {
	seed = (seed * 1664525 + 1013904223) % 4294967296
	return low + (seed / 4294967296) * (high - low)
}

const EPSILON = 1e-6
let checks = 0
const failures: string[] = []

function expect(ok: boolean, message: string) {
	checks++
	if (!ok) failures.push(message)
}

const near = (a: number, b: number) => Math.abs(a - b) < EPSILON

for (let i = 0; i < 2000; i++) {
	const start = { x: random(-200, 200), y: random(-200, 200), width: random(40, 300), height: random(40, 300) }
	const rotation = random(-180, 180)
	const handle = HANDLES[i % HANDLES.length]
	// Small enough that the box never collapses
	const delta = { x: random(-15, 15), y: random(-15, 15) }

	const dragged = handlePosition(handle, start, rotation)
	const anchorBefore = handlePosition(OPPOSITE[handle], start, rotation)
	const next = resizeBounds(start, handle, delta, rotation)
	const anchorAfter = handlePosition(OPPOSITE[handle], next, rotation)

	expect(
		near(anchorBefore.x, anchorAfter.x) && near(anchorBefore.y, anchorAfter.y),
		`${handle} at ${rotation.toFixed(1)}°: the opposite handle moved`,
	)

	if (handle.length === 2) {
		const after = handlePosition(handle, next, rotation)
		expect(
			near(after.x, dragged.x + delta.x) && near(after.y, dragged.y + delta.y),
			`${handle} at ${rotation.toFixed(1)}°: the corner is not under the pointer`,
		)
	}
}

// Large drags squash the box to the minimum size, and the far handle still holds
for (let i = 0; i < 1000; i++) {
	const start = { x: random(-100, 100), y: random(-100, 100), width: random(40, 200), height: random(40, 200) }
	const rotation = random(-180, 180)
	const handle = HANDLES[i % HANDLES.length]
	const delta = { x: random(-600, 600), y: random(-600, 600) }
	const anchorBefore = handlePosition(OPPOSITE[handle], start, rotation)
	const next = resizeBounds(start, handle, delta, rotation)
	const anchorAfter = handlePosition(OPPOSITE[handle], next, rotation)
	expect(next.width >= 1 && next.height >= 1, `${handle}: collapsed below 1`)
	expect(
		near(anchorBefore.x, anchorAfter.x) && near(anchorBefore.y, anchorAfter.y),
		`${handle} at ${rotation.toFixed(1)}°: the opposite handle moved on a large drag`,
	)
}

// Unrotated resizing is plain arithmetic
const box = { x: 10, y: 20, width: 100, height: 50 }
expect(JSON.stringify(resizeBounds(box, "se", { x: 5, y: -10 }, 0)) === JSON.stringify({ x: 10, y: 20, width: 105, height: 40 }), "se, unrotated")
expect(JSON.stringify(resizeBounds(box, "nw", { x: 5, y: 5 }, 0)) === JSON.stringify({ x: 15, y: 25, width: 95, height: 45 }), "nw, unrotated")

// Dragging past the far edge stops at 1 unit and keeps the far edge in place
const squashedFromRight = resizeBounds(box, "w", { x: 500, y: 0 }, 0)
expect(squashedFromRight.width === 1 && near(squashedFromRight.x + squashedFromRight.width, 110), "clamp keeps the right edge")
const squashedFromLeft = resizeBounds(box, "e", { x: -500, y: 0 }, 0)
expect(squashedFromLeft.width === 1 && near(squashedFromLeft.x, 10), "clamp keeps the left edge")

// Angles
expect(normalizeAngle(190) === -170 && normalizeAngle(-190) === 170 && normalizeAngle(180) === -180 && normalizeAngle(360) === 0, "normalizeAngle")
expect(snapAngle(37) === 30 && snapAngle(38) === 45, "snapAngle")
expect(near(angleBetween({ x: 0, y: 0 }, { x: 0, y: 1 }), 90), "angleBetween points down at 90°")

// A wide box turned a quarter lands tall, about the same centre
const turned = rotatedBounds({ x: 0, y: 0, width: 100, height: 20 }, 90)
expect(near(turned.width, 20) && near(turned.height, 100) && near(turned.x, 40) && near(turned.y, -40), "rotatedBounds")

// Snapping a moving box
const other = { x: 200, y: 100, width: 100, height: 50 }
const nearLeft = snapBounds({ x: 197, y: 300, width: 40, height: 40 }, [other], { threshold: 6 })
expect(nearLeft.dx === 3 && nearLeft.dy === 0, "left edge snaps to another left edge")
expect(nearLeft.lines.length === 1 && nearLeft.lines[0].axis === "x" && nearLeft.lines[0].value === 200, "one vertical guide at the shared edge")
expect(nearLeft.lines[0].start === 100 && nearLeft.lines[0].end === 340, "the guide spans both boxes")

const centred = snapBounds({ x: 228, y: 400, width: 40, height: 40 }, [other], { threshold: 6 })
expect(centred.dx === 2, "centre snaps to centre")

const far = snapBounds({ x: 120, y: 300, width: 40, height: 40 }, [other], { threshold: 6 })
expect(far.dx === 0 && far.dy === 0 && far.lines.length === 0, "nothing nearby, no grid: no snap")

const grid = snapBounds({ x: 33, y: 47, width: 40, height: 40 }, [other], { threshold: 6, gridSize: 20 })
expect(grid.dx === 7 && grid.dy === -7 && grid.lines.length === 0, "falls back to the grid, which draws no guides")

const elementWins = snapBounds({ x: 197, y: 47, width: 40, height: 40 }, [other], { threshold: 6, gridSize: 20 })
expect(elementWins.dx === 3, "an element within reach wins over the grid")

const closest = snapBounds({ x: 196, y: 0, width: 103, height: 10 }, [other], { threshold: 6 })
expect(closest.dx === 1, "the closest of several matches wins (right edge 299 to 300)")

const onlyRight = snapBounds({ x: 197, y: 0, width: 103, height: 10 }, [other], { threshold: 6, edges: { x: ["end"], y: [] } })
expect(onlyRight.dx === 0 && onlyRight.dy === 0, "a resize snaps only the dragged edge (right edge already aligned at 300)")
const draggedRight = snapBounds({ x: 0, y: 0, width: 296, height: 10 }, [other], { threshold: 6, edges: { x: ["end"], y: [] } })
expect(draggedRight.dx === 4, "the dragged right edge snaps to the other right edge")

// Stacking order (back to front)
const order = ["a", "b", "c", "d", "e"]
const arranged = (ids: string[], command: Parameters<typeof arrangeOrder>[2]) => arrangeOrder(order, new Set(ids), command).join("")
expect(arranged(["b"], "forward") === "acbde", "forward steps one place")
expect(arranged(["b"], "backward") === "bacde", "backward steps one place")
expect(arranged(["b", "d"], "front") === "acebd", "front keeps the selection's own order")
expect(arranged(["b", "d"], "back") === "bdace", "back keeps the selection's own order")
expect(arranged(["b", "c"], "forward") === "adbce", "neighbours move forward together without swapping")
expect(arranged(["c", "d"], "backward") === "acdbe", "neighbours move backward together without swapping")
expect(arranged(["e"], "forward") === "abcde", "the top element can't go further forward")
expect(arranged(["a"], "backward") === "abcde", "the bottom element can't go further back")
expect(arranged(["d", "e"], "forward") === "abcde", "a selection already on top stays put")

// Transforming several elements together
const nearBounds = (a: { x: number; y: number; width: number; height: number } | null, b: { x: number; y: number; width: number; height: number }) =>
	a !== null && near(a.x, b.x) && near(a.y, b.y) && near(a.width, b.width) && near(a.height, b.height)
const twoBoxes = [{ x: 0, y: 0, width: 10, height: 10, rotation: 0 }, { x: 50, y: 20, width: 10, height: 30, rotation: 0 }]
expect(nearBounds(selectionBounds(twoBoxes), { x: 0, y: 0, width: 60, height: 50 }), "the selection box surrounds every box")
expect(selectionBounds([]) === null, "an empty selection has no box")
expect(nearBounds(scaleBoxWithin({ x: 10, y: 10, width: 20, height: 20 }, 0, { x: 0, y: 0, width: 100, height: 100 }, { x: 0, y: 0, width: 200, height: 50 }), { x: 20, y: 5, width: 40, height: 10 }), "an upright box scales with the selection")
const flatFrom = { x: 0, y: 0, width: 0, height: 100 }
expect(nearBounds(scaleBoxWithin({ x: 0, y: 0, width: 0, height: 100 }, 0, flatFrom, { x: 0, y: 0, width: 1, height: 50 }), { x: 0, y: 0, width: 0, height: 50 }), "a selection with no width doesn't divide by zero")

for (let i = 0; i < 1000; i++) {
	// Several boxes, some rotated, then the selection resized by a random handle
	const items = Array.from({ length: 2 + Math.floor(random(0, 4)) }, () => ({
		x: random(-200, 200), y: random(-200, 200), width: random(5, 120), height: random(5, 120),
		rotation: random(0, 1) < 0.5 ? 0 : [90, -90, 180, random(-180, 180)][Math.floor(random(0, 4))],
	}))
	const from = selectionBounds(items)!
	const handle = HANDLES[Math.floor(random(0, HANDLES.length))]
	const to = resizeBounds(from, handle, { x: random(-150, 150), y: random(-150, 150) }, 0)
	const uniform = { ...to, height: from.height * (to.width / from.width) }
	const square = items.every((item) => item.rotation % 90 === 0)

	// Proportional resizes, and resizes where every box is square to the axes, fill the new box exactly
	const scaledUniform = items.map((item) => ({ ...scaleBoxWithin(item, item.rotation, from, uniform), rotation: item.rotation }))
	expect(nearBounds(selectionBounds(scaledUniform), uniform), `a proportional resize fills the new box (${handle})`)
	if (square) {
		const scaled = items.map((item) => ({ ...scaleBoxWithin(item, item.rotation, from, to), rotation: item.rotation }))
		expect(nearBounds(selectionBounds(scaled), to), `boxes square to the axes fill the resized box (${handle})`)
	}

	// Rotating about a pivot moves every corner round that pivot
	const pivot = { x: random(-100, 100), y: random(-100, 100) }
	const delta = random(-180, 180)
	const item = items[0]
	const turnedBox = rotateBoxAbout(item, item.rotation, pivot, delta)
	const after = rotatedCorners({ ...item, x: turnedBox.x, y: turnedBox.y }, turnedBox.rotation)
	const expected = rotatedCorners(item, item.rotation).map((corner) => rotatePoint(corner, pivot, delta))
	expect(after.every((corner, k) => near(corner.x, expected[k].x) && near(corner.y, expected[k].y)), "rotating about a pivot turns every corner about it")
}
const ownCentre = rotateBoxAbout({ x: 0, y: 0, width: 40, height: 20 }, 10, { x: 20, y: 10 }, 30)
expect(near(ownCentre.x, 0) && near(ownCentre.y, 0) && near(ownCentre.rotation, 40), "rotating about its own centre only changes the angle")

// Groups: G2 holds G1 (a, b) and c; d and e are loose
const nested: Groups = {
	G1: { id: "G1", name: "Inner", children: ["a", "b"] },
	G2: { id: "G2", name: "Outer", children: ["G1", "c"] },
}
const sel = (...ids: string[]) => new Set(ids)
const sorted = (ids: string[]) => [...ids].sort().join("")
expect(ancestry("a", nested).join(",") === "G2,G1,a", "ancestry runs outermost first")
expect(sorted(leavesOf("G2", nested)) === "abc", "a group's leaves include nested groups' elements")
expect(leavesOf("d", nested).join("") === "d", "an element is its own leaf")
expect(selectionTarget("a", sel(), nested) === "G2", "a click selects the outermost group")
expect(selectionTarget("a", sel("a", "b", "c"), nested) === "G2", "clicking a selected group keeps it")
expect(selectionTarget("a", sel(), nested, { deep: true }) === "G1", "a double-click goes one level in")
expect(selectionTarget("a", sel("a", "b"), nested) === "G1", "inside a group, a click selects the next level")
expect(selectionTarget("c", sel("a", "b"), nested) === "c", "inside a group, a click selects a sibling")
expect(selectionTarget("a", sel("a", "b"), nested, { deep: true }) === "a", "double-clicking again reaches the element")
expect(selectionTarget("d", sel("a", "b"), nested) === "d", "a loose element selects itself")
expect(selectionUnits(sel("a", "b", "c"), nested).join() === "G2", "a whole group is one unit")
expect(selectionUnits(sel("a", "b"), nested).join() === "G1", "inside a group, a subgroup is one unit")
expect(selectionUnits(sel("a", "b", "c", "d"), nested).join() === "G2,d", "a group and a loose element are two units")

const grouped = groupUnits(nested, sel("d", "e"), { id: "G3", name: "New" })
expect(grouped.G3?.children.join("") === "de", "grouping loose elements makes a top-level group")
expect(groupUnits(nested, sel("a", "b", "c"), { id: "G3", name: "New" }) === nested, "a single unit isn't grouped again")
const flatGroup: Groups = { G: { id: "G", name: "G", children: ["a", "b", "c"] } }
const inner = groupUnits(flatGroup, sel("a", "b"), { id: "G4", name: "New" })
expect(inner.G.children.join() === "G4,c" && inner.G4.children.join("") === "ab", "grouping inside a group nests the new group in its place")
const wrapped = groupUnits(nested, sel("a", "b", "c", "d"), { id: "G5", name: "New" })
expect(wrapped.G5.children.join() === "G2,d" && wrapped.G2 !== undefined, "grouping a group with an element nests the group")

const opened = ungroup(nested, ["G2"])
expect(!opened.G2 && opened.G1?.children.join("") === "ab", "ungrouping keeps the groups inside")
const openedInner = ungroup(nested, ["G1"])
expect(openedInner.G2.children.join() === "a,b,c", "ungrouping a nested group moves its children into its parent, in place")

const withoutC = pruneGroups(nested, (id) => id !== "c")
expect(!withoutC.G2 && withoutC.G1?.children.join("") === "ab", "a group left with one child dissolves")
const withoutAC = pruneGroups(nested, (id) => id !== "a" && id !== "c")
expect(Object.keys(withoutAC).length === 0, "dissolving cascades up through nested groups")
const allGone = pruneGroups(nested, () => false)
expect(Object.keys(allGone).length === 0, "deleting every element removes every group")

let fresh = 0
const copies = cloneGroups(nested, new Map([["a", "a2"], ["b", "b2"]]), () => `N${++fresh}`)
expect(Object.values(copies).length === 1 && Object.values(copies)[0].children.join() === "a2,b2", "copying part of a group keeps the inner group it covers")
fresh = 0
const fullCopies = cloneGroups(nested, new Map([["a", "a2"], ["b", "b2"], ["c", "c2"]]), () => `N${++fresh}`)
const outerCopy = Object.values(fullCopies).find((g) => g.name === "Outer")
expect(outerCopy !== undefined && outerCopy.children.length === 2 && fullCopies[outerCopy.children[0]]?.name === "Inner", "copying a whole group copies its nested groups with new ids")
expect(sorted(Object.keys(groupsWithin(nested, ["a", "b"]))) === "G1", "a clipboard keeps only groups wholly copied")

expect(gatherOrder(["a", "x", "b", "y"], ["a", "b"]).join("") === "xaby", "grouping gathers members at the topmost one's place")
expect(gatherOrder(["a", "b"], ["a", "b"]).join("") === "ab", "members already together stay put")

// Shift keeps proportions
for (let i = 0; i < 2000; i++) {
	const start = { x: random(-200, 200), y: random(-200, 200), width: random(20, 300), height: random(20, 300) }
	const rotation = random(0, 1) < 0.5 ? 0 : random(-180, 180)
	const handle = HANDLES[Math.floor(random(0, HANDLES.length))]
	const result = resizeBounds(start, handle, { x: random(-250, 250), y: random(-250, 250) }, rotation, { keepAspect: true })
	expect(Math.abs(result.width / result.height - start.width / start.height) < 1e-6, `Shift keeps the proportions (${handle})`)
	expect(result.width >= 1 - EPSILON && result.height >= 1 - EPSILON, "Shift never collapses below 1 unit")
	const anchor = OPPOSITE[handle]
	const before = handlePosition(anchor, start, rotation)
	const after = handlePosition(anchor, result, rotation)
	expect(near(before.x, after.x) && near(before.y, after.y), `Shift keeps the opposite handle fixed (${handle}, ${rotation.toFixed(0)}°)`)
}
const wide = { x: 0, y: 0, width: 200, height: 100 }
const byCorner = resizeBounds(wide, "se", { x: 100, y: 10 }, 0, { keepAspect: true })
expect(near(byCorner.width, 300) && near(byCorner.height, 150), "a corner follows the side the drag changed more")
const byEdge = resizeBounds(wide, "e", { x: 200, y: 0 }, 0, { keepAspect: true })
expect(near(byEdge.height, 200) && near(byEdge.y, -50), "an edge handle grows the other side about its middle")
const flatLine = resizeBounds({ x: 0, y: 0, width: 100, height: 0 }, "e", { x: 50, y: 0 }, 0, { keepAspect: true })
expect(near(flatLine.width, 150) && flatLine.height === 0, "a flat line stays flat when resized")
const flatPlain = resizeBounds({ x: 0, y: 0, width: 100, height: 0 }, "se", { x: 20, y: 0 }, 0)
expect(flatPlain.height === 0, "a flat line's corner drag doesn't tilt it")

// Growing a rotated box from its own corner
for (let i = 0; i < 500; i++) {
	const box = { x: random(-100, 100), y: random(-100, 100), width: random(10, 200), height: random(10, 100) }
	const rotation = random(-180, 180)
	const grown = { x: box.x, y: box.y, width: box.width + random(0, 100), height: box.height + random(-5, 60) }
	const placed = placeInRotatedFrame(box, rotation, grown)
	const before = rotatedCorners(box, rotation)[0]
	const after = rotatedCorners(placed, rotation)[0]
	expect(near(before.x, after.x) && near(before.y, after.y), "the rotated top-left corner stays put when a box grows")
}
const upright = { x: 5, y: 6, width: 70, height: 8 }
expect(placeInRotatedFrame({ x: 5, y: 6, width: 10, height: 8 }, 0, upright) === upright, "with no rotation the new box is used as it is")

// Arranging keeps groups together (order a b c d e, G2 = [G1, c], G1 = [a, b])
const groupedOrder = ["a", "b", "c", "d", "e"]
const arrangeGrouped = (ids: string[], command: Parameters<typeof arrangeOrder>[2]) =>
	arrangeWithGroups(groupedOrder, nested, new Set(ids), command).join("")
expect(arrangeGrouped(["d"], "backward") === "dabce", "a loose element steps past a whole group, not into it")
expect(arrangeGrouped(["a", "b", "c"], "front") === "deabc", "a selected group moves as a block")
expect(arrangeGrouped(["a", "b", "c"], "forward") === "dabce", "a group steps forward past one sibling")
expect(arrangeGrouped(["a", "b"], "forward") === "cabde", "inside a group, a subgroup moves among its siblings only")
expect(arrangeGrouped(["c"], "back") === "cabde", "inside a group, send to back stops at the group's bottom")
expect(arrangeGrouped(["c"], "front") === "abcde", "inside a group, the top member is already at the front")
expect(arrangeWithGroups(groupedOrder, {}, new Set(["b"]), "forward").join("") === "acbde", "without groups it is arrangeOrder")
const scattered = arrangeWithGroups(["a", "x", "b"], { G: { id: "G", name: "G", children: ["a", "b"] } }, new Set(["x"]), "front").join("")
expect(scattered === "abx", "a group whose elements were apart is gathered as a block")

// Angle readout
expect(formatAngle(0) === "0°", "zero reads 0°")
expect(formatAngle(-0.3) === "0°", "a tiny negative angle doesn't read -0°")
expect(formatAngle(44.6) === "45°", "angles round to whole degrees")
expect(formatAngle(-90) === "-90°", "anticlockwise angles are negative")
expect(formatAngle(180) === "180°" && formatAngle(-180) === "180°", "a half turn reads 180°")
expect(formatAngle(370) === "10°", "angles wrap past a full turn")

// Export
const sameBounds = (a: ReturnType<typeof exportBounds>, b: { x: number; y: number; width: number; height: number }) =>
	a !== null && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
const plain = { ...createRectangle({ x: 10, y: 10, width: 100, height: 50 }), fill: null, stroke: null }
expect(sameBounds(exportBounds([plain]), { x: 10, y: 10, width: 100, height: 50 }), "an unstroked box exports at its own size")
const stroked = { ...plain, stroke: { color: "#000", width: 4, opacity: 1 } }
expect(sameBounds(exportBounds([stroked]), { x: 8, y: 8, width: 104, height: 54 }), "the stroke's outer half is included")
expect(sameBounds(exportBounds([plain], 10), { x: 0, y: 0, width: 120, height: 70 }), "padding goes on every side")
const quarterTurn = { ...plain, x: 0, y: 0, rotation: 90 }
expect(sameBounds(exportBounds([quarterTurn]), { x: 25, y: -25, width: 50, height: 100 }), "a rotated box exports its rotated extent")
const flat = createLine({ x: 0, y: 0, width: 100, height: 0 })
expect(sameBounds(exportBounds([flat]), { x: -1, y: -1, width: 102, height: 2 }), "a flat line still has its stroke's height")
const fractional = { ...plain, x: 0.4, y: 0.6, width: 10.2, height: 10 }
expect(sameBounds(exportBounds([fractional]), { x: 0, y: 0, width: 11, height: 11 }), "bounds round out to whole pixels")
expect(exportBounds([{ ...plain, visible: false }]) === null, "hidden elements export nothing")
expect(exportBounds([]) === null, "no elements export nothing")

const rounded = { ...plain, cornerRadius: 200 }
expect(elementToSvg(rounded).includes('rx="25"'), "corner radius is capped at half the shorter side")
expect(elementToSvg({ ...plain, rotation: 30 }).includes('transform="rotate(30 60 35)"'), "rotation turns about the centre")
expect(elementToSvg({ ...plain, visible: false }) === "", "a hidden element writes nothing")
expect(elementToSvg(plain).includes('fill="none"'), "no fill is written as none")
const label = createText({ x: 0, y: 0, width: 100, height: 20 })
const tricky = { ...label, textStyle: { ...label.textStyle, content: "a < b & c\nline two", textAlign: "center" as const } }
const textSvg = elementToSvg(tricky)
expect(textSvg.includes("a &lt; b &amp; c</tspan>"), "text is escaped")
expect((textSvg.match(/<tspan/g) ?? []).length === 2, "each line of text is its own tspan")
expect(textSvg.includes('text-anchor="middle"') && textSvg.includes('x="50"'), "centred text anchors at the middle")
const translucent = { ...plain, fill: { type: "solid" as const, color: "oklch(1 0 0 / 0.5)", opacity: 0.5 } }
expect(elementToSvg(translucent).includes('fill="#ffffff" fill-opacity="0.25"'), "colour alpha and fill opacity multiply")
const file = elementsToSvg([plain, stroked], { background: "#fff" })
expect(file.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="104" height="54" viewBox="8 8 104 54">'), "the SVG is cropped to its contents")
expect(file.indexOf('fill="#fff"') < file.indexOf("<rect x=\"10\""), "the background is drawn first")

expect(oklchToHex("oklch(1 0 0)")?.hex === "#ffffff", "OKLCH white is #ffffff")
expect(oklchToHex("oklch(0 0 0)")?.hex === "#000000", "OKLCH black is #000000")
expect(oklchToHex("oklch(0.628 0.2577 29.23)")?.hex === "#ff0000", "OKLCH sRGB red is #ff0000")
expect(oklchToHex("oklch(62.8% 0.2577 29.23deg)")?.hex === "#ff0000", "percentage lightness and deg hue parse")
expect(oklchToHex("oklch(0.6 0.2 250 / 0.1)")?.alpha === 0.1, "alpha parses")
expect(oklchToHex("oklch(0.9 0.4 150)")?.hex.length === 7, "colours outside sRGB clip to valid hex")
expect(oklchToHex("#123456") === null, "non-OKLCH colours are left alone")
// ── Pixel helpers ──

// A line from one cell to another is continuous: each step moves at most one
// cell each way, so a fast drag never leaves gaps
for (let i = 0; i < 500; i++) {
	const from = { x: Math.round(random(-40, 40)), y: Math.round(random(-40, 40)) }
	const to = { x: Math.round(random(-40, 40)), y: Math.round(random(-40, 40)) }
	const cells = lineCells(from, to)
	const ends = cells[0].x === from.x && cells[0].y === from.y && cells.at(-1)?.x === to.x && cells.at(-1)?.y === to.y
	const steps = cells.every((cell, index) => index === 0 || (Math.abs(cell.x - cells[index - 1].x) <= 1 && Math.abs(cell.y - cells[index - 1].y) <= 1))
	expect(ends && steps && cells.length === Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y)) + 1, `lineCells from ${JSON.stringify(from)} to ${JSON.stringify(to)}`)
}

// Flood fill stays inside a closed outline and goes through edges, not corners
{
	const size = 5
	const wall = "#000"
	let image = createPixels(size, size)
	// A ring of wall around the middle cell, and a diagonal-only gap at a corner
	const ring = [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }, { x: 1, y: 2 }, { x: 3, y: 2 }, { x: 1, y: 3 }, { x: 2, y: 3 }, { x: 3, y: 3 }]
	image = setPixels(image, size, size, ring, wall)
	const inside = floodFill(image, size, size, 2, 2, "#f00")
	expect(inside[2 * size + 2] === "#f00" && inside.filter((cell) => cell === "#f00").length === 1, "flood fill stays inside the ring")
	const outside = floodFill(image, size, size, 0, 0, "#0f0")
	expect(outside.filter((cell) => cell === "#0f0").length === size * size - ring.length - 1, "flood fill covers the outside but not the ring's middle")
	expect(floodFill(image, size, size, 2, 1, wall) === image, "filling with the same colour returns the same array")
	expect(setPixels(image, size, size, [{ x: 9, y: 9 }], "#fff") === image, "painting outside the image changes nothing")
	expect(image.every((cell, index) => cell === (ring.some((r) => r.y * size + r.x === index) ? wall : null)), "helpers don't change the array they are given")
	expect(JSON.stringify(usedColours(outside)) === JSON.stringify(["#0f0", wall]), "usedColours orders by count")
}

// Wrapping text: one unit per character, so widths are character counts
{
	const measure = (text: string) => text.length
	const wrap = (content: string, width: number) => JSON.stringify(wrapText(content, width, measure))
	expect(wrap("hello world", 20) === '["hello world"]', "a line that fits isn't wrapped")
	expect(wrap("hello world", 8) === '["hello","world"]', "a line breaks at the space, which is dropped")
	expect(wrap("one two three four", 9) === '["one two","three","four"]', "several breaks keep as many words per line as fit")
	expect(wrap("a b", 1) === '["a","b"]', "a word exactly as wide as the line fits")
	expect(wrap("abcdefghij", 4) === '["abcd","efgh","ij"]', "a word wider than the line breaks between letters")
	expect(wrap("hi abcdefghij", 4) === '["hi","abcd","efgh","ij"]', "a long word after a short one starts its own line")
	expect(wrap("first\n\nsecond line", 7) === '["first","","second","line"]', "newlines always break and empty lines stay")
	expect(wrap("  indented text", 10) === '["  indented","text"]', "leading spaces on a paragraph are kept")
	expect(wrap("ab   cd", 3) === '["ab","cd"]', "a run of spaces at a break is dropped")
	expect(wrap("abc", 0) === '["a","b","c"]', "a zero-width box still makes progress, a letter per line")
	for (let i = 0; i < 300; i++) {
		const words = Array.from({ length: Math.floor(random(1, 12)) }, () => "x".repeat(Math.floor(random(1, 9))))
		const width = Math.floor(random(1, 20))
		const lines = wrapText(words.join(" "), width, measure)
		expect(lines.every((line) => line.length <= width), `wrapped lines fit ${width}: ${JSON.stringify(lines)}`)
		expect(lines.join("").replace(/ /g, "") === words.join(""), `wrapping keeps every letter in order: ${JSON.stringify(lines)}`)
	}
}

// Text boxes: auto width grows to the longest line, wrapping keeps its width
{
	// No document here, so text is measured at 0.55 of the font size per character
	const text = createText({ x: 100, y: 50, width: 40, height: 20 })
	text.textStyle = { ...text.textStyle, content: "aaaa bbbb cccc", fontSize: 10, lineHeight: 1.5 }
	const auto = fitTextBox(text)
	expect(auto.width === Math.ceil(14 * 5.5) && auto.height === 15 && auto.x === 100, "auto-width text grows to its line")
	const centred = fitTextBox({ ...text, textStyle: { ...text.textStyle, textAlign: "center" } })
	expect(Math.abs(centred.x + centred.width / 2 - 120) < 1e-9, "centred text grows about its middle")
	const wide = { ...text, width: 500 }
	expect(fitTextBox(wide).width === 500 && fitTextBox(wide, undefined, { exact: true }).width === Math.ceil(14 * 5.5), "exact shrinks auto-width text to its line")
	const wrapping = { ...text, textStyle: { ...text.textStyle, wrap: true } }
	expect(JSON.stringify(textLines(wrapping)) === '["aaaa","bbbb","cccc"]', "wrapping text breaks to its width")
	const box = fitTextBox(wrapping)
	expect(box.width === 40 && box.height === 45 && box.x === 100 && box.y === 50, "wrapping text keeps its width and grows down")
	expect(JSON.stringify(textLines(text)) === '["aaaa bbbb cccc"]', "text without wrap is one line per paragraph")
	expect((elementToSvg(wrapping).match(/<tspan/g) ?? []).length === 3, "SVG export draws wrapped text as its wrapped lines")
}

if (failures.length > 0) {
	console.error(`${failures.length} of ${checks} checks failed`)
	for (const failure of failures.slice(0, 10)) console.error(`  ${failure}`)
	process.exit(1)
}
console.log(`Geometry: ${checks} checks passed`)
