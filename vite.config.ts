import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Hyperliquid's REST + WS endpoints send permissive CORS headers, so no proxy is needed.
  // If that ever changes, uncomment below and set VITE_HL_INFO_URL=/hl/info in .env.local.
  // server: { proxy: { '/hl': { target: 'https://api.hyperliquid.xyz', changeOrigin: true, rewrite: (p) => p.replace(/^\/hl/, '') } } },
})
