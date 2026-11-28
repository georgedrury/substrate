// End-to-end release test. Serves the locally built registry, then:
//   1. scaffolds every create-substrate surface, builds it and loads it in
//      a headless browser in light and dark, failing on any runtime error
//   2. runs `substrate-kit init` on a bare Vite project and a Next one,
//      checking it merges into existing files and is safe to repeat
//   3. installs every registry item into one project and typechecks it
//   4. runs `substrate-kit add` with no terminal over an existing component
//   5. walks the lockfile lifecycle: a new project is tracked, `add` records,
//      `doctor` sees local edits and a moved registry, `update` is safe
//      and `update --force` backs up what it replaces
// Usage: node scripts/test-scaffold.mjs [--live] [case...]   (default: all)
// --live tests against the deployed registry instead of the local build.
// --keep leaves the scaffolded projects on disk after a passing run.
// Each starter, and a few interaction states, is screenshotted in light and
// dark and compared against tests/visual. After a deliberate visual change,
// rebuild (npm run registry:build, create-substrate build) and run
// npm run test:visual:update, then look at the new images before committing.
// --update-visual writes the screenshots as the new baselines instead.
// SUBSTRATE_TEST_SHOTS=<dir> saves a screenshot of each starter per theme.
import { spawn } from "node:child_process"
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { AxeBuilder } from "@axe-core/playwright"
import pixelmatch from "pixelmatch"
import { PNG } from "pngjs"
import { freePort, packCli, run as runCommand, serveLocalRegistry } from "./lib/local-registry.mjs"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const registry = JSON.parse(readFileSync(join(root, "registry.json"), "utf-8"))
const SURFACES = ["canvas-2d", "3d-scene", "animation", "node-editor", "data-vis", "image-gen", "pixel-editor", "shader", "audio", "blank"]
const CASES = [...SURFACES, "cli-init", "cli-add", "cli-lock", "all-items"]
const CONCURRENCY = 3
const COMMAND_TIMEOUT_MS = 10 * 60 * 1000

const live = process.argv.includes("--live")
const keep = process.argv.includes("--keep")
const updateVisual = process.argv.includes("--update-visual")
const requested = process.argv.slice(2).filter((arg) => !arg.startsWith("--"))
const unknown = requested.filter((name) => !CASES.includes(name))
if (unknown.length > 0) {
	console.error(`Unknown case: ${unknown.join(", ")}. Choose from ${CASES.join(", ")}`)
	process.exit(1)
}
const cases = requested.length > 0 ? requested : CASES

const run = (command, args, options) => runCommand(command, args, options, COMMAND_TIMEOUT_MS)

const server = await serveLocalRegistry(root)
const base = live ? `${registry.homepage}/r` : server.base
console.log(`Registry: ${base}`)
const env = {
	...process.env,
	SUBSTRATE_REGISTRY_URL: base,
	CI: "1",
}

const workspace = mkdtempSync(join(tmpdir(), "substrate-test-"))

// The live run happens before publishing, so install the CLI from the local build
try {
	env.SUBSTRATE_CLI_SPEC = await packCli(root, workspace, env)
} catch (error) {
	console.error(error.message)
	process.exit(1)
}

const browser = await chromium.launch()
const shots = process.env.SUBSTRATE_TEST_SHOTS

// Serve the built app and load it, collecting anything the page throws
// axe's serious and critical findings: missing labels, unreadable contrast,
// broken ARIA. Moderate and minor ones are left to judgement.
const BLOCKING_IMPACT = new Set(["serious", "critical"])

async function accessibilityProblems(page, scheme) {
	const { violations } = await new AxeBuilder({ page }).analyze()
	return violations
		.filter((violation) => BLOCKING_IMPACT.has(violation.impact))
		.map((violation) => {
			const where = violation.nodes.slice(0, 3).map((node) => node.target.join(" ")).join(" | ")
			return `${scheme}: a11y ${violation.impact} ${violation.id} (${violation.nodes.length}): ${violation.help} at ${where}`
		})
}

// Screenshots are identical run to run, so both allowances are tight. The
// colour threshold has to see a surface move one step (#171717 to #262626),
// which pixelmatch's default 0.1 ignores; the pixel allowance absorbs
// antialiasing noise, about 200 pixels of a 1280x800 page. Baselines are
// recorded on macOS; on another OS, update them before comparing.
const BASELINES = join(root, "tests/visual")
const COLOUR_THRESHOLD = 0.01
const MAX_CHANGED_RATIO = 0.0002

// Parts of a starter that change with time, painted over before comparing:
// the shader's canvas animates and its status bar shows fps and elapsed time
const VISUAL_MASKS = {
	shader: ["canvas", '[data-slot="status-bar"]'],
}

async function visualProblems(page, key, surface) {
	const mask = (VISUAL_MASKS[surface] ?? []).map((selector) => page.locator(selector))
	const shot = await page.screenshot({ animations: "disabled", caret: "hide", mask })
	const baselinePath = join(BASELINES, `${key}.png`)
	if (updateVisual) {
		mkdirSync(BASELINES, { recursive: true })
		writeFileSync(baselinePath, shot)
		return []
	}
	if (!existsSync(baselinePath)) return [`${key}: no baseline screenshot, run npm run test:visual:update`]

	const expected = PNG.sync.read(readFileSync(baselinePath))
	const actual = PNG.sync.read(shot)
	const { width, height } = expected
	if (actual.width !== width || actual.height !== height) {
		return [`${key}: screenshot is ${actual.width}x${actual.height}, baseline is ${width}x${height}`]
	}
	const diff = new PNG({ width, height })
	const changed = pixelmatch(expected.data, actual.data, diff.data, width, height, { threshold: COLOUR_THRESHOLD })
	if (changed <= width * height * MAX_CHANGED_RATIO) return []

	const out = join(workspace, "visual")
	mkdirSync(out, { recursive: true })
	writeFileSync(join(out, `${key}.actual.png`), shot)
	writeFileSync(join(out, `${key}.diff.png`), PNG.sync.write(diff))
	return [`${key}: ${changed} pixels differ from tests/visual/${key}.png, see ${join(out, key)}.{actual,diff}.png`]
}

// Interaction states checked after a starter loads, in order, each with axe and
// a screenshot: the components that only show once you do something
const STATES = {
	"canvas-2d": [
		// The rectangle: selection handles and the properties panel
		{ name: "selected", act: (page) => page.mouse.click(450, 150) },
		{ name: "colour-picker", act: (page) => page.getByRole("button", { name: /^Fill/ }).click() },
	],
}

async function smoke(cwd, name) {
	const port = await freePort()
	// Run vite directly so that killing it does not leave a server behind
	const vite = join(cwd, "node_modules/vite/bin/vite.js")
	const args = [vite, "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"]
	const preview = spawn("node", args, { cwd, env, stdio: "ignore" })
	const url = `http://127.0.0.1:${port}/`
	const problems = []

	try {
		let up = false
		for (let attempt = 0; attempt < 60 && !up; attempt++) {
			await new Promise((resolve) => setTimeout(resolve, 500))
			up = await fetch(url).then((res) => res.ok, () => false)
		}
		if (!up) return ["preview server did not start"]

		for (const scheme of ["light", "dark"]) {
			const context = await browser.newContext({ colorScheme: scheme, viewport: { width: 1280, height: 800 } })
			const page = await context.newPage()
			page.on("pageerror", (error) => problems.push(`${scheme}: uncaught: ${error.message}`))
			page.on("console", (message) => {
				if (message.type() === "error") problems.push(`${scheme}: console.error: ${message.text()}`)
			})
			await page.goto(url, { waitUntil: "networkidle" })
			await page.waitForTimeout(1500)
			const rendered = await page.evaluate(() => document.body.innerText.trim().length > 0 || document.querySelector("canvas") !== null)
			if (!rendered) problems.push(`${scheme}: page rendered nothing`)
			// The starter should follow the system theme
			const dark = await page.evaluate(() => document.documentElement.classList.contains("dark"))
			if (dark !== (scheme === "dark")) problems.push(`${scheme}: page did not follow the system theme`)
			problems.push(...(await accessibilityProblems(page, scheme)))
			if (shots) await page.screenshot({ path: join(shots, `${name}-${scheme}.png`) })
			problems.push(...(await visualProblems(page, `${name}-${scheme}`, name)))
			for (const state of STATES[name] ?? []) {
				try {
					await state.act(page)
				} catch (error) {
					problems.push(`${scheme}: could not reach the ${state.name} state: ${error.message.split("\n")[0]}`)
					break
				}
				await page.waitForTimeout(400)
				problems.push(...(await accessibilityProblems(page, `${scheme} ${state.name}`)))
				problems.push(...(await visualProblems(page, `${name}-${state.name}-${scheme}`, name)))
			}
			await context.close()
		}
	} finally {
		preview.kill()
	}
	return problems
}

async function scaffoldAndBuild(name, command) {
	const cwd = join(workspace, name)
	const scaffold = await run("node", command, { cwd: workspace, env })
	if (scaffold.code !== 0) return { ok: false, stage: "scaffold", output: scaffold.output }
	// The scaffolders warn and carry on when a component fails to install
	if (/Install failed|could not be downloaded|Could not install/.test(scaffold.output)) {
		return { ok: false, stage: "component install", output: scaffold.output }
	}
	const build = await run("npm", ["run", "build"], { cwd, env })
	if (build.code !== 0) return { ok: false, stage: "build", output: build.output }
	const problems = await smoke(cwd, name)
	if (problems.length > 0) return { ok: false, stage: "runtime", output: problems.join("\n") }
	return { ok: true }
}

async function allItems() {
	const scaffolder = join(root, "packages/create-substrate/dist/index.js")
	const args = [scaffolder, "all-items", "--surface", "blank", "--pm", "npm", "--skip-git"]
	const scaffold = await run("node", args, { cwd: workspace, env })
	if (scaffold.code !== 0) return { ok: false, stage: "scaffold", output: scaffold.output }

	const cwd = join(workspace, "all-items")
	const urls = registry.items.map((item) => `${base}/${item.name}`)
	// In batches: fetching every item and its dependencies at once opens enough
	// connections that some time out against the deployed site
	for (let i = 0; i < urls.length; i += 20) {
		const add = await run("npx", ["shadcn@latest", "add", "--yes", "--overwrite", ...urls.slice(i, i + 20)], { cwd, env })
		if (add.code !== 0) return { ok: false, stage: "install all items", output: add.output }
	}

	const check = await run("npx", ["tsc", "-b"], { cwd, env })
	if (check.code !== 0) return { ok: false, stage: "typecheck", output: check.output }
	return { ok: true }
}

// number-slider depends on number-input, which is already installed and
// differs from the registry copy once shadcn strips "use client". shadcn then
// asks whether to overwrite, and with no terminal used to write nothing.
async function cliAdd() {
	const scaffolder = join(root, "packages/create-substrate/dist/index.js")
	const cli = join(root, "packages/cli/dist/index.js")
	const cwd = join(workspace, "cli-add")
	const scaffold = await run("node", [scaffolder, "cli-add", "--surface", "blank", "--pm", "npm", "--skip-git"], { cwd: workspace, env })
	if (scaffold.code !== 0) return { ok: false, stage: "scaffold", output: scaffold.output }

	const first = await run("node", [cli, "add", "number-input"], { cwd, env })
	if (first.code !== 0) return { ok: false, stage: "add number-input", output: first.output }
	const second = await run("node", [cli, "add", "number-slider"], { cwd, env })
	if (second.code !== 0) return { ok: false, stage: "add number-slider", output: second.output }
	if (!existsSync(join(cwd, "src/components/substrate/number-slider.tsx"))) {
		return { ok: false, stage: "add number-slider", output: `number-slider.tsx was not written\n${second.output}` }
	}

	const check = await run("npx", ["tsc", "-b"], { cwd, env })
	if (check.code !== 0) return { ok: false, stage: "typecheck", output: check.output }
	return { ok: true }
}

// init must write the guidance and config for the framework it finds, merge
// into files the project already has, and leave the project's own content.
async function cliInit() {
	const cli = join(root, "packages/cli/dist/index.js")
	const read = (cwd, file) => readFileSync(join(cwd, file), "utf-8")
	const problems = []

	const vite = join(workspace, "init-vite")
	mkdirSync(join(vite, "src"), { recursive: true })
	writeFileSync(join(vite, "package.json"), JSON.stringify({ name: "v", devDependencies: { vite: "^6" } }))
	writeFileSync(join(vite, "src/index.css"), "")

	const next = join(workspace, "init-next")
	mkdirSync(join(next, "app"), { recursive: true })
	writeFileSync(join(next, "package.json"), JSON.stringify({ name: "n", dependencies: { next: "16" } }))
	writeFileSync(join(next, "app/globals.css"), "")
	writeFileSync(join(next, "CLAUDE.md"), "# Mine\n")
	writeFileSync(join(next, ".mcp.json"), JSON.stringify({ mcpServers: { other: { command: "x" } } }))
	writeFileSync(join(next, "components.json"), JSON.stringify({ style: "new-york", registries: { "@x": "y" } }))

	for (const cwd of [vite, next]) {
		for (let pass = 1; pass <= 2; pass++) {
			const result = await run("node", [cli, "init"], { cwd, env })
			if (result.code !== 0) return { ok: false, stage: `init pass ${pass}`, output: result.output }
		}
	}

	const viteConfig = JSON.parse(read(vite, "components.json"))
	if (viteConfig.rsc !== false || viteConfig.tailwind.css !== "src/index.css") problems.push("vite components.json is wrong")
	const nextConfig = JSON.parse(read(next, "components.json"))
	if (nextConfig.style !== "new-york" || !nextConfig.registries["@x"] || !nextConfig.registries["@substrate"]) {
		problems.push("next components.json was not merged")
	}
	const mcp = JSON.parse(read(next, ".mcp.json"))
	if (!mcp.mcpServers.other || !mcp.mcpServers.substrate) problems.push(".mcp.json was not merged")
	const claude = read(next, "CLAUDE.md")
	if (!claude.startsWith("# Mine") || claude.split("substrate:start").length !== 2) problems.push("CLAUDE.md was not merged once")
	if (read(vite, "CLAUDE.md").trim() !== "@AGENTS.md") problems.push("new project CLAUDE.md should import AGENTS.md")
	for (const cwd of [vite, next]) {
		for (const dir of [".claude/skills", ".agents/skills"]) {
			if (!existsSync(join(cwd, dir, "substrate-controls/SKILL.md"))) problems.push(`${cwd}: skills missing from ${dir}`)
		}
	}
	return problems.length > 0 ? { ok: false, stage: "init", output: problems.join("\n") } : { ok: true }
}

// The lockfile tells "the registry moved on" apart from "you edited this", and
// update must replace only what is safe to replace.
// Talk to `substrate-kit mcp` over stdio: send tool calls, get each result back
function mcpCalls(cwd, calls) {
	const cli = join(root, "packages/cli/dist/index.js")
	return new Promise((resolve, reject) => {
		const child = spawn("node", [cli, "mcp"], { cwd, env, stdio: ["pipe", "pipe", "ignore"] })
		const responses = new Map()
		let buffer = ""
		const timer = setTimeout(() => {
			child.kill()
			reject(new Error("the MCP server did not answer in time"))
		}, 180000)
		child.stdout.on("data", (chunk) => {
			buffer += chunk
			let newline
			while ((newline = buffer.indexOf("\n")) >= 0) {
				const line = buffer.slice(0, newline)
				buffer = buffer.slice(newline + 1)
				try {
					const message = JSON.parse(line)
					if (message.id !== undefined) responses.set(message.id, message)
				} catch {
					/* not a JSON-RPC line */
				}
			}
			if (responses.size >= calls.length + 1) {
				clearTimeout(timer)
				child.kill()
				resolve(calls.map((_, index) => responses.get(index + 2)))
			}
		})
		const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`)
		send({ id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } } })
		send({ method: "notifications/initialized" })
		calls.forEach((call, index) => send({ id: index + 2, ...call }))
	})
}

const toolCall = (name, args = {}) => ({ method: "tools/call", params: { name, arguments: args } })
const toolText = (response) => JSON.parse(response.result.content[0].text)

async function cliLock() {
	const scaffolder = join(root, "packages/create-substrate/dist/index.js")
	const cli = join(root, "packages/cli/dist/index.js")
	const cwd = join(workspace, "cli-lock")
	const scaffold = await run("node", [scaffolder, "cli-lock", "--surface", "blank", "--pm", "npm", "--skip-git"], { cwd: workspace, env })
	if (scaffold.code !== 0) return { ok: false, stage: "scaffold", output: scaffold.output }

	const problems = []
	const lockPath = join(cwd, "substrate.lock.json")
	const readLock = () => JSON.parse(readFileSync(lockPath, "utf-8"))
	const report = async () => {
		const result = await run("node", [cli, "doctor", "--json"], { cwd, env })
		if (result.code !== 0) throw new Error(`doctor failed\n${result.output}`)
		return Object.fromEntries(JSON.parse(result.output.slice(result.output.indexOf("{"))).items.map((item) => [item.name, item.status]))
	}

	try {
		if (!existsSync(lockPath)) return { ok: false, stage: "lockfile", output: "a new project has no substrate.lock.json" }
		let status = await report()
		const names = Object.keys(status)
		if (names.length === 0) problems.push("the lockfile tracks nothing")
		if (names.some((name) => status[name] !== "ok")) problems.push(`a fresh project should be up to date: ${JSON.stringify(status)}`)

		// add records what it installs
		const added = await run("node", [cli, "add", "swatch-palette"], { cwd, env })
		if (added.code !== 0) return { ok: false, stage: "add", output: added.output }
		const afterAdd = readLock().items["swatch-palette"]
		if (!afterAdd || afterAdd.registryHash === null) problems.push("add did not record swatch-palette")

		// a local edit shows up
		const edited = "panel"
		const editedFile = Object.keys(readLock().items[edited].files)[0]
		const editedPath = [join(cwd, "src", editedFile), join(cwd, editedFile)].find(existsSync)
		appendFileSync(editedPath, "\n// my edit\n")
		status = await report()
		if (status[edited] !== "modified") problems.push(`expected ${edited} to be modified, got ${status[edited]}`)

		// the registry moving on shows up as behind, and update fixes it without touching the edit
		const stale = names.find((name) => name !== edited && name !== "swatch-palette")
		const lock = readLock()
		lock.items[stale].registryHash = "deadbeefdeadbeef"
		writeFileSync(lockPath, JSON.stringify(lock, null, 2))
		status = await report()
		if (status[stale] !== "behind") problems.push(`expected ${stale} to be behind, got ${status[stale]}`)
		const updated = await run("node", [cli, "update"], { cwd, env })
		if (updated.code !== 0) problems.push(`update failed\n${updated.output}`)
		status = await report()
		if (status[stale] !== "ok") problems.push(`${stale} should be up to date after update, got ${status[stale]}`)
		if (!readFileSync(editedPath, "utf-8").includes("my edit")) problems.push("update replaced a locally edited file")

		// an edited component is protected, unless forced, and then it is backed up
		const refused = await run("node", [cli, "update", edited], { cwd, env })
		if (refused.code === 0) problems.push("update replaced an edited component without --force")
		if (!readFileSync(editedPath, "utf-8").includes("my edit")) problems.push("a refused update still changed the file")
		const forced = await run("node", [cli, "update", "--force", edited], { cwd, env })
		if (forced.code !== 0) problems.push(`update --force failed\n${forced.output}`)
		if (readFileSync(editedPath, "utf-8").includes("my edit")) problems.push("update --force did not replace the edited file")
		if (!existsSync(join(cwd, ".substrate/backup"))) problems.push("update --force made no backup")
		status = await report()
		if (status[edited] !== "ok") problems.push(`${edited} should be up to date after a forced update, got ${status[edited]}`)

		// The same through MCP, where an agent must never replace an edited component
		const [list] = await mcpCalls(cwd, [{ method: "tools/list" }])
		const tools = list.result.tools.map((tool) => tool.name)
		for (const name of ["check_components", "update_components"]) {
			if (!tools.includes(name)) problems.push(`the MCP server has no ${name} tool`)
		}

		appendFileSync(editedPath, "\n// my second edit\n")
		const again = readLock()
		again.items[stale].registryHash = "deadbeefdeadbeef"
		writeFileSync(lockPath, JSON.stringify(again, null, 2))

		const [checked] = await mcpCalls(cwd, [toolCall("check_components")])
		const attention = Object.fromEntries(toolText(checked).needsAttention.map((item) => [item.name, item.status]))
		if (attention[stale] !== "behind" || attention[edited] !== "modified") {
			problems.push(`check_components reported ${JSON.stringify(attention)}`)
		}

		const [dryRun] = await mcpCalls(cwd, [toolCall("update_components", { dry_run: true })])
		const planned = toolText(dryRun)
		if (planned.kind !== "dry-run" || !planned.toUpdate.includes(stale) || planned.toUpdate.includes(edited)) {
			problems.push(`update_components dry run planned ${JSON.stringify(planned)}`)
		}

		const [refusedByAgent] = await mcpCalls(cwd, [toolCall("update_components", { components: [edited] })])
		if (!refusedByAgent.result.isError) problems.push("update_components replaced an edited component")
		if (!readFileSync(editedPath, "utf-8").includes("my second edit")) problems.push("an agent update changed an edited file")

		const [applied] = await mcpCalls(cwd, [toolCall("update_components")])
		if (toolText(applied).kind !== "updated") problems.push(`update_components did not update: ${JSON.stringify(toolText(applied))}`)
		status = await report()
		if (status[stale] !== "ok") problems.push(`${stale} should be up to date after the agent update, got ${status[stale]}`)
		if (!readFileSync(editedPath, "utf-8").includes("my second edit")) problems.push("the agent update replaced an edited file")

		// An agent-installed component is recorded as well
		const [installed] = await mcpCalls(cwd, [toolCall("install_components", { components: ["toggle"] })])
		if (installed.result.isError) problems.push(`install_components failed: ${installed.result.content[0].text}`)
		if (!readLock().items.toggle) problems.push("install_components did not record toggle in the lockfile")
	} catch (error) {
		return { ok: false, stage: "lifecycle", output: String(error) }
	}
	return problems.length > 0 ? { ok: false, stage: "lockfile", output: problems.join("\n") } : { ok: true }
}

function runCase(name) {
	if (name === "all-items") return allItems()
	if (name === "cli-add") return cliAdd()
	if (name === "cli-lock") return cliLock()
	if (name === "cli-init") return cliInit()
	return scaffoldAndBuild(name, [join(root, "packages/create-substrate/dist/index.js"), name, "--surface", name, "--pm", "npm", "--skip-git"])
}

const results = new Map()
const queue = [...cases]
await Promise.all(
	Array.from({ length: CONCURRENCY }, async () => {
		while (queue.length > 0) {
			const name = queue.shift()
			const result = await runCase(name)
			results.set(name, result)
			console.log(`${result.ok ? "PASS" : "FAIL"}  ${name}${result.ok ? "" : `  (${result.stage})`}`)
			if (!result.ok) {
				console.log(`\n--- ${name}: ${result.stage} ---\n${result.output.trim().split("\n").slice(-60).join("\n")}\n`)
			}
		}
	}),
)
server.close()
await browser.close()

const failures = cases.filter((name) => !results.get(name).ok)
if (failures.length > 0) {
	console.log(`\n${failures.length} of ${cases.length} failed. Projects kept in ${workspace}`)
	process.exit(1)
}
if (keep) console.log(`\nProjects kept in ${workspace}`)
else rmSync(workspace, { recursive: true, force: true })
console.log(`\nAll ${cases.length} passed`)
