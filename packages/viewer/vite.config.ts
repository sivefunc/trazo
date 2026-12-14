import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Normal chunks and relative paths: `serve` and `publish` both serve dist/ as plain files.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: './',
  // `license`: the bundled packages' licenses, as a file that goes out with them.
  build: { outDir: 'dist', chunkSizeWarningLimit: 2000, license: { fileName: 'licenses.md' } },
})
