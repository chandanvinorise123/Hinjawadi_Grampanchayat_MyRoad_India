import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const { VITE_API_BASE_URL } = loadEnv(mode, process.cwd())
  const apiUrl = URL.parse(VITE_API_BASE_URL?.trim() || '')
  if (!apiUrl || !['http:', 'https:'].includes(apiUrl.protocol) ||
      apiUrl.username || apiUrl.password || apiUrl.search || apiUrl.hash) {
    throw new Error('Set VITE_API_BASE_URL to an absolute HTTP or HTTPS API base URL, including /api.')
  }
  if (mode === 'production' && apiUrl.protocol !== 'https:') {
    throw new Error('VITE_API_BASE_URL must use HTTPS in production.')
  }

  return {
    plugins: [react()],
    server: {
      port: 5800,
    },
  }
})
