import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  test: { include: ['src/**/*.test.ts', 'supabase/tests/**/*.test.ts'], testTimeout: 60000, hookTimeout: 120000 },
})
