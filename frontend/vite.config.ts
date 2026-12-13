import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// Keep the browser's Host and Origin together for the API's same-origin checks.
const backend = { target: process.env.API_TARGET ?? 'http://127.0.0.1:3000', changeOrigin: false }
const proxy = {
  '^/api(?:/|$)': backend,
  '/api-docs': backend,
  '/openapi.json': backend,
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173, strictPort: true, proxy },
  preview: { port: 4173, strictPort: true, proxy },
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    restoreMocks: true,
    unstubGlobals: true,
  },
})
