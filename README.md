# PDF Cross Probe · PDF 联动查看器

[简体中文](#简体中文) | [English](#english)

一款面向硬件研发与 PCBA 评审的**纯本机离线**双栏 PDF 图纸联动查看器，内置独立窗口**硬件工程小工具箱**。所有 PDF 图纸与 BOM 表格均仅在本机内存中读取解析，不上传、不修改原文件。

A 100% **local, offline** dual-pane PDF.js viewer for hardware schematic & PCB reference-designator cross-probing, paired with an independent-window **Hardware & PCBA Engineering Toolbox**. PDFs and BOM files are read locally, never uploaded, and never modified.

---

## 界面预览 / Screenshots

> 以下截图均由合成演示图纸与示例数据生成（不包含任何真实图纸或客户数据）。  
> All screenshots below are rendered from synthetic demo fixtures (no real schematics or customer data).

### 双栏原理图 / PCB 位号联动定位 · Dual-Pane Cross-Probing

![Dual-Pane PDF Cross Probe](./docs/screenshots/cross-probe-main.png)

### 两版图纸视觉叠图对比 & 位号增删清单 · Revision Visual Diff & RefDes Delta

![Revision Visual Diff](./docs/screenshots/revision-diff.png)

### 多风格主题 & Smart PDF / 批注 / 导航 · Multi-Theme Showcase & Review Views

| Windows 11（Fluent 2 · 偏好设置） / Win11 Settings | Material You（动态取色 · Smart PDF 元件卡片 + 红笔批注） |
| --- | --- |
| ![Windows 11 Theme](./docs/screenshots/theme-win11-settings.png) | ![Material You Theme](./docs/screenshots/theme-material-you.png) |

| macOS 极简（Sonoma Dark · PADS 聚光灯模式） | Catppuccin Mocha（暗黑 · 网络全图追踪） |
| --- | --- |
| ![macOS Sonoma Dark](./docs/screenshots/theme-macos-dark.png) | ![Catppuccin Mocha Dark](./docs/screenshots/theme-catppuccin-dark.png) |

| Nord 极地（Arctic Dark · PDF 书签目录树） | 护眼暖纸（Solarized Light · 柔和低蓝光） |
| --- | --- |
| ![Nord Arctic Dark](./docs/screenshots/theme-nord-dark.png) | ![Solarized Warm Paper](./docs/screenshots/theme-solarized-light.png) |

### 右上角离线工程小工具入口 · Offline Engineering Toolbox Launcher

![Engineering Toolbox Launcher](./docs/screenshots/toolbox-launcher.png)

### BOM 跨格式比对 & 单表多 Sheet 体检 · BOM Comparison & Health Check

| BOM 双文件跨格式比对（PLM × CAD + ECN 摘要） / BOM Diff | BOM 位号 / 用量 / 重复项 & 防呆体检 / BOM Check |
| --- | --- |
| ![BOM Compare Tool](./docs/screenshots/bom-compare.png) | ![BOM Check Tool](./docs/screenshots/bom-check.png) |

### 分压电阻 & Buck / LDO 反馈配比计算器 · Resistor Divider & Buck IC Calculator

![Resistor Divider & Buck Feedback Calculator](./docs/screenshots/buck-resistor-divider.png)

---

## 简体中文

### 核心功能

- **水平镜像、护眼暗底、标尺测距与「打勾」核对（v1.3.8）**：
  - **面板「水平镜像」（按钮 + 快捷键 `H`）**：独立翻转查看 PCB Bottom 底层反字丝印/位号图，切换时锁定当前视口中心不跑偏，点击选词联动、搜索高亮框、Smart PDF 热区、红笔便签与精绘层像素对齐，并随工程视图保存。
  - **设置内「图纸护眼暗底」**：「设置 → 看图与高亮偏好」可将白底 PDF 图纸转为柔和深灰/黑底并保留红蓝彩色区分，搜索框、红笔批注、标尺以及截图/打印均保持清晰原色。
  - **图面标尺测距（二级菜单 + 快捷键 `M`）**：两点点击或拉线实时读出距离与 `ΔX / ΔY`（一键切换 `mm` / `mil`），支持输入实际物理长度一键校准非 1:1 图纸比例尺。
  - **侧栏「打勾」页签（快捷键 `Alt + K`）**：支持批量粘贴位号或一键导入当前搜索词，点击位号自动触发 A/B 双图跳转高亮，勾选实时统计完成进度并随桌面「工程」自动记忆。
  - **两级工具栏二级菜单精简与单行自适应**：顶部栏低频布局/窗口项收进「视图」菜单，面板栏低频辅助与截图/JSON 项收进右侧「辅助与截图」菜单；展开画笔工具条或窗口变窄时自动紧凑为纯图标，严守单行不换行。
- **打印与多页实时预览（顶部「打印」按钮 / `Ctrl + P` / `⌘ + P`，v1.3.6）**：在主窗口、双屏分离 B 窗口点击顶部「打印」按钮或按 `Ctrl + P`（macOS 为 `⌘ + P`），或在独立工程小工具窗口按 `Ctrl + P`，即可打开内置打印与多页预览面板（默认推荐在系统浏览器打开完整 A4/A3 预览打印，也支持「另存为 PDF」及直连打印机、彩色/黑白与份数）；支持上一页 / 下一页、页码下拉快跳、滚轮及左右方向键逐页预览，图纸窗口可切换 A / B 图纸、选择当前页 / 当前可视区域 / 指定页码 / 全部页面、继承旋转角度并独立勾选红笔批注与搜索高亮。
- **Windows 11 一级右键菜单与独立 PDF 关联（v1.3.5）**：「设置 → 外部打开与系统集成」仅写入当前登录用户的个人配置区（无需管理员权限），支持分别开关「PDF 右键快捷菜单」（置顶显示直接打开 / 作为 A 图 / 作为 B 图，无需绑定默认阅读器）与「关联 `.pdf` 文件类型」（加入一级「打开方式」与系统默认应用候选），并在 Windows 11 下提供「一级右键菜单直显（免点“显示更多选项”）」可选开关。
- **快速看图（v1.3.3）**：连续阅读快速滚动时，优先准备移动方向上的页面，图面先显示，文字选择层可能稍后出现。放大后可按住中键或使用抓手拖动；精绘优先处理当前视野，无需额外设置。

- **双栏 PDF 联动与位号交叉定位**：在 A / B 面板分别打开原理图与 PCB 位号图/丝印图；支持每行输入多个位号或网络名批量追加高亮，也支持直接点击图纸文字自动识别完整词并定位另一份图纸的首个命中（相邻拆字片段自动合并为完整高亮框）。
- **Smart PDF 元件详细注释与参数卡片（纯静态安全解析）**：兼容 Altium Designer Smart PDF（`ShowCompProps_*` / `app.popUpMenu` 器件属性）、AcroForm 提示文本（`/TU`）及标准 PDF 批注（`/Text`、`/Square`、`/Popup` 等），零脚本执行。点击面板工具栏「查看元件注释」按钮（含本页注释数角标）即可标出所有元件热区：鼠标停稳约 `450ms` 自动预览（划过不闪屏），点击立即固定结构化键值卡片（默认折叠空值行、支持一键展开、复制单行/全部参数或直接加入左侧联动搜索）；左侧搜索栏还提供可选「含元件注释」开关，支持直接搜索隐藏在注释中的内部料号、封装、容值并定位高亮对应元件框。
- **红笔批注与高清截图（v1.3.0）**：顶部「画笔」支持自由笔、红框、箭头、荧光笔和文字便签；选便签后先输入文字，再点击图面放置。面板的「批注与截图」菜单可保存/导入同一份 PDF 的 JSON 批注，或复制可视图面、框选区域。PNG 按可视尺寸的 2× 重新绘制，较大选区会受内存和像素预算限制；剪贴板不可用时可另存 PNG。批注、截图都不会改动原 PDF。
- **两版图纸对比（v1.3.0）**：在 A 打开旧版、B 打开新版，选择「版本对比」。默认同页号，可手动配对并微调 B 的平移、比例与旋转；新增为绿或蓝、删除为红、未变为灰，同位置颜色差异为紫。放大后用「重算当前视野」查看细节。位号清单只比较可提取的常见器件位号；移动和改值需看叠图。
- **图纸导航和网名追踪（v1.3.0）**：工具栏前进/后退或 `Alt + ←/→`、鼠标侧键可返回跳转前的视图。侧栏「目录」「缩略图」可直接切页；「网络」按完整网名汇总页码、标题和命中数，可从选中文字发起。无文字层不做 OCR，网名相同不代表电气连通。
- **本机工程（桌面版）**：点击「工程」命名保存 A/B 图纸、一个可选 BOM、批注及查看位置。之后自动记住编辑和视图；重启后在工程列表中选择恢复。文件移走用「重新定位」，换版需确认且不会沿用旧批注。点击工程行右侧「×」并确认即可删除该工程的保存记录，不会删除 PDF 或 BOM 原文件。删除当前工程后，已打开的图纸和批注仍在窗口里，但不再自动保存；如需保留可重新「保存为工程」。若工程正在其他窗口使用，请先关闭那个窗口。不保存密码。
- **独立双屏窗口与多工作区隔离**：点击「双屏窗口」可将 B 面板分离至独立桌面窗口拖到副屏；「新建窗口」或从资源管理器打开外部 PDF 时可创建或选择独立 A/B 工作区，支持一键注册 Windows 右键菜单（无需管理员权限），替换已有图纸前会显示原文件名确认。
- **三种阅读模式与精细渲染**：支持单页按钮翻页、多页连续滚动（混合页面尺寸虚拟化与跨页选字复制）及滚轮边界翻页；`Ctrl + 滚轮` 围绕鼠标指针精确缩放（`10% ~ 3200%`），支持 `90°` 旋转（`R`）、A/B 面板互换、分隔条拖到底平滑收起，以及 Windows 剩余内存自适应栅格缓存预算。A/B 工具栏始终等高且不换行；单栏变窄时只显示基本操作，点击右侧「…」展开其他工具，不挤占图面。
- **全平台与多架构原生支持**：统一适配 **Windows（x64 / ARM64）**、**macOS（Apple Silicon `arm64` / Intel `x64`）** 与 **Linux（x64 / ARM64）**，内置跨平台菜单快捷键（`⌘` / `Ctrl`）、macOS 访达 `open-file` 与程序坞拖放打开、Windows 右键菜单注册与 Linux XDG `.desktop` 免 root 桌面关联、Windows / macOS 系统主题强调色实时同步（Material You 动态取色）、Linux `/proc/meminfo` 与 Windows 剩余内存自适应栅格缓存预算，以及按系统与架构绑定的 Ed25519 签名更新机制。
- **界面风格**：首次使用默认采用 **Material 1**（初代 Material Design 的靛蓝顶栏、橙色强调、纸张投影和水波纹反馈）。升级保留已保存的风格。可在「设置 → 界面风格」切换 Material 1、经典工程、Windows 11、macOS 极简、Material You（动态跟随 Windows / macOS 系统强调色）、Catppuccin、Nord 极地及护眼暖纸共 8 套风格，搭配浅色、暗黑 CAD 或跟随系统，同步至双屏 B 窗口与独立工具窗口。
- **加密 PDF 支持**：支持标准 RC4、AES-128、AES-256 密码 PDF，密码仅存当前会话内存，不写入配置、URL 或日志。
- **右上角「工程小工具」独立窗口工具箱**（纯本机离线、不占用 PDF 缓存、不干扰外部 PDF 工作区选择）：
  - **BOM 双文件比对工具**：零依赖解析 `.xlsx / .xlsm / .csv / .tsv`（兼容 UTF-8 / GBK），支持内部 PLM 模板 × CAD 导出跨格式比对（行差异、位号归属、主料用量三维核对），支持导出差异 CSV、一键生成结构化 ECN 变更摘要，以及点击位号一键回跳原 PDF 窗口定位。
  - **BOM 位号 / 用量体检工具**：支持单 Sheet 或整本多 Sheet 自动识表，核对 `用量 == 位号数`、跨行非替代料重复位号（自动豁免同位号组替代料）、跨主料组重复厂商料号，提供位号前缀与品类/封装（`01005 ~ 2512`）冲突防呆预警、导出问题 CSV 及位号回跳查图。
  - **分压电阻 & Buck / LDO 反馈配比计算器**：支持**固定 R1 求 R2 / 固定 R2 求 R1**（单颗 E24/E96 标准阻值 + 双电阻串并联微调）、双电阻全局寻优、带并联微调位的正算模式；内置 TI / 矽力杰 / MPS / 钰泰 / 圣邦微 / 立锜等常见 Buck/LDO `Vfb` 基准库，并支持本机录入收藏自定义芯片。
  - **电阻色环计算器**：选择 3～6 环，再按顺序选色，实时预览色环并显示标称阻值、误差及六环电阻的温度系数。
  - **PCB 走线宽度 / 过孔载流与压降速算器**：基于 IPC-2221 双向计算内外层线宽、安全电流、温升修正铜箔直流压降及并联过孔建议数。
  - **贴片阻容丝印解码 & RC 滤波速算**：EIA-96 精密代码、3/4 位及小数点丝印双向互查、电容编码换算，以及一阶 RC 截止频率 `fc` 与延时计算。
  - **I2C 上拉 / LED 限流 / LDO 热阻温升速算**：NXP UM10204 I2C 上拉阻值区间、50% 功率降额 LED 限流电阻封装选型与常用封装热阻结温 `Tj` 估算。

### 快速运行（多系统便携版）

1. 前往 [Releases](https://github.com/Tony9193/pdf-cross-probe/releases/latest) 按系统与架构选择对应发行包：
   - **Windows（x64 / ARM64）**：选择以 `-win-x64.zip` 或 `-win-arm64.zip` 结尾的包，**完整解压整个文件夹**后双击 `PDF Cross Probe.exe` 或 `Start.cmd`（请勿只单独复制 EXE）。
   - **macOS（Apple Silicon / Intel）**：选择 `-mac-arm64` 或 `-mac-x64` 的 `.dmg` / `.zip`，将 `PDF Cross Probe.app` 拖入「应用程序」目录运行。
   - **Linux（x64 / ARM64）**：选择 `-linux-x64` 或 `-linux-arm64` 的 `.tar.gz` / `.zip`，解压后运行 `./Start.sh` 或 `./pdf-cross-probe`。
2. 无需安装 Python、Node.js、WebView2，也无需联网。本程序未包含商业代码签名证书（Windows Authenticode / Apple Developer ID），如系统或终端安全策略提示，请按规范确认放行，切勿关闭安全软件。
3. **升级提示**：`v1.1.3` 及以上版本可直接在「设置 → 检查更新」在线升级；`v1.1.2` 及更早版本请先手动下载解压一次。更新包签名（`update-manifest.json` / `update-manifest-<os>-<arch>.json`）用于完整性校验，不等同于操作系统代码签名。

### 开发与多平台构建

```powershell
npm install
npm run dev -- --host 127.0.0.1   # 浏览器开发模式
npm run desktop                   # 启动桌面版源码模式
npm run package:current           # 构建当前系统与架构便携包（本机离线优先）
npm run package:win               # 构建 Windows x64 便携目录与 ZIP
npm run package:win:all           # 构建 Windows x64 + ARM64
npm run package:mac               # 在 macOS 上构建 Apple Silicon + Intel (ZIP + DMG)
npm run package:linux             # 构建 Linux x64 + ARM64 (ZIP + tar.gz)
```

---

## English

### Features & Highlights

**画笔** in the top header bar enables temporary freehand ink on either drawing. Choose a color and width; use **橡皮** (click or drag across strokes) to remove a whole stroke, or **撤销** to undo. Esc returns to reading without hiding ink. Marks follow the page through zoom, rotation and the detached B window. They are not saved or exported. The update dialog formats release notes headings, lists, bold text, inline code, and clickable GitHub release links for this repository without rendering HTML or remote images.

## Run

Portable builds support **Windows (`x64` / `arm64`)**, **macOS (`arm64` Apple Silicon / `x64` Intel)**, and **Linux (`x64` / `arm64`)**:
- **Windows**: Extract the `-win-x64.zip` or `-win-arm64.zip` archive in full. Double-click `PDF Cross Probe.exe` or `Start.cmd`. Do not copy the EXE alone.
- **macOS**: Open the matching `-mac-arm64` or `-mac-x64` `.dmg` (or extract the `.zip`) and move `PDF Cross Probe.app` to `Applications`.
- **Linux**: Extract the matching `-linux-x64` or `-linux-arm64` `.tar.gz` or `.zip` and launch `./Start.sh` or `./pdf-cross-probe`.

Python, Node.js, WebView2, a local server and an internet connection are not required for viewing. Builds are distributed without commercial OS code-signing certificates (Windows Authenticode / Apple Developer ID) and may require approval under OS or company security policy; do not disable security software. Chinese usage instructions are included in `README.txt`. Versioned output keeps an already-running older release untouched.

Development requires Node.js and npm:

```powershell
npm install
npm run dev -- --host 127.0.0.1
```

Use the URL printed by Vite for browser development. An occupied port causes Vite to select another port. To launch the desktop app from source, use `npm run desktop`. To build a portable package for your current OS/arch, use `npm run package:current` (or `npm.cmd run package:win`, `npm run package:mac`, `npm run package:linux`; a multi-platform GitHub Actions matrix workflow is also included in `.github/workflows/multi-platform-build.yml`).

The desktop app serves bundled assets through a restricted `app://viewer` protocol, keeps Node.js disabled in sandboxed viewer windows, and blocks renderer network requests and arbitrary navigation. Launching the application again without file arguments or using New Window opens an independent blank workspace. Opening PDFs externally from Windows Explorer or the command line prompts to create a new independent A/B workspace or place the file into an existing workspace's A or B pane, with confirmation displaying the original filename before replacing an occupied pane. Multiple independent workspaces (such as two windows holding four unrelated PDFs) keep keywords, highlights, zoom and navigation isolated per workspace. Closing a main window closes only its linked B window; the last window exits the app. Documents are not restored after exit.

## Controls

In v1.3.0, use **Version comparison** with the old PDF in A and the new PDF in B. You can pair pages manually, adjust B, and recompute the visible zoomed area. The revision view also lists added and removed text reference designators. It does not infer component moves, OCR text, or parse electrical connectivity.

Use the ink toolbar to draw boxes, arrows, highlighter marks, and text notes. The pane's **Annotations and screenshots** menu saves or imports PDF-bound JSON and copies a 2× PNG of the visible drawing or a dragged selection (subject to pixel limits; saving PNG is available if clipboard access fails). The sidebar offers PDF bookmarks, thumbnails and exact text net-name results. Use `Alt+Left/Right` or mouse side buttons to restore jump history. On desktop, save a **Local Project** to reopen PDF and BOM references, annotation content, and last view. Files stay in place and passwords are not stored.

Use the **×** beside a project to delete its saved state, not the original PDF or BOM. If it is the current project, open drawings and annotations stay in the window, but auto-save stops until you save them as a new project.

The Windows desktop viewer automatically shares an optional raster-cache budget across its windows and panes. Low available physical memory stops neighbor prefetch and trims cached graphics without clearing the current display. Sustained recovery allows more prefetch again. Browsers and unsupported systems use the fixed budget. These limits are not caps on total process memory or GPU memory.

- Open or drop a PDF in each pane. Password-protected PDFs prompt for a password in that pane, support retry on wrong password or cancellation, and keep the unlocked state across linked dual-window mode.
- Close a drawing with its header close button; this releases its worker and returns the pane to an empty state without changing the PDF.
- Each pane has an independent continuous-reading toggle. Preferences offers `不翻页` (buttons only), `多页滚动` (virtualized page flow), or `单页` (wheel at the boundary turns pages). Wheel-page mode suppresses momentum cascades; Ctrl+wheel zooms around the exact PDF point under the pointer in both single-page and continuous-scroll modes. Mixed page sizes and cross-page selection are supported. Modes and the PDF-coordinate viewing anchor are retained when detaching/restoring B.
- Standard RC4, AES-128 and AES-256 encrypted PDFs are covered by tests. Supply a known opening or owner password; this is not a password-recovery tool. Passwords are used only in current-session memory and local window messages, not written to application storage, URLs or logs.
- Enter one keyword per line and use the search command to append highlights. The last submitted word becomes active; other words retain highlights but display an unlocated status until selected.
- Clicking diagram text adds the complete word, preserves the clicked location in that pane, and locates its first match in the other document. Adjacent text fragments share one complete highlight outline.
- Drag across selectable PDF text to see a blue selection and use Ctrl+C (or the desktop right-click menu) to copy it; paste with Ctrl+V into an editable field or another application. Switch off the hand tool first. Image-only or non-extractable text cannot be selected this way.
- Drag the divider between the two document panes to resize them, or double-click it to return to an even split. Dragging the divider all the way to either edge smoothly collapses that pane and leaves a triangle tab on the edge; click or drag the triangle tab inward to expand the pane back to its previous split. The divider also supports arrow keys, Home and End; the horizontal and vertical layouts keep independent proportions.
- Toggle the left search sidebar (`Ctrl+F` to focus search, `Alt+K` to open the `打勾` soldering/debug checklist tab), press `Ctrl+P` (`⌘+P` on macOS) to print PDF drawings or multi-page BOM reports, flip Bottom-side PCB silkscreens horizontally (`H` shortcut or pane toolbar button) while keeping click-to-probe and highlights aligned, measure distances in `mm` or `mil` with custom scale calibration (`M` shortcut or pane secondary menu), swap A/B panes (`Alt+S`), toggle horizontal/vertical split (`Alt+V`), rotate 90° (`R`), and use `F3` / `Shift+F3` to step through matches.
- Open Preferences (`设置`) to enable **Dark Paper Mode (`图纸护眼暗底模式`)** for glare-free schematic/PCB viewing (preserving original colors on highlights, markups, screenshots, and prints), choose Light, Dark CAD, or System and one of eight UI styles: Material 1 (default for new users), Classic Engineering, Windows 11 Fluent 2, macOS Minimal, Material You / Material 3, Catppuccin Latte/Mocha, Nord Arctic, or Solarized Warm Paper. Saved styles persist across upgrades and sync to detached and toolbox windows. Preferences also control PADS spotlight opacity, highlighting, tolerance, auto-fit, layout memory, and granular per-user Windows Explorer integration (independent toggles for top-positioned PDF context-menu actions, `.pdf` file association / Open-With registration, and optional Windows 11 primary right-click menu direct display without Administrator privileges). External PDF launches always prompt for a new workspace or an existing workspace's A/B slot and ask for confirmation before replacing an existing drawing.
- Click the **工程小工具** wrench icon in the top-right toolbar to open the offline Hardware & PCBA Toolbox selector and launch independent sandboxed tool windows without disturbing loaded PDFs or raster-cache budgets:
  - **BOM 双文件比对工具**: Zero-dependency `.xlsx / .xlsm / .csv / .tsv` cross-format comparison (PLM template × CAD export) across row diffs, RefDes ownership, and primary quantities, with CSV export, structured ECN change summary generation, and one-click RefDes cross-probing back to the originating PDF workspace.
  - **BOM 位号 / 用量体检工具**: Multi-sheet automatic BOM header detection, `Qty == RefDes count` verification, cross-row non-alternate duplicate RefDes detection, cross-group duplicate manufacturer part number detection, RefDes-prefix/category & package footprint sanity checks, CSV export, and one-click RefDes cross-probing.
  - **分压电阻 & Buck / LDO 反馈配比计算器**: Supports locking `R1` to solve `R2` or locking `R2` to solve `R1` (single E24/E96 standard values plus two-resistor series/parallel fine-tune combinations), automatic dual-resistor E24/E96 search, forward voltage calculation with parallel fine-tune pads, a built-in common Buck/LDO `Vfb` reference library, and local custom IC preset persistence.
  - **电阻色环计算器**: Read 3–6 resistor bands with a live diagram, nominal resistance, tolerance, and (for six bands) temperature coefficient.
  - **PCB 走线宽度 / 过孔载流与压降速算器**: Bidirectional IPC-2221 external/internal copper trace width & max current calculation, temperature-compensated DC voltage drop, and derated parallel via count sizing.
  - **贴片阻容丝印解码 & RC 滤波速算**: EIA-96, 3/4-digit, and radix-point resistor/capacitor marking lookup alongside first-order RC cutoff frequency `fc` and threshold delay calculations.
  - **I2C 上拉 / LED 限流 / LDO 热阻温升速算**: NXP UM10204 I2C pull-up range calculation, 50%-derated SMD LED resistor sizing, and LDO `Tj` junction temperature budget estimation.
- Click a keyword to locate its first match in each document.
- Previous/next arrows traverse all matches in the selected document, with a current/total counter and wraparound.
- Consecutive clicks on the active word's current page cycle through that page's matches. Returning from another page or another active word starts with its first match.
- Use the hand-tool toggle for left-button dragging, or drag with the middle mouse button without changing tools.
- Use each pane's **查看元件注释** toolbar toggle (displaying a badge when the current page carries PDF annotations) to inspect embedded Smart PDF component parameters (`ShowCompProps_*` / `app.popUpMenu`), widget `/TU` tooltips, and standard PDF notes offline without executing PDF JavaScript. Pausing the pointer on a hotspot for ~450ms previews its structured card without flashing during pointer sweeps; clicking pins the card to expand empty fields, copy values, or send a field value to linked search. Enable **含元件注释** in the search sidebar to include non-empty annotation parameters in linked keyword search and highlight matching component rectangles.
- Ctrl + mouse wheel zooms around the pointer. The percentage input accepts 10% to 3200%.
- The first page and its sharp viewport render without waiting for searchable text. If text extraction fails on one page, that page remains viewable and the other pages remain searchable under their original page numbers. Image-only PDFs remain limited by their source resolution.
- Rapid Ctrl+wheel events are grouped by display frame. The existing raster follows the zoom immediately; a fresh viewport render replaces it after the gesture settles. Text highlights reuse page-relative geometry rather than measuring fonts again on every zoom step.
- With the fixed fallback budget, page turns retain up to three recent previews/text layers, with separate six-million-pixel budgets for previews and precision caches. Windows adjusts these cache targets automatically. The 30,000-text-node target is soft: the active page is retained. Neighbor pages are prepared during idle time after foreground rendering; cached pages reuse their DOM and recent precision view.
- Precision rendering retains a 35% base overscan around the viewport and uses recent render time and motion to redraw ahead of the visible edge. The current sharp layer stays visible until a useful replacement is ready; small movements can reuse it, and stopping restores a margin that was used up during the drag. Visible previews and precise graphics take priority over neighbor work, with a maximum of two raster tasks in flight. Continuous mode fills in mixed page sizes progressively and mounts nearby pages and any selected pages instead of creating a node for every page. Complex pages can still require noticeable first-render time.
- Outline and dimmed-page modes share the same matches. Page and zoom controls remain independent.
- The dual-window command moves the B viewer to another browser window/tab. Closing it or using restore returns to two panes. Keywords, modes and selected matches remain linked. After connecting, A sends only new search-index pages to B; reconnecting or detecting a missing batch requests a fresh snapshot. Long page-result lists are split into groups without dropping matches.

## Matching Boundaries

Exact matching treats letters, digits and `_+./#~[]-` as identifier characters. Automatic substring fallback is decided per keyword across the complete document; successful fallback hits are labelled as tolerant, while zero results display not found. During indexing, exact results appear progressively; automatic tolerant results are withheld until scanning finishes. Changing the per-pane forced-tolerance switch relocates that pane's active word using the new results.

On pages containing at least three distinct invisible PDF text markers of the form `PAU` followed by a component reference, recognized markers can also be clicked and searched by the reference alone. The raw marker remains searchable; an identical visible marker is left unchanged. Other marker formats are not inferred.

Documents without extractable text support viewing only. No OCR, EDA decoding, manual region mapping, or electrical-connectivity inference is performed. A textual hit is not proof of an electrical connection.

## Online Updates

Desktop Preferences can automatically check the fixed `Tony9193/pdf-cross-probe` GitHub stable release. Only the main-process update session accesses the network; PDFs and their paths are never sent. Download is optional and cancelable. Installation requires a separate confirmation to close all viewer windows. Releases must include an Ed25519-signed `update-manifest.json`, archive SHA-256, compatible Windows x64 metadata, and per-file hashes. Update signatures are not Windows Authenticode signatures.

Normal exit cancels any in-progress download and waits for cleanup of downloads that have not entered installation. Installation transaction data and recovery backups are preserved; unrelated directories are not scanned or deleted.

The installer stages files next to the portable directory, preserves extra local files, retains an old-version backup, waits for the old process to exit and requires a new-viewer readiness handshake. A local Windows management service starts the independent helper without elevation; if this is unavailable, the viewer stays open and offers manual installation. Failed startup restores the backup. A transaction journal and helper remain under the local application profile's `updates` directory; an interrupted transaction can be recovered by rerunning that job's helper with its `transaction.json`. Do not delete the backup or journal before recovery. Read-only locations, organization policies and unavailable GitHub access may require manual installation; no privilege escalation is attempted. Review the error state and use the fixed GitHub manual-download action when needed.

Published v1.0.0 has no updater, and v1.1.0 through v1.1.2 may fail when GitHub redirects an update request. Manually install v1.1.3 or later once to obtain the fixed updater. Encrypted PDFs require their password again after restarting. See [PUBLISHING.md](PUBLISHING.md) for signing-key custody and signed release publication.

## Verification

For the optional local motion benchmark, run `npm.cmd run build`, set `PDF_TEST_MOTION=1` and `PDF_MOTION_BUILD=dist`, then run `node --experimental-strip-types --test --test-name-pattern="motion benchmark" tests/viewer.test.mjs`. The synthetic workload moves one or both panes. It samples pane A's missing preview area integrated over time (equivalent full-view milliseconds), frame intervals (P95 in ms), uncovered detail area (%), and time to full detail coverage after a pan. Compare repeated runs on the same machine; these are not CI timing gates.

```powershell
npm.cmd test
npm.cmd run test:viewer
npm.cmd run test:desktop
npm.cmd run build
```

Browser tests require installed Microsoft Edge. Generated PDFs cover same-page navigation, fragmented identifiers, tail-character clicks, rotated subpixel text at actual PDF coordinates, same-start keyword identity, source-view preservation, tolerance switching, initial multi-window navigation and clear-state synchronization, worker disposal, invalid text mappings, damaged files, pointer zoom and panning. Desktop/mobile screenshots are generated under `artifacts/`.

After building, `node scripts\benchmark-viewer.mjs` measures three synthetic PDFs with a fixed pan trajectory. Supply a path to a separate previous `dist` directory to alternate versions in the same run. First-frame timing uses the base-layer commit marker, and sharp coverage uses the bounds of the detail layer; neither is a screenshot comparison. Canvas backing bytes and a sampled JS heap are not peak process RAM or GPU usage. `node scripts\compare-pdf-renderers.mjs` runs local Electron probes for the rendering Worker, HWA and operator bounds, optionally with `--disable-gpu`. These alternatives remain disabled in the default viewer.

The desktop test uses bundled Electron. When a packaged EXE exists, it copies the complete folder to a temporary Chinese/space-containing path and tests the actual EXE without a dev server. It checks PDF loading, independent workspaces, linked-window ownership, view restoration, sandbox isolation and a mocked update check. Tests preserve the host clipboard by default; `PDF_TEST_OS_CLIPBOARD=1` explicitly enables a text-only backup/restore clipboard check. `PDF_TEST_INSTALLER=1` enables the temporary-copy Windows install, broken-executable rollback and interrupted-transaction recovery tests in `tests/updater.test.mjs`; `PDF_TEST_FULL_UPDATE=1` enables the packaged signed-download and installation handoff test in `tests/electron.test.mjs`. Package v1.1.5 and retain a v1.0.0 reference folder first. These tests never update the working release folder.

PDF.js workers, CMaps, fonts and WASM are bundled locally. Generated resources refresh when the PDF.js version changes. Development-only sample access requires `PDF_SAMPLE_DIR`; it exposes PDF filenames from that directory and is absent from production builds.

## Public Source Export

Run `npm.cmd run test:privacy` and `npm.cmd run export:public` to create an allowlisted source ZIP under `exports/`, with a file/hash manifest. It excludes PDFs, CAD/BOM files, screenshots, dependencies, runtime profiles, build logs and generated releases. Use the extracted clean folder for a new GitHub repository rather than uploading the full workspace. `npm.cmd run audit:release` checks the current packaged application and is also run after packaging. See [PUBLISHING.md](PUBLISHING.md) for private-keyword checks, ownership/licensing review, Git history caveats and the limits of automated detection.
