// Install from the local build, as the release tests and the benchmark do:
// serve public/r the way the live site does, and pack the CLI into a tarball
// for scaffolded projects to depend on before it is published.
import { spawn } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { createServer } from "node:http"
import { createServer as createTcpServer } from "node:net"
import { join } from "node:path"

export function run(command, args, options = {}, timeoutMs = 10 * 60 * 1000) {
	return new Promise((resolve) => {
		const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] })
		let output = ""
		child.stdout.on("data", (chunk) => (output += chunk))
		child.stderr.on("data", (chunk) => (output += chunk))
		// A stalled install or prompt should fail with its output, not hang the run
		const timer = setTimeout(() => {
			output += `\nTimed out after ${Math.round(timeoutMs / 60000)} minutes`
			child.kill("SIGKILL")
		}, timeoutMs)
		child.on("close", (code) => {
			clearTimeout(timer)
			resolve({ code: code ?? 1, output })
		})
	})
}

// /r/name -> public/r/name.json, with item URLs pointed back at this server so
// dependencies resolve locally too
export async function serveLocalRegistry(root) {
	const registry = JSON.parse(readFileSync(join(root, "registry.json"), "utf-8"))
	let base = ""
	const server = createServer((req, res) => {
		const name = (req.url ?? "").replace(/^\/r\//, "").replace(/\.json$/, "")
		const file = join(root, "public/r", `${name}.json`)
		if (!/^[a-z0-9-]+$/.test(name) || !existsSync(file)) {
			res.writeHead(404).end()
			return
		}
		const body = readFileSync(file, "utf-8").replaceAll(`${registry.homepage}/r/`, `${base}/`)
		res.writeHead(200, { "content-type": "application/json" }).end(body)
	})
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
	base = `http://127.0.0.1:${server.address().port}/r`
	return { base, homepage: registry.homepage, close: () => server.close() }
}

// Scaffolded projects depend on @substrate-kit/cli, which may not be published
// yet, so point them at a tarball of the local build. Returns the spec for
// SUBSTRATE_CLI_SPEC.
export async function packCli(root, destination, env) {
	const version = JSON.parse(readFileSync(join(root, "packages/cli/package.json"), "utf-8")).version
	const pack = await run("npm", ["pack", "--pack-destination", destination], { cwd: join(root, "packages/cli"), env })
	if (pack.code !== 0) throw new Error(`Could not pack the CLI\n${pack.output}`)
	return `file:${join(destination, `substrate-kit-cli-${version}.tgz`)}`
}

export function freePort() {
	return new Promise((resolve) => {
		const probe = createTcpServer()
		probe.listen(0, "127.0.0.1", () => {
			const { port } = probe.address()
			probe.close(() => resolve(port))
		})
	})
}
