import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Open Graph scrapers need an absolute image URL. Set VITE_SITE_URL, or let Vercel's production domain be used; with neither, the URL stays relative.
const siteUrl = (process.env.VITE_SITE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '')).replace(/\/$/, '')
const siteUrlPlugin = { name: 'site-url', transformIndexHtml: (html: string) => html.replaceAll('__SITE_URL__', siteUrl) }

export default defineConfig({
  plugins: [react(), tailwindcss(), siteUrlPlugin],
  test: { include: ['src/**/*.test.ts', 'supabase/tests/**/*.test.ts', 'supabase/functions/**/*.test.ts'], testTimeout: 60000, hookTimeout: 120000 },
})
