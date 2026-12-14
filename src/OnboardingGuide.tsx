import { useEffect, useLayoutEffect, useState } from 'react'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  FileDiff,
  FolderOpen,
  Layers,
  MessageSquareText,
  MousePointerClick,
  Pencil,
  Printer,
  Search,
  Settings,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react'

export type GuideStepId = 'annotations' | 'navigation' | 'markup' | 'diff' | 'workspace' | 'toolbox'

type GuideItem = {
  icon: typeof Sparkles
  title: string
  detail: string
}

type GuideStep = {
  id: GuideStepId
  title: string
  subtitle: string
  selectors: readonly string[]
  items: readonly GuideItem[]
  showHoverChoice?: boolean
}

const GUIDE_STEPS: readonly GuideStep[] = [
  {
    id: 'annotations',
    title: '点这里开启 · 查看元件详细注释',
    subtitle: 'Smart PDF 隐藏器件参数（内部料号、封装、描述等）',
    selectors: [
      '.pdf-pane:not(.is-collapsed) .annot-mode-btn',
      '.pdf-pane:not(.is-collapsed) .pane-more-toggle',
    ],
    items: [
      {
        icon: MessageSquareText,
        title: '透明细框看全器件参数，不遮挡芯片引脚',
        detail: '打开带元件参数的原理图 PDF 后，高亮按钮会显示本页注释数。平时关闭模式不拦截普通点选联动；开启后可查看完整器件参数、一键复制或加入搜索，大芯片框内的小阻容也能精准点中。',
      },
      {
        icon: Search,
        title: '左侧勾选「含元件注释」可直接搜隐藏料号',
        detail: '在搜索栏勾选「含元件注释」后，即使图面没印出料号或封装，也能直接搜索注释中的内部料号并高亮定位对应元件框。',
      },
    ],
    showHoverChoice: true,
  },
  {
    id: 'navigation',
    title: '侧栏四视图：搜索 · 目录 · 缩略图 · 网络追踪',
    subtitle: '大原理图跨页查网络与一键返回原视野',
    selectors: [
      '.review-tabs[aria-label="侧栏视图"]',
      '.sidebar-toggle',
    ],
    items: [
      {
        icon: Search,
        title: '点图面位号联动 & 精确网络全图追踪',
        detail: '左键单击图纸上的位号或网络名会自动在另一份图纸定位首处命中（相邻拆字自动合并）；切到「网络」或选中网名点放大镜，可精确汇总如 BL_LED+ 在整份图纸出现的所有页面与章节标题（不混入 BL_LED-，结果表示同名文本，不代表电气连通）。',
      },
      {
        icon: Layers,
        title: '目录/缩略图切页 & 前进后退返回现场',
        detail: '20～50 页大图查完网络跳走后，用 Alt + ← / →、鼠标侧键或面板前进/后退按钮即可原样退回刚才的页码、缩放与位置；面板变窄时其余按钮会自动收进右侧「…」，不挤占图面。',
      },
    ],
  },
  {
    id: 'markup',
    title: '红笔批注、JSON 旁车与 2× 高清带框截图',
    subtitle: '写故障分析报告免切工具，绝不破坏原 PDF',
    selectors: [
      '.app-header button[aria-label="临时画笔"]',
      '.app-header .ink-toolbar',
    ],
    items: [
      {
        icon: Pencil,
        title: '五种批注形态：自由笔 / 红框 / 箭头 / 荧光笔 / 文字便签',
        detail: '选「文字便签」时先在顶部输入框写好文字，再点击图面放置；橡皮支持整笔擦除，按 Esc 退出画笔回到正常选字与联动模式，所有批注随缩放、旋转与跨页保持精准对齐。',
      },
      {
        icon: Sparkles,
        title: '在面板「批注与截图」菜单导出 JSON 或复制高清图',
        detail: '可将当前批注存为轻量 JSON 旁车文件（绑定 PDF 指纹防贴错图纸），或一键把当前可视区域 / 拖动框选区域按 2× 高清带批注复制到剪贴板，直接粘贴进飞书、钉钉或文档。',
      },
    ],
  },
  {
    id: 'diff',
    title: '两版图纸视觉叠图对比（Rev A → Rev B）',
    subtitle: '像素级找走线/移位/阻值变化 + 位号增删清单',
    selectors: [
      '.app-header button[aria-label="版本对比"]',
      '.app-header .header-actions',
    ],
    items: [
      {
        icon: FileDiff,
        title: 'A 栏放旧版、B 栏放新版，颜色一眼分辨差异',
        detail: '两栏都打开图纸后点「版本对比」：未变部分淡灰、新版新增标绿（可切蓝）、旧版删除标红、同位置颜色变化标紫。默认同页号对比，可随时手动换页配对。',
      },
      {
        icon: Layers,
        title: '手动微调对齐 + 放大重算细节 + 位号差集',
        detail: '两版页边距略有偏移时，可微调 B 图的 X/Y 平移、比例和旋转对齐；放大后点「重算当前视野」看清极细走线，右侧自动汇总整份图纸的新增/删除位号清单（移动或改值请看叠图）。',
      },
    ],
  },
  {
    id: 'workspace',
    title: '本机工程一键切项目 & 双屏 / 折叠手势',
    subtitle: '同时跟进多块板子，随时恢复现场',
    selectors: [
      '.app-header button[aria-label="本机工程"]',
      '.app-header .segmented',
    ],
    items: [
      {
        icon: FolderOpen,
        title: '工程只存文件引用，删工程绝不删原文件',
        detail: '点击「工程」可把 A/B 图纸、关联 BOM、批注与当前页码/旋转保存为方案并自动记忆；点行右侧「×」仅删除工程记录。原文件移走可用「重新定位」，原图换版会提示确认且不会误套旧批注，不保存密码。',
      },
      {
        icon: MousePointerClick,
        title: '效率手势：中键拖图、Ctrl+滚轮缩放、分隔条折叠',
        detail: '无需切抓手，按住鼠标中键即可直接拖图；Ctrl + 滚轮围绕指针精准缩放；按 R 顺时针旋转 90°；拖动中间分隔条到底可收起单栏（双击恢复居中），点「双屏窗口」可将 B 图拖到副屏。',
      },
    ],
  },
  {
    id: 'toolbox',
    title: '离线工程小工具、多页打印预览与系统设置',
    subtitle: 'BOM 体检回跳查图 · 内置直打/存 PDF · Win11 一级右键',
    selectors: [
      '.app-header .toolbox-trigger',
      '.app-header button[aria-label="偏好设置"]',
    ],
    items: [
      {
        icon: Wrench,
        title: '独立离线硬件工具箱（支持位号一键回跳查图）',
        detail: '点击橙色扳手按钮可新开独立窗口：含 BOM 双文件比对、BOM 多 Sheet 体检（点问题位号直接回跳主窗口定位）、分压/Buck 反馈、电阻色环、走线/过孔载流、丝印解码及外围热阻速算。',
      },
      {
        icon: Printer,
        title: '顶部「打印」或 Ctrl+P：多页翻页预览与直连打印',
        detail: '图纸与小工具窗口均支持内置多页预览（滚轮/方向键翻页），直接选本机打印机或「另存为 PDF」、纸张尺寸与黑白/彩色；图纸还支持选当前可视区域、指定页码及勾选红笔批注/搜索高亮。',
      },
      {
        icon: Settings,
        title: '设置内可换 8 套界面风格 & Win11 一级右键直显',
        detail: '支持 Material 1、Material You 动态取色等 8 套风格；Windows 下无需管理员权限，可分别开关「PDF 右键菜单」「关联 .pdf 文件」及「Win11 一级右键直显（免点显示更多选项）」。',
      },
    ],
  },
]

type OnboardingGuideProps = {
  version: string
  hoverChoice: boolean
  onHoverChoiceChange: (enabled: boolean) => void
  onComplete: (hoverEnabled: boolean) => void
  layoutKey: string
}

function findAnchorRect(selectors: readonly string[]): { left: number; top: number; width: number; height: number } | null {
  for (const selector of selectors) {
    const candidates = document.querySelectorAll<HTMLElement>(selector)
    const box = Array.from(candidates, element => element.getBoundingClientRect()).find(rect => rect.width >= 1 && rect.height >= 1)
    if (box) return { left: box.left, top: box.top, width: box.width, height: box.height }
  }
  return null
}

export default function OnboardingGuide({
  version,
  hoverChoice,
  onHoverChoiceChange,
  onComplete,
  layoutKey,
}: OnboardingGuideProps) {
  const [stepIndex, setStepIndex] = useState(0)
  const [rect, setRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  const step = GUIDE_STEPS[stepIndex] ?? GUIDE_STEPS[0]
  const total = GUIDE_STEPS.length

  useLayoutEffect(() => {
    const measure = () => setRect(findAnchorRect(step.selectors))
    measure()
    const raf = requestAnimationFrame(measure)
    window.addEventListener('resize', measure)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', measure)
    }
  }, [step, layoutKey])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight' && stepIndex < total - 1) {
        event.preventDefault()
        setStepIndex(idx => Math.min(total - 1, idx + 1))
      } else if (event.key === 'ArrowLeft' && stepIndex > 0) {
        event.preventDefault()
        setStepIndex(idx => Math.max(0, idx - 1))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [stepIndex, total])

  const pad = 6
  const popoverWidth = Math.min(480, window.innerWidth - 24)
  const hasTarget = rect !== null
  const ringLeft = hasTarget ? rect.left - pad : 0
  const ringTop = hasTarget ? rect.top - pad : 0
  const ringWidth = hasTarget ? rect.width + pad * 2 : 0
  const ringHeight = hasTarget ? rect.height + pad * 2 : 0
  const targetCenterX = hasTarget ? rect.left + rect.width / 2 : window.innerWidth / 2
  const popLeft = hasTarget
    ? Math.max(12, Math.min(window.innerWidth - popoverWidth - 12, targetCenterX - popoverWidth / 2))
    : 0
  // Always anchor strictly below the highlighted control so small viewports never cover the target.
  const popTop = hasTarget ? Math.min(window.innerHeight - 160, ringTop + ringHeight + 14) : 0
  const popMaxHeight = hasTarget ? Math.max(150, window.innerHeight - popTop - 12) : undefined
  const arrowLeft = hasTarget ? Math.max(22, Math.min(popoverWidth - 22, targetCenterX - popLeft)) : popoverWidth / 2

  const card = (
    <div
      className={`settings-modal guide-modal ${hasTarget ? 'is-anchored' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="新功能使用引导"
      style={hasTarget ? { left: popLeft, top: popTop, width: popoverWidth, maxHeight: popMaxHeight } : undefined}
      onClick={event => event.stopPropagation()}
    >
      {hasTarget && <div className="guide-arrow" aria-hidden="true" style={{ left: arrowLeft }} />}
      <header className="modal-header guide-header">
        <div className="guide-heading">
          <div className="guide-step-badge">第 {stepIndex + 1} / {total} 步</div>
          <h2><Sparkles size={16} />{step.title}</h2>
          <span>{step.subtitle} · v{version}（随时可点击下方圆点跳步）</span>
        </div>
        <button type="button" className="icon-button" aria-label="关闭使用引导" onClick={() => onComplete(hoverChoice)}>
          <X size={17} />
        </button>
      </header>
      <div className="modal-body guide-body">
        <div className="guide-steps">
          {step.items.map(item => {
            const Icon = item.icon
            return (
              <div className="guide-step" key={item.title}>
                <span className="guide-step-icon"><Icon size={16} /></span>
                <div>
                  <strong>{item.title}</strong>
                  <p>{item.detail}</p>
                </div>
              </div>
            )
          })}
        </div>

        {step.showHoverChoice && (
          <section className="setting-section">
            <h3>是否开启鼠标悬停预览？（后续可在「设置」随时修改）</h3>
            <div className="guide-choice-grid" role="radiogroup" aria-label="元件注释触发方式">
              <button
                type="button"
                role="radio"
                aria-checked={hoverChoice}
                className={`guide-choice-card ${hoverChoice ? 'is-active' : ''}`}
                onClick={() => onHoverChoiceChange(true)}
              >
                <div className="guide-choice-head">
                  <MessageSquareText size={15} />
                  <strong>开启悬停预览</strong>
                  {hoverChoice && <Check size={14} className="style-card-check" />}
                </div>
                <span>停稳约 0.45 秒自动预览，划过不闪屏；点击立即固定。</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={!hoverChoice}
                className={`guide-choice-card ${!hoverChoice ? 'is-active' : ''}`}
                onClick={() => onHoverChoiceChange(false)}
              >
                <div className="guide-choice-head">
                  <MousePointerClick size={15} />
                  <strong>仅点击元件弹出</strong>
                  {!hoverChoice && <Check size={14} className="style-card-check" />}
                </div>
                <span>关闭悬停自动弹窗，移动鼠标零打扰，点元件才弹出。</span>
              </button>
            </div>
          </section>
        )}

        <div className="guide-dots" role="tablist" aria-label="引导步骤切换">
          {GUIDE_STEPS.map((entry, idx) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={idx === stepIndex}
              aria-label={`第 ${idx + 1} 步：${entry.title}`}
              title={entry.title}
              className={`guide-dot ${idx === stepIndex ? 'is-active' : ''}`}
              onClick={() => setStepIndex(idx)}
            />
          ))}
        </div>

        <div className="guide-footer">
          <div className="guide-nav-buttons">
            <button
              type="button"
              className="command"
              disabled={stepIndex === 0}
              onClick={() => setStepIndex(idx => Math.max(0, idx - 1))}
            >
              <ChevronLeft size={15} />上一步
            </button>
            {stepIndex < total - 1 && (
              <button
                type="button"
                className="command"
                onClick={() => setStepIndex(idx => Math.min(total - 1, idx + 1))}
              >
                下一步<ChevronRight size={15} />
              </button>
            )}
          </div>
          <button
            type="button"
            autoFocus={stepIndex === total - 1}
            className="search-command guide-confirm-btn"
            onClick={() => onComplete(hoverChoice)}
          >
            <Check size={15} />保存偏好并开始使用
          </button>
        </div>
      </div>
    </div>
  )

  return hasTarget ? (
    <div className="guide-spotlight-overlay" onClick={() => onComplete(hoverChoice)}>
      <div
        className="guide-spotlight-ring"
        aria-hidden="true"
        style={{ left: ringLeft, top: ringTop, width: ringWidth, height: ringHeight }}
      />
      {card}
    </div>
  ) : (
    <div className="modal-backdrop" onClick={() => onComplete(hoverChoice)}>
      {card}
    </div>
  )
}
