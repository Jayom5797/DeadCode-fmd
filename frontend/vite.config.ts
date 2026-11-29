import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
// The API is served at /api on the same origin (CloudFront). For local dev, proxy to a deployed stack:
//   FMD_API_ORIGIN=https://<distribution>.cloudfront.net npm run dev
// or put FMD_API_ORIGIN in frontend/.env.local (gitignored). A shell variable takes precedence.
// Only the FMD_ prefix is loaded here, and it is used by the dev server only, never exposed to client code.
// /wa is the WhatsApp gateway (REST + Socket.IO websocket), so it is proxied with ws enabled.
export default defineConfig(({ mode }) => {
  const origin = process.env.FMD_API_ORIGIN ?? loadEnv(mode, process.cwd(), 'FMD_').FMD_API_ORIGIN;
  const to = (ws = false): { target: string; changeOrigin: true; ws: boolean } => ({ target: origin!, changeOrigin: true, ws });
  return {
    plugins: [react()],
    server: origin
      ? { proxy: { '/api': to(), '/config.json': to(), '/wa': to(true) } }
      : {},
    build: { sourcemap: true },
    test: { environment: 'jsdom', globals: false },
  };
});
