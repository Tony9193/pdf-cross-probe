import type { ChecklistItem } from './checklist'
import type { Stroke } from './ink'
import type { ViewSnapshot } from './reading'

export type FileReference = { token: string; name: string; sha256: string }
export type ProjectSlot = Pick<FileReference, 'token' | 'sha256'> & {
  strokes: Omit<Stroke, 'path'>[]
  view: Omit<ViewSnapshot, 'documentId' | 'navigationId' | 'screenX' | 'screenY'> | null
}
export type Project = { id: string; name: string; revision: number }
export type ProjectIssue = { key: 0 | 1 | 'bom'; name: string; message: string }
export type ProjectInput = {
  id: string | null
  revision: number
  name: string
  slots: (ProjectSlot | null)[]
  bom: string | null
  checklist?: ChecklistItem[]
}
export type ProjectRestore = {
  project: Project
  slots: (ProjectSlot & FileReference & { bytes: Uint8Array } | null)[]
  bom: FileReference | null
  checklist?: ChecklistItem[]
}
export type ProjectBridge = {
  registerProjectPdf?: (file: File, sha256: string) => Promise<string> | null
  listProjects?: () => Promise<Pick<Project, 'id' | 'name'>[]>
  deleteProject?: (id: string) => Promise<void>
  saveProject?: (payload: ProjectInput) => Promise<Project>
  openProject?: (id: string, relink?: { key: ProjectIssue['key']; token: string }) => Promise<ProjectRestore | { issues: ProjectIssue[] } | { cancelled: true }>
  selectProjectFile?: {
    (kind: 'pdf'): Promise<FileReference & { bytes: Uint8Array } | null>
    (kind: 'bom'): Promise<FileReference | null>
  }
  openProjectBom?: (token: string) => Promise<void>
  readProjectBom?: () => Promise<{ name: string; bytes: Uint8Array } | null>
  ackProjectFlush?: (token: string, result: boolean) => Promise<void>
  onProjectFlush?: (callback: (token: string) => void) => () => void
}
