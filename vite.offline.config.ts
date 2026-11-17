import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

export default defineConfig({
  root: fileURLToPath(new URL('./offline', import.meta.url)),
  publicDir: false,
  plugins: [react(), viteSingleFile({ outputFileName: 'Masajid-Preview.html', removeViteModuleLoader: true })],
  build: {
    outDir: fileURLToPath(new URL('./offline-build', import.meta.url)),
    emptyOutDir: true,
    modulePreload: false,
    sourcemap: false,
  },
})
