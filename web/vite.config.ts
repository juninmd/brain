import {defineConfig} from 'vitest/config';
import react from '@vitejs/plugin-react';

// Em dev, a API do megabrain (ADK) roda em :8080. Em produção a UI é servida pelo próprio
// megabrain (mesma origem, atrás do oauth2-proxy), então não há CORS.
const api = process.env.MEGABRAIN_API ?? 'http://127.0.0.1:8080';
const proxied = ['/api', '/run_sse', '/apps', '/list-apps', '/healthz'];

export default defineConfig({
  plugins: [react()],
  server: {proxy: Object.fromEntries(proxied.map(p => [p, {target: api, changeOrigin: true}]))},
  build: {outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 1500},
  test: {environment: 'node'},
});
