import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { cloudflare } from '@cloudflare/vite-plugin'

export default defineConfig({
  // Serve even small font subsets as files under the self-only font policy.
  build: { assetsInlineLimit: (path) => /\.woff2?$/i.test(path) ? false : undefined },
  plugins: [vue(), tailwindcss(), cloudflare()],
  // The Worker answers CORS itself (mock settings, preflight); Vite's dev middleware would shadow it.
  server: { cors: false },
  preview: { cors: false },
})
