import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentType, LazyExoticComponent } from 'react'
import {
  Activity,
  Calculator,
  Check,
  ClipboardCheck,
  Cpu,
  ExternalLink,
  FileDiff,
  Monitor,
  Moon,
  PanelsTopLeft,
  Sun,
  Thermometer,
  Wrench,
} from 'lucide-react'
import { TOOL_DEFINITIONS, getToolDefinition, isToolId } from './registry.ts'
import type { ToolComponentProps, ToolId } from './registry.ts'
import { DEFAULT_THEME_STYLE, applyDocumentTheme, normalizeHexColor, normalizeThemeMode, normalizeThemeStyle } from '../themes.ts'
import type { ThemeMode, ThemeStyle } from '../themes.ts'
import ToolPrintDialog from './ToolPrintDialog.tsx'
import './ToolWindow.css'

const BomCompareTool = lazy<ComponentType<ToolComponentProps>>(() => import('./BomCompareTool.tsx'))
const BomCheckTool = lazy<ComponentType<ToolComponentProps>>(() => import('./BomCheckTool.tsx'))
const ResistorDividerTool = lazy<ComponentType<ToolComponentProps>>(() => import('./ResistorDividerTool.tsx'))
const ResistorColorTool = lazy<ComponentType<ToolComponentProps>>(() => import('./ResistorColorTool.tsx'))
const PcbTraceViaTool = lazy<ComponentType<ToolComponentProps>>(() => import('./PcbTraceViaTool.tsx'))
const SmdRcCalcTool = lazy<ComponentType<ToolComponentProps>>(() => import('./SmdRcCalcTool.tsx'))
const PeripheralThermalTool = lazy<ComponentType<ToolComponentProps>>(() => import('./PeripheralThermalTool.tsx'))

const TOOL_COMPONENTS: Record<ToolId, LazyExoticComponent<ComponentType<ToolComponentProps>>> = {
  bom_compare: BomCompareTool,
  bom_check: BomCheckTool,
  resistor_divider: ResistorDividerTool,
  resistor_color: ResistorColorTool,
  pcb_trace_via: PcbTraceViaTool,
  smd_rc_calc: SmdRcCalcTool,
  peripheral_thermal: PeripheralThermalTool,
}

const TOOL_ICONS: Record<ToolId, typeof Wrench> = {
  bom_compare: FileDiff,
  bom_check: ClipboardCheck,
  resistor_divider: Calculator,
  resistor_color: Calculator,
  pcb_trace_via: Activity,
  smd_rc_calc: Cpu,
  peripheral_thermal: Thermometer,
}

const settingsStorageKey = 'pdf-cross-probe:settings:v1'

function readStoredAppearance(): { theme: ThemeMode; themeStyle: ThemeStyle } {
  try {
    const raw = localStorage.getItem(settingsStorageKey)
    if (!raw) return { theme: 'light', themeStyle: DEFAULT_THEME_STYLE }
    const parsed = JSON.parse(raw) as { theme?: unknown; themeStyle?: unknown }
    return {
      theme: normalizeThemeMode(parsed.theme),
      themeStyle: normalizeThemeStyle(parsed.themeStyle),
    }
  } catch {
    return { theme: 'light', themeStyle: DEFAULT_THEME_STYLE }
  }
}

function writeStoredTheme(nextTheme: ThemeMode) {
  try {
    const raw = localStorage.getItem(settingsStorageKey)
    const base = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    localStorage.setItem(settingsStorageKey, JSON.stringify({ ...base, theme: nextTheme }))
  } catch {
    // ignore storage errors
  }
}

type ToolWindowProps = {
  initialTool: ToolId
}

export default function ToolWindow({ initialTool }: ToolWindowProps) {
  const [activeTool, setActiveTool] = useState<ToolId>(initialTool)
  const [targetSession] = useState(() => (new URLSearchParams(location.search).get('targetSession') ?? '').trim())
  const [appearance, setAppearance] = useState(() => readStoredAppearance())
  const themeMode = appearance.theme
  const themeStyle = appearance.themeStyle
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches)
  const [systemAccent, setSystemAccent] = useState<string | null>(null)
  const [launcherOpen, setLauncherOpen] = useState(false)
  const [printOpen, setPrintOpen] = useState(false)
  const [probeToast, setProbeToast] = useState('')
  const launcherRef = useRef<HTMLDivElement>(null)
  const probeChannelRef = useRef<BroadcastChannel | null>(null)
  const toastTimerRef = useRef(0)

  const activeDef = getToolDefinition(activeTool)
  const ActiveToolComponent = TOOL_COMPONENTS[activeTool]
  const ActiveIcon = TOOL_ICONS[activeTool]
  const resolvedTheme = themeMode === 'system' ? (systemDark ? 'dark' : 'light') : themeMode

  useLayoutEffect(() => {
    applyDocumentTheme(resolvedTheme, themeStyle, systemAccent)
  }, [resolvedTheme, themeStyle, systemAccent])

  useEffect(() => {
    const desktop = window.pdfCrossProbeDesktop
    if (!desktop?.getAccentColor) return
    let active = true
    void desktop.getAccentColor().then(color => {
      if (active) setSystemAccent(normalizeHexColor(color))
    }).catch(() => {})
    const offAccent = desktop.onAccentColorChange?.(color => {
      if (active) setSystemAccent(normalizeHexColor(color))
    })
    return () => { active = false; offAccent?.() }
  }, [])

  useEffect(() => {
    const darkQuery = window.matchMedia('(prefers-color-scheme: dark)')
    const onDarkChange = () => setSystemDark(darkQuery.matches)
    darkQuery.addEventListener('change', onDarkChange)
    const onStorage = (event: StorageEvent) => {
      if (event.key === settingsStorageKey) {
        setAppearance(readStoredAppearance())
      }
    }
    window.addEventListener('storage', onStorage)
    return () => {
      darkQuery.removeEventListener('change', onDarkChange)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  useEffect(() => {
    document.title = `PDF Cross Probe · ${activeDef.title}`
    const url = new URL(location.href)
    url.searchParams.set('tool', activeTool)
    history.replaceState(null, '', url)
  }, [activeTool, activeDef.title])

  useEffect(() => {
    const onPopState = () => {
      const param = new URLSearchParams(location.search).get('tool')
      if (isToolId(param)) setActiveTool(param)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  useEffect(() => {
    if (!targetSession) {
      probeChannelRef.current = null
      return
    }
    const channel = new BroadcastChannel(`pdf-probe:${targetSession}`)
    probeChannelRef.current = channel
    return () => {
      channel.close()
      if (probeChannelRef.current === channel) probeChannelRef.current = null
    }
  }, [targetSession])

  useEffect(() => () => window.clearTimeout(toastTimerRef.current), [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'p') {
        event.preventDefault()
        if (printOpen) return
        setLauncherOpen(false)
        if (window.pdfCrossProbeDesktop?.previewPrintPdf && window.pdfCrossProbeDesktop?.print) {
          setPrintOpen(true)
        } else {
          window.print()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [printOpen])

  useEffect(() => {
    if (!launcherOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (launcherRef.current && !launcherRef.current.contains(event.target as Node)) {
        setLauncherOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setLauncherOpen(false)
      }
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [launcherOpen])

  const focusOriginWorkspace = useCallback(() => {
    if (!targetSession) return
    if (window.pdfCrossProbeDesktop?.focusSession) {
      void window.pdfCrossProbeDesktop.focusSession(targetSession).catch(() => {})
      return
    }
    try {
      window.opener?.focus()
    } catch {
      // ignore cross-window focus restrictions
    }
  }, [targetSession])

  const handleProbeRefs = useCallback((refs: string[]) => {
    const cleaned = refs.map(item => item.trim()).filter(Boolean)
    if (!targetSession || !cleaned.length) return
    if (probeChannelRef.current) {
      probeChannelRef.current.postMessage({ type: 'probe-terms', terms: cleaned })
    } else {
      const temp = new BroadcastChannel(`pdf-probe:${targetSession}`)
      temp.postMessage({ type: 'probe-terms', terms: cleaned })
      temp.close()
    }
    focusOriginWorkspace()
    window.clearTimeout(toastTimerRef.current)
    setProbeToast(`已推送 ${cleaned.length} 个位号至图纸窗口`)
    toastTimerRef.current = window.setTimeout(() => setProbeToast(''), 2500)
  }, [targetSession, focusOriginWorkspace])

  function openAnotherToolWindow(toolId: ToolId) {
    setLauncherOpen(false)
    if (window.pdfCrossProbeDesktop?.openToolWindow) {
      void window.pdfCrossProbeDesktop.openToolWindow(toolId).catch(() => {})
      return
    }
    const url = new URL(location.href)
    url.search = ''
    url.searchParams.set('tool', toolId)
    if (targetSession) url.searchParams.set('targetSession', targetSession)
    window.open(url.toString(), '_blank')
  }

  function cycleTheme() {
    const order: readonly ThemeMode[] = ['light', 'dark', 'system']
    const next = order[(order.indexOf(themeMode) + 1) % order.length]
    setAppearance(current => ({ ...current, theme: next }))
    writeStoredTheme(next)
  }

  const ThemeIcon = themeMode === 'dark' ? Moon : themeMode === 'system' ? Monitor : Sun
  const themeLabel = themeMode === 'dark' ? '暗黑' : themeMode === 'system' ? '跟随系统' : '浅色'

  return (
    <main className="tool-window-shell">
      <header className="tool-window-header" style={{ position: 'relative', zIndex: 25 }}>
        <div className="tool-window-brand">
          <div className="tool-window-badge" aria-hidden="true">
            <ActiveIcon size={18} />
          </div>
          <div className="tool-window-titles">
            <h1>{activeDef.title}</h1>
            <span>{activeDef.subtitle}</span>
          </div>
        </div>
        <div className="tool-window-actions">
          {probeToast && (
            <span
              role="status"
              aria-live="polite"
              className="tool-tag tag-ok"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 9px', fontSize: 11.5 }}
            >
              <Check size={13} />
              {probeToast}
            </span>
          )}
          {targetSession && (
            <button
              type="button"
              className="tool-btn"
              title="切回关联的 PDF 图纸工作区窗口"
              onClick={focusOriginWorkspace}
            >
              <PanelsTopLeft size={14} />
              <span>回到图纸</span>
            </button>
          )}
          <select
            className="tool-select"
            aria-label="切换当前窗口工具"
            value={activeTool}
            onChange={event => {
              if (isToolId(event.target.value)) setActiveTool(event.target.value)
            }}
          >
            <optgroup label="BOM 审核与比对">
              {TOOL_DEFINITIONS.filter(item => item.category === 'bom').map(item => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </optgroup>
            <optgroup label="硬件研发速算">
              {TOOL_DEFINITIONS.filter(item => item.category === 'calc').map(item => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </optgroup>
          </select>
          <div className="toolbox-menu-anchor" ref={launcherRef}>
            <button
              type="button"
              className="tool-btn"
              title="保留当前窗口，在新窗口打开另一个小工具"
              aria-label="新窗口打开..."
              aria-haspopup="dialog"
              aria-expanded={launcherOpen}
              aria-pressed={launcherOpen}
              onClick={() => setLauncherOpen(value => !value)}
            >
              <Wrench size={14} />
              <span>新窗口打开...</span>
            </button>
            {launcherOpen && (
              <div className="toolbox-popover" role="dialog" aria-label="选择要新窗口打开的工具">
                <div className="toolbox-popover-header">
                  <strong>新窗口打开小工具</strong>
                  <span>互不干扰 · 独立运行</span>
                </div>
                <div className="toolbox-popover-body">
                  {(['bom', 'calc'] as const).map(category => {
                    const items = TOOL_DEFINITIONS.filter(item => item.category === category)
                    if (!items.length) return null
                    return (
                      <div className="toolbox-group" key={category}>
                        <div className="toolbox-group-label">{items[0].categoryLabel}</div>
                        <div className="toolbox-group-list">
                          {items.map(def => {
                            const Icon = TOOL_ICONS[def.id]
                            return (
                              <button
                                key={def.id}
                                type="button"
                                className="toolbox-item"
                                onClick={() => openAnotherToolWindow(def.id)}
                              >
                                <span className="toolbox-item-icon" aria-hidden="true">
                                  <Icon size={16} />
                                </span>
                                <span className="toolbox-item-text">
                                  <span className="toolbox-item-title-row">
                                    <strong>{def.title}</strong>
                                    <ExternalLink size={13} className="toolbox-item-ext" />
                                  </span>
                                  <span className="toolbox-item-sub">{def.subtitle}</span>
                                </span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
          <button
            type="button"
            className="tool-btn"
            title="切换外观主题（浅色 / 暗黑 / 跟随系统）"
            aria-label={`外观主题：${themeLabel}`}
            onClick={cycleTheme}
          >
            <ThemeIcon size={14} />
            <span>{themeLabel}</span>
          </button>
        </div>
      </header>
      <div className="tool-window-body">
        <Suspense
          fallback={
            <div className="tool-page">
              <div className="tool-empty">正在加载工具模块…</div>
            </div>
          }
        >
          <ActiveToolComponent hasTargetSession={Boolean(targetSession)} onProbeRefs={handleProbeRefs} />
        </Suspense>
      </div>
      {printOpen && window.pdfCrossProbeDesktop?.previewPrintPdf && window.pdfCrossProbeDesktop?.print && (
        <ToolPrintDialog
          title={activeDef.title}
          defaultLandscape={activeTool === 'bom_compare' || activeTool === 'bom_check'}
          onGetPrinters={window.pdfCrossProbeDesktop.getPrinters ? () => window.pdfCrossProbeDesktop!.getPrinters!() : undefined}
          onPreviewPdf={opts => window.pdfCrossProbeDesktop!.previewPrintPdf!(opts)}
          onPrintDesktop={opts => window.pdfCrossProbeDesktop!.print!(opts)}
          onClose={() => setPrintOpen(false)}
        />
      )}
    </main>
  )
}
