import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The API is served at /api on the same origin (CloudFront). For local dev, proxy to a deployed stack:
//   FMD_API_ORIGIN=https://<distribution>.cloudfront.net npm run dev
export default defineConfig({
  plugins: [react()],
  server: process.env.FMD_API_ORIGIN
    ? { proxy: { '/api': { target: process.env.FMD_API_ORIGIN, changeOrigin: true }, '/config.json': { target: process.env.FMD_API_ORIGIN, changeOrigin: true } } }
    : {},
  build: { sourcemap: true },
  test: { environment: 'jsdom', globals: false },
});
