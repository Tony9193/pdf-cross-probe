/**
 * 前端应用主入口文件 (Main Entry Point)
 * 
 * 职责：
 * 1. 初始化 React 根渲染节点 (createRoot)。
 * 2. 引入全局重置样式与基础布局样式 (index.css)。
 * 3. 根据 URL 查询参数挂载主双栏查看器 <App /> 或独立工程小工具窗口 <ToolWindow />。
 */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { isToolId } from './tools/registry.ts'

const root = createRoot(document.getElementById('root')!)
const toolParam = new URLSearchParams(location.search).get('tool')

if (isToolId(toolParam)) {
  void import('./tools/ToolWindow.tsx').then(({ default: ToolWindow }) => {
    root.render(
      <StrictMode>
        <ToolWindow initialTool={toolParam} />
      </StrictMode>,
    )
  })
} else {
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

