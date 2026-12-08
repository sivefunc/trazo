import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Normal chunks and relative paths: `serve` and `publish` both serve dist/ as plain files.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: './',
  build: { outDir: 'dist', chunkSizeWarningLimit: 2000 },
})
