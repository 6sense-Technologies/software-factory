import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const api = 'http://127.0.0.1:3000';

function spaBypass(req: { headers: { accept?: string } }): string | undefined {
  if (req.headers.accept?.includes('text/html')) return '/index.html';
  return undefined;
}

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/healthz': api,
      '/overview': api,
      '/issues': api,
      '/webhooks': api,
      '/runs': { target: api, bypass: spaBypass },
      '/projects': { target: api, bypass: spaBypass },
      '/metrics': { target: api, bypass: spaBypass },
    },
  },
});
