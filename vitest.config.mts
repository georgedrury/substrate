import { existsSync } from "node:fs"
import { resolve } from "node:path"
import { defineConfig, type Plugin } from "vitest/config"

// Registry sources import each other by their installed paths. Some of those
// map to more than one folder (tsconfig.json "paths"), which Vite aliases
// can't express, so try each candidate in order as TypeScript does.
const PATHS: Array<[string, string[]]> = [
	["@/components/substrate/", ["registry/substrate/components/", "registry/substrate/canvas/"]],
	["@/hooks/substrate/", ["registry/substrate/hooks/"]],
	["@/lib/substrate/", ["registry/substrate/lib/", "registry/substrate/"]],
	["@/stores/substrate/", ["registry/substrate/stores/"]],
	["@/", [""]],
]
const EXTENSIONS = [".ts", ".tsx", "/index.ts", "/index.tsx"]

function registryPaths(): Plugin {
	return {
		name: "registry-paths",
		enforce: "pre",
		resolveId(source) {
			const match = PATHS.find(([prefix]) => source.startsWith(prefix))
			if (!match) return null
			const rest = source.slice(match[0].length)
			for (const dir of match[1]) {
				for (const ext of EXTENSIONS) {
					const candidate = resolve(import.meta.dirname, dir + rest + ext)
					if (existsSync(candidate)) return candidate
				}
			}
			return null
		},
	}
}

export default defineConfig({
	plugins: [registryPaths()],
	test: {
		include: ["tests/unit/**/*.test.{ts,tsx}"],
		environment: "jsdom",
	},
})
