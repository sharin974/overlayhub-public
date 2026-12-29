import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// En dev (npm run dev), l'API et le WebSocket passent par Nginx (VITE_BACKEND)
const backend = process.env.VITE_BACKEND || 'http://localhost';
// Overlays (/o/) : servis par Nginx en production ; en dev, au choix scripts/dev-overlays.mjs (VITE_OVERLAYS)
const overlays = process.env.VITE_OVERLAYS || backend;

export default defineConfig({
  plugins: [vue()],
  server: {
    host: true,
    proxy: {
      '/api': backend,
      '/media': backend,
      '/o': overlays,
      '/ws': { target: backend.replace(/^http/, 'ws'), ws: true },
    },
  },
});
