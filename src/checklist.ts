export type ChecklistItem = {
  id: string
  label: string
  checked: boolean
}

export type ChecklistFilter = 'all' | 'unchecked' | 'checked'

export const MAX_CHECKLIST_ITEMS = 2000

export function parseChecklistTokens(raw: string): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return []
  return raw
    .split(/[\r\n,，;；、\t\s]+/)
    .map(token => token.trim().slice(0, 80))
    .filter(Boolean)
}

export function appendChecklistItems(
  existing: readonly ChecklistItem[],
  tokens: readonly string[],
  makeId: () => string = () => crypto.randomUUID(),
): { items: ChecklistItem[]; added: number; truncated: boolean } {
  const seen = new Set(existing.map(item => item.label.toUpperCase()))
  const next = [...existing]
  let added = 0
  let truncated = false
  for (const raw of tokens) {
    const label = raw.replace(/[\r\n]+/g, ' ').trim().slice(0, 80)
    if (!label) continue
    const key = label.toUpperCase()
    if (seen.has(key)) continue
    if (next.length >= MAX_CHECKLIST_ITEMS) {
      truncated = true
      break
    }
    seen.add(key)
    next.push({ id: makeId(), label, checked: false })
    added++
  }
  return { items: next, added, truncated }
}

export function normalizeChecklistItems(raw: unknown): ChecklistItem[] {
  if (!Array.isArray(raw)) return []
  const seenIds = new Set<string>()
  const seenLabels = new Set<string>()
  const result: ChecklistItem[] = []
  for (const entry of raw) {
    if (result.length >= MAX_CHECKLIST_ITEMS) break
    if (!entry || typeof entry !== 'object') continue
    const { id, label, checked } = entry as Record<string, unknown>
    if (typeof label !== 'string') continue
    const cleaned = label.replace(/[\r\n]+/g, ' ').trim().slice(0, 80)
    if (!cleaned) continue
    const upper = cleaned.toUpperCase()
    if (seenLabels.has(upper)) continue
    const safeId =
      typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id) && !seenIds.has(id)
        ? id
        : `chk_${result.length + 1}_${Math.random().toString(36).slice(2, 8)}`
    seenIds.add(safeId)
    seenLabels.add(upper)
    result.push({ id: safeId, label: cleaned, checked: checked === true })
  }
  return result
}

export function filterChecklistItems(
  items: readonly ChecklistItem[],
  filter: ChecklistFilter,
): ChecklistItem[] {
  if (filter === 'unchecked') return items.filter(item => !item.checked)
  if (filter === 'checked') return items.filter(item => item.checked)
  return [...items]
}

export function formatUncheckedItems(items: readonly ChecklistItem[]): string {
  return items
    .filter(item => !item.checked)
    .map(item => item.label)
    .join('\n')
}
