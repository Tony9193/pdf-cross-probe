import type { PageIndex } from './pdf'

export async function comparePixels(old: Uint8ClampedArray, next: Uint8ClampedArray, blue: boolean, signal: AbortSignal) {
  signal.throwIfAborted()
  const addedColor = blue ? [22, 91, 211] : [0, 125, 74]
  const removedColor = [208, 39, 59], overlapColor = [151, 55, 182]
  let changed = 0
  for (let i = 0; i < old.length; i += 4) {
    if (i && i % 1048576 === 0) {
      await new Promise<void>(resolve => setTimeout(resolve, 0))
      signal.throwIfAborted()
    }
    const a = Math.min(old[i], old[i + 1], old[i + 2])
    const b = Math.min(next[i], next[i + 1], next[i + 2])
    const delta = Math.max(Math.abs(old[i] - next[i]), Math.abs(old[i + 1] - next[i + 1]), Math.abs(old[i + 2] - next[i + 2]))
    if (delta <= 5) {
      const gray = 255 - Math.round((255 - Math.min(a, b)) * 0.42)
      old[i] = old[i + 1] = old[i + 2] = gray
    } else {
      changed++
      const rgb = a >= 250 ? addedColor : b >= 250 ? removedColor : overlapColor
      old[i] = rgb[0]; old[i + 1] = rgb[1]; old[i + 2] = rgb[2]
    }
  }
  return changed
}

const token = /[A-Z0-9_+./#~[\]-]+/g
const reference = /^(?:ANT|BAT|CN|CON|CR|DS|FB|FID|F|IC|J|JP|K|L|LED|MH|P|Q|R|RN|RV|RP|C|D|SW|T|TH|TP|TVS|U|VR|X|Y|Z)\d{1,8}[A-Z]?$/

export function drawingReferences(pages: readonly PageIndex[]) {
  const refs = new Map<string, number[]>()
  let unavailable = 0
  for (const [index, page] of pages.entries()) {
    if (page.error || !page.text.trim()) { unavailable++; continue }
    const boundaries = new Set(page.padReferenceBoundaries)
    const seen = new Set<string>()
    for (const match of page.text.matchAll(/[\S]+/g)) {
      const part = match[0]
      for (const word of part.normalize('NFKC').toUpperCase().matchAll(token)) {
        const value = boundaries.has(match.index + word.index + 3) && word[0].startsWith('PAU') ? word[0].slice(3) : word[0]
        if (reference.test(value)) seen.add(value)
      }
    }
    for (const value of seen) {
      const hits = refs.get(value)
      if (hits) hits.push(index + 1)
      else refs.set(value, [index + 1])
    }
  }
  return { refs, unavailable }
}
