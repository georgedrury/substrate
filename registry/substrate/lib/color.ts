export function parseOklch(color: string): { l: number; c: number; h: number } | null {
  const match = color.match(/oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)/)
  if (!match) return null
  return {
    l: parseFloat(match[1]),
    c: parseFloat(match[2]),
    h: parseFloat(match[3]),
  }
}

export function toOklch(l: number, c: number, h: number): string {
  return `oklch(${l} ${c} ${h})`
}

export function adjustLightness(color: string, delta: number): string {
  const parsed = parseOklch(color)
  if (!parsed) return color
  const l = Math.max(0, Math.min(1, parsed.l + delta))
  return toOklch(l, parsed.c, parsed.h)
}

/**
 * Convert an `oklch(L C H)` or `oklch(L C H / A)` colour to sRGB hex, for
 * places that don't read OKLCH, like SVG files opened in other design tools.
 * Lightness may be a number or a percentage. Colours outside sRGB are clipped.
 * Returns null for anything that isn't OKLCH.
 */
export function oklchToHex(color: string): { hex: string; alpha: number } | null {
  const match = color.match(
    /oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)(?:deg)?\s*(?:\/\s*([\d.]+)(%?))?\s*\)/,
  )
  if (!match) return null
  const L = parseFloat(match[1]) / (match[2] ? 100 : 1)
  const C = parseFloat(match[3])
  const h = (parseFloat(match[4]) * Math.PI) / 180
  const alpha = match[5] === undefined ? 1 : parseFloat(match[5]) / (match[6] ? 100 : 1)

  const a = C * Math.cos(h)
  const b = C * Math.sin(h)
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
  const hex = linear
    .map((v) => {
      const srgb = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055
      return Math.round(Math.max(0, Math.min(1, srgb)) * 255)
        .toString(16)
        .padStart(2, "0")
    })
    .join("")
  return { hex: `#${hex}`, alpha: Math.max(0, Math.min(1, alpha)) }
}
