import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const HORIZONS = {
  kau: 'https://kau-mainnet.kinesisgroup.io',
  kag: 'https://kag-mainnet.kinesisgroup.io',
};

// `npm run dev` proxies to the local Supply Signals server (default :4173).
const SIGNAL_API = {
  '/api/v1': { target: 'http://127.0.0.1:4173', changeOrigin: false },
  '/healthz': { target: 'http://127.0.0.1:4173', changeOrigin: false },
};

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        signals: fileURLToPath(new URL('./signals.html', import.meta.url)),
        tools: fileURLToPath(new URL('./tools.html', import.meta.url)),
        addressCheck: fileURLToPath(new URL('./address-check.html', import.meta.url)),
        statements: fileURLToPath(new URL('./statements.html', import.meta.url)),
        backing: fileURLToPath(new URL('./backing.html', import.meta.url)),
      },
    },
  },
  server: {
    port: 5173,
    proxy:
      mode === 'demo'
        ? {
            ...Object.fromEntries(
              Object.entries(HORIZONS).map(([metal, target]) => [
                `/api/horizon/${metal}`,
                {
                  target,
                  changeOrigin: true,
                  rewrite: (path: string) => path.replace(new RegExp(`^/api/horizon/${metal}`), ''),
                },
              ]),
            ),
            ...SIGNAL_API,
          }
        : undefined,
  },
  preview: {
    port: 4173,
  },
}));
