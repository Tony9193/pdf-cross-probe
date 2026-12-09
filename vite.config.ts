import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { createReadStream, existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { ensurePdfAssets } from './scripts/prepare-pdf-assets.ts'

export default defineConfig({
  base: './',
  plugins: [react(), {
    name: 'local-pdf-assets',
    configResolved() {
      ensurePdfAssets()
    },
    buildStart() {
      ensurePdfAssets()
    },
    configureServer(server) {
      const directory = process.env.PDF_SAMPLE_DIR
      if (!directory || !existsSync(directory)) return
      const names = readdirSync(directory).filter(name => name.toLowerCase().endsWith('.pdf'))
      server.middlewares.use((request, response, next) => {
        const url = new URL(request.url ?? '/', 'http://localhost')
        if (url.pathname === '/__samples') {
          response.setHeader('Content-Type', 'application/json; charset=utf-8'); response.end(JSON.stringify(names))
        } else if (url.pathname.startsWith('/__samples/')) {
          const name = decodeURIComponent(url.pathname.slice('/__samples/'.length))
          if (!names.includes(name)) { response.statusCode = 404; response.end(); return }
          response.setHeader('Content-Type', 'application/pdf')
          createReadStream(path.join(directory, name)).pipe(response)
        } else next()
      })
    },
  }],
})
