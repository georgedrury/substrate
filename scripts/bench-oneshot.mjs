// One-shot benchmark. Scaffolds a canvas-2d project from the local build,
// gives a cheap model the one-shot prompt (scripts/bench/oneshot-prompt.md)
// through the headless `claude` CLI, then scores the result with browser
// checks, not opinion. Run it before a release; it is not part of
// release:check because it costs money and takes a while.
//
// Usage: npm run bench:oneshot -- [options]
//   --model <name>     model for the agent (default sonnet)
//   --budget <usd>     stop the agent at this spend (default 4)
//   --effort <level>   agent effort level (default: the CLI's own default)
//   --score <dir>      skip scaffolding and the agent, just score a project
//                      that already has node_modules (free, for re-runs)
//
// Writes bench-results/<timestamp>/: scorecard.md and .json, screenshots, the
// agent's report and its usage. The project is kept for inspection.
//
// The checks read the board through Substrate's document store, so they work
// whatever the agent's UI looks like. A probe script exposes the store on
// window; it is added to a copy of index.html after the build check, and the
// agent's own build is scored unmodified.
import { spawn } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { PNG } from "pngjs"
import { freePort, packCli, run, serveLocalRegistry } from "./lib/local-registry.mjs"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const AGENT_TIMEOUT_MS = 60 * 60 * 1000
const VIEWPORT = { width: 1440, height: 900 }

function option(name, fallback) {
	const index = process.argv.indexOf(`--${name}`)
	return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback
}
const model = option("model", "sonnet")
const budget = option("budget", "4")
const effort = option("effort", null)
const scoreOnly = option("score", null)

const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")
const out = join(root, "bench-results", stamp)
mkdirSync(out, { recursive: true })

// ── Scaffold and run the agent ──

let project = scoreOnly ? resolve(scoreOnly) : null
let env = process.env


// Headless Claude Code with only the project's own settings, skills and MCP
// server, so the run sees what a new user's agent would and nothing of yours
async function runAgent(cwd) {
	const prompt = readFileSync(join(root, "scripts/bench/oneshot-prompt.md"), "utf-8")
	const args = [
		"-p", prompt,
		"--model", model,
		"--output-format", "json",
		"--dangerously-skip-permissions",
		"--no-session-persistence",
		"--setting-sources", "project",
		"--strict-mcp-config",
		"--mcp-config", join(cwd, ".mcp.json"),
		"--max-budget-usd", budget,
	]
	if (effort) args.push("--effort", effort)
	console.log(`Running the agent (${model}, budget $${budget})… this takes a while`)
	const started = Date.now()
	const result = await run("claude", args, { cwd, env }, AGENT_TIMEOUT_MS)
	const minutes = (Date.now() - started) / 60000
	let raw = null
	try {
		raw = JSON.parse(result.output.slice(result.output.indexOf("{")))
	} catch {
		/* not JSON: the CLI failed before it could answer */
	}
	return {
		output: result.output,
		raw,
		report: typeof raw?.result === "string" ? raw.result : null,
		usage: {
			exitCode: result.code,
			minutes: Math.round(minutes * 10) / 10,
			costUsd: raw?.total_cost_usd ?? null,
			turns: raw?.num_turns ?? null,
			stopped: raw?.subtype ?? null,
		},
	}
}

// ── Scoring ──

async function scoreProject(cwd) {
	const checks = []
	const record = (name, pass, detail = "") => {
		checks.push({ name, pass, detail })
		console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`)
	}

	console.log("\nScoring…")
	const build = await run("npm", ["run", "build"], { cwd, env })
	record("build passes", build.code === 0, build.code === 0 ? "" : lastLines(build.output, 8))

	// Score a copy, with the probe, built by vite alone: the checks still run
	// when the typecheck fails, and the agent's files are left as they were
	const copy = mkdtempSync(join(tmpdir(), "substrate-bench-score-"))
	const skipped = /\/(node_modules|\.git|dist)(\/|$)/
	cpSync(cwd, copy, { recursive: true, filter: (path) => !skipped.test(path.slice(cwd.length)) })
	symlinkSync(join(cwd, "node_modules"), join(copy, "node_modules"), "dir")
	writeFileSync(
		join(copy, "src/__bench_probe.ts"),
		[
			'import { useDocumentStore } from "@/stores/substrate/document-store"',
			"Object.assign(window, { __benchDocument: useDocumentStore })",
			"",
		].join("\n"),
	)
	const html = readFileSync(join(copy, "index.html"), "utf-8")
	writeFileSync(join(copy, "index.html"), html.replace("</body>", '  <script type="module" src="/src/__bench_probe.ts"></script>\n  </body>'))
	const viteBin = join(cwd, "node_modules/vite/bin/vite.js")
	const probeBuild = await run("node", [viteBin, "build"], { cwd: copy, env })
	if (probeBuild.code !== 0) {
		record("app runs", false, `vite build failed, nothing else can be checked\n${lastLines(probeBuild.output, 8)}`)
		rmSync(copy, { recursive: true, force: true })
		return checks
	}

	const port = await freePort()
	const preview = spawn("node", [viteBin, "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], { cwd: copy, env, stdio: "ignore" })
	const url = `http://127.0.0.1:${port}/`
	const browser = await chromium.launch()
	try {
		let up = false
		for (let attempt = 0; attempt < 60 && !up; attempt++) {
			await wait(500)
			up = await fetch(url).then((res) => res.ok, () => false)
		}
		if (!up) {
			record("app runs", false, "preview server did not start")
			return checks
		}

		for (const scheme of ["light", "dark"]) {
			const { context, page, errors } = await openApp(browser, url, scheme)
			const doc = await readDoc(page)
			if (scheme === "light") {
				record("uses the document store", doc !== null, doc ? "" : "window probe found no Substrate document store; state checks can't run")
				record("starter shapes on the board", (doc?.order.length ?? 0) >= 2, doc ? `${doc.order.length} elements` : "")
			}
			await page.screenshot({ path: join(out, `${scheme}.png`) })
			const legibility = doc ? await legibilityProblems(page, doc) : ["no document store"]
			record(`readable on the ${scheme} canvas`, legibility.length === 0, legibility.join("; "))
			if (scheme === "light" && doc) await interactionChecks(page, record)
			record(`no console errors (${scheme})`, errors.length === 0, errors.slice(0, 3).join(" | "))
			await context.close()
		}
	} finally {
		await browser.close()
		preview.kill()
		rmSync(copy, { recursive: true, force: true })
	}
	return checks
}

async function openApp(browser, url, scheme) {
	const context = await browser.newContext({ colorScheme: scheme, viewport: VIEWPORT, deviceScaleFactor: 1 })
	const page = await context.newPage()
	const errors = []
	page.on("pageerror", (error) => errors.push(`uncaught: ${error.message}`))
	page.on("console", (message) => {
		if (message.type() === "error") errors.push(message.text())
	})
	await page.goto(url, { waitUntil: "networkidle" })
	await wait(1000)
	return { context, page, errors }
}

function readDoc(page) {
	return page.evaluate(() => {
		const store = window.__benchDocument
		if (!store) return null
		const state = store.getState()
		return {
			elements: state.elements,
			order: state.elementOrder,
			camera: state.camera,
			selected: [...state.selectedIds],
		}
	})
}

// The undoable content of the board: what undo, redo and reload must restore
const content = (doc) => JSON.stringify({ elements: doc.elements, order: doc.order })

async function canvasBox(page) {
	const box = await page.locator('[data-slot="design-canvas"]').first().boundingBox().catch(() => null)
	return box && box.width > 0 ? box : null
}

function toScreen(box, camera, x, y) {
	return { x: box.x + camera.x + x * camera.zoom, y: box.y + camera.y + y * camera.zoom }
}

function screenRect(box, camera, element) {
	const topLeft = toScreen(box, camera, element.x, element.y)
	return { x: topLeft.x, y: topLeft.y, width: element.width * camera.zoom, height: element.height * camera.zoom }
}

// ── Legibility ──
// Shapes must stand apart from the canvas (fill or stroke at least 1.2:1, so pale pastels on a pale canvas pass) and
// text must meet WCAG AA against what is behind it: 4.5:1, or 3:1 for large
// text. Pixels come from a screenshot, so this checks what is drawn, not what
// the code says.

const SHAPE_CONTRAST = 1.2
const TEXT_CONTRAST = 4.5
const LARGE_TEXT_CONTRAST = 3

function requiredTextContrast(element, zoom) {
	const size = (element.textStyle?.fontSize ?? 14) * zoom
	const bold = (element.textStyle?.fontWeight ?? 400) >= 700
	return size >= 24 || (bold && size >= 18.66) ? LARGE_TEXT_CONTRAST : TEXT_CONTRAST
}

async function legibilityProblems(page, doc) {
	const box = await canvasBox(page)
	if (!box) return ["no design canvas found"]
	const png = PNG.sync.read(await page.screenshot())
	const pixel = (x, y) => {
		const i = (Math.round(y) * png.width + Math.round(x)) * 4
		return [png.data[i], png.data[i + 1], png.data[i + 2]]
	}
	// Points drawn by the canvas itself, not covered by panels or the toolbar
	const onCanvas = await page.evaluate(
		(points) => points.map(([x, y]) => document.elementFromPoint(x, y)?.tagName === "CANVAS"),
		gridPoints(box, 24).map((p) => [p.x, p.y]),
	)
	const canvasPoints = gridPoints(box, 24).filter((_, i) => onCanvas[i])
	const background = modeColour(canvasPoints.map((p) => pixel(p.x, p.y)))

	const problems = []
	const visible = doc.order.map((id) => doc.elements[id]).filter((el) => el && el.visible !== false && (el.opacity ?? 1) > 0.3)
	for (const [index, element] of visible.entries()) {
		if (element.type === "line" || element.rotation) continue
		const rect = clipRect(screenRect(box, doc.camera, element), box)
		if (!rect) continue
		const label = `${element.name ?? element.type}`

		if (element.type === "text") {
			if (!element.textStyle?.content?.trim()) continue
			const required = requiredTextContrast(element, doc.camera.zoom)
			for (const { contrast: best, behind } of await textContrasts(page, element.id, rect)) {
				if (best < required) problems.push(`text "${label}" ${best.toFixed(2)}:1 on ${behind}, needs ${required}:1`)
			}
			continue
		}

		// Skip points covered by anything drawn above this element
		const above = visible.slice(index + 1).map((el) => screenRect(box, doc.camera, el))
		const points = gridPoints(rect, 4).filter((p) => !above.some((r) => inside(p, r, 2)))
		const uncovered = await page.evaluate(
			(list) => list.map(([x, y]) => document.elementFromPoint(x, y)?.tagName === "CANVAS"),
			points.map((p) => [p.x, p.y]),
		)
		const colours = points.filter((_, i) => uncovered[i]).map((p) => pixel(p.x, p.y))
		if (colours.length < 8) continue
		const best = Math.max(...colours.map((c) => contrast(c, background)))
		if (best < SHAPE_CONTRAST) problems.push(`${element.type} "${label}" ${best.toFixed(2)}:1`)
	}
	return problems
}

// Text is judged against whatever is actually behind each letter, which may be
// a shape rather than the canvas. Screenshot the text's box, hide the text
// through the store for a second shot, and restore it: pixels that changed
// are the letters, and the second shot is their background. Letters are
// grouped by background, and each group reports its strongest letter pixel,
// the solid core of a glyph rather than its antialiased edge.
const MIN_LETTER_PIXELS = 12

async function textContrasts(page, id, rect) {
	const clip = { x: Math.floor(rect.x), y: Math.floor(rect.y), width: Math.ceil(rect.width), height: Math.ceil(rect.height) }
	const withText = PNG.sync.read(await page.screenshot({ clip }))
	const original = await page.evaluate((elementId) => {
		const store = window.__benchDocument
		const element = store.getState().elements[elementId]
		store.setState((s) => ({ elements: { ...s.elements, [elementId]: { ...element, visible: false } } }))
		return element
	}, id)
	await wait(150)
	const without = PNG.sync.read(await page.screenshot({ clip }))
	await page.evaluate(
		({ elementId, element }) => {
			const store = window.__benchDocument
			store.setState((s) => ({ elements: { ...s.elements, [elementId]: element } }))
		},
		{ elementId: id, element: original },
	)
	await wait(150)

	const groups = new Map()
	for (let i = 0; i < withText.data.length; i += 4) {
		const ink = [withText.data[i], withText.data[i + 1], withText.data[i + 2]]
		const behind = [without.data[i], without.data[i + 1], without.data[i + 2]]
		if (ink.every((v, c) => Math.abs(v - behind[c]) < 8)) continue
		// Backgrounds within a few levels of each other are the same surface
		const key = behind.map((v) => Math.round(v / 16)).join(",")
		const group = groups.get(key) ?? { count: 0, contrast: 0, behind }
		group.count++
		group.contrast = Math.max(group.contrast, contrast(ink, behind))
		groups.set(key, group)
	}
	return [...groups.values()]
		.filter((group) => group.count >= MIN_LETTER_PIXELS)
		.map((group) => ({ contrast: group.contrast, behind: hex(group.behind) }))
}

function hex(colour) {
	return `#${colour.map((v) => v.toString(16).padStart(2, "0")).join("")}`
}

function gridPoints(rect, step) {
	const points = []
	for (let y = rect.y + step / 2; y < rect.y + rect.height; y += step) {
		for (let x = rect.x + step / 2; x < rect.x + rect.width; x += step) points.push({ x, y })
	}
	return points
}

function clipRect(rect, bounds) {
	const x = Math.max(rect.x, bounds.x)
	const y = Math.max(rect.y, bounds.y)
	const right = Math.min(rect.x + rect.width, bounds.x + bounds.width) - 1
	const bottom = Math.min(rect.y + rect.height, bounds.y + bounds.height) - 1
	return right - x > 4 && bottom - y > 4 ? { x, y, width: right - x, height: bottom - y } : null
}

function inside(point, rect, margin = 0) {
	return point.x >= rect.x - margin && point.x <= rect.x + rect.width + margin && point.y >= rect.y - margin && point.y <= rect.y + rect.height + margin
}

function modeColour(colours) {
	const counts = new Map()
	for (const c of colours) {
		const key = c.join(",")
		counts.set(key, (counts.get(key) ?? 0) + 1)
	}
	const [top] = [...counts.entries()].sort((a, b) => b[1] - a[1])
	return top[0].split(",").map(Number)
}

function luminance([r, g, b]) {
	const channel = (v) => {
		const s = v / 255
		return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
	}
	return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

function contrast(a, b) {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
	return (hi + 0.05) / (lo + 0.05)
}

// ── Interactions ──
// Each edit goes through the UI, then one undo must restore the board exactly
// as it was and one redo must bring the edit back. Undo landing two steps
// back means the shortcut fired twice.

const MOD = "ControlOrMeta"

async function interactionChecks(page, record) {
	const box = await canvasBox(page)
	if (!box) {
		record("interactions", false, "no design canvas found")
		return
	}
	const history = [content(await readDoc(page))]
	const doubleFired = []

	// One undo and one redo, judged against the states either side of the edit
	async function undoRedo(name) {
		const before = history[history.length - 2]
		const after = history[history.length - 1]
		await settle(page)
		await page.keyboard.press(`${MOD}+z`)
		await wait(300)
		const undone = content(await readDoc(page))
		if (undone !== before && history.slice(0, -2).includes(undone)) doubleFired.push(`undo after ${name}`)
		await page.keyboard.press(`${MOD}+Shift+z`)
		await wait(300)
		let redone = content(await readDoc(page))
		if (redone !== after) {
			await page.keyboard.press(`${MOD}+y`)
			await wait(300)
			redone = content(await readDoc(page))
		}
		const pass = undone === before && redone === after
		const detail = pass ? "" : `${undone === before ? "" : "undo did not restore it"}${undone !== before && redone !== after ? ", " : ""}${redone === after ? "" : "redo did not bring it back"}`
		record(`undo and redo: ${name}`, pass, detail)
		// Carry on from whatever state the app is really in
		history[history.length - 1] = content(await readDoc(page))
	}

	// Create: rectangle tool from its shortcut, drag on an empty patch of canvas
	await settle(page)
	const spot = await emptySpot(page, box, await readDoc(page), 160, 110)
	if (!spot) {
		record("undo and redo: create", false, "no empty space on the canvas to draw in")
		return
	}
	const countBefore = (await readDoc(page)).order.length
	await page.keyboard.press("r")
	await drag(page, spot, { x: spot.x + 140, y: spot.y + 90 })
	let doc = await readDoc(page)
	const created = doc.order.find((id) => !JSON.parse(history[0]).order.includes(id))
	if (!created || doc.order.length !== countBefore + 1) {
		record("undo and redo: create", false, `pressing R and dragging made ${doc.order.length - countBefore} elements`)
		return
	}
	history.push(content(doc))
	await undoRedo("create")

	// Move: select tool, drag the new rectangle by its middle
	await settle(page)
	await page.keyboard.press("v")
	doc = await readDoc(page)
	let element = doc.elements[created]
	const middle = toScreen(box, doc.camera, element.x + element.width / 2, element.y + element.height / 2)
	await drag(page, middle, { x: middle.x + 60, y: middle.y + 40 })
	doc = await readDoc(page)
	if (doc.elements[created]?.x === element.x && doc.elements[created]?.y === element.y) {
		record("undo and redo: move", false, "dragging the new rectangle did not move it")
	} else {
		history.push(content(doc))
		await undoRedo("move")
	}

	// Property edit: the width field in the properties panel
	await settle(page)
	doc = await readDoc(page)
	element = doc.elements[created]
	if (!doc.selected.includes(created)) {
		const centre = toScreen(box, doc.camera, element.x + element.width / 2, element.y + element.height / 2)
		await page.mouse.click(centre.x, centre.y)
		await wait(200)
	}
	const width = await firstVisible(page, [
		page.getByLabel(/^(w|width)$/i),
		page.getByRole("spinbutton", { name: /^(w|width)$/i }),
		page.getByRole("textbox", { name: /^(w|width)$/i }),
	])
	if (!width) {
		record("undo and redo: property edit", false, "no width field labelled W or Width in the properties panel")
	} else {
		await width.click()
		await page.keyboard.press(`${MOD}+a`)
		await page.keyboard.type("257")
		await page.keyboard.press("Enter")
		await settle(page)
		doc = await readDoc(page)
		if (Math.round(doc.elements[created]?.width ?? 0) !== 257) {
			record("undo and redo: property edit", false, `typing 257 in the width field gave width ${doc.elements[created]?.width}`)
		} else {
			history.push(content(doc))
			await undoRedo("property edit")
		}
	}

	// Duplicate: one press, one copy
	await settle(page)
	doc = await readDoc(page)
	if (!doc.selected.includes(created)) {
		element = doc.elements[created]
		const centre = toScreen(box, doc.camera, element.x + element.width / 2, element.y + element.height / 2)
		await page.mouse.click(centre.x, centre.y)
		await settle(page)
	}
	const beforeDuplicate = (await readDoc(page)).order.length
	await page.keyboard.press(`${MOD}+d`)
	await wait(300)
	doc = await readDoc(page)
	const copies = doc.order.length - beforeDuplicate
	if (copies !== 1) {
		record("undo and redo: duplicate", false, `${MOD}+D made ${copies} copies`)
		if (copies > 1) doubleFired.push(`duplicate made ${copies} copies`)
	} else {
		history.push(content(doc))
		await undoRedo("duplicate")
	}

	// Delete the selection
	await settle(page)
	const beforeDelete = (await readDoc(page)).order.length
	if ((await readDoc(page)).selected.length === 0) {
		doc = await readDoc(page)
		element = doc.elements[created]
		const centre = toScreen(box, doc.camera, element.x + element.width / 2, element.y + element.height / 2)
		await page.mouse.click(centre.x, centre.y)
		await settle(page)
	}
	await page.keyboard.press("Delete")
	await wait(300)
	if ((await readDoc(page)).order.length === beforeDelete) {
		await page.keyboard.press("Backspace")
		await wait(300)
	}
	doc = await readDoc(page)
	if (doc.order.length >= beforeDelete) {
		record("undo and redo: delete", false, "Delete and Backspace removed nothing")
	} else {
		history.push(content(doc))
		await undoRedo("delete")
	}

	record("shortcuts fire once", doubleFired.length === 0, doubleFired.join("; "))

	await reorderCheck(page, box, record)
	await page.screenshot({ path: join(out, "after-interactions.png") })
	await persistenceCheck(page, record)
}

// Drag the top layer's row below the next one, and expect their order to swap
async function reorderCheck(page, box, record) {
	await settle(page)
	const doc = await readDoc(page)
	const [top, next] = [...doc.order].reverse()
	const rows = page.locator('[data-slot="layer-item"]')
	let rowTop = null
	let rowNext = null
	if ((await rows.count()) >= 2) {
		rowTop = await rows.nth(0).boundingBox()
		rowNext = await rows.nth(1).boundingBox()
	} else {
		// A hand-made list: find the two names left of the canvas
		rowTop = await nameLeftOf(page, doc.elements[top]?.name, box.x)
		rowNext = await nameLeftOf(page, doc.elements[next]?.name, box.x)
	}
	if (!rowTop || !rowNext) {
		record("drag to reorder layers", false, "could not find the layer rows")
		return
	}
	const from = { x: rowTop.x + rowTop.width / 2, y: rowTop.y + rowTop.height / 2 }
	const to = { x: from.x, y: rowNext.y + rowNext.height * 0.85 }
	await drag(page, from, to)
	await wait(300)
	const after = (await readDoc(page)).order
	const swapped = after.indexOf(top) < after.indexOf(next)
	record("drag to reorder layers", swapped, swapped ? "" : "dragging the top row below the next left the order unchanged")
}

async function persistenceCheck(page, record) {
	await wait(1200)
	const before = content(await readDoc(page))
	await page.reload({ waitUntil: "networkidle" })
	await wait(1200)
	const doc = await readDoc(page)
	const kept = doc !== null && content(doc) === before
	record("board survives a reload", kept, kept ? "" : "the board after reloading differs from before")
}

async function settle(page) {
	await page.evaluate(() => {
		const active = document.activeElement
		if (active instanceof HTMLElement && active !== document.body) active.blur()
	})
	await wait(300)
}

async function nameLeftOf(page, name, limit) {
	if (!name) return null
	const matches = page.getByText(name, { exact: true })
	for (let i = 0; i < (await matches.count()); i++) {
		const rect = await matches.nth(i).boundingBox()
		if (rect && rect.x + rect.width <= limit) return rect
	}
	return null
}

async function firstVisible(page, locators) {
	for (const locator of locators) {
		const count = await locator.count()
		for (let i = 0; i < count; i++) {
			if (await locator.nth(i).isVisible()) return locator.nth(i)
		}
	}
	return null
}

// A patch of canvas, clear of elements and overlays, to draw a new shape in
async function emptySpot(page, box, doc, width, height) {
	const taken = doc.order.map((id) => screenRect(box, doc.camera, doc.elements[id]))
	const inner = { x: box.x + 40, y: box.y + 40, width: box.width - 80 - width, height: box.height - 80 - height }
	for (const p of gridPoints(inner, 40)) {
		const patch = { x: p.x, y: p.y, width, height }
		const overlaps = taken.some((r) => r.x < patch.x + width + 20 && r.x + r.width + 20 > patch.x && r.y < patch.y + height + 20 && r.y + r.height + 20 > patch.y)
		if (overlaps) continue
		const corners = [[p.x, p.y], [p.x + width, p.y], [p.x, p.y + height], [p.x + width, p.y + height], [p.x + width / 2, p.y + height / 2]]
		const clear = await page.evaluate((list) => list.every(([x, y]) => document.elementFromPoint(x, y)?.tagName === "CANVAS"), corners)
		if (clear) return p
	}
	return null
}

async function drag(page, from, to) {
	await page.mouse.move(from.x, from.y)
	await page.mouse.down()
	await page.mouse.move(from.x + (to.x - from.x) * 0.1, from.y + (to.y - from.y) * 0.1, { steps: 3 })
	await page.mouse.move(to.x, to.y, { steps: 12 })
	await page.mouse.up()
	await wait(250)
}

// ── Report ──

function scorecard(checks, agentRun) {
	const passed = checks.filter((check) => check.pass).length
	const lines = [
		`# One-shot benchmark: ${passed}/${checks.length}`,
		"",
		`- Project: ${project}`,
		`- Model: ${scoreOnly ? "(scored only)" : model}`,
	]
	if (agentRun) {
		const { costUsd, minutes, turns, stopped, exitCode } = agentRun.usage
		lines.push(`- Agent: ${costUsd === null ? "cost unknown" : `$${costUsd.toFixed(2)}`}, ${minutes} min, ${turns ?? "?"} turns, ${stopped ?? `exit ${exitCode}`}`)
	}
	lines.push("", "| | Check | Detail |", "|---|---|---|")
	for (const check of checks) {
		lines.push(`| ${check.pass ? "PASS" : "FAIL"} | ${check.name} | ${check.detail.replaceAll("\n", " ").replaceAll("|", "\\|").slice(0, 200)} |`)
	}
	return `${lines.join("\n")}\n`
}

function lastLines(text, count) {
	return text.trim().split("\n").slice(-count).join("\n")
}

function wait(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms))
}

async function main() {
	const registry = await serveLocalRegistry(root)
	env = { ...process.env, SUBSTRATE_REGISTRY_URL: registry.base, CI: "1" }
	// A nested claude refuses to start inside another Claude Code session
	for (const key of Object.keys(env)) {
		if (key === "CLAUDECODE" || key.startsWith("CLAUDE_CODE_")) delete env[key]
	}

	let agent = null

	try {
		if (!project) {
			console.log("Building the registry, CLI and scaffolder…")
			for (const [command, args] of [
				["npm", ["run", "registry:build"]],
				["npm", ["--prefix", "packages/cli", "run", "prepack"]],
				["npm", ["--prefix", "packages/create-substrate", "run", "build"]],
			]) {
				const result = await run(command, args, { cwd: root, env: process.env })
				if (result.code !== 0) throw new Error(`${command} ${args.join(" ")} failed\n${result.output}`)
			}

			// Outside the repo, so the agent can't read this project's CLAUDE.md or source
			const workspace = mkdtempSync(join(tmpdir(), "substrate-bench-"))
			env.SUBSTRATE_CLI_SPEC = await packCli(root, workspace, env)
			project = join(workspace, "moodboard")
			console.log(`Scaffolding ${project}…`)
			const scaffolder = join(root, "packages/create-substrate/dist/index.js")
			const scaffold = await run("node", [scaffolder, "moodboard", "--surface", "canvas-2d", "--pm", "npm"], { cwd: workspace, env })
			if (scaffold.code !== 0) throw new Error(`Scaffolding failed\n${scaffold.output}`)

			agent = await runAgent(project)
			writeFileSync(join(out, "agent.json"), JSON.stringify(agent.raw ?? { output: agent.output }, null, 2))
			writeFileSync(join(out, "agent-report.md"), agent.report ?? agent.output)
		}

		const score = await scoreProject(project)
		const card = scorecard(score, agent)
		writeFileSync(join(out, "scorecard.json"), JSON.stringify({ project, model, agent: agent?.usage ?? null, checks: score }, null, 2))
		writeFileSync(join(out, "scorecard.md"), card)
		console.log(`\n${card}`)
		console.log(`Results: ${out}\nProject: ${project}`)
	} finally {
		registry.close()
	}
}

await main()
