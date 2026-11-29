import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
// The API is served at /api on the same origin (CloudFront). For local dev, proxy to a deployed stack:
//   FMD_API_ORIGIN=https://<distribution>.cloudfront.net npm run dev
// /wa is the WhatsApp gateway (REST + Socket.IO websocket), so it is proxied with ws enabled.
const origin = process.env.FMD_API_ORIGIN;
const to = (ws = false): { target: string; changeOrigin: true; ws: boolean } => ({ target: origin!, changeOrigin: true, ws });
export default defineConfig({
  plugins: [react()],
  server: origin
    ? { proxy: { '/api': to(), '/config.json': to(), '/wa': to(true) } }
    : {},
  build: { sourcemap: true },
  test: { environment: 'jsdom', globals: false },
});
