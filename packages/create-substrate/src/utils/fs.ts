import { existsSync, mkdirSync, writeFileSync, readdirSync, readFileSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"

export function ensureDir(dir: string): void {
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true })
  }
}

export function writeFile(filePath: string, content: string): void {
  ensureDir(dirname(filePath))
  writeFileSync(filePath, content, "utf-8")
}

export function copyDir(src: string, dest: string): void {
  ensureDir(dest)
  const entries = readdirSync(src, { withFileTypes: true })
  for (const entry of entries) {
    const srcPath = join(src, entry.name)
    const destPath = join(dest, entry.name)
    try {
      if (entry.isDirectory()) {
        copyDir(srcPath, destPath)
      } else {
        writeFileSync(destPath, readFileSync(srcPath))
      }
    } catch {
      // Skip files that can't be read
    }
  }
}

export function exists(path: string): boolean {
  return existsSync(path)
}

export function listDirs(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
}

export function resolveSkillsDir(): string {
  // fileURLToPath, not URL.pathname: the latter keeps spaces as %20, so a
  // package under a folder with a space in its name found no skills
  const distDir = dirname(dirname(fileURLToPath(import.meta.url)))
  const skillsDir = join(distDir, "skills")
  if (existsSync(skillsDir)) return skillsDir

  const pkgRoot = join(distDir, "..")
  const fallback = join(pkgRoot, "skills")
  if (existsSync(fallback)) return fallback

  throw new Error("Could not locate bundled skills directory")
}
