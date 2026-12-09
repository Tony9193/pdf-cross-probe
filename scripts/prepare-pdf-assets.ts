import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const linkAnnotationAnchor = [
  'class LinkAnnotation extends Annotation {',
  '  constructor(params) {',
  '    super(params);',
  '    const {',
  '      dict,',
  '      annotationGlobals',
  '    } = params;',
  '    this.data.noHTML = false;',
].join('\n')

const linkAnnotationPatched = `${linkAnnotationAnchor}\n    this.data.actions ??= collectActions(params.xref, dict, AnnotationActionEventType);`

export function patchPdfWorkerSource(source: string): string {
  const normalized = source.replaceAll('\r\n', '\n')
  const first = normalized.indexOf(linkAnnotationAnchor)
  if (first < 0 || normalized.indexOf(linkAnnotationAnchor, first + linkAnnotationAnchor.length) !== -1) {
    throw new Error('Unexpected pdf.worker.mjs LinkAnnotation constructor layout; cannot safely wire Link actions')
  }
  return normalized.replace(linkAnnotationAnchor, linkAnnotationPatched)
}

export function ensurePdfAssets(root = process.cwd()): void {
  const folders = ['cmaps', 'standard_fonts', 'wasm']
  const pkgPath = path.join(root, 'node_modules/pdfjs-dist/package.json')
  const version = (JSON.parse(readFileSync(pkgPath, 'utf8')) as { version: string }).version
  const expectedStamp = `${version}:link-actions-v1`
  const outRoot = path.join(root, 'public/pdf-assets')
  const workerOut = path.join(outRoot, 'pdf.worker.mjs')
  const stamp = path.join(outRoot, '.version')
  if (
    existsSync(stamp) &&
    readFileSync(stamp, 'utf8') === expectedStamp &&
    existsSync(workerOut) &&
    folders.every(folder => existsSync(path.join(outRoot, folder)))
  ) {
    return
  }
  mkdirSync(outRoot, { recursive: true })
  for (const folder of folders) {
    mkdirSync(path.join(outRoot, folder), { recursive: true })
    cpSync(path.join(root, 'node_modules/pdfjs-dist', folder), path.join(outRoot, folder), { recursive: true })
  }
  const rawWorker = readFileSync(path.join(root, 'node_modules/pdfjs-dist/build/pdf.worker.mjs'), 'utf8')
  writeFileSync(workerOut, patchPdfWorkerSource(rawWorker), 'utf8')
  writeFileSync(stamp, expectedStamp, 'utf8')
}
