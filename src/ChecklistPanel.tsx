import { useState } from 'react'
import { Check, Copy, Plus, Trash2, X } from 'lucide-react'
import {
  appendChecklistItems,
  filterChecklistItems,
  formatUncheckedItems,
  parseChecklistTokens,
} from './checklist.ts'
import type { ChecklistFilter, ChecklistItem } from './checklist.ts'

type ChecklistPanelProps = {
  items: readonly ChecklistItem[]
  searchTerms: readonly string[]
  activeLabel: string | null
  hitSummary?: (label: string) => { a: number; b: number }
  onChange: (next: ChecklistItem[]) => void
  onLocate: (label: string) => void
}

export default function ChecklistPanel({
  items,
  searchTerms,
  activeLabel,
  hitSummary,
  onChange,
  onLocate,
}: ChecklistPanelProps) {
  const [draft, setDraft] = useState('')
  const [filter, setFilter] = useState<ChecklistFilter>('all')
  const [copied, setCopied] = useState(false)

  const checkedCount = items.reduce((sum, item) => sum + (item.checked ? 1 : 0), 0)
  const totalCount = items.length
  const uncheckedCount = totalCount - checkedCount
  const progressPct = totalCount > 0 ? Math.round((checkedCount / totalCount) * 100) : 0
  const visibleItems = filterChecklistItems(items, filter)

  function handleAdd(tokens: readonly string[]) {
    if (!tokens.length) return
    const { items: next, added } = appendChecklistItems(items, tokens)
    if (added > 0) onChange(next)
  }

  function submitForm(event: React.FormEvent) {
    event.preventDefault()
    const tokens = parseChecklistTokens(draft)
    if (!tokens.length) return
    handleAdd(tokens)
    setDraft('')
  }

  async function copyUnchecked() {
    const text = formatUncheckedItems(items)
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      // ignore clipboard restrictions
    }
  }

  return (
    <div className="checklist-panel">
      <div className="sidebar-title">
        <h2>焊接 / 调试打勾</h2>
        <span className="term-count-pill" data-testid="checklist-progress">
          {checkedCount} / {totalCount}
        </span>
      </div>

      {totalCount > 0 && (
        <div className="checklist-progress-bar" aria-label={`打勾进度 ${progressPct}%`}>
          <span style={{ width: `${progressPct}%` }} />
        </div>
      )}

      <form className="checklist-form" onSubmit={submitForm}>
        <textarea
          aria-label="打勾位号输入"
          placeholder={'粘贴位号列表（空格、逗号或换行分隔）\n例如：R3501 C102 U4'}
          value={draft}
          onKeyDown={event => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && draft.trim()) {
              event.preventDefault()
              const tokens = parseChecklistTokens(draft)
              handleAdd(tokens)
              setDraft('')
            }
          }}
          onChange={event => setDraft(event.target.value)}
        />
        <div className="checklist-form-actions">
          <button type="submit" className="search-command" disabled={!draft.trim()}>
            <Plus size={15} />加入打勾
          </button>
          {searchTerms.length > 0 && (
            <button
              type="button"
              className="command"
              title="将当前搜索栏中的所有关键词导入打勾列表"
              onClick={() => handleAdd(searchTerms)}
            >
              导入搜索词（{searchTerms.length}）
            </button>
          )}
        </div>
      </form>

      {totalCount > 0 && (
        <div className="checklist-toolbar">
          <div className="review-tabs checklist-filter-tabs" role="tablist" aria-label="打勾筛选">
            {([
              ['all', `全部 ${totalCount}`],
              ['unchecked', `未勾 ${uncheckedCount}`],
              ['checked', `已勾 ${checkedCount}`],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={filter === key}
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="term-list checklist-list">
        {totalCount === 0 ? (
          <div className="empty-terms">
            粘贴需要焊接、飞线或复测的位号，点击位号即可双图联动定位，测完一项打勾一项（自动随工程保存）。
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="empty-terms">
            {filter === 'unchecked' ? '全部位号均已打勾完成！' : '暂无已打勾的位号'}
          </div>
        ) : (
          visibleItems.map(item => {
            const counts = hitSummary?.(item.label)
            const isActive = activeLabel?.toUpperCase() === item.label.toUpperCase()
            return (
              <div
                key={item.id}
                className={`checklist-row ${item.checked ? 'is-checked' : ''} ${isActive ? 'is-active' : ''}`}
                data-checklist-item={item.label}
              >
                <input
                  type="checkbox"
                  aria-label={`打勾 ${item.label}`}
                  checked={item.checked}
                  onChange={event => {
                    const nextChecked = event.target.checked
                    onChange(items.map(entry => (entry.id === item.id ? { ...entry, checked: nextChecked } : entry)))
                  }}
                />
                <button
                  type="button"
                  className="checklist-label-btn"
                  title={`在图纸中定位 ${item.label}`}
                  onClick={() => onLocate(item.label)}
                >
                  <strong>{item.label}</strong>
                  {counts && (
                    <span className="checklist-hit-badges">
                      <small className={counts.a > 0 ? 'has-hit' : ''}>A:{counts.a}</small>
                      <small className={counts.b > 0 ? 'has-hit is-b' : ''}>B:{counts.b}</small>
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className="term-remove"
                  aria-label={`移除打勾项 ${item.label}`}
                  title={`移除 ${item.label}`}
                  onClick={() => onChange(items.filter(entry => entry.id !== item.id))}
                >
                  <X size={14} />
                </button>
              </div>
            )
          })
        )}
      </div>

      {totalCount > 0 && (
        <div className="checklist-footer-actions">
          <button
            type="button"
            className="command"
            disabled={uncheckedCount === 0}
            onClick={() => void copyUnchecked()}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
            <span>{copied ? '已复制' : '复制未勾项'}</span>
          </button>
          <button
            type="button"
            className="command"
            disabled={checkedCount === 0}
            onClick={() => onChange(items.filter(item => !item.checked))}
          >
            清理已勾
          </button>
          <button
            type="button"
            className="command"
            title="清空全部打勾项"
            aria-label="清空打勾列表"
            onClick={() => onChange([])}
          >
            <Trash2 size={14} />
          </button>
        </div>
      )}
    </div>
  )
}
